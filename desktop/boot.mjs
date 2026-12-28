// 시작점. 받아 둔 새 버전이 있으면 검사하고 그것을 켠다. 두 번 연속 켜지지 않으면 이전 버전으로 되돌린다.
import { app } from "electron"; import fs from "node:fs"; import path from "node:path"; import { createRequire } from "node:module";
import { openPack, newer, SHELL } from "./verify.mjs"; import PUB from "./update-public.pem";
app.setPath("userData", process.env.PDFEDITOR_USERDATA || path.join(app.getPath("appData"), "PDFEditorKR"));
if (!app.requestSingleInstanceLock()) app.quit(); else {
  const dir = path.join(app.getPath("userData"), "updates"), file = path.join(dir, "state.json"), at = v => path.join(dir, "v" + v), builtin = app.getVersion();
  const read = () => { try { const s = JSON.parse(fs.readFileSync(file, "utf8")); return { ...s, bad: Array.isArray(s.bad) ? s.bad : [] }; } catch { return { bad: [] }; } };
  const save = s => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file + ".tmp", JSON.stringify(s)); fs.renameSync(file + ".tmp", file); };
  const drop = (s, why) => { s.rolled = { from: s.active, why }; s.bad = [...new Set([...s.bad, s.active])].slice(-50); s.active = s.prev || null; s.prev = null; s.tries = 0; };
  let run = null, man = null;
  try {
    const s = read(), old = JSON.stringify(s);
    if (s.active && !newer(s.active, builtin)) { s.active = s.prev = null; s.tries = 0; }
    for (let i = 0; i < 2 && s.active; i++) {
      if ((s.tries || 0) >= 2) { drop(s, "켜지지 않음"); continue; }
      try { man = openPack(at(s.active), PUB); if (man.version !== s.active || man.shell > SHELL) throw new Error("맞지 않는 버전"); run = s.active; break; } catch (e) { man = null; drop(s, e.message); }
    }
    if (run) s.tries = (s.tries || 0) + 1; if (JSON.stringify(s) !== old) save(s);
  } catch { run = null; man = null; } // 상태 파일을 못 써도 설치된 버전은 켠다
  globalThis.PDFED = {
    version: run || builtin, builtin, shell: SHELL, dir, at, read, save, pub: PUB, notes: man?.notes || "", base: run ? at(run) : __dirname,
    healthy() { const s = read(); if (run && s.active === run && s.tries) { s.tries = 0; save(s); } if (s.setup && !newer(s.setup.version, run || builtin)) { try { fs.rmSync(path.join(dir, "PDFEditor-Setup.exe"), { force: true }); delete s.setup; save(s); } catch { } } try { for (const d of fs.readdirSync(dir)) if (/^v[\d.]+(\.tmp.*)?$/.test(d) && ![s.active, s.prev, run].some(v => v && d === "v" + v)) fs.rmSync(path.join(dir, d), { recursive: true, force: true }); } catch { } },
    back() { const s = read(); if (!s.active) return false; drop(s, "직접 되돌림"); save(s); return true; }
  };
  try { createRequire(path.join(globalThis.PDFED.base, "main.cjs"))("./main.cjs"); }
  catch (e) { if (!run) throw e; const s = read(); if (s.active === run) { drop(s, String(e.message).slice(0, 200)); save(s); } app.relaunch(); app.exit(0); }
}
