// 안드로이드 앱 전용: 네이티브 기능(NativeBridge)을 window.desktop과 같은 모양으로 맞춘다. 화면 코드는 그대로 쓴다.
import Anthropic from "@anthropic-ai/sdk";
import { AiCore, MODELS } from "../desktop/ai-core.mjs";
const N = window.NativeBridge, wait = new Map(), ev = {}; let seq = 0;
window.__native = { done(id, ok, v) { const q = wait.get(id); wait.delete(id); q && (ok ? q[0](v) : q[1](new Error(v))); }, emit(k, v) { ev[k]?.(v); } };
const call = (m, ...a) => new Promise((ok, no) => { const id = "c" + ++seq; wait.set(id, [ok, no]); N.call(id, m, JSON.stringify(a)); }), on = k => f => { ev[k] = f; };
// 파일 내용은 base64 조각으로 앱 안 임시 파일에 먼저 쓴다
const STEP = 3 * 262144; async function put(buf) {
  const u = buf instanceof Uint8Array ? buf : new Uint8Array(buf instanceof ArrayBuffer ? buf : await new Blob([buf]).arrayBuffer()), t = N.begin(); if (!t) throw new Error("저장 공간이 부족합니다");
  for (let i = 0; i < u.length; i += STEP) { const c = u.subarray(i, i + STEP); let s = ""; for (let k = 0; k < c.length; k += 32768) s += String.fromCharCode(...c.subarray(k, k + 32768)); const e = N.put(t, btoa(s)); if (e) throw new Error(e); if (i % (STEP * 8) === 0) await new Promise(r => setTimeout(r)); } return t;
}
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem("app." + k)) ?? d; } catch { return d; } }, set(k, v) { localStorage.setItem("app." + k, JSON.stringify(v)); } };

// ── Claude ── 키는 안드로이드 키 저장소로 암호화해 보관하고, 요청은 api.anthropic.com으로만 나간다
let key = null; const calls = new Map(); let n = 0;
class Ai extends AiCore { client(k) { return new Anthropic({ apiKey: k || "없음", dangerouslyAllowBrowser: true, ...(window.__aiBase ? { baseURL: window.__aiBase } : {}) }); } }
const ask = (name, input, edit, signal) => new Promise((ok, no) => {
  const id = "t" + ++n, stop = () => { calls.delete(id); ev.aiCancel?.(id); no(new Error("사용자가 중단했습니다")); }; if (signal?.aborted) return no(new Error("사용자가 중단했습니다"));
  signal?.addEventListener("abort", stop, { once: true }); calls.set(id, { ok, no, end: () => signal?.removeEventListener("abort", stop) }); ev.aiTool({ id, name, input, edit });
});
const ai = new Ai({ emit: e => ev.aiEvent?.(e), tool: ask, getKey: () => key }), model = () => { const m = store.get("model", ""); return MODELS[m] ? m : "claude-opus-5-6"; };
const LINK = { key: "https://platform.claude.com/settings/keys" };

window.desktop = {
  mobile: true, onOpen: on("open"), onBack: on("back"), onClosing() { }, onAiEvent: on("aiEvent"), onAiTool: on("aiTool"), onAiCancel: on("aiCancel"),
  async ready() { key = await call("keyGet"); return call("ready"); }, open: () => call("open"), recents: () => call("recents"), title: async () => { }, quit: () => call("quit"), background: () => call("background"), defaultApp: a => call("defaultApp", a || ""),
  async read(t) { const r = await fetch("/file/" + t); if (!r.ok) throw new Error("파일을 읽을 수 없습니다. 옮기거나 지웠을 수 있습니다"); return r.arrayBuffer(); },
  async write(t, buf, force) { return call("commit", t, await put(buf), !!force); }, saveAs: name => call("create", String(name)),
  async exportFile(name, buf) { const g = await call("create", name); if (!g) return null; await call("commit", g.token, await put(buf), true); return g.name; },
  async printPdf(name, buf, [w, h] = [595.28, 841.89]) { return call("print", await put(buf), name, Math.round(w * 1000 / 72), Math.round(h * 1000 / 72)); }, async share(name, buf) { return call("share", await put(buf), name); },
  speak: t => call("speak", t),
  async aiSend({ text }) { ai.send({ text, mode: "api", model: model() }); }, async aiStop() { ai.stop(); }, async aiReset() { ai.reset(); }, async aiLogin() { }, aiLink: k => call("link", LINK[k] || LINK.key),
  async aiStatus() { return { mode: "api", model: model(), models: Object.entries(MODELS).map(([id, m]) => [id, m.name, m.in, m.out]), hasKey: !!key, ambient: false, cli: { installed: false }, mobile: true }; },
  async aiConfig(o) { if (o.key) { const k = o.key.trim(), r = await ai.testKey(k); if (!r.ok) throw new Error(r.text); await call("keySet", k); key = k; } if (o.forget) { await call("keySet", ""); key = null; ai.reset(); } if (MODELS[o.model]) store.set("model", o.model); },
  async aiResult(id, r) { const c = calls.get(id); if (!c) return; calls.delete(id); c.end(); r.err ? c.no(new Error(r.err)) : c.ok(r.content); },
};
