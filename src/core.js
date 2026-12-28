// 공통: 엔진 통신, 자산 로딩, UI 도우미, 저장소
export const $ = s => document.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const h = (tag, a = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const k in a) { const v = a[k]; if (v === undefined || v === null || v === false) continue; if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else if (k === "style") Object.assign(e.style, v); else if (k in e && !["list", "type", "form", "width", "height"].includes(k)) e[k] = v; else e.setAttribute(k, v === true ? "" : v); }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) e.append(c); return e;
};
export const ic = name => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"), u = document.createElementNS("http://www.w3.org/2000/svg", "use"); s.setAttribute("class", "i"); s.setAttribute("aria-hidden", "true"); u.setAttribute("href", "#i-" + name); s.append(u); return s; };
export const svg = (tag, a = {}) => { const e = document.createElementNS("http://www.w3.org/2000/svg", tag); for (const k in a) e.setAttribute(k, a[k]); return e; };
export const hex2 = c => [1, 3, 5].map(i => parseInt(c.substr(i, 2), 16) / 255), rgb2 = c => "#" + (c?.length === 1 ? [c[0], c[0], c[0]] : c?.length === 4 ? [0, 1, 2].map(i => (1 - c[i]) * (1 - c[3])) : c?.length === 3 ? c : [0, 0, 0]).map(v => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0")).join("");
export const css = c => c && c.length ? rgb2(c) : "none";
export const kb = n => n > 1048576 ? (n / 1048576).toFixed(1) + "MB" : Math.max(1, Math.round(n / 1024)) + "KB";
export const today = () => { const t = new Date(); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`; };
export const store = { get(k, d) { try { return JSON.parse(localStorage.getItem("pe." + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem("pe." + k, JSON.stringify(v)); } catch { } } };

// ── IndexedDB: 자동 복구본과 최근 파일 핸들 ──
let dbp; const db = () => dbp ||= new Promise((ok, no) => { const r = indexedDB.open("pdf-editor", 1); r.onupgradeneeded = () => { r.result.createObjectStore("recover"); r.result.createObjectStore("recent"); }; r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
export const idb = async (st, mode, fn) => { try { const d = await db(); return await new Promise((ok, no) => { const t = d.transaction(st, mode), q = fn(t.objectStore(st)); t.oncomplete = () => ok(q?.result); t.onerror = t.onabort = () => no(t.error); }); } catch { return undefined; } };

// ── 자산: HTML에 내장된 gzip+base64, 없으면 assets/ 에서 내려받기 ──
const cache = new Map();
export function asset(name, onp) {
  if (!cache.has(name)) cache.set(name, (async () => {
    let t; const el = document.getElementById("a-" + name);
    if (el) { t = el.textContent; el.remove(); } else { const r = await fetch(`assets/${name}.txt`); if (!r.ok) throw new Error("자산을 불러오지 못했습니다: " + name); const rd = r.body.getReader(), dec = new TextDecoder(); t = ""; let got = 0; for (; ;) { const { done, value } = await rd.read(); if (done) break; got += value.length; t += dec.decode(value, { stream: true }); onp?.(got); } }
    const b = Uint8Array.from(atob(t.trim()), c => c.charCodeAt(0)); return new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
  })().catch(e => { cache.delete(name); throw e; }));
  return cache.get(name);
}
export class Remote {
  constructor(code, type) { this.w = new Worker(URL.createObjectURL(new Blob([code], { type: "text/javascript" })), { type }); this.n = 0; this.p = new Map(); this.w.onmessage = ({ data: { i, r, e } }) => { const q = this.p.get(i); this.p.delete(i); e ? q[1](new Error(e)) : q[0](r); }; this.w.onerror = e => { for (const q of this.p.values()) q[1](new Error("작업 프로세스 오류: " + (e.message || "알 수 없음"))); this.p.clear(); }; }
  call(m, a = {}) { return new Promise((ok, no) => { const i = ++this.n; this.p.set(i, [ok, no]); this.w.postMessage({ i, m, a }); }); }
}
let engine; export const rpc = (m, a) => engine.call(m, a);
export async function boot(onp) {
  const got = {}, parts = ["engine-js", "wasm", "sans", "sansb", "serif"], total = 10.3e6, r = await Promise.all(parts.map(n => asset(n, g => { got[n] = g; onp(Math.min(.97, Object.values(got).reduce((a, b) => a + b, 0) / total)); })));
  engine = new Remote(r[0], "classic"); await engine.call("init", { wasm: r[1], fonts: { sans: r[2], sansb: r[3], serif: r[4] } });
  for (const [f, b, w] of [["PESans", r[2], "400"], ["PESans", r[3], "700"], ["PESerif", r[4], "400"]]) document.fonts.add(new FontFace(f, b, { weight: w })); // 편집 중 글자가 결과와 같은 글꼴로 보이도록
}

// ── 알림·대화상자 ──
export function toast(msg, o = {}) {
  const t = h("div", { className: "toast" + (o.error ? " e" : ""), role: o.error ? "alert" : "status" }, h("span", {}, msg)); if (o.action) t.append(h("button", { onclick: () => { t.remove(); o.action[1](); } }, o.action[0]));
  let bar; if (o.progress) t.append(h("i", {}, bar = h("i"))); $("#toasts").append(t); const close = () => t.remove(); if (!o.progress) setTimeout(close, o.error ? 7000 : o.action ? 9000 : 3200);
  return { close, set(f, m) { if (bar) bar.style.width = f * 100 + "%"; if (m) t.firstChild.textContent = m; } };
}
export const fail = e => { if (e?.name === "AbortError" || e?.cancel) return; console.error(e); toast(e?.message || String(e), { error: true }); };
export const guard = fn => async (...a) => { try { return await fn(...a); } catch (e) { fail(e); } };
export async function busy(label, fn) { const t = toast(label, { progress: true }); try { return await fn((f, m) => t.set(f, m)); } finally { t.close(); } }
export function dlg({ title, note, fields = [], ok = "확인", cancel = "취소", wide, body, check, extra, side, live }) {
  return new Promise(res => {
    const get = {}, rows = {}, vals = () => Object.fromEntries(Object.entries(get).map(([k, f]) => [k, f()])), err = h("p", { className: "err", role: "alert", hidden: true }), bd = h("div", { className: "bd" });
    if (note) bd.append(h("p", { className: "note" }, note));
    const sync = () => { const v = vals(); for (const f of fields) if (f.show && rows[f.id]) rows[f.id].hidden = !f.show(v); live?.(v); };
    fields.forEach((f, k) => {
      if (f.type === "html") { bd.append(rows[f.id || k] = f.el); return; } let e; const id = "f-" + f.id;
      if (f.type === "select") { e = h("select", { id }, f.options.map(o => { const [v, t] = Array.isArray(o) ? o : [o, o]; return h("option", { value: v }, t); })); e.value = f.value ?? (Array.isArray(f.options[0]) ? f.options[0][0] : f.options[0]); get[f.id] = () => e.value; }
      else if (f.type === "check") { e = h("input", { type: "checkbox", id, checked: !!f.value }); get[f.id] = () => e.checked; }
      else if (f.type === "textarea") { e = h("textarea", { id, rows: f.rows || 3, value: f.value || "" }); get[f.id] = () => e.value; }
      else if (f.type === "file") { e = h("input", { type: "file", id, accept: f.accept || "", multiple: f.multiple }); get[f.id] = () => f.multiple ? [...e.files] : e.files[0]; }
      else { e = h("input", { type: f.type || "text", id, placeholder: f.hint || "", min: f.min, max: f.max, step: f.step, autocomplete: "off", value: f.value ?? "" }); get[f.id] = () => f.type === "number" || f.type === "range" ? +e.value : e.value; }
      const out = f.type === "range" ? h("b", {}, " " + e.value + (f.unit || "")) : null; if (out) e.addEventListener("input", () => out.textContent = " " + e.value + (f.unit || ""));
      e.addEventListener("input", sync); bd.append(rows[f.id] = f.type === "check" ? h("label", { className: "ck" }, e, h("span", {}, f.label)) : h("label", { className: "fl" }, h("span", {}, f.label, out), e));
    });
    if (body) bd.append(body); bd.append(err);
    const d = h("dialog", { className: side ? "sided" : wide ? "wide" : "" }), done = v => { d.close(); d.remove(); res(v); };
    const form = h("form", { method: "dialog", onsubmit: async ev => { ev.preventDefault(); const v = vals(); try { const m = check && await check(v); if (m) throw new Error(m); done(v); } catch (e) { err.textContent = e.message; err.hidden = false; err.scrollIntoView({ block: "nearest" }); } } }, h("h2", {}, title), side ? h("div", { className: "cols" }, bd, side) : bd, h("div", { className: "ft" }, extra?.(done, vals), cancel && h("button", { type: "button", className: "btn", onclick: () => done(null) }, cancel), ok && h("button", { className: "btn p" }, ok)));
    d.append(form); d.addEventListener("cancel", ev => { ev.preventDefault(); done(null); }); document.body.append(d); sync(); d.showModal(); (d.querySelector(".bd input:not([type=checkbox]),.bd textarea,.bd select") || d.querySelector(".btn.p"))?.focus();
  });
}
export const confirm_ = (title, note, ok = "계속") => dlg({ title, note, ok }).then(v => !!v);
export function parsePages(s, total) {
  s = String(s).trim(); if (!s || s === "전체") return [...Array(total).keys()]; const out = [];
  for (const p of s.split(",")) { const m = p.trim().match(/^(\d+)?\s*(-|~)?\s*(\d+)?$/); if (!m || (!m[1] && !m[3])) throw new Error(`페이지 범위를 읽을 수 없습니다: “${p.trim()}”. 예: 1-3, 5`); const a = m[1] ? +m[1] : 1, b = m[2] ? (m[3] ? +m[3] : total) : a; if (a < 1 || b > total || a > b) throw new Error(`페이지 범위가 문서(1–${total})를 벗어났습니다`); for (let i = a; i <= b; i++) out.push(i - 1); }
  return [...new Set(out)];
}
export const rangeField = (value = "") => ({ id: "range", label: "페이지 범위 (비우면 전체, 예: 1-3, 5)", value });
export function pickFile(accept = "", multiple = false) { return new Promise(ok => { const p = $("#pick"); p.accept = accept; p.multiple = multiple; p.value = ""; p.onchange = () => ok([...p.files]); p.oncancel = () => ok([]); p.click(); }); }
export const readFile = async f => new Uint8Array(await f.arrayBuffer());

// ── 파일 내보내기: claude.ai 안에서는 downloads 기능, 그 외에는 일반 다운로드 ──
export const hosted = !!window.claude?.use; let dl = null; if (hosted) window.claude.use("downloads").then(d => dl = d).catch(() => { });
const MIME = { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", zip: "application/zip", txt: "text/plain;charset=utf-8", html: "text/html;charset=utf-8", json: "application/json", csv: "text/csv;charset=utf-8", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
export async function deliver(filename, data) {
  const blob = data instanceof Blob ? data : new Blob([data], { type: MIME[filename.split(".").pop().toLowerCase()] || "application/octet-stream" });
  if (hosted) { if (!dl) throw new Error("이 화면에서는 파일을 저장할 수 없습니다. 내려받은 HTML 버전을 쓰세요."); try { await dl.save({ filename, data: blob }); } catch (e) { if (e.code === "declined") throw Object.assign(new Error("저장을 취소했습니다"), { cancel: true }); throw new Error({ rejected_extension: "이 화면에서는 이 형식의 파일을 저장할 수 없습니다.", rate_limited: "이전 저장 확인 창을 먼저 닫아 주세요.", too_large: "파일이 너무 커서 저장할 수 없습니다." }[e.code] || "파일을 저장하지 못했습니다: " + (e.message || e.code)); } return; }
  if (window.desktop) { if (!await window.desktop.exportFile(filename, new Uint8Array(await blob.arrayBuffer()))) throw Object.assign(new Error("저장을 취소했습니다"), { cancel: true }); return; }
  const a = h("a", { href: URL.createObjectURL(blob), download: filename }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
export const base = n => n.replace(/\.[^.]+$/, "");
// 브라우저가 읽는 이미지(WebP, HEIC 등)를 PNG로 통일. 엔진이 바로 읽는 JPEG/PNG는 그대로 둔다.
export async function toImage(file) { const u = await readFile(file); if ((u[0] === 0xff && u[1] === 0xd8) || (u[0] === 0x89 && u[1] === 0x50)) return u; try { const b = await createImageBitmap(file), c = h("canvas"); c.width = b.width; c.height = b.height; c.getContext("2d").drawImage(b, 0, 0); return canvasPng(c); } catch { throw new Error("이미지를 읽을 수 없습니다: " + file.name); } }
export const canvasPng = c => new Promise(ok => c.toBlob(async b => ok(new Uint8Array(await b.arrayBuffer())), "image/png"));
