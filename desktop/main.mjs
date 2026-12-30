// 데스크톱 껍데기: 창, 파일, Windows 연결 프로그램, Claude 연결
import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, safeStorage, session, shell } from "electron";
import fs from "node:fs"; import path from "node:path"; import crypto from "node:crypto"; import { execFile, spawn } from "node:child_process"; import { pathToFileURL } from "node:url"; import { net } from "electron";
import { Ai, MODELS } from "./ai.mjs"; import { Updater } from "./update.mjs";
const win = process.platform === "win32", WEB = path.join(__dirname, "web"), ORIGIN = "app://pdf", REG = "PDFEditorKR", data = f => path.join(app.getPath("userData"), f);
app.setAppUserModelId("kr.pdfeditor.desktop"); app.setPath("userData", process.env.PDFEDITOR_USERDATA || path.join(app.getPath("appData"), "PDFEditorKR"));
protocol.registerSchemesAsPrivileged([{ scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
app.commandLine.appendSwitch("disable-component-update");
let w = null, ready = false, quitting = false; const pending = [];

// ── 설정 ──
const conf = (() => { let c = {}; const read = () => { try { c = JSON.parse(fs.readFileSync(data("config.json"), "utf8")); } catch { c = {}; } }; return { load: read, get: (k, d) => c[k] ?? d, set(k, v) { if (v === null) delete c[k]; else c[k] = v; const t = data("config.json.tmp"); fs.writeFileSync(t, JSON.stringify(c)); fs.renameSync(t, data("config.json")); } }; })();
const getKey = () => { const k = conf.get("key"); if (!k) return null; try { return safeStorage.decryptString(Buffer.from(k, "base64")); } catch { return null; } };

// ── 파일: 화면에는 경로 대신 토큰만 준다. 사용자가 고르거나 끌어 놓거나 더블클릭한 파일만 토큰이 생긴다. ──
const files = new Map(), stamp = new Map(), seen = new Map(), sign = p => { try { const s = fs.statSync(p); return [s.mtimeMs, s.ctimeMs, s.size, s.ino].join(); } catch { return ""; } };
// 열 때마다 새 토큰을 준다. 같은 경로라도 내용이 바뀌었으면 다른 문서이고, 저장할 때 충돌도 탭마다 따로 살핀다.
// same: 지금 디스크에 있는 내용과 똑같은 것을 읽어 간 토큰들. 화면은 이 탭이 열려 있을 때만 새로 열지 않는다.
const grant = p => { p = path.resolve(p); const now = sign(p), same = [...files].filter(([t, q]) => q === p && now && seen.get(t) === now).map(([t]) => t), t = crypto.randomUUID(); files.set(t, p); return { token: t, name: path.basename(p), dir: path.dirname(p), same }; };
const at = t => { const p = files.get(t); if (!p) throw new Error("열 수 없는 파일입니다"); return p; };
const why = (e, name) => new Error(({ ENOENT: "파일을 찾을 수 없습니다. 옮기거나 지웠을 수 있습니다", EACCES: "파일에 접근할 권한이 없습니다", EPERM: "파일이 읽기 전용이거나 다른 프로그램이 열고 있습니다", EBUSY: "다른 프로그램이 파일을 열고 있습니다. 닫고 다시 저장하세요", ENOSPC: "디스크 공간이 부족합니다" }[e.code] || e.message) + ": " + name);
const mtime = p => { try { return fs.statSync(p).mtimeMs; } catch { return 0; } };
const recents = () => conf.get("recent", []); const remember = p => { if (!/\.pdf$/i.test(p)) return; conf.set("recent", [{ p, t: Date.now() }, ...recents().filter(r => r.p !== p)].slice(0, 12)); app.addRecentDocument(p); };
async function writeSafe(p, buf) { // 옆에 다 쓴 뒤 바꿔치기한다. 저장 중 전원이 꺼져도 원본이 남는다.
  let real = p; try { real = fs.realpathSync(p); } catch { } const tmp = `${real}.${process.pid}.tmp`;
  try { const h = await fs.promises.open(tmp, "w"); try { await h.writeFile(buf); await h.sync(); } finally { await h.close(); } await fs.promises.rename(tmp, real); }
  catch (e) { await fs.promises.rm(tmp, { force: true }).catch(() => { }); if (!["EPERM", "EACCES", "EBUSY", "EXDEV"].includes(e.code)) throw e; await fs.promises.writeFile(real, buf); } // 폴더에 새 파일을 못 만들거나 바꿔치기가 막히면 직접 쓴다
}
const argFiles = (argv, cwd) => argv.slice(1).filter(a => !a.startsWith("-") && /\.(pdf|xps|epub|png|jpe?g|webp)$/i.test(a)).map(a => path.resolve(cwd, a)).filter(p => fs.existsSync(p));
function openPaths(ps) { if (!ps.length) return; if (!ready) { pending.push(...ps); return; } w.webContents.send("open", ps.map(grant)); }

// ── 화면과의 통신. 우리 화면에서 온 요청만 받는다. ──
const handle = (ch, f) => ipcMain.handle(ch, async (e, ...a) => { if (!e.senderFrame?.url.startsWith(ORIGIN + "/")) throw new Error("거부"); try { return { ok: await f(...a) }; } catch (x) { return { err: x.message || String(x) }; } });
const PDF = [{ name: "PDF", extensions: ["pdf"] }];
handle("ready", () => { ready = true; BOOT.healthy(); startUpdates(); const l = pending.splice(0).map(grant); return l; });
handle("open", async () => { const r = await dialog.showOpenDialog(w, { properties: ["openFile", "multiSelections"], filters: [{ name: "PDF와 문서", extensions: ["pdf", "xps", "oxps", "epub", "png", "jpg", "jpeg", "webp", "tif", "tiff", "bmp", "gif", "txt"] }, { name: "모든 파일", extensions: ["*"] }] }); return r.filePaths.map(grant); });
handle("read", async t => { const p = at(t); try { const m = mtime(p), s = sign(p), b = await fs.promises.readFile(p); stamp.set(t, m); seen.set(t, s); remember(p); return b; } catch (e) { if (e.code === "ENOENT") conf.set("recent", recents().filter(r => r.p !== p)); throw why(e, path.basename(p)); } });
handle("write", async (t, buf, force) => { const p = at(t); if (!/\.pdf$/i.test(p)) throw new Error("PDF로만 저장할 수 있습니다"); const old = stamp.get(t), now = mtime(p); if (!force && old && now && now !== old) return "changed"; try { await writeSafe(p, buf); } catch (e) { throw why(e, path.basename(p)); } stamp.set(t, mtime(p)); seen.set(t, sign(p)); remember(p); return "ok"; });
// PDF가 아닌 결과물(Word, Excel, 이미지 등). 저장 위치는 항상 사용자가 창에서 고르고 확장자는 바꾸지 못한다.
let lastDir = null; const BAD = /\.(exe|com|bat|cmd|ps1|vbs|js|jse|wsf|scr|pif|msi|lnk|hta|reg|dll|url|jar)$/i;
handle("export", async (name, buf) => {
  const n = path.basename(String(name)).replace(/[<>:"/\\|?*\x00-\x1f]/g, "_") || "파일", ext = path.extname(n); if (BAD.test(n)) throw new Error("이 형식으로는 저장하지 않습니다"); const r = await dialog.showSaveDialog(w, { defaultPath: path.join(lastDir || app.getPath("documents"), n), filters: ext ? [{ name: ext.slice(1).toUpperCase(), extensions: [ext.slice(1)] }] : [] });
  if (r.canceled || !r.filePath) return null; let p = r.filePath; if (ext && path.extname(p).toLowerCase() !== ext.toLowerCase()) p += ext; lastDir = path.dirname(p); try { await writeSafe(p, buf); } catch (e) { throw why(e, path.basename(p)); } return path.basename(p);
});
handle("saveas", async (name, from) => { const dir = from && files.get(from) ? path.dirname(files.get(from)) : app.getPath("documents"), r = await dialog.showSaveDialog(w, { defaultPath: path.join(dir, path.basename(String(name))), filters: PDF }); if (r.canceled || !r.filePath) return null; let p = r.filePath; if (!/\.pdf$/i.test(p)) p += ".pdf"; const g = grant(p); stamp.delete(g.token); return g; });
handle("drop", p => { if (typeof p !== "string" || !path.isAbsolute(p) || !fs.existsSync(p)) return null; return grant(p); });
handle("recents", () => recents().filter(r => fs.existsSync(r.p)).map(r => ({ ...grant(r.p), dir: path.dirname(r.p), t: r.t })));
handle("reveal", t => { shell.showItemInFolder(at(t)); });
handle("title", t => { w.setTitle(t ? `${String(t).slice(0, 200)} - PDF 편집기` : "PDF 편집기"); });
// 인쇄: Windows 인쇄 창은 넘긴 용지를 버리고 늘 프린터 기본 용지로 열린다(Chromium printing_context_system_dialog_win.cc).
// 그래서 프린터와 용지를 우리 창에서 고르고 바로 보낸다. id는 Windows 용지 번호(DMPAPER_*), 크기는 mm다. dialog면 예전처럼 Windows 창을 연다.
handle("printers", async () => (await w.webContents.getPrintersAsync()).map(p => ({ name: p.name, label: p.displayName || p.name })));
handle("print", o => {
  const mm = v => { if (!(v >= 30 && v <= 2000)) throw new Error("용지 크기가 잘못되었습니다"); return Math.round(v * 1000); }, a = mm(o?.w), b = mm(o?.h), W = o.mw ? mm(o.mw) : Math.min(a, b), H = o.mh ? mm(o.mh) : Math.max(a, b), id = Number.isInteger(o.id) && o.id > 0 && o.id < 65536 ? o.id : 0;
  const set = { silent: !o.dialog, printBackground: true, margins: { marginType: "none" }, landscape: a > b, mediaSize: { name: "CUSTOM", custom_display_name: "Custom", width_microns: W, height_microns: H, imageable_area_left_microns: 0, imageable_area_bottom_microns: 0, imageable_area_right_microns: W, imageable_area_top_microns: H, ...(win && id ? { vendor_id: String(id) } : {}) } };
  if (!o.dialog) Object.assign(set, { deviceName: String(o.printer || ""), copies: Math.min(999, Math.max(1, o.copies | 0)), collate: true, color: o.color !== false }, ["simplex", "longEdge", "shortEdge"].includes(o.duplex) ? { duplexMode: o.duplex } : {});
  return new Promise(ok => w.webContents.print(set, (done, why) => ok({ ok: done, cancel: !done && /cancel/i.test(why || ""), why: why || "" })));
});
// Windows에서는 PrintHelper.exe가 드라이버와 직접 통신한다. 위 print 경로는 드라이버가 용지를 거절해도 모른 채 A4로 나가서, 도우미를 못 쓸 때만 쓴다.
const HELPER = !app.isPackaged && process.env.PDFED_HELPER ? process.env.PDFED_HELPER : win ? [__dirname, process.resourcesPath].map(d => path.join(d, "PrintHelper.exe")).find(f => !f.includes(".asar" + path.sep) && fs.existsSync(f)) || path.join(process.resourcesPath, "PrintHelper.exe") : null, prnLog = [], jobs = new Map();
const line = v => String(v ?? "").replace(/[\t\r\n]/g, " "), int = (v, a, b) => { v = Math.round(+v); if (!(v >= a && v <= b)) throw new Error("인쇄 값이 잘못되었습니다"); return v; };
const helper = async (rows, timeout) => {
  if (!HELPER) return null; const dir = await fs.promises.mkdtemp(path.join(app.getPath("temp"), "pdfprint-")), f = path.join(dir, "job.txt");
  try {
    await fs.promises.writeFile(f, rows.map(r => r.map(line).join("\t")).join("\n") + "\n");
    const out = await new Promise(ok => execFile(HELPER, [f], { windowsHide: true, timeout, maxBuffer: 4 << 20 }, (e, o) => ok(o || (e ? `ok\t0\nwhy\t${e.killed ? "timeout" : "spawn"}\nerr\t${e.code ?? ""}\n` : "")))), r = { papers: [] };
    for (const l of out.split(/\r?\n/)) { const c = l.split("\t"); if (c[0] === "paper") r.papers.push({ id: +c[1], w: c[2] / 10, h: c[3] / 10, name: c.slice(4).join(" ") }); else if (c[0] === "got" || c[0] === "now") r[c[0]] = [c[1] / 10, c[2] / 10]; else if (c[0]) r[c[0]] = c[1]; }
    r.ok = r.ok === "1"; prnLog.push([new Date().toISOString(), ...rows.filter(x => !["page", "doc", "dm", "dmout", "hwnd"].includes(x[0])).map(x => x.join("=")), "→", ...Object.entries(r).filter(([k]) => k !== "papers").map(x => x.join("=")), r.papers.length ? "papers=" + r.papers.map(q => `${q.id}:${q.name}:${q.w}x${q.h}`).join(",").slice(0, 1500) : ""].join(" ")); prnLog.splice(0, prnLog.length - 30); return r;
  } finally { await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => { }); }
};
// 사용자가 드라이버 창에서 한 번 맞춘 설정을 프린터와 용지마다 기억한다
const dmFile = o => path.join(data("printers"), crypto.createHash("sha256").update(`${o.printer}|${Math.round(Math.min(o.w, o.h))}x${Math.round(Math.max(o.w, o.h))}`).digest("hex").slice(0, 24) + ".dm");
const rowsOf = o => { const a = int(o.w * 10, 300, 20000), b = int(o.h * 10, 300, 20000), dm = dmFile(o); return [["printer", o.printer], ["w", Math.min(a, b)], ["h", Math.max(a, b)], ["id", int(o.id || 0, 0, 65535)], ["form", o.form || ""], ["land", a > b ? 1 : 0], ["copies", int(o.copies || 1, 1, 999)], ["duplex", ["", "simplex", "longEdge", "shortEdge"].indexOf(o.duplex || "")], ["gray", o.gray ? 1 : 0], ...(fs.existsSync(dm) ? [["dm", dm]] : [])]; };
handle("papers", async name => { const r = await helper([["act", "caps"], ["printer", name || ""]], 20000); return r && { ok: r.ok, name: r.name || "", papers: r.papers, now: r.now, native: r.ok }; });
handle("printerSaved", o => fs.existsSync(dmFile(o)));
handle("printerForget", o => { fs.rmSync(dmFile(o), { force: true }); });
handle("printerSetup", async o => { const f = dmFile(o), t = f + ".tmp"; fs.mkdirSync(path.dirname(f), { recursive: true }); const b = w.getNativeWindowHandle(); try { const r = await helper([["act", "setup"], ...rowsOf(o), ["dmout", t], ["hwnd", win ? (b.length >= 8 ? b.readBigUInt64LE() : b.readUInt32LE()) : 0]], 30 * 60000); if (r.ok) fs.renameSync(t, f); return { ok: r.ok, why: r.why || "", got: r.got }; } finally { fs.rmSync(t, { force: true }); w.setEnabled?.(true); w.focus(); } });
// 쪽 그림은 한 장씩 받아 임시 폴더에 두고, 보낸 뒤 바로 지운다
handle("jobOpen", async () => { const id = crypto.randomUUID(); jobs.set(id, { dir: await fs.promises.mkdtemp(path.join(app.getPath("temp"), "pdfprint-")), files: [] }); return id; });
handle("jobPage", async (id, buf) => { const j = jobs.get(id), f = path.join(j.dir, j.files.length + ".jpg"); await fs.promises.writeFile(f, Buffer.from(buf)); return j.files.push(f) - 1; });
handle("jobPrint", async (id, o) => { const j = jobs.get(id), r = await helper([["act", "print"], ...rowsOf(o), ["doc", o.doc || "PDF"], ["force", o.force ? 1 : 0], ...o.pages.map(i => { if (!j.files[i]) throw new Error("인쇄할 쪽이 없습니다"); return ["page", j.files[i]]; })], 60 * 60000); return { ok: r.ok, why: r.why || "", err: r.err || "", got: r.got }; });
handle("jobClose", async id => { const j = jobs.get(id); jobs.delete(id); if (j) await fs.promises.rm(j.dir, { recursive: true, force: true }).catch(() => { }); });
handle("printLog", () => [`PDF 편집기 ${BOOT.version} / ${process.platform} ${process.getSystemVersion()}`, ...prnLog].join("\n"));
handle("quit", () => { quitting = true; w.close(); });

// ── 자동 업데이트 ──
const BOOT = globalThis.PDFED, up = new Updater({ boot: BOOT, base: (!app.isPackaged && process.env.PDFED_UPDATE_BASE) || "https://raw.githubusercontent.com/chltmdduq00-sudo/pdf-editor/updates", fetch: (u, o) => net.fetch(u, o), emit: r => w?.webContents.send("update", r) }); let again = false, started = false;
const startUpdates = () => { if (started) return; started = true; const go = () => { if (conf.get("update", true)) up.check(); }; setTimeout(go, !app.isPackaged && +process.env.PDFED_UPDATE_WAIT || 15000); setInterval(go, 6 * 3600e3); };
handle("update:status", () => { const s = BOOT.read(), seen = conf.get("seen", null), out = { version: BOOT.version, auto: conf.get("update", true), last: up.last, staged: s.active && s.active !== BOOT.version && BOOT.version !== s.rolled?.from ? s.active : s.setup && s.setup.tries < 2 && s.setup.version !== BOOT.version ? s.setup.version : null, canBack: s.active === BOOT.version, rolled: s.rolled || null, fresh: seen && seen !== BOOT.version ? BOOT.notes || " " : "" }; if (seen !== BOOT.version) conf.set("seen", BOOT.version); if (s.rolled) { delete s.rolled; BOOT.save(s); } return out; });
handle("update:check", () => up.check()); handle("update:auto", v => { conf.set("update", !!v); });
handle("update:restart", () => { again = true; quitting = true; w.close(); });
handle("update:back", () => { if (!BOOT.back()) throw new Error("되돌릴 이전 버전이 없습니다"); });
app.on("will-quit", () => { if (up.runSetup(again)) return; if (again) app.relaunch(); });
// 새 Windows 11은 UserChoiceLatest에, 그 전은 UserChoice에 사용자가 고른 앱을 적는다
const isOurs = out => { const ids = {}; let k = ""; for (const l of out.split(/\r?\n/)) { if (/^HKEY_/.test(l)) k = /\\UserChoiceLatest(\\|$)/i.test(l) ? "new" : /\\UserChoice$/i.test(l) ? "old" : ""; else { const m = l.match(/ProgId\s+REG_SZ\s+(\S.*?)\s*$/i); if (m && k) ids[k] = m[1]; } } return [REG + ".pdf", "Applications\\PDFEditor.exe"].some(x => x.toLowerCase() === (ids.new || ids.old || "").toLowerCase()); };
handle("defaultApp", async act => {
  if (!win) return { supported: false };
  if (act === "open") { const v11 = +(process.getSystemVersion?.() || "").split(".")[2] >= 22000; await shell.openExternal("ms-settings:defaultapps" + (v11 ? "?registeredAppUser=" + REG : "")); return { v11 }; }
  const out = await new Promise(r => execFile("reg.exe", ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\.pdf", "/s", "/v", "ProgId"], { windowsHide: true }, (e, o) => r(String(o || ""))));
  return { supported: true, isDefault: isOurs(out) };
});

// ── Claude ──
const calls = new Map(); let ai;
const askUi = (name, input, edit, signal) => new Promise((ok, no) => { const id = crypto.randomUUID(), stop = () => { calls.delete(id); w?.webContents.send("ai:cancel", id); no(new Error("사용자가 중단했습니다")); }; if (signal?.aborted) return no(new Error("사용자가 중단했습니다")); signal?.addEventListener("abort", stop, { once: true }); calls.set(id, { ok, no, end: () => signal?.removeEventListener("abort", stop) }); w.webContents.send("ai:tool", { id, name, input, edit }); });
handle("ai:result", (id, r) => { const c = calls.get(id); if (!c) return; calls.delete(id); c.end(); r.err ? c.no(new Error(r.err)) : c.ok(r.content); });
handle("ai:send", o => { if (typeof o?.text !== "string" || o.text.length > 4e6) throw new Error("보낼 내용이 너무 깁니다"); ai.send({ text: o.text, mode: conf.get("mode", "cli"), model: conf.get("model", "claude-opus-5-6") }); });
handle("ai:stop", () => ai.stop()); handle("ai:reset", () => ai.reset());
handle("ai:status", async () => ({ mode: conf.get("mode", null), model: conf.get("model", "claude-opus-5-6"), models: Object.entries(MODELS).map(([id, m]) => [id, m.name, m.in, m.out]), hasKey: !!getKey(), ambient: ai.ambient(), cli: await ai.cliStatus(), win }));
handle("ai:config", async o => {
  if (o.key) { const k = String(o.key).trim(), r = await ai.testKey(k); if (!r.ok) throw new Error(r.text); if (!safeStorage.isEncryptionAvailable()) throw new Error("이 PC에서 키를 암호화해 보관할 수 없어 저장하지 않았습니다"); conf.set("key", safeStorage.encryptString(k).toString("base64")); }
  if (o.forget) conf.set("key", null); if (["api", "cli"].includes(o.mode)) conf.set("mode", o.mode); if (MODELS[o.model]) conf.set("model", o.model);
});
handle("ai:login", async () => { const cli = await ai.findCli(); if (!cli) throw new Error("Claude Code를 먼저 설치하세요"); if (!win) throw new Error("터미널에서 claude auth login 을 실행하세요"); spawn(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", `"start "Claude 로그인" cmd /k ""${cli}" auth login""`], { windowsVerbatimArguments: true, windowsHide: true, detached: true, stdio: "ignore" }).unref(); });
handle("ai:link", k => shell.openExternal({ install: "https://code.claude.com/docs/en/setup", key: "https://platform.claude.com/settings/keys" }[k] || "https://claude.ai"));

// ── 창 ──
function create() {
  const b = conf.get("bounds", { width: 1360, height: 880 });
  w = new BrowserWindow({ ...b, minWidth: 720, minHeight: 480, show: false, backgroundColor: "#0e0e0e", title: "PDF 편집기", icon: path.join(__dirname, "icon.png"), titleBarStyle: "hidden", titleBarOverlay: { color: "#0e0e0e", symbolColor: "#ffffff", height: 40 }, webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false } });
  if (conf.get("max", false)) w.maximize(); w.once("ready-to-show", () => w.show()); setTimeout(() => { if (w && !w.isDestroyed() && !w.isVisible()) w.show(); }, 6000); // 그래픽 드라이버 문제로 첫 그림이 늦어도 창은 띄운다
  w.loadURL(ORIGIN + "/index.html"); const wc = w.webContents;
  wc.setWindowOpenHandler(({ url }) => { if (/^(https?|mailto|tel):/i.test(url)) shell.openExternal(url); return { action: "deny" }; }); wc.on("will-navigate", e => e.preventDefault()); wc.on("will-attach-webview", e => e.preventDefault());
  w.on("close", e => { conf.set("max", w.isMaximized()); if (!w.isMaximized() && !w.isMinimized()) conf.set("bounds", w.getBounds()); if (quitting || !ready) return; e.preventDefault(); wc.send("closing"); });
  w.on("unresponsive", async () => { const r = await dialog.showMessageBox(w, { type: "warning", message: "프로그램이 응답하지 않습니다", detail: "큰 문서를 처리하는 중일 수 있습니다. 끝내면 자동 복구본에서 이어갈 수 있습니다.", buttons: ["기다리기", "끝내기"], defaultId: 0, cancelId: 0 }); if (r.response === 1) { quitting = true; w.destroy(); } });
  wc.on("render-process-gone", async (_, d) => { if (quitting || d.reason === "clean-exit") return; ready = false; ai.reset(); await dialog.showMessageBox(w, { type: "error", message: "화면이 멈춰 다시 시작합니다", detail: "저장하지 않은 내용은 자동 복구본에서 되살릴 수 있습니다." }); wc.reload(); });
  w.on("closed", () => { w = null; ai.close(); app.quit(); });
}
const CSP = "default-src 'none'; script-src 'self' blob: 'wasm-unsafe-eval'; worker-src blob:; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' blob: data:; media-src blob:; connect-src 'self' blob: data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
if (!app.requestSingleInstanceLock()) app.quit(); else {
  app.on("second-instance", (_, argv, cwd) => { if (!w) return; if (w.isMinimized()) w.restore(); w.focus(); openPaths(argFiles(argv, cwd)); });
  app.on("open-file", (e, p) => { e.preventDefault(); openPaths([p]); });
  app.whenReady().then(() => {
    conf.load(); Menu.setApplicationMenu(null); pending.push(...argFiles(process.argv, process.cwd()));
    protocol.handle("app", async q => { const u = new URL(q.url), f = path.normalize(path.join(WEB, decodeURIComponent(u.pathname))); if (u.host !== "pdf" || !f.startsWith(WEB + path.sep)) return new Response("", { status: 404 }); const r = await net.fetch(pathToFileURL(f).toString()).catch(() => null); if (!r) return new Response("", { status: 404 }); const h = new Headers({ "content-type": { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8" }[path.extname(f)] || "text/plain", "x-content-type-options": "nosniff", "content-security-policy": CSP }); return new Response(r.body, { headers: h }); });
    const ok = new Set(["clipboard-sanitized-write", "local-fonts", "fullscreen"]), s = session.defaultSession; s.setSpellCheckerEnabled(false); s.setPermissionRequestHandler((_, p, cb) => cb(ok.has(p))); s.setPermissionCheckHandler((_, p) => ok.has(p));
    ai = new Ai({ dir: app.getPath("userData"), emit: e => w?.webContents.send("ai:event", e), tool: askUi, getKey }); create();
  });
}
