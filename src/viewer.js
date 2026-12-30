// 뷰어: 문서 탭, 페이지 배치, 렌더링 대기열, 선택/오버레이
import { $, $$, h, svg, ic, rpc, guard, fail, store, css, toast } from "./core.js";
export const S = { docs: [], cur: null, tool: "hand", hooks: {}, night: store.get("night", false) };
const stage = $("#stage"), pages = $("#pages"); let ver = 0;
export const emit = (k, ...a) => (S.hooks[k] || []).forEach(f => f(...a)); export const on = (k, f) => (S.hooks[k] ||= []).push(f);
export const cur = () => { if (!S.cur) throw new Error("먼저 PDF를 여세요"); return S.cur; };

// ── 문서 상태 반영 ──
// 같은 이름이 여러 개 열려 있으면 폴더 이름이나 번호를 붙여 구분한다
export const docLabel = d => { const l = S.docs.filter(x => x.name === d.name); if (l.length < 2) return d.name; const f = x => x.handle?.dir?.split(/[\\/]/).filter(Boolean).pop() || "", same = l.filter(x => f(x) === f(d)); return d.name + (f(d) && same.length < l.length ? ` · ${f(d)}` : "") + (same.length > 1 && same.indexOf(d) > 0 ? ` (${same.indexOf(d) + 1})` : ""); };
export function addDoc(r, extra = {}) {
  const d = { id: r.id, name: r.name, encrypted: r.encrypted, perms: r.perms, signed: r.signed, state: r.state, pages: r.state.pages, pv: [], page: 0, zoom: 1, fit: store.get("fit", "width"), mode: store.get("mode", "continuous"), sel: null, text: null, hits: [], hit: -1, scale: { k: 25.4 / 72, unit: "mm" }, top: 0, left: 0, ...extra };
  S.docs.push(d); show(d); if (r.repaired) toast("손상된 PDF를 복구해서 열었습니다. 다시 저장하면 정상 구조로 기록됩니다."); return d;
}
export function show(d) {
  if (S.cur) { S.cur.top = stage.scrollTop; S.cur.left = stage.scrollLeft; } S.cur = d; ver++; $("#home").hidden = !!d; $("#status").hidden = !d; $("#float").hidden = true;
  if (d) { layout(); stage.scrollTo(d.left, d.top); } else pages.replaceChildren(); emit("doc"); emit("state");
}
export async function mut(m, a = {}, d = cur()) { const r = await rpc(m, { id: d.id, ...a }); applyState(d, r); return r.r; }
export function applyState(d, r) {
  if (!r?.state) return; const s = r.state; d.state = s;
  if (s.pages) { const same = s.pages.length === d.pages.length && s.pages.every((p, i) => Math.abs(p.w - d.pages[i].w) < .1 && Math.abs(p.h - d.pages[i].h) < .1); d.pages = s.pages; if (!same) {
    const n = d.pv.length === s.pages.length && d.pv[d.page]?.el, R = () => stage.getBoundingClientRect().top, q = d === S.cur && n && n.getBoundingClientRect(), f = q && q.height ? (R() - q.top) / q.height : null; // 쪽 수가 그대로면(회전·자르기) 보던 쪽의 같은 자리에 머문다
    d.sel = null; d.text = null; d.pv = []; if (d === S.cur) { const t = stage.scrollTop, i = d.page; layout(); stage.scrollTop = t; if (f !== null) { const e = d.pv[i].el.getBoundingClientRect(); stage.scrollTop += e.top - R() + (f < 0 ? f * q.height : f * e.height); d.page = i; } }
  } }
  for (const p of d.pv) if (r.touched === null || r.touched === undefined || r.touched.includes(p.i)) { p.dirty = true; }
  if (r.touched === null) { d.hits = []; d.hit = -1; } else if (r.touched) d.hits = d.hits.filter(x => !r.touched.includes(x.page));
  if (d === S.cur) { d.text = null; pump(); emit("state", r); }
}
export const undo = guard(async m => { const d = cur(); if (!d.state[m]) return; d.sel = null; applyState(d, await rpc(m, { id: d.id })); emit("sel"); });

// ── 배치·확대 ──
export function layout() {
  const d = S.cur; if (!d) return; pages.className = d.mode; if (d.mode === "single2") pages.className = "double single"; stage.classList.toggle("night", S.night);
  if (d.fit !== "none") { const p = d.pages[d.page] || d.pages[0], two = d.mode === "double" || d.mode === "single2", W = stage.clientWidth - (innerWidth < 860 ? 18 : 40), H = stage.clientHeight - 40, w = two ? p.w * 2 + 4 : p.w; d.zoom = Math.max(.1, d.fit === "width" ? W / w : Math.min(W / w, H / p.h)); }
  if (!d.pv.length) { d.pv = d.pages.map((p, i) => ({ i, dirty: true })); pages.replaceChildren(); }
  if (pages.childElementCount !== d.pv.length || pages.firstChild !== d.pv[0].el) pages.replaceChildren(...d.pv.map(v => { if (!v.el) { v.cv = h("canvas"); v.ov = svg("svg", { class: "ov", viewBox: `0 0 ${d.pages[v.i].w} ${d.pages[v.i].h}`, preserveAspectRatio: "none" }); v.el = h("div", { className: "pg" }, v.cv, v.ov); v.el.dataset.i = v.i; } return v.el; }));
  d.pv.forEach((v, i) => { v.el.style.width = d.pages[i].w * d.zoom + "px"; v.el.style.height = d.pages[i].h * d.zoom + "px"; }); paged(); pump(); emit("zoom");
}
function paged() { const d = S.cur, two = d.mode === "single2"; if (!/single/.test(d.mode)) return d.pv.forEach(v => v.el.classList.remove("show")); const a = two ? d.page - d.page % 2 : d.page; d.pv.forEach((v, i) => v.el.classList.toggle("show", i === a || (two && i === a + 1))); }
// 확대 중에는 이미 그린 그림을 늘려 보여 주기만 하고, 멈추면 한 번만 새로 그린다
let moving = false, mt = 0; function settleSoon() { moving = true; clearTimeout(mt); mt = setTimeout(() => { moving = false; if (S.cur) { redraw(); pump(); } }, 140); }
let glide = 0, aim = null; const calm = matchMedia("(prefers-reduced-motion:reduce)");
export function zoomTo(z, at, smooth = false) { // 휠·손가락용: 한 프레임에 한 번만 배치한다. smooth면 목표 배율까지 이어서 움직인다
  const d = S.cur; if (!d || !(z > 0)) return; aim = { d, z: Math.min(16, Math.max(.1, z)), at, smooth: smooth && !calm.matches, t: aim?.t || 0 }; if (glide) return;
  const step = now => { const a = aim; glide = 0; if (!a || S.cur !== a.d) { aim = null; return; } const dt = a.t ? Math.min(50, now - a.t) : 16, gap = Math.log(a.z / a.d.zoom); a.t = now; if (!a.smooth || Math.abs(gap) < .004) { aim = null; return zoom(a.z, a.at, true); } zoom(a.d.zoom * Math.exp(gap * (1 - Math.exp(-dt / 45))), a.at, true); glide = requestAnimationFrame(step); };
  glide = requestAnimationFrame(step);
}
export const zoomAim = () => aim && aim.d === S.cur ? aim.z : S.cur.zoom;
export function zoom(z, at, gliding) {
  const d = S.cur; if (!d || !(z > 0)) return; if (!gliding) aim = null; settleSoon(); z = Math.min(16, Math.max(.1, z)); const r = stage.getBoundingClientRect(), cx = (at?.x ?? r.left + r.width / 2), cy = (at?.y ?? r.top + r.height / 2);
  const under = e => { const b = e.getBoundingClientRect(); return b.height && cy <= b.bottom + 14; }, v = near(d, 40).map(v => v.el).find(under) || d.pv[d.page].el, b = v.getBoundingClientRect(), fx = (cx - b.left) / b.width, fy = (cy - b.top) / b.height;
  d.fit = "none"; d.zoom = z; layout(); const c = v.getBoundingClientRect(); stage.scrollLeft += c.left + fx * c.width - cx; stage.scrollTop += c.top + fy * c.height - cy;
}
export function setFit(f) { cur().fit = f; store.set("fit", f); layout(); go(S.cur.page); }
export function setMode(m) { cur().mode = m; store.set("mode", m); const p = S.cur.page; layout(); go(p); emit("state"); }
export function go(i, y) {
  const d = S.cur; if (!d) return; i = Math.min(d.pages.length - 1, Math.max(0, i)); d.page = i; paged(); const e = d.pv[i].el;
  stage.scrollTop += e.getBoundingClientRect().top - stage.getBoundingClientRect().top - 12 + (y ? Math.max(0, y * d.zoom - stage.clientHeight / 3) : 0); pump(); emit("page");
}
let st; stage.addEventListener("scroll", () => {
  const d = S.cur; if (!d) return; $("#float").hidden = true;
  if (!/single/.test(d.mode)) { const r = stage.getBoundingClientRect(), mid = r.top + r.height * .4; let b = d.page, best = 1e9; for (const v of near(d)) { const q = v.el.getBoundingClientRect(), k = q.top <= mid && q.bottom >= mid ? 0 : Math.min(Math.abs(q.top - mid), Math.abs(q.bottom - mid)); if (k < best) { best = k; b = v.i; } } if (b !== d.page) { d.page = b; emit("page"); } }
  pump(); clearTimeout(st); st = setTimeout(tiles, 160);
}, { passive: true });
new ResizeObserver(() => { if (S.cur && S.cur.fit !== "none") { settleSoon(); layout(); } else pump(); }).observe(stage);
function near(d, pad = 0) { // 화면에 걸치는 페이지(이진 탐색)
  if (/single/.test(d.mode)) return d.pv.filter(v => v.el.classList.contains("show")); const r = stage.getBoundingClientRect(), t = r.top - pad, b = r.bottom + pad; let lo = 0, hi = d.pv.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (d.pv[m].el.getBoundingClientRect().bottom < t) lo = m + 1; else hi = m; } if (lo && d.mode === "double") lo -= lo % 2; const out = []; for (let i = lo; i < d.pv.length && d.pv[i].el.getBoundingClientRect().top <= b; i++) out.push(d.pv[i]); return out;
}
export const visible = () => S.cur ? near(S.cur) : [];

// ── 렌더링 대기열: 보이는 페이지부터 한 장씩 ──
const CAP = 14e6; let running = false, again = false;
export function pump() { again = true; if (!running) { running = true; requestAnimationFrame(run); } }
// 화면 근처 쪽만 속을 배치한다(수천 쪽 문서에서도 확대가 가볍게)
function mark(d, l) { for (const v of l) v.el.classList.add("near"); if (!moving) { const k = new Set(l); for (const v of d.pv) if (!k.has(v)) v.el.classList.remove("near"); } }
async function run() {
  try { while (again) { again = false; const d = S.cur, my = ver; if (!d) break; const vis = near(d), more = near(d, stage.clientHeight), keep = new Set(more); mark(d, moving ? vis : more); for (const v of moving ? vis : [...vis, ...more]) { if (moving ? v.key : !needs(d, v)) continue; await paint(d, v); if (my !== ver) { again = true; break; } if (again) break; } if (!moving && d.pv.length > 12) for (const v of d.pv) if (v.key && !keep.has(v)) drop(v); } }
  catch (e) { fail(e); } finally { running = false; if (again) pump(); else if (!moving) { tiles(); emit("idle"); } }
}
const dpr = () => Math.min(3, devicePixelRatio || 1);
const want = (d, v) => { const p = d.pages[v.i]; let s = d.zoom * dpr(); return p.w * p.h * s * s > CAP ? Math.sqrt(CAP / (p.w * p.h)) : s; };
const needs = (d, v) => v.dirty || Math.abs((v.scale || 0) - want(d, v)) > .001;
function drop(v) { v.key = 0; v.scale = 0; v.dirty = true; put(v.cv, null); v.tile?.remove(); v.tile = null; $$(".wd", v.el).forEach(e => e.remove()); }
// 그림은 작업 스레드에서 비트맵으로 만들어 넘겨받는다(복사가 화면을 멈추지 않게). 지원하지 않으면 예전 방식으로 그린다
function put(cv, r) { cv.width = r?.w || 0; cv.height = r?.h || 0; if (r?.bmp) cv.getContext("bitmaprenderer").transferFromImageBitmap(r.bmp); else if (r) cv.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(r.px), r.w, r.h), 0, 0); }
async function paint(d, v) {
  const s = want(d, v), full = v.dirty || !v.info; v.dirty = false; let r, info; try { [r, info] = await Promise.all([rpc("render", { id: d.id, page: v.i, scale: s, bmp: true }), full ? rpc("annots", { id: d.id, page: v.i }) : v.info]); } catch (e) { v.scale = s; if (/범위를 벗어/.test(e.message)) return; throw e; } // 쪽을 지우는 사이에 요청된 그림. 곧 새로 그린다
  put(v.cv, r); v.scale = s; v.key = 1; v.info = info; v.tile?.remove(); v.tile = null; if (full) { v.items = null; v.objs = null; } overlay(v); emit("painted", v);
}
async function tiles() { // 큰 도면 고배율: 보이는 영역만 원래 해상도로 덧그린다
  const d = S.cur, my = ver; if (!d || running || moving) return; const full = d.zoom * dpr(), r = stage.getBoundingClientRect();
  for (const v of near(d)) { if (!v.scale || v.scale >= full * .99) continue; const b = v.el.getBoundingClientRect(), k = full / d.zoom, m = 80, c = [Math.max(0, r.left - b.left - m) * k, Math.max(0, r.top - b.top - m) * k, Math.min(b.width, r.right - b.left + m) * k, Math.min(b.height, r.bottom - b.top + m) * k].map(Math.round); if (c[2] <= c[0] || c[3] <= c[1]) continue;
    const o = await rpc("render", { id: d.id, page: v.i, scale: full, clip: c, bmp: true }).catch(() => null); if (!o || my !== ver || Math.abs(d.zoom * dpr() - full) > .001) return; const t = h("canvas", { className: "tile" }); put(t, o); const pc = (n, of) => n / k / of * 100 + "%"; Object.assign(t.style, { left: pc(c[0], b.width), top: pc(c[1], b.height), width: pc(o.w, b.width), height: pc(o.h, b.height) }); v.tile?.remove(); v.tile = t; v.cv.after(t); }
}

// ── 오버레이 ──
const quad = (q, c) => svg("polygon", { points: `${q[0]},${q[1]} ${q[2]},${q[3]} ${q[6]},${q[7]} ${q[4]},${q[5]}`, class: c });
export const HANDLES = [[0, 0, "nwse-resize"], [.5, 0, "ns-resize"], [1, 0, "nesw-resize"], [1, .5, "ew-resize"], [1, 1, "nwse-resize"], [.5, 1, "ns-resize"], [0, 1, "nesw-resize"], [0, .5, "ew-resize"]];
export function overlay(v) {
  const d = S.cur; if (!d || !v.ov) return; const g = []; d.hits.forEach((x, k) => { if (x.page === v.i) for (const q of x.quads) g.push(quad(q, "hl" + (k === d.hit ? " on" : ""))); });
  const t = d.text?.quads?.[v.i]; if (t) for (const q of t) g.push(quad(q, "ts"));
  const tool = S.tools?.[S.tool]; if (tool?.boxes) for (const b of tool.boxes(v) || []) g.push(svg("rect", { x: b[0], y: b[1], width: b[2] - b[0], height: b[3] - b[1], class: "bx" }));
  if (d.sel?.page === v.i) { const r = d.sel.rect, k = 1 / d.zoom; g.push(svg("rect", { x: r[0] - 2 * k, y: r[1] - 2 * k, width: r[2] - r[0] + 4 * k, height: r[3] - r[1] + 4 * k, class: "sl" })); if (d.sel.resize !== false) for (const [x, y] of HANDLES) g.push(svg("rect", { x: r[0] + (r[2] - r[0]) * x - 4.5 * k, y: r[1] + (r[3] - r[1]) * y - 4.5 * k, width: 9 * k, height: 9 * k, class: "hd" })); }
  v.ov.replaceChildren(...g); if (S.draft?.page === v.i) v.ov.append(S.draft.el); widgets(v);
}
export const redraw = () => { for (const v of visible()) if (v.info) overlay(v); };
export function draft(page, el) { S.draft?.el.remove(); S.draft = el ? { page, el } : null; if (el) S.cur.pv[page].ov.append(el); }
function widgets(v) {
  $$(".wd", v.el).forEach(e => { if (e !== document.activeElement) return e.remove(); const w = v.info.widgets.find(w => String(w.id) === e.dataset.w); if (w) e.style.fontSize = Math.min(12, (w.rect[3] - w.rect[1]) * .68) * S.cur.zoom + "px"; }); if (!["hand", "select"].includes(S.tool)) return; const d = S.cur, p = d.pages[v.i];
  for (const w of v.info.widgets) {
    if (w.ro || w.type === "button" || $(`.pg[data-i="${v.i}"] .wd[data-w="${w.id}"]`)) continue; const r = w.rect, st = { left: r[0] / p.w * 100 + "%", top: r[1] / p.h * 100 + "%", width: (r[2] - r[0]) / p.w * 100 + "%", height: (r[3] - r[1]) / p.h * 100 + "%", fontSize: Math.min(12, (r[3] - r[1]) * .68) * d.zoom + "px" }, set = guard(value => mut("fillWidget", { page: v.i, widget: w.id, value })); let e; const lab = { title: w.label || w.name, "aria-label": w.label || w.name };
    if (w.type === "text") { e = h(w.multi ? "textarea" : "input", { ...lab, value: w.value }); if (w.pw) e.type = "password"; if (w.max > 0) e.maxLength = w.max; e.addEventListener("change", () => set(e.value)); if (!w.multi) e.addEventListener("keydown", k => k.key === "Enter" && e.blur()); }
    else if (w.type === "combobox" || w.type === "listbox") { e = h("select", lab, h("option", { value: "" }, ""), w.options.map(o => h("option", { value: o }, o))); e.value = w.value; e.addEventListener("change", () => set(e.value)); }
    else if (w.type === "checkbox" || w.type === "radiobutton") { e = h("button", { ...lab, role: w.type === "checkbox" ? "checkbox" : "radio", "aria-checked": String(w.on) }); e.addEventListener("click", () => { if (w.type === "radiobutton" && w.on) return; set(!w.on); }); }
    else if (w.type === "signature") { e = h("button", { ...lab, title: w.signed ? "서명된 필드" : "여기에 서명" }); e.addEventListener("click", () => emit("signField", v.i, w)); }
    if (!e) continue; if (/^(text|combobox|listbox)$/.test(w.type)) e.addEventListener("focus", () => emit("closeup", v, r)); e.classList.add("wd"); e.dataset.w = w.id; Object.assign(e.style, st); v.el.append(e);
  }
}
export const select = s => { const d = S.cur; if (!d) return; d.sel = s; redraw(); emit("sel"); };
export const ptIn = (v, e) => { const r = v.el.getBoundingClientRect(), p = S.cur.pages[v.i]; return [(e.clientX - r.left) / r.width * p.w, (e.clientY - r.top) / r.height * p.h]; };
export const pvAt = e => { const el = document.elementsFromPoint(e.clientX, e.clientY).find(x => x.classList?.contains("pg")); return el ? S.cur.pv[+el.dataset.i] : null; };
