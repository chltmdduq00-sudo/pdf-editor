package kr.pdfeditor.app;

import android.app.Activity;
import android.content.*;
import android.content.pm.*;
import android.database.Cursor;
import android.graphics.Color;
import android.net.Uri;
import android.os.*;
import android.print.*;
import android.provider.*;
import android.security.keystore.*;
import android.speech.tts.*;
import android.util.Base64;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import java.io.*;
import java.security.KeyStore;
import java.util.*;
import java.util.concurrent.*;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import org.json.*;

/** 화면은 WebView 하나다. 이 클래스는 파일·인쇄·공유·키 보관처럼 안드로이드만 할 수 있는 일을 맡는다. */
public class MainActivity extends Activity {
    static final String HOST = "app.pdfeditor.internal", HOME = "https://" + HOST + "/";
    static final String CSP = "default-src 'none'; script-src 'self' blob: 'wasm-unsafe-eval'; worker-src blob:; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' blob: data:; connect-src 'self' blob: data: https://api.anthropic.com; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
    static final int OPEN = 1, CREATE = 2, CHOOSE = 3;
    static final String[] TYPES = {"application/pdf", "image/*", "text/plain", "text/markdown", "text/csv", "text/html", "application/epub+zip", "application/oxps", "application/vnd.ms-xpsdocument", "application/octet-stream"};

    FrameLayout root; WebView web; View custom; WebChromeClient.CustomViewCallback customEnd;
    SharedPreferences prefs; boolean ready;
    final ExecutorService io = Executors.newSingleThreadExecutor();
    final List<Uri> pending = new ArrayList<Uri>();
    // 화면에는 주소 대신 토큰만 준다. 사용자가 고르거나 다른 앱에서 넘긴 파일만 토큰이 생긴다.
    final Map<String, Uri> files = new ConcurrentHashMap<String, Uri>();
    final Map<String, Long> stamps = new ConcurrentHashMap<String, Long>();
    String openId, createId; ValueCallback<Uri[]> chooser;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        prefs = getSharedPreferences("app", MODE_PRIVATE);
        root = new FrameLayout(this); root.setBackgroundColor(Color.rgb(14, 14, 14)); setContentView(root);
        if (b == null) take(getIntent());
        clean(new File(getCacheDir(), "share"), 24 * 3600 * 1000L); clean(new File(getCacheDir(), "tmp"), 0);
        start();
    }
    private static void clean(File d, long age) {
        File[] l = d.listFiles(); if (l == null) return;
        for (File f : l) if (System.currentTimeMillis() - f.lastModified() >= age) { clean(f, 0); f.delete(); }
    }

    private void start() {
        ready = false; if (web != null) { root.removeView(web); web.destroy(); }
        try { web = new WebView(this); } catch (RuntimeException e) { fatal("‘Android System WebView’를 Play 스토어에서 켜거나 업데이트한 뒤 다시 여세요."); return; }
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true); s.setAllowFileAccess(false); s.setAllowContentAccess(false); s.setSupportMultipleWindows(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW); s.setSupportZoom(false); s.setTextZoom(100); s.setGeolocationEnabled(false);
        WebView.setWebContentsDebuggingEnabled((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0);
        web.setBackgroundColor(Color.rgb(14, 14, 14)); web.addJavascriptInterface(new Bridge(), "NativeBridge"); web.setWebViewClient(new Client()); web.setWebChromeClient(new Chrome());
        root.addView(web, new FrameLayout.LayoutParams(-1, -1)); web.loadUrl(HOME);
    }
    private void fatal(String m) { TextView t = new TextView(this); t.setText(m); t.setTextColor(Color.WHITE); t.setTextSize(17); t.setPadding(60, 120, 60, 60); root.addView(t); }

    // ── 화면 불러오기: 모두 앱 안의 파일이다. 허용한 주소 밖으로는 나가지 않는다. ──
    class Client extends WebViewClient {
        @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest q) {
            Uri u = q.getUrl(); String scheme = u.getScheme();
            if ("blob".equals(scheme) || "data".equals(scheme)) return null;
            if ("https".equals(scheme) && "api.anthropic.com".equals(u.getHost())) return null;
            if (!HOST.equals(u.getHost())) return reply(403, "Forbidden", "text/plain", null);
            String p = u.getPath(); if (p == null || p.equals("/")) p = "/index.html";
            try {
                if (p.startsWith("/file/")) { Uri f = files.get(p.substring(6)); if (f == null) return reply(404, "Not Found", "text/plain", null); InputStream in = getContentResolver().openInputStream(f); return in == null ? reply(404, "Not Found", "text/plain", null) : reply(200, "OK", "application/octet-stream", in); }
                if (p.contains("..")) return reply(404, "Not Found", "text/plain", null);
                return reply(200, "OK", p.endsWith(".html") ? "text/html" : p.endsWith(".js") ? "text/javascript" : "text/plain", getAssets().open("web" + p));
            } catch (IOException e) { return reply(404, "Not Found", "text/plain", null); } catch (RuntimeException e) { return reply(404, "Not Found", "text/plain", null); }
        }
        private WebResourceResponse reply(int code, String why, String mime, InputStream in) {
            Map<String, String> h = new HashMap<String, String>(); h.put("Content-Security-Policy", CSP); h.put("Cache-Control", "no-store"); h.put("X-Content-Type-Options", "nosniff"); h.put("Referrer-Policy", "no-referrer");
            return new WebResourceResponse(mime, "utf-8", code, why, h, in == null ? new ByteArrayInputStream(new byte[0]) : in);
        }
        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest q) { if (HOST.equals(q.getUrl().getHost())) return false; link(q.getUrl().toString()); return true; }
        // 아주 큰 문서로 메모리가 바닥나면 화면 프로세스만 죽는다. 앱은 살려서 다시 열고, 복구본을 제안한다.
        @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { Toast.makeText(MainActivity.this, "메모리가 부족해 화면을 다시 엽니다", Toast.LENGTH_LONG).show(); start(); return true; }
    }
    class Chrome extends WebChromeClient {
        @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
            if (chooser != null) chooser.onReceiveValue(null); chooser = cb;
            boolean img = p.getAcceptTypes().length > 0; for (String t : p.getAcceptTypes()) img &= t.startsWith("image/");
            Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(img ? "image/*" : "*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, p.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
            if (!launch(i, CHOOSE)) { chooser = null; return false; } return true;
        }
        @Override public boolean onCreateWindow(WebView v, boolean dialog, boolean gesture, Message m) { // target=_blank 링크의 주소만 받아 바깥 브라우저로 넘긴다
            final WebView t = new WebView(MainActivity.this);
            t.setWebViewClient(new WebViewClient() { @Override public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest q) { link(q.getUrl().toString()); w.destroy(); return true; } });
            ((WebView.WebViewTransport) m.obj).setWebView(t); m.sendToTarget(); return gesture;
        }
        @Override public void onShowCustomView(View v, CustomViewCallback cb) { if (custom != null) { cb.onCustomViewHidden(); return; } custom = v; customEnd = cb; web.setVisibility(View.GONE); root.addView(v, new FrameLayout.LayoutParams(-1, -1)); bars(false); }
        @Override public void onHideCustomView() { if (custom == null) return; root.removeView(custom); custom = null; web.setVisibility(View.VISIBLE); bars(true); customEnd.onCustomViewHidden(); }
    }
    @SuppressWarnings("deprecation") private void bars(boolean on) { getWindow().getDecorView().setSystemUiVisibility(on ? 0 : View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY); }

    // ── 화면과의 통신 ──
    private void done(final String id, final Object v) { js("__native.done(" + JSONObject.quote(id) + ",true," + json(v) + ")"); }
    private void bad(final String id, final String m) { js("__native.done(" + JSONObject.quote(id) + ",false," + JSONObject.quote(m) + ")"); }
    private static String json(Object v) { return v == null ? "null" : v instanceof String ? JSONObject.quote((String) v) : v.toString(); }
    private void js(final String s) { runOnUiThread(new Runnable() { @Override public void run() { if (web != null) web.evaluateJavascript(s, null); } }); }
    private File temp(String t) { return new File(new File(getCacheDir(), "tmp"), t.replaceAll("[^a-zA-Z0-9-]", "")); }

    class Bridge {
        @JavascriptInterface public String begin() { try { String t = UUID.randomUUID().toString(); File f = temp(t); f.getParentFile().mkdirs(); return f.createNewFile() ? t : ""; } catch (IOException e) { return ""; } }
        @JavascriptInterface public String put(String t, String b64) {
            File f = temp(t); if (!f.isFile()) return "임시 파일이 없습니다"; FileOutputStream o = null;
            try { o = new FileOutputStream(f, true); o.write(Base64.decode(b64, Base64.NO_WRAP)); return ""; } catch (IOException e) { f.delete(); return "저장 공간이 부족합니다"; } finally { shut(o); }
        }
        @JavascriptInterface public void call(final String id, final String m, final String args) {
            runOnUiThread(new Runnable() { @Override public void run() { try { handle(id, m, new JSONArray(args)); } catch (Exception e) { bad(id, String.valueOf(e.getMessage())); } } });
        }
    }

    private void handle(final String id, String m, final JSONArray a) throws Exception {
        if (m.equals("ready")) { ready = true; List<Uri> l = new ArrayList<Uri>(pending); pending.clear(); done(id, grants(l)); }
        else if (m.equals("open")) {
            if (openId != null) done(openId, new JSONArray()); openId = id;
            Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*").putExtra(Intent.EXTRA_MIME_TYPES, TYPES).putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            if (!launch(i, OPEN)) { openId = null; bad(id, "파일을 고르는 앱이 없습니다"); }
        } else if (m.equals("create")) {
            if (createId != null) done(createId, null); createId = id; String n = a.getString(0);
            Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(mime(n)).putExtra(Intent.EXTRA_TITLE, n);
            if (!launch(i, CREATE)) { createId = null; bad(id, "저장할 곳을 고르는 앱이 없습니다"); }
        } else if (m.equals("commit")) { final String t = a.getString(0), tmp = a.getString(1); final boolean force = a.getBoolean(2); io.execute(new Runnable() { @Override public void run() { commit(id, t, tmp, force); } }); }
        else if (m.equals("recents")) io.execute(new Runnable() { @Override public void run() { done(id, recents()); } });
        else if (m.equals("print")) { print(temp(a.getString(0)), a.getString(1), a.getInt(2), a.getInt(3)); done(id, true); }
        else if (m.equals("share")) { share(temp(a.getString(0)), a.getString(1)); done(id, true); }
        else if (m.equals("keyGet")) done(id, keyGet());
        else if (m.equals("keySet")) { keySet(a.getString(0)); done(id, true); }
        else if (m.equals("link")) { link(a.getString(0)); done(id, true); }
        else if (m.equals("defaultApp")) done(id, defaultApp(a.getString(0).equals("open")));
        else if (m.equals("background")) { moveTaskToBack(true); done(id, true); }
        else if (m.equals("speak")) speak(id, a.getString(0));
        else if (m.equals("quit")) finishAndRemoveTask();
        else bad(id, "없는 기능입니다: " + m);
    }
    private boolean launch(Intent i, int code) { try { startActivityForResult(i, code); return true; } catch (ActivityNotFoundException e) { return false; } }
    private void link(String u) {
        Uri x = Uri.parse(u); String s = x.getScheme(); if (s == null || !(s.equals("https") || s.equals("http") || s.equals("mailto") || s.equals("tel"))) return;
        try { startActivity(new Intent(s.equals("mailto") ? Intent.ACTION_SENDTO : s.equals("tel") ? Intent.ACTION_DIAL : Intent.ACTION_VIEW, x)); } catch (ActivityNotFoundException e) { Toast.makeText(this, "이 링크를 열 앱이 없습니다", Toast.LENGTH_SHORT).show(); }
    }

    @Override protected void onActivityResult(int q, int r, Intent d) {
        List<Uri> l = new ArrayList<Uri>();
        if (r == RESULT_OK && d != null) { ClipData c = d.getClipData(); if (c != null) for (int i = 0; i < c.getItemCount(); i++) l.add(c.getItemAt(i).getUri()); else if (d.getData() != null) l.add(d.getData()); }
        if (q == CHOOSE) { if (chooser != null) chooser.onReceiveValue(l.isEmpty() ? null : l.toArray(new Uri[0])); chooser = null; return; }
        for (Uri u : l) keep(u);
        if (q == OPEN && openId != null) { done(openId, grants(l)); openId = null; }
        if (q == CREATE && createId != null) { done(createId, l.isEmpty() ? null : grant(l.get(0))); createId = null; }
    }
    private void keep(Uri u) {
        try { getContentResolver().takePersistableUriPermission(u, Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION); }
        catch (SecurityException e) { try { getContentResolver().takePersistableUriPermission(u, Intent.FLAG_GRANT_READ_URI_PERMISSION); } catch (SecurityException x) { /* 이번 실행 동안만 읽을 수 있다 */ } }
    }

    // ── 다른 앱에서 열기·공유받기 ──
    @Override protected void onNewIntent(Intent i) { super.onNewIntent(i); setIntent(i); take(i); if (ready && !pending.isEmpty()) { List<Uri> l = new ArrayList<Uri>(pending); pending.clear(); js("__native.emit('open'," + grants(l) + ")"); } }
    @SuppressWarnings("deprecation") private void take(Intent i) {
        if (i == null || i.getAction() == null || (i.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return; String a = i.getAction(); List<Uri> l = new ArrayList<Uri>();
        if (a.equals(Intent.ACTION_VIEW) || a.equals(Intent.ACTION_EDIT)) l.add(i.getData());
        else if (a.equals(Intent.ACTION_SEND)) l.add((Uri) i.getParcelableExtra(Intent.EXTRA_STREAM));
        else if (a.equals(Intent.ACTION_SEND_MULTIPLE)) { ArrayList<Uri> x = i.getParcelableArrayListExtra(Intent.EXTRA_STREAM); if (x != null) l.addAll(x); }
        for (Uri u : l) if (u != null && "content".equals(u.getScheme()) && !"kr.pdfeditor.app.share".equals(u.getAuthority())) { if ((i.getFlags() & Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION) != 0) keep(u); pending.add(u); }
    }

    // ── 파일 ──
    private JSONArray grants(List<Uri> l) { JSONArray r = new JSONArray(); for (Uri u : l) r.put(grant(u)); return r; }
    private JSONObject grant(Uri u) {
        String t = null; for (Map.Entry<String, Uri> e : files.entrySet()) if (e.getValue().equals(u)) t = e.getKey(); if (t == null) { t = UUID.randomUUID().toString(); files.put(t, u); }
        try { long k = modified(u); if (k > 0) stamps.put(t, k); JSONObject o = new JSONObject().put("token", t).put("name", name(u)).put("ro", !writable(u)); if (!o.getBoolean("ro")) remember(u, o.getString("name")); return o; } catch (JSONException e) { throw new RuntimeException(e); }
    }
    private boolean writable(Uri u) {
        if (checkUriPermission(u, android.os.Process.myPid(), android.os.Process.myUid(), Intent.FLAG_GRANT_WRITE_URI_PERMISSION) != PackageManager.PERMISSION_GRANTED) return false;
        if (!DocumentsContract.isDocumentUri(this, u)) return true; long f = num(u, DocumentsContract.Document.COLUMN_FLAGS); return f < 0 || (f & DocumentsContract.Document.FLAG_SUPPORTS_WRITE) != 0;
    }
    private long num(Uri u, String col) { Cursor c = null; try { c = getContentResolver().query(u, new String[]{col}, null, null, null); return c != null && c.moveToFirst() && !c.isNull(0) ? c.getLong(0) : -1; } catch (RuntimeException e) { return -1; } finally { if (c != null) c.close(); } }
    private long modified(Uri u) { // 고친 시각을 안 알려 주는 앱도 있어 차례로 물어보고, 없으면 크기라도 비교한다
        for (String c : new String[]{DocumentsContract.Document.COLUMN_LAST_MODIFIED, "date_modified", OpenableColumns.SIZE}) { long v = num(u, c); if (v > 0) return v; } return -1;
    }
    private String name(Uri u) {
        String n = null, t = null; Cursor c = null; try { c = getContentResolver().query(u, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null); if (c != null && c.moveToFirst()) n = c.getString(0); } catch (RuntimeException e) { /* 이름을 안 주는 앱도 있다 */ } finally { if (c != null) c.close(); }
        if (n == null || n.trim().isEmpty()) n = u.getLastPathSegment(); if (n == null) n = "문서"; n = n.substring(n.lastIndexOf('/') + 1);
        try { t = getContentResolver().getType(u); } catch (RuntimeException e) { /* 형식을 모르면 이름만 쓴다 */ }
        if (n.lastIndexOf('.') < Math.max(1, n.length() - 6)) { String x = t == null ? "pdf" : t.equals("application/pdf") ? "pdf" : MimeTypeMap.getSingleton().getExtensionFromMimeType(t); if (x != null) n += "." + x; } else if ("application/pdf".equals(t) && !n.toLowerCase(Locale.ROOT).endsWith(".pdf")) n += ".pdf";
        return n;
    }
    private static String mime(String n) { String e = n.substring(n.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT), m = MimeTypeMap.getSingleton().getMimeTypeFromExtension(e); return m == null ? "application/octet-stream" : m; }
    private static void shut(Closeable c) { if (c != null) try { c.close(); } catch (IOException e) { /* 닫기 실패는 무시 */ } }
    private static long copy(InputStream i, OutputStream o) throws IOException { byte[] b = new byte[65536]; long n = 0; int k; while ((k = i.read(b)) > 0) { o.write(b, 0, k); n += k; } o.flush(); return n; }

    private void commit(String id, String t, String tmp, boolean force) {
        Uri u = files.get(t); File f = temp(tmp); if (u == null || !f.isFile()) { bad(id, "저장할 파일을 찾을 수 없습니다"); return; }
        Long old = stamps.get(t); long now = modified(u); if (!force && old != null && now > 0 && now != old) { f.delete(); done(id, "changed"); return; }
        InputStream i = null; OutputStream o = null; InputStream back = null;
        try {
            i = new FileInputStream(f); try { o = getContentResolver().openOutputStream(u, "rwt"); } catch (FileNotFoundException e) { o = getContentResolver().openOutputStream(u, "wt"); } catch (IllegalArgumentException e) { o = getContentResolver().openOutputStream(u, "wt"); } catch (UnsupportedOperationException e) { o = getContentResolver().openOutputStream(u, "wt"); }
            if (o == null) throw new IOException(); copy(i, o); o.close(); o = null;
            back = getContentResolver().openInputStream(u); long n = 0; byte[] b = new byte[65536]; int k; while (back != null && (k = back.read(b)) > 0) n += k; if (n != f.length()) throw new IOException(); // 실제로 다 써졌는지 다시 읽어 확인
            now = modified(u); if (now > 0) stamps.put(t, now); remember(u, name(u)); f.delete(); done(id, "ok");
        } catch (IOException e) { android.util.Log.w("PDFEditor", "save", e); bad(id, "이 위치에는 저장하지 못했습니다. 편집한 내용은 아직 열려 있으니 ‘다른 이름’으로 휴대폰에 저장하세요."); }
        catch (RuntimeException e) { android.util.Log.w("PDFEditor", "save", e); bad(id, "이 파일에 쓸 권한이 없습니다. ‘다른 이름’으로 저장하세요."); }
        finally { shut(i); shut(o); shut(back); }
    }

    // ── 최근 문서: 계속 접근을 허락받은 파일만 남긴다 ──
    private synchronized void remember(Uri u, String n) {
        if (!n.toLowerCase(Locale.ROOT).endsWith(".pdf") || !kept(u)) return;
        try { JSONArray o = new JSONArray(prefs.getString("recent", "[]")), r = new JSONArray(); r.put(new JSONObject().put("u", u.toString()).put("n", n).put("t", System.currentTimeMillis())); for (int i = 0; i < o.length(); i++) if (!o.getJSONObject(i).getString("u").equals(u.toString())) { if (r.length() < 12) r.put(o.get(i)); else drop(Uri.parse(o.getJSONObject(i).getString("u"))); } prefs.edit().putString("recent", r.toString()).apply(); } catch (JSONException e) { prefs.edit().remove("recent").apply(); }
    }
    private boolean kept(Uri u) { for (UriPermission p : getContentResolver().getPersistedUriPermissions()) if (p.getUri().equals(u) && p.isReadPermission()) return true; return false; }
    private void drop(Uri u) { try { getContentResolver().releasePersistableUriPermission(u, Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION); } catch (SecurityException e) { /* 이미 풀렸다 */ } }
    private synchronized JSONArray recents() {
        JSONArray r = new JSONArray(); try { JSONArray o = new JSONArray(prefs.getString("recent", "[]")); java.text.DateFormat f = java.text.DateFormat.getDateTimeInstance(java.text.DateFormat.MEDIUM, java.text.DateFormat.SHORT, Locale.KOREA);
            for (int i = 0; i < o.length(); i++) { JSONObject x = o.getJSONObject(i); Uri u = Uri.parse(x.getString("u")); if (!kept(u)) continue; String t = null; for (Map.Entry<String, Uri> e : files.entrySet()) if (e.getValue().equals(u)) t = e.getKey(); if (t == null) { t = UUID.randomUUID().toString(); files.put(t, u); } long k = modified(u); if (k > 0) stamps.put(t, k); r.put(new JSONObject().put("token", t).put("name", x.getString("n")).put("ro", !writable(u)).put("dir", f.format(new Date(x.getLong("t"))))); } } catch (JSONException e) { /* 목록이 깨졌으면 빈 목록 */ } return r;
    }

    // ── 인쇄·공유 ──
    // 고른 용지를 인쇄 창의 기본값으로 넘긴다. w, h는 1/1000인치
    private static PrintAttributes paper(int w, int h) {
        int a = Math.min(w, h), b = Math.max(w, h); PrintAttributes.MediaSize s = null;
        PrintAttributes.MediaSize[] l = {PrintAttributes.MediaSize.ISO_A4, PrintAttributes.MediaSize.ISO_A3, PrintAttributes.MediaSize.ISO_A5, PrintAttributes.MediaSize.JIS_B4, PrintAttributes.MediaSize.JIS_B5, PrintAttributes.MediaSize.NA_LETTER, PrintAttributes.MediaSize.NA_LEGAL};
        for (PrintAttributes.MediaSize m : l) if (Math.abs(m.getWidthMils() - a) < 60 && Math.abs(m.getHeightMils() - b) < 60) s = m;
        if (s == null) s = new PrintAttributes.MediaSize("custom_" + a + "_" + b, Math.round(a * .0254f) + " × " + Math.round(b * .0254f) + " mm", a, b);
        return new PrintAttributes.Builder().setMediaSize(w > h ? s.asLandscape() : s.asPortrait()).build();
    }
    private void print(final File f, final String n, int w, int h) {
        ((PrintManager) getSystemService(PRINT_SERVICE)).print(n, new PrintDocumentAdapter() {
            @Override public void onLayout(PrintAttributes a, PrintAttributes b, CancellationSignal c, LayoutResultCallback cb, Bundle x) { if (c.isCanceled()) { cb.onLayoutCancelled(); return; } cb.onLayoutFinished(new PrintDocumentInfo.Builder(n).setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT).setPageCount(PrintDocumentInfo.PAGE_COUNT_UNKNOWN).build(), !b.equals(a)); }
            @Override public void onWrite(PageRange[] p, final ParcelFileDescriptor d, CancellationSignal c, final WriteResultCallback cb) {
                io.execute(new Runnable() { @Override public void run() { InputStream i = null; OutputStream o = null; try { i = new FileInputStream(f); o = new FileOutputStream(d.getFileDescriptor()); copy(i, o); cb.onWriteFinished(new PageRange[]{PageRange.ALL_PAGES}); } catch (IOException e) { cb.onWriteFailed("인쇄할 내용을 넘기지 못했습니다"); } finally { shut(i); shut(o); shut(d); } } });
            }
            @Override public void onFinish() { f.delete(); }
        }, paper(w, h));
    }
    private void share(File f, String n) throws IOException {
        n = n.replaceAll("[/\\\\\\x00-\\x1f]", "_"); File d = new File(new File(getCacheDir(), "share"), UUID.randomUUID().toString()); d.mkdirs(); File o = new File(d, n); if (!f.renameTo(o)) throw new IOException("공유할 사본을 만들지 못했습니다");
        Uri u = new Uri.Builder().scheme("content").authority("kr.pdfeditor.app.share").appendPath(d.getName()).appendPath(n).build();
        Intent i = new Intent(Intent.ACTION_SEND).setType("application/pdf").putExtra(Intent.EXTRA_STREAM, u).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION); i.setClipData(ClipData.newRawUri(n, u));
        startActivity(Intent.createChooser(i, null).putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, new ComponentName[]{getComponentName()}).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
    }

    // ── 읽어주기 ── WebView에는 음성 합성이 없어 휴대폰의 읽기 엔진을 쓴다. 다 읽거나 멈추면 끝났다고 알린다.
    TextToSpeech tts; boolean ttsOk; String sayId, sayNext;
    private void sayEnd() { String i = sayId; sayId = null; if (i != null) done(i, true); }
    private void speak(final String id, String t) {
        sayEnd(); if (tts != null && ttsOk) tts.stop(); if (t.isEmpty()) { sayNext = null; done(id, true); return; }
        sayId = id; sayNext = t; if (tts != null && ttsOk) { say(); return; } if (tts != null) return;
        tts = new TextToSpeech(this, new TextToSpeech.OnInitListener() { @Override public void onInit(final int st) { runOnUiThread(new Runnable() { @Override public void run() {
            if (tts == null) return; if (st != TextToSpeech.SUCCESS) { String i = sayId; sayId = null; tts.shutdown(); tts = null; if (i != null) bad(i, "휴대폰의 글자 읽기 엔진을 쓸 수 없습니다. 설정에서 ‘텍스트 음성 변환’을 확인하세요."); return; }
            ttsOk = true; tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override public void onStart(String u) { }
                @Override public void onDone(final String u) { last(u); }
                @SuppressWarnings("deprecation") @Override public void onError(String u) { last(u); }
                private void last(final String u) { runOnUiThread(new Runnable() { @Override public void run() { if (("end-" + sayId).equals(u)) sayEnd(); } }); }
            }); say(); } }); } });
    }
    private void say() {
        String t = sayNext; sayNext = null; if (t == null || sayId == null) return; boolean ko = false; for (int i = 0; i < t.length(); i++) ko |= t.charAt(i) >= 0xAC00 && t.charAt(i) <= 0xD7A3; tts.setLanguage(ko ? Locale.KOREAN : Locale.US);
        t = t.replaceAll("\\s+", " "); int max = Math.min(1000, TextToSpeech.getMaxSpeechInputLength() - 1); tts.stop();
        while (!t.isEmpty()) { int k = t.length(); if (k > max) { k = t.lastIndexOf(". ", max) + 1; if (k <= 0) k = t.lastIndexOf(' ', max); if (k <= 0) k = max; } String p = t.substring(0, k); t = t.substring(k).trim(); if (tts.speak(p, TextToSpeech.QUEUE_ADD, null, t.isEmpty() ? "end-" + sayId : "part") != TextToSpeech.SUCCESS) { sayEnd(); return; } }
    }

    // ── API 키: 안드로이드 키 저장소의 키로 암호화한 값만 저장한다 ──
    private SecretKey secret() throws Exception {
        KeyStore s = KeyStore.getInstance("AndroidKeyStore"); s.load(null); if (s.containsAlias("api")) return (SecretKey) s.getKey("api", null);
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore"); g.init(new KeyGenParameterSpec.Builder("api", KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT).setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build()); return g.generateKey();
    }
    private void keySet(String k) throws Exception {
        if (k.isEmpty()) { prefs.edit().remove("key").apply(); return; } Cipher c = Cipher.getInstance("AES/GCM/NoPadding"); c.init(Cipher.ENCRYPT_MODE, secret());
        prefs.edit().putString("key", Base64.encodeToString(c.getIV(), Base64.NO_WRAP) + "." + Base64.encodeToString(c.doFinal(k.getBytes("UTF-8")), Base64.NO_WRAP)).apply();
    }
    private String keyGet() {
        String v = prefs.getString("key", null); if (v == null) return null;
        try { String[] p = v.split("\\."); Cipher c = Cipher.getInstance("AES/GCM/NoPadding"); c.init(Cipher.DECRYPT_MODE, secret(), new GCMParameterSpec(128, Base64.decode(p[0], Base64.NO_WRAP))); return new String(c.doFinal(Base64.decode(p[1], Base64.NO_WRAP)), "UTF-8"); } catch (Exception e) { prefs.edit().remove("key").apply(); return null; }
    }

    // ── 기본 앱 ── 안드로이드도 앱이 스스로 기본이 되는 것은 막는다. 지금 무엇이 기본인지만 알 수 있다.
    private JSONObject defaultApp(boolean open) throws JSONException {
        ResolveInfo r = getPackageManager().resolveActivity(new Intent(Intent.ACTION_VIEW).addCategory(Intent.CATEGORY_DEFAULT).setDataAndType(Uri.parse("content://x/x.pdf"), "application/pdf"), PackageManager.MATCH_DEFAULT_ONLY);
        String p = r == null || r.activityInfo == null ? "" : r.activityInfo.packageName; boolean pick = p.isEmpty() || p.equals("android") || r.activityInfo.name.contains("Resolver"), us = p.equals(getPackageName());
        if (open && !pick) startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", p, null)));
        return new JSONObject().put("supported", true).put("isDefault", us).put("other", pick || us ? JSONObject.NULL : String.valueOf(r.loadLabel(getPackageManager())));
    }

    @SuppressWarnings("deprecation") @Override public void onBackPressed() { if (ready) js("__native.emit('back')"); else super.onBackPressed(); }
    @Override protected void onDestroy() { if (tts != null) { tts.shutdown(); tts = null; } io.shutdown(); if (web != null) { root.removeView(web); web.destroy(); web = null; } super.onDestroy(); }
}
