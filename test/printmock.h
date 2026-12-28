// 시험용 가짜 드라이버. 실제 드라이버들이 용지를 정할 때 서로 다른 칸을 우선하는 버릇을 흉내 낸다 (환경 변수 MOCK)
static const struct { int id; const WCHAR *n; int w, h; } MP[] = { { 9, L"A4", 2100, 2970 }, { 8, L"A3", 2970, 4200 }, { 300, L"A3 내 용지", 2970, 4200 } };
static int mk(const char *x) { char b[64] = ""; GetEnvironmentVariableA("MOCK", b, 64); return strstr(b, x) != 0; }
static int mi(DEVMODEW *d) { // 드라이버가 최종으로 고르는 용지
  DWORD f = d->dmFields; int i, r = 0;
#define BYLEN for (i = 0; i < 3; i++) if ((f & 12) == 12 && abs(MP[i].w - d->dmPaperWidth) < 20 && abs(MP[i].h - d->dmPaperLength) < 20) return i;
#define BYID for (i = 0; i < 3; i++) if ((f & DM_PAPERSIZE) && MP[i].id == d->dmPaperSize) return i;
#define BYFORM for (i = 0; i < 3; i++) if ((f & DM_FORMNAME) && !wcscmp(MP[i].n, d->dmFormName)) return i;
  if (mk("a4only")) return 0; if (mk("formonly")) { BYFORM return r; } if (mk("lenonly")) { BYLEN return r; } if (mk("len")) { BYLEN BYID return r; } if (mk("form")) { BYFORM BYID return r; } BYID BYLEN BYFORM return r;
}
static LONG WINAPI mDP(HWND o, HANDLE h, LPWSTR n, DEVMODEW *out, DEVMODEW *in, DWORD m) { (void)o; (void)h; (void)n; if (!m) return sizeof(DEVMODEW) + 64; DEVMODEW d = { 0 }; if (in) d = *in; else { d.dmFields = DM_ORIENTATION | DM_PAPERSIZE | DM_PAPERWIDTH | DM_PAPERLENGTH | DM_FORMNAME | DM_DEFAULTSOURCE; d.dmPaperSize = 9; d.dmPaperWidth = 2100; d.dmPaperLength = 2970; wcscpy(d.dmFormName, L"A4"); d.dmDefaultSource = 259; } int i = mi(&d); d.dmSize = sizeof d; d.dmDriverExtra = 64; d.dmPaperSize = MP[i].id; d.dmPaperWidth = MP[i].w; d.dmPaperLength = MP[i].h; wcscpy(d.dmFormName, MP[i].n); d.dmFields |= DM_PAPERSIZE | DM_PAPERWIDTH | DM_PAPERLENGTH | DM_FORMNAME; *out = d; return IDOK; }
static int mw, mh; static HDC WINAPI mIC(LPCWSTR a, LPCWSTR b, LPCWSTR c, const DEVMODEW *d) { (void)a; (void)b; (void)c; int i = mi((DEVMODEW *)d); mw = MP[i].w; mh = MP[i].h; return CreateCompatibleDC(0); }
static int WINAPI mGC(HDC c, int k) { (void)c; return k == PHYSICALWIDTH ? mw : k == PHYSICALHEIGHT ? mh : k == LOGPIXELSX || k == LOGPIXELSY ? 254 : 0; }
static int WINAPI mCap(LPCWSTR a, LPCWSTR p, WORD c, LPWSTR o, const DEVMODEW *d) { (void)a; (void)p; (void)d; if (c == DC_BINS) { if (o) { o[0] = 259; o[1] = 15; o[2] = 7; } return 3; } return c == DC_COPIES ? 99 : 0; }
#undef CreateICW
#define DocumentPropertiesW mDP
#define CreateICW mIC
#define GetDeviceCaps mGC
#define DeviceCapabilitiesW mCap
