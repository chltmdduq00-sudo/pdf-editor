// Windows 인쇄 도우미. 프린터 드라이버의 설정(DEVMODE)을 직접 만들고, 드라이버가 그 용지를 실제로 받아들였는지 인쇄 전에 잰다.
// 사용: PrintHelper.exe <작업 파일(UTF-8, 줄마다 "이름\t값")>, 결과는 표준 출력에 같은 형식
#include <windows.h>
#include <winspool.h>
#include <stdio.h>
#include <stdlib.h>
#include <wchar.h>
#ifdef MOCK
#include "../test/printmock.h"
#endif

typedef struct { UINT32 v; void *cb; BOOL a, b; } GpIn;
typedef struct { UINT w, h; INT stride; INT fmt; void *scan; UINT_PTR r; } GpData;
typedef struct { INT x, y, w, h; } GpRect;
int WINAPI GdiplusStartup(ULONG_PTR *, const GpIn *, void *);
int WINAPI GdipCreateBitmapFromFile(const WCHAR *, void **);
int WINAPI GdipGetImageWidth(void *, UINT *);
int WINAPI GdipGetImageHeight(void *, UINT *);
int WINAPI GdipImageRotateFlip(void *, int);
int WINAPI GdipBitmapLockBits(void *, const GpRect *, UINT, INT, GpData *);
int WINAPI GdipBitmapUnlockBits(void *, GpData *);
int WINAPI GdipDisposeImage(void *);

static WCHAR *K[20000], *V[20000]; static int N;
static const WCHAR *get(const WCHAR *k) { for (int i = 0; i < N; i++) if (!wcscmp(K[i], k)) return V[i]; return L""; }
static int num(const WCHAR *k) { return _wtoi(get(k)); }
static void out(const char *k, const WCHAR *v) { char b[4096]; if (!WideCharToMultiByte(CP_UTF8, 0, v, -1, b, sizeof b, 0, 0)) b[0] = 0; for (char *p = b; *p; p++) if (*p == '\n' || *p == '\r' || *p == '\t') *p = ' '; printf("%s\t%s\n", k, b); }
static void outn(const char *k, long v) { printf("%s\t%ld\n", k, v); }
static int fail(const char *code) { printf("ok\t0\nwhy\t%s\nerr\t%lu\n", code, GetLastError()); fflush(stdout); return 1; }

static void *slurp(const WCHAR *f, DWORD *n) { HANDLE h = CreateFileW(f, GENERIC_READ, FILE_SHARE_READ, 0, OPEN_EXISTING, 0, 0); if (h == INVALID_HANDLE_VALUE) return 0; *n = GetFileSize(h, 0); if (*n > 64u << 20) { CloseHandle(h); return 0; } char *b = calloc(*n + 4, 1); DWORD r = 0; BOOL k = b && ReadFile(h, b, *n, &r, 0) && r == *n; CloseHandle(h); if (!k) { free(b); return 0; } return b; }
static int load(const WCHAR *f) {
  DWORD n; char *b = slurp(f, &n); if (!b) return 0; int m = MultiByteToWideChar(CP_UTF8, 0, b, -1, 0, 0); WCHAR *w = malloc(m * sizeof *w); MultiByteToWideChar(CP_UTF8, 0, b, -1, w, m); free(b);
  for (WCHAR *p = w; *p && N < 20000;) { WCHAR *e = wcschr(p, '\n'); if (e) *e = 0; WCHAR *t = wcschr(p, '\t'); if (t) { *t = 0; K[N] = p; V[N++] = t + 1; } if (!e) break; p = e + 1; } return 1;
}

static WCHAR name[1024]; static HANDLE prn; static LONG cap;
static DEVMODEW *blank(void) { return calloc(cap, 1); }
// 드라이버에 설정을 보여 주고, 드라이버가 고쳐 쓴 결과를 받는다
static DEVMODEW *merge(DEVMODEW *in, HWND own, DWORD more) { DEVMODEW *o = blank(); LONG r = DocumentPropertiesW(own, prn, name, o, in, DM_OUT_BUFFER | (in ? DM_IN_BUFFER : 0) | more); if (r != IDOK) { free(o); return 0; } return o; }
static DEVMODEW *copy(DEVMODEW *d) { DEVMODEW *o = blank(); memcpy(o, d, min(cap, d->dmSize + d->dmDriverExtra)); return o; }
// 이 설정이면 실제로 어떤 종이가 되는지 드라이버에서 잰다 (0.1mm, 짧은 변·긴 변)
static int measure(DEVMODEW *d, int *a, int *b) { HDC c = CreateICW(L"WINSPOOL", name, 0, d); if (!c) return 0; int dx = GetDeviceCaps(c, LOGPIXELSX), dy = GetDeviceCaps(c, LOGPIXELSY); if (dx <= 0 || dy <= 0) { DeleteDC(c); return 0; } int w = MulDiv(GetDeviceCaps(c, PHYSICALWIDTH), 254, dx), h = MulDiv(GetDeviceCaps(c, PHYSICALHEIGHT), 254, dy); DeleteDC(c); *a = min(w, h); *b = max(w, h); return 1; }
static int close_(int a, int b, int w, int h) { return abs(a - w) <= 40 && abs(b - h) <= 40; }

static void common(DEVMODEW *d, int copies) {
  d->dmFields |= DM_ORIENTATION; d->dmOrientation = num(L"land") ? DMORIENT_LANDSCAPE : DMORIENT_PORTRAIT;
  d->dmFields |= DM_COPIES; d->dmCopies = copies; if (copies > 1) { d->dmFields |= DM_COLLATE; d->dmCollate = DMCOLLATE_TRUE; }
  int x = num(L"duplex"); if (x) { d->dmFields |= DM_DUPLEX; d->dmDuplex = x == 1 ? DMDUP_SIMPLEX : x == 2 ? DMDUP_VERTICAL : DMDUP_HORIZONTAL; }
  if (num(L"gray")) { d->dmFields |= DM_COLOR; d->dmColor = DMCOLOR_MONOCHROME; }
}
// 드라이버마다 어느 칸을 먼저 보는지가 달라서, 한 가지씩 바꿔 가며 용지를 부탁한다
static void paper(DEVMODEW *d, int how, int id, const WCHAR *form, int w, int h) {
  const DWORD all = DM_PAPERSIZE | DM_FORMNAME | DM_PAPERWIDTH | DM_PAPERLENGTH; DWORD f = d->dmFields & all; d->dmFields &= ~all;
  d->dmPaperSize = id ? id : DMPAPER_USER; d->dmPaperWidth = w; d->dmPaperLength = h; memset(d->dmFormName, 0, sizeof d->dmFormName); if (*form) wcsncpy(d->dmFormName, form, CCHFORMNAME - 1);
  if (how == 1) d->dmFields |= (f | DM_PAPERSIZE) & ~(*form ? 0 : DM_FORMNAME); // 원래 쓰던 칸을 모두 같은 용지로 맞춘다
  if (how == 2) d->dmFields |= DM_PAPERSIZE;
  if (how == 3) d->dmFields |= DM_FORMNAME;
  if (how == 4) d->dmFields |= DM_PAPERSIZE | DM_PAPERWIDTH | DM_PAPERLENGTH;
  if (how == 5) { d->dmFields |= DM_PAPERWIDTH | DM_PAPERLENGTH; d->dmPaperSize = 0; }
}
// 용지함이 A4 칸으로 고정되어 있으면 용지만 바꿔도 A4가 나온다. 고정을 풀고 용지에 맞는 칸을 고르게 한다
static int autobin(DEVMODEW *d, const WCHAR *port) {
  if (!(d->dmFields & DM_DEFAULTSOURCE) || d->dmDefaultSource == DMBIN_AUTO || d->dmDefaultSource == DMBIN_FORMSOURCE) return 0;
  int n = DeviceCapabilitiesW(name, port, DC_BINS, 0, 0), want = 0; if (n <= 0 || n > 1000) return 0; WORD *b = calloc(n + 1, sizeof *b); DeviceCapabilitiesW(name, port, DC_BINS, (LPWSTR)b, 0);
  for (int i = 0; i < n; i++) if (b[i] == DMBIN_AUTO || (b[i] == DMBIN_FORMSOURCE && !want)) want = b[i]; free(b); if (want) d->dmDefaultSource = want; return want;
}

static int draw(HDC c, const WCHAR *file, int land, int pw, int ph) {
  void *g = 0; UINT w, h; if (GdipCreateBitmapFromFile(file, &g) || !g) return 0; int dx = GetDeviceCaps(c, LOGPIXELSX), dy = GetDeviceCaps(c, LOGPIXELSY), W = GetDeviceCaps(c, PHYSICALWIDTH), H = GetDeviceCaps(c, PHYSICALHEIGHT);
  int sx = MulDiv(land ? ph : pw, dx, 254), sy = MulDiv(land ? pw : ph, dy, 254);
  if (pw != ph && (W * (double)dy > H * (double)dx) != !!land) { GdipImageRotateFlip(g, 1); sx = MulDiv(land ? pw : ph, dx, 254); sy = MulDiv(land ? ph : pw, dy, 254); } // 드라이버가 방향을 무시하면 그림을 돌린다
  GdipImageRotateFlip(g, 6); GdipGetImageWidth(g, &w); GdipGetImageHeight(g, &h); GpRect r = { 0, 0, w, h }; GpData d = { 0 }; int k = 0;
  if (!GdipBitmapLockBits(g, &r, 1, 0x21808, &d)) { BITMAPINFO bi = { { sizeof(BITMAPINFOHEADER), w, h, 1, 24, BI_RGB } }; SetStretchBltMode(c, HALFTONE); SetBrushOrgEx(c, 0, 0, 0); if (d.stride == (INT)((w * 3 + 3) & ~3u)) k = StretchDIBits(c, -GetDeviceCaps(c, PHYSICALOFFSETX), -GetDeviceCaps(c, PHYSICALOFFSETY), sx, sy, 0, 0, w, h, d.scan, &bi, DIB_RGB_COLORS, SRCCOPY); GdipBitmapUnlockBits(g, &d); }
  GdipDisposeImage(g); return k != 0 && k != (int)GDI_ERROR;
}

static int run(void) {
  const WCHAR *act = get(L"act"); DWORD n = 1024; wcsncpy(name, get(L"printer"), 1023); if (!*name && !GetDefaultPrinterW(name, &n)) return fail("noprinter");
  if (!OpenPrinterW(name, &prn, 0)) return fail("open"); cap = DocumentPropertiesW(0, prn, name, 0, 0, 0); if (cap < (LONG)sizeof(DEVMODEW)) return fail("driver"); cap = cap * 2 + 8192;
  static BYTE ib[65536]; DWORD need; const WCHAR *port = 0; if (GetPrinterW(prn, 5, ib, sizeof ib, &need)) port = ((PRINTER_INFO_5W *)ib)->pPortName;
  DEVMODEW *def = merge(0, 0, 0); if (!def) return fail("devmode"); int a = 0, b = 0; out("name", name);

  if (!wcscmp(act, L"caps")) {
    if (measure(def, &a, &b)) printf("now\t%d\t%d\n", a, b); int c = DeviceCapabilitiesW(name, port, DC_PAPERS, 0, 0);
    if (c > 0 && c < 5000) { WORD *p = calloc(c + 1, 2); POINT *s = calloc(c + 1, sizeof *s); WCHAR *t = calloc(c + 1, 64 * sizeof *t); DeviceCapabilitiesW(name, port, DC_PAPERS, (LPWSTR)p, 0); DeviceCapabilitiesW(name, port, DC_PAPERSIZE, (LPWSTR)s, 0); DeviceCapabilitiesW(name, port, DC_PAPERNAMES, t, 0); for (int i = 0; i < c; i++) { WCHAR q[65] = { 0 }; wcsncpy(q, t + i * 64, 64); char k[64]; sprintf(k, "paper\t%u\t%ld\t%ld", p[i], s[i].x, s[i].y); out(k, q); } }
    puts("ok\t1"); return 0;
  }

  int w = num(L"w"), h = num(L"h"), id = num(L"id"), land = num(L"land"), copies = max(1, num(L"copies")), saved = 0; const WCHAR *form = get(L"form"); if (w < 300 || h < w) return fail("size");
  int mc = DeviceCapabilitiesW(name, port, DC_COPIES, 0, 0), dc = copies <= mc ? copies : 1, loop = copies / dc; DEVMODEW *base = def;
  if (*get(L"dm")) { DWORD z; DEVMODEW *s = slurp(get(L"dm"), &z); if (s && z >= 220 && z == (DWORD)s->dmSize + s->dmDriverExtra && (LONG)z <= cap && s->dmDriverVersion == def->dmDriverVersion && s->dmDriverExtra == def->dmDriverExtra && s->dmSize == def->dmSize) { DEVMODEW *x = blank(); memcpy(x, s, z); DEVMODEW *m = merge(x, 0, 0); if (m) { base = m; saved = 1; } } }
  DEVMODEW *best = 0; int how, src = 0, ga = 0, gb = 0, same = measure(def, &a, &b) && close_(a, b, w, h);
  for (how = 0; how <= 5 && !best; how++) {
    if (how == 3 && !*form) continue; DEVMODEW *d = copy(base); common(d, dc); if (how) paper(d, how, id, form, w, h); if (!saved && !same) src = autobin(d, port);
    DEVMODEW *m = merge(d, 0, 0); free(d); if (m) { if (measure(m, &a, &b)) { if (!ga || how == 1) ga = a, gb = b; if (close_(a, b, w, h)) { best = m; ga = a; gb = b; break; } } free(m); }
  }
  outn("how", best ? how : -1); outn("saved", saved); outn("src", src); printf("got\t%d\t%d\n", ga, gb);

  if (!wcscmp(act, L"probe")) { if (!best) return fail("paper"); puts("ok\t1"); return 0; }
  if (!wcscmp(act, L"setup")) {
    DEVMODEW *d = best; if (!d) { d = copy(base); common(d, dc); paper(d, 1, id, form, w, h); } HWND own = (HWND)(ULONG_PTR)_wcstoui64(get(L"hwnd"), 0, 10);
    DEVMODEW *o = blank(); LONG r = DocumentPropertiesW(own, prn, name, o, d, DM_IN_BUFFER | DM_OUT_BUFFER | DM_IN_PROMPT); if (r == IDCANCEL) return fail("cancel"); if (r != IDOK) return fail("dialog");
    HANDLE f = CreateFileW(get(L"dmout"), GENERIC_WRITE, 0, 0, CREATE_ALWAYS, 0, 0); DWORD z = o->dmSize + o->dmDriverExtra, q = 0; if (f == INVALID_HANDLE_VALUE || !WriteFile(f, o, z, &q, 0) || q != z) return fail("write"); CloseHandle(f);
    if (measure(o, &a, &b)) printf("got\t%d\t%d\n", a, b); puts("ok\t1"); return 0;
  }

  if (!best && !num(L"force")) return fail("paper"); if (!best) { best = copy(base); common(best, dc); paper(best, 1, id, form, w, h); DEVMODEW *m = merge(best, 0, 0); if (m) best = m; }
  HDC c = CreateDCW(L"WINSPOOL", name, 0, best); if (!c) return fail("dc"); DOCINFOW di = { sizeof di, *get(L"doc") ? get(L"doc") : L"PDF" }; if (*get(L"file")) di.lpszOutput = get(L"file");
  if (StartDocW(c, &di) <= 0) { DWORD e = GetLastError(); DeleteDC(c); SetLastError(e); return fail(e == ERROR_CANCELLED ? "cancel" : "start"); } int pages = 0;
  for (int l = 0; l < loop; l++) for (int i = 0; i < N; i++) if (!wcscmp(K[i], L"page")) { if (StartPage(c) <= 0 || !draw(c, V[i], land, w, h) || EndPage(c) <= 0) { DWORD e = GetLastError(); AbortDoc(c); DeleteDC(c); SetLastError(e); return fail("page"); } pages++; }
  if (EndDoc(c) <= 0) { DeleteDC(c); return fail("end"); } DeleteDC(c); outn("pages", pages); puts("ok\t1"); return 0;
}

int WINAPI wWinMain(HINSTANCE i, HINSTANCE p, LPWSTR cmd, int s) {
  int c; WCHAR **v = CommandLineToArgvW(GetCommandLineW(), &c); if (c < 2 || !load(v[1])) return fail("job"); GpIn g = { 1 }; ULONG_PTR t; GdiplusStartup(&t, &g, 0); int r = run(); fflush(stdout); return r;
}
