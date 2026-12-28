// Claude가 부르는 도구의 실제 동작. 읽기는 바로 돌려주고, 고치기는 plan()이 미리보기와 apply()를 만든다.
import { h, rpc, confirm_ } from "./core.js";
import { S, mut } from "./viewer.js";
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), one = s => s.replace(/\s+/g, " ").trim(), cut = (s, n = 160) => s.length > n ? s.slice(0, n) + "…" : s;
const pg = (d, n) => { if (!Number.isInteger(n) || n < 1 || n > d.pages.length) throw new Error(`쪽 번호는 1~${d.pages.length} 사이여야 합니다`); return n - 1; };
const list = (d, a) => [...new Set(a.map(n => pg(d, n)))].sort((x, y) => x - y);
const widgets = async d => { const out = []; for (let i = 0; i < d.pages.length; i++) for (const w of (await rpc("annots", { id: d.id, page: i })).widgets) out.push({ ...w, page: i }); return out; };
const find = async (d, page, needle) => { if (!needle.trim()) throw new Error("글자가 비어 있습니다"); return rpc("search", { id: d.id, page, needle, matchCase: true }); };
const need = async (d, page, t) => { const r = await find(d, page, t); if (!r.length) throw new Error(`${page + 1}쪽에서 “${cut(t, 60)}”를 찾지 못했습니다. read_pages로 읽은 글자와 똑같이 쓰세요`); return r; };
const copyOk = async d => { if (d.perms.copy !== false || d.aiOk) return; if (!await confirm_("복사 제한 문서", "작성자가 내용 복사를 허용하지 않은 문서입니다. 읽을 권한이 있을 때만 Claude에게 보내세요.", "보내기")) throw new Error("사용자가 이 문서의 내용 전송을 허용하지 않았습니다"); d.aiOk = true; };

export const READ = {
  async get_document(d) {
    const o = [], walk = (l, n) => l.forEach(x => { o.push("  ".repeat(n) + `${x.title} (${x.page + 1}쪽)`); walk(x.kids || [], n + 1); }); walk(await rpc("outline", { id: d.id }), 0); const w = await widgets(d), p = d.pages[0];
    return [`이름: ${d.name}`, `쪽수: ${d.pages.length}`, `1쪽 크기: ${Math.round(p.w * .35278)}×${Math.round(p.h * .35278)}mm`, `양식 필드: ${w.length}개`, `전자서명: ${d.signed ? "있음 (고치면 무효가 된다)" : "없음"}`, `책갈피:${o.length ? "\n" + o.slice(0, 300).join("\n") : " 없음"}`].join("\n");
  },
  async read_pages(d, { from, to }) {
    const a = pg(d, from), b = Math.max(a, pg(d, Math.min(to, d.pages.length))); let out = "", empty = [];
    for (let i = a; i <= b; i++) { const t = (await rpc("text", { id: d.id, pages: [i] }))[0].trim(); if (!t) empty.push(i + 1); const s = `--- ${i + 1}쪽 ---\n${t || "(글자 없음)"}\n\n`; if (out && out.length + s.length > 80000) { out += `(길어서 여기서 끊음. ${i + 1}쪽부터 이어 읽을 것)`; break; } out += s; }
    return out + (empty.length ? `\n글자가 없는 쪽: ${empty.join(", ")}. 스캔 이미지라면 view_page로 볼 것.` : "");
  },
  async search_text(d, { query }) {
    if (!query.trim()) throw new Error("찾을 글자가 비어 있습니다"); const out = []; let n = 0; for (let i = 0; i < d.pages.length; i++) for (const r of await rpc("search", { id: d.id, page: i, needle: query })) if (++n <= 80) out.push(`${i + 1}쪽: …${r.before}[${one(r.text)}]${r.after}…`);
    return n ? `${n}건${n > 80 ? " (앞 80건만)" : ""}\n` + out.join("\n") : "찾지 못했습니다";
  },
  async view_page(d, { page }) {
    const i = pg(d, page), p = d.pages[i], r = await rpc("image", { id: d.id, page: i, dpi: Math.min(200, 1560 / Math.max(p.w, p.h) * 72), format: "jpg", quality: 82 }); let s = ""; const u = new Uint8Array(r.data); for (let k = 0; k < u.length; k += 32768) s += String.fromCharCode(...u.subarray(k, k + 32768));
    return [{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: btoa(s) } }, { type: "text", text: `${page}쪽 이미지` }];
  },
  async list_annotations(d) { const l = await rpc("allAnnots", { id: d.id }); return l.length ? l.slice(0, 500).map(a => `${a.page + 1}쪽 [${a.type}]${a.author ? " " + a.author : ""}: ${a.contents || "(내용 없음)"}`).join("\n") : "주석이 없습니다"; },
  async list_form_fields(d) { const w = await widgets(d); return w.length ? w.map(f => `${f.page + 1}쪽 ${f.name} [${f.type}]${f.ro ? " 읽기 전용" : ""}: ${f.type === "checkbox" ? f.on : f.type === "radiobutton" ? `${f.opt}${f.on ? " (선택됨)" : ""}` : f.pw ? "(암호)" : JSON.stringify(f.value)}${f.options ? " 선택지: " + f.options.join(" | ") : ""}`).join("\n") : "입력할 수 있는 양식 필드가 없습니다"; },
};
for (const k in READ) { const f = READ[k]; READ[k] = async (d, a) => { if (k !== "get_document") await copyOk(d); return f(d, a); }; }

// 고칠 글자가 든 줄(없으면 문단)을 찾는다. 한 곳이 아니면 고치지 않는다.
async function locate(d, page, old) {
  if (!old.trim()) throw new Error("old_text가 비어 있습니다"); const re = [new RegExp(old.trim().split(/\s+/).map(esc).join("\\s+"), "g"), new RegExp([...old.replace(/\s+/g, "")].map(esc).join("\\s*"), "g")];
  for (const mode of ["line", "block"]) for (const r of re) {
    const l = await rpc("textItems", { id: d.id, page, mode }), hit = l.flatMap(it => [...it.text.matchAll(r)].map(m => ({ it, m }))); if (hit.length > 1) throw new Error(`${page + 1}쪽에 같은 글자가 ${hit.length}곳 있습니다. 앞뒤 글을 더 붙여 한 곳만 가리키게 하세요`);
    if (hit.length) { const { it, m } = hit[0]; return { it, mode, swap: s => it.text.slice(0, m.index) + s + it.text.slice(m.index + m[0].length) }; }
  }
  throw new Error(`${page + 1}쪽에서 “${cut(old, 80)}”를 찾지 못했습니다. read_pages로 읽은 글자와 똑같이 쓰고, 여러 문단에 걸친 글은 문단마다 나누세요`);
}
const diffView = (a, b) => h("div", { className: "df" }, a && h("del", {}, cut(a, 600)), b ? h("ins", {}, cut(b, 600)) : h("em", {}, "(지움)"));
export const PLAN = {
  async replace_text(d, { page, old_text, new_text }) {
    const i = pg(d, page), L = await locate(d, i, old_text), nt = L.mode === "line" ? new_text.replace(/\s*\n\s*/g, " ") : new_text;
    return { title: "본문 수정", page: i, body: [diffView(one(old_text), nt.trim()), L.mode === "block" && h("p", { className: "muted" }, "여러 줄에 걸쳐 있어 문단 전체의 줄바꿈이 다시 잡힙니다.")], async apply() {
      const M = await locate(d, i, old_text), text = M.swap(nt), r = await mut("editText", { page: i, key: M.it.key, text }, d), note = []; if (r?.substituted) note.push(`원본 글꼴(${r.font})에 없는 글자가 있어 다른 글꼴로 들어갔다`);
      if (text.trim()) { const l = await rpc("textItems", { id: d.id, page: i, mode: "line" }), [x0, y0, , y1] = M.it.bbox, me = l.filter(t => Math.abs(t.bbox[0] - x0) < 2 && t.bbox[1] < y1 && t.bbox[3] > y0)[0]; if (me && me.bbox[2] > d.pages[i].w - 4) note.push("줄이 길어져 쪽 오른쪽 밖으로 나갔다"); else if (me && M.mode === "line" && l.some(t => t !== me && t.bbox[0] > x0 + 2 && t.bbox[0] < me.bbox[2] - 2 && t.bbox[1] < y1 - 2 && t.bbox[3] > y0 + 2)) note.push("줄이 길어져 오른쪽 글자와 겹쳤다"); }
      return note;
    } };
  },
  async replace_all(d, { find: needle, replace, match_case }) {
    let n = 0; const at = []; for (let i = 0; i < d.pages.length; i++) { const r = await rpc("search", { id: d.id, page: i, needle, matchCase: match_case }); if (r.length) { n += r.length; at.push(i + 1); } } if (!n) throw new Error("문서에 그 글자가 없습니다");
    return { title: `모두 바꾸기 · ${n}곳`, page: at[0] - 1, body: [diffView(needle, replace), h("p", { className: "muted" }, `${cut(at.join(", "), 80)}쪽`)], async apply() { const r = await mut("replaceAll", { needle, replacement: replace, matchCase: match_case }, d); return [`${r.count}곳을 바꿨다`, ...(r.count < n ? [`줄이 나뉜 ${n - r.count}곳은 못 바꿨다`] : []), ...(r.sub ? ["일부는 다른 글꼴로 들어갔다"] : [])]; } };
  },
  async mark_text(d, { page, text, style, comment = "" }) {
    const i = pg(d, page), r = await need(d, i, text), [kind, name, color] = { highlight: ["Highlight", "형광펜", [1, .86, 0]], underline: ["Underline", "밑줄", [.89, 0, .17]], strikeout: ["StrikeOut", "취소선", [.89, 0, .17]] }[style];
    return { title: name + (r.length > 1 ? ` · ${r.length}곳` : ""), page: i, body: [h("p", {}, "“" + cut(one(text)) + "”"), comment && h("p", { className: "muted" }, "메모: " + comment)], async apply() { await mut("markup", { page: i, kind, quads: (await need(d, i, text)).flatMap(x => x.quads), color, opacity: 1, author: "Claude", contents: comment }, d); } };
  },
  async add_note(d, { page, comment, near_text }) {
    const i = pg(d, page), p = d.pages[i]; let x = p.w - 34, y = 14; if (near_text) { const q = (await need(d, i, near_text))[0].quads[0]; x = Math.max(4, q[0] - 24); y = q[1]; }
    return { title: "메모 추가", page: i, body: [near_text && h("p", { className: "muted" }, "“" + cut(one(near_text), 80) + "” 옆"), h("p", {}, comment)], async apply() { await mut("addAnnot", { page: i, spec: { type: "Text", rect: [x, y, x + 20, y + 20], contents: comment, color: [1, .8, 0], author: "Claude", label: "메모 추가" } }, d); } };
  },
  async add_textbox(d, { page, text, x, y, width, size }) {
    const i = pg(d, page), p = d.pages[i], bad = v => v < 0 || v > 100; if (bad(x) || bad(y) || width < 1 || x + width > 100.5) throw new Error("위치는 0~100% 안이어야 하고 x+width가 100을 넘으면 안 됩니다"); if (size < 4 || size > 200) throw new Error("글자 크기는 4~200pt입니다"); if (!text.trim()) throw new Error("넣을 글자가 비어 있습니다"); const X = x / 100 * p.w, Y = y / 100 * p.h;
    return { title: "글상자 추가", page: i, body: [h("p", {}, cut(text, 600))], async apply() { await mut("addAnnot", { page: i, spec: { type: "FreeText", rect: [X, Y, X + width / 100 * p.w, Y + size * 1.7], contents: text, color: [], author: "Claude", ped: { kind: "text", font: "sans", size, color: [0, 0, 0] }, label: "글상자 추가" } }, d); } };
  },
  async fill_form(d, { fields }) {
    const w = await widgets(d), data = {}, rows = []; for (const { name, value } of fields) {
      const f = w.filter(x => x.name === name); if (!f.length) throw new Error(`“${name}” 필드가 없습니다. list_form_fields로 이름을 확인하세요`); const t = f[0].type; if (f[0].ro) throw new Error(`“${name}”은 읽기 전용입니다`); if (t === "signature" || t === "button") throw new Error(`“${name}”은 값을 넣을 수 없는 필드입니다`);
      if (t === "checkbox" && !/^(true|false)$/.test(value)) throw new Error(`“${name}”은 체크상자라 true나 false여야 합니다`); if (t === "radiobutton" && !f.some(x => x.opt === value)) throw new Error(`“${name}” 선택지: ${f.map(x => x.opt).join(" | ")}`); if (t === "combobox" && f[0].options?.length && !f[0].options.includes(value)) throw new Error(`“${name}” 선택지: ${f[0].options.join(" | ")}`);
      data[name] = t === "checkbox" ? value === "true" : value; rows.push(h("tr", {}, h("th", {}, name), h("td", {}, t === "checkbox" ? (value === "true" ? "체크" : "해제") : value || "(비움)")));
    }
    return { title: `양식 입력 · ${fields.length}칸`, page: w.find(x => x.name === fields[0].name).page, body: [h("table", {}, rows)], async apply() { await mut("importForm", { data }, d); } };
  },
  async edit_pages(d, { action, pages, angle, before }) {
    const s = list(d, pages), N = d.pages.length, all = [...Array(N).keys()], txt = cut(s.map(i => i + 1).join(", "), 120) + "쪽"; let go;
    if (action === "delete") { if (s.length === N) throw new Error("모든 쪽을 지울 수는 없습니다"); go = ["쪽 삭제", () => mut("rearrange", { order: all.filter(i => !s.includes(i)), label: "페이지 삭제" }, d)]; }
    else if (action === "rotate") { if (!angle) throw new Error("angle이 필요합니다"); go = [`쪽 회전 · ${angle}°`, () => mut("rotate", { pages: s, by: angle }, d)]; }
    else if (action === "duplicate") go = ["쪽 복제", () => mut("duplicate", { pages: s }, d)];
    else { if (!Number.isInteger(before) || before < 1 || before > N + 1) throw new Error(`before는 1~${N + 1} 사이여야 합니다`); const rest = all.filter(i => !s.includes(i)), k = rest.filter(i => i < before - 1).length; go = [`쪽 이동 · ${before > N ? "맨 뒤로" : before + "쪽 앞으로"}`, () => mut("rearrange", { order: [...rest.slice(0, k), ...s, ...rest.slice(k)] }, d)]; }
    return { title: go[0], page: s[0], structural: true, body: [h("p", {}, txt)], async apply() { if (d.pages.length !== N) throw new Error("그 사이 쪽수가 바뀌었습니다. 쪽 번호를 다시 확인하세요"); await go[1](); return [`지금 전체 ${d.pages.length}쪽`]; } };
  },
  async set_bookmarks(d, { items }) {
    const root = [], stack = [{ level: 0, kids: root }]; for (const { title, page, level } of items) { const n = { title, page: pg(d, page), kids: [] }; while (stack.length > 1 && stack[stack.length - 1].level >= level) stack.pop(); stack[stack.length - 1].kids.push(n); stack.push({ level, kids: n.kids }); }
    const old = (await rpc("outline", { id: d.id })).length; return { title: `책갈피 ${items.length}개 만들기`, page: 0, body: [h("div", { className: "bm" }, items.slice(0, 40).map(x => h("div", { style: { paddingLeft: (Math.max(1, x.level) - 1) * 12 + "px" } }, `${x.title} · ${x.page}쪽`))), old > 0 && h("p", { className: "muted" }, "지금 있는 책갈피는 사라집니다.")], async apply() { await mut("setOutline", { tree: root }, d); } };
  },
  async add_watermark(d, { text }) { if (!text.trim()) throw new Error("글자가 비어 있습니다"); return { title: "워터마크 · 모든 쪽", page: d.page, body: [h("p", {}, text)], async apply() { await mut("watermark", { pages: d.pages.map((_, i) => i), text }, d); } }; },
  async add_page_numbers(d, { format }) { if (!format.includes("{page}")) throw new Error("format에 {page}가 있어야 합니다"); return { title: "쪽번호 · 모든 쪽", page: d.page, body: [h("p", {}, format.replace("{page}", 1).replace("{total}", d.pages.length))], async apply() { await mut("headerFooter", { pages: d.pages.map((_, i) => i), slots: { bc: format } }, d); } }; },
  async mark_redactions(d, { items }) {
    const get = async () => { const h = []; for (const { page, text } of items) for (const r of await need(d, pg(d, page), text)) h.push({ page: page - 1, quads: r.quads }); return h; }, n = (await get()).length;
    return { title: `삭제 표시 · ${n}곳`, page: items[0].page - 1, body: [h("div", { className: "bm" }, items.slice(0, 40).map(x => h("div", {}, `${x.page}쪽: ${cut(one(x.text), 80)}`))), h("p", { className: "muted" }, "표시만 합니다. ‘보호 > 삭제 적용’을 눌러야 실제로 지워집니다.")], async apply() { await mut("markRedact", { hits: await get() }, d); return ["표시만 했다. 사용자가 ‘보호 > 삭제 적용’을 눌러야 실제로 지워진다"]; } };
  },
};
export const current = () => S.cur;
