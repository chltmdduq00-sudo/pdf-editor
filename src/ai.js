// Claude 패널 (데스크톱 전용)
import { $, h, ic, store, guard, fail, dlg, toast, rpc, base } from "./core.js";
import { S, on, emit, go, undo } from "./viewer.js";
import { follow } from "./tools.js";
import { desk } from "./desk.js";
import { READ, PLAN } from "./aitools.js";
const LABEL = { get_document: "문서 정보 확인", read_pages: "본문 읽기", search_text: "글자 찾기", view_page: "쪽 이미지 보기", list_annotations: "주석 확인", list_form_fields: "양식 확인" };
const el = $("#ai"), room = () => $("#home").style.setProperty("--aiw", el.hidden ? "0px" : el.offsetWidth + "px"); let st = null, log, input, send, chip, wait, running = false, turn = null, openData = null;
export const aiOpen = () => !!el && !el.hidden;
export function aiInit(fn) { if (!desk) return; openData = fn; build(); desk.onAiEvent(event); desk.onAiTool(tool); desk.onAiCancel(id => cards.get(id)?.cancel()); on("doc", context); on("state", context); on("ask", ask); if (store.get("ai.open", !desk.mobile) && !desk.mobile) aiToggle(true, false); }
export function aiToggle(v = el.hidden, focus = true) { el.hidden = !v; room(); store.set("ai.open", v); emit("layout"); if (v && !st) refresh(); if (v && focus) setTimeout(() => input.focus(), 0); }

function build() {
  const b = (i, t, f) => h("button", { title: t, "aria-label": t, className: "ib", onclick: f }, ic(i)); el.style.width = store.get("ai.w", 380) + "px";
  const grip = h("div", { className: "grip" }); grip.onpointerdown = e => { grip.setPointerCapture(e.pointerId); const r = el.getBoundingClientRect().right; grip.onpointermove = m => { el.style.width = Math.min(innerWidth * .6, Math.max(300, r - m.clientX)) + "px"; room(); }; grip.onpointerup = () => { grip.onpointermove = null; store.set("ai.w", parseInt(el.style.width)); emit("layout"); }; };
  log = h("div", { id: "ai-log", role: "log", "aria-live": "polite" }); wait = h("div", { id: "ai-wait", hidden: true }); chip = h("div", { id: "ai-chip" });
  input = h("textarea", { id: "ai-in", rows: 2, placeholder: "이 문서에 대해 묻거나 고쳐 달라고 하세요", "aria-label": "Claude에게 보낼 말", oninput: size, onkeydown: e => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); } if (e.key === "Escape") { e.stopPropagation(); if (running) desk.aiStop(); } } });
  send = h("button", { id: "ai-send", className: "btn p", onclick: () => running ? desk.aiStop() : submit() }); const ck = h("input", { type: "checkbox", checked: store.get("ai.ask", true), onchange: () => store.set("ai.ask", ck.checked) });
  el.append(grip, h("header", {}, h("strong", {}, "Claude"), h("span", { id: "ai-how", className: "muted" }), b("square-pen", "새 대화", fresh), b("settings", "Claude 설정", guard(config)), b("x", "닫기", () => aiToggle(false))), log, wait, h("footer", {}, chip, input, h("div", { className: "ft" }, h("label", { className: "ck" }, ck, "고치기 전에 확인"), send))); mode(false); hello();
}
const size = () => { input.style.height = "auto"; input.style.height = Math.min(200, input.scrollHeight + 2) + "px"; };
const mode = v => { running = v; el.classList.toggle("busy", v); send.replaceChildren(ic(v ? "square" : "arrow-up"), v ? "중지" : "보내기"); };
const down = force => { if (force || log.scrollHeight - log.scrollTop - log.clientHeight < 120) log.scrollTop = log.scrollHeight; };
function context() { const d = S.cur, t = d?.text?.str?.trim(); chip.textContent = d ? `${d.name} · ${d.page + 1}쪽${t ? ` · 선택한 글자 ${[...t].length}자` : ""}` : "열린 문서가 없습니다"; } setInterval(() => aiOpen() && context(), 700);
async function fresh() { if (running) await desk.aiStop(); await desk.aiReset(); log.replaceChildren(); cards.clear(); pend(); hello(); input.focus(); }

// ── 첫 화면과 연결 설정 ──
const usable = () => st && st.mode && (st.mode === "cli" ? st.cli.installed && st.cli.loggedIn !== false : st.hasKey || st.ambient);
async function refresh() { try { st = await desk.aiStatus(); } catch (e) { return fail(e); } $("#ai-how").textContent = usable() ? st.models.find(m => m[0] === st.model)[1] : ""; if (!turn && !log.querySelector(".me")) hello(); }
const IDEAS = [["이 문서를 요약해 줘", "이 문서를 읽고 결론, 핵심 내용, 내가 해야 할 일을 요약해 줘."], ["빠진 내용과 위험한 조항 찾기", "이 문서에서 나에게 불리한 조항, 모호한 표현, 빠진 내용, 앞뒤가 안 맞는 숫자를 쪽 번호와 함께 찾아 줘."], ["금액·날짜·이름 정리", "이 문서에 나오는 금액, 날짜, 사람과 회사 이름을 쪽 번호와 함께 표로 정리해 줘."], ["맞춤법 고치기", "맞춤법과 띄어쓰기가 틀린 곳을 찾아 고쳐 줘."], ["목차 책갈피 만들기", "제목 구조를 읽고 책갈피를 만들어 줘."]];
function hello() {
  if (!st) return log.replaceChildren(h("p", { className: "muted" }, "연결 상태를 확인하는 중…")); if (!usable()) return log.replaceChildren(setup());
  log.replaceChildren(h("div", { className: "hi" }, h("p", {}, "문서를 읽고 답하고, 본문·양식·주석·쪽을 직접 고칩니다."), IDEAS.map(([t, q]) => h("button", { className: "idea", onclick: () => submit(q) }, t)), h("p", { className: "muted" }, "물을 때 필요한 문서 내용이 Anthropic으로 전송됩니다. 보내면 안 되는 문서에는 쓰지 마세요.")));
}
function setup() {
  const c = st.cli, btn = (t, f, p) => h("button", { type: "button", className: "btn" + (p ? " p" : ""), onclick: guard(f) }, t), use = async o => { await desk.aiConfig(o); st = null; await refresh(); }, re = btn("다시 확인", async () => { st = null; hello(); await refresh(); });
  const key = h("input", { type: "password", id: "ai-key", placeholder: "sk-ant-…", autocomplete: "off", "aria-label": "Anthropic API 키" }), cmd = "irm https://claude.ai/install.ps1 | iex";
  return h("div", { className: "setup" }, h("h2", {}, "Claude 연결"),
    !st.mobile && h("section", {}, h("h3", {}, "Claude 구독으로 쓰기"), h("p", { className: "muted" }, "Pro, Max 등 유료 구독이 있을 때. 이 PC에 설치한 Claude Code를 거치며 구독 사용량에서 차감됩니다."), !c.installed ? [h("p", {}, "1. PowerShell을 열고 아래를 붙여 넣어 Claude Code를 설치합니다."), h("code", {}, cmd), h("div", { className: "row w" }, btn("명령 복사", async () => { await navigator.clipboard.writeText(cmd); toast("복사했습니다"); }), btn("설치 안내", () => desk.aiLink("install")), re)] : c.loggedIn === false ? [h("p", {}, "Claude Code는 설치되어 있습니다. 로그인만 하면 됩니다."), h("div", { className: "row w" }, btn("로그인 창 열기", () => desk.aiLogin(), true), re)] : h("div", { className: "row w" }, btn("이 방식으로 쓰기", () => use({ mode: "cli" }), true))),
    h("section", {}, h("h3", {}, "API 키로 쓰기"), h("p", { className: "muted" }, st.mobile ? "쓴 만큼 요금이 나옵니다. Claude 구독(Pro, Max)은 휴대폰 앱에서 쓸 수 없습니다. 키는 암호화해 이 휴대폰에만 저장합니다." : "쓴 만큼 요금이 나옵니다. 구독과 별도입니다. 키는 Windows 계정으로 암호화해 이 PC에만 저장합니다."), st.ambient && btn("이 PC의 Anthropic 로그인으로 쓰기", () => use({ mode: "api" })), key, h("div", { className: "row w" }, btn("키 저장", async () => { if (!key.value.trim()) throw new Error("API 키를 넣으세요"); await use({ key: key.value, mode: "api" }); toast("연결했습니다"); }, true), btn("키 발급 페이지", () => desk.aiLink("key")), st.hasKey && btn("저장된 키 지우기", async () => { await use({ forget: true }); hello(); toast("키를 지웠습니다"); }))));
}
async function config() {
  if (!st) await refresh(); if (!usable()) { aiToggle(true, false); return log.replaceChildren(setup()); } const how = st.mode === "cli" ? "Claude Code (구독)" : st.hasKey ? "API 키" : "이 PC의 Anthropic 로그인";
  const f = await dlg({ title: "Claude 설정", note: "지금 연결: " + how, fields: [{ id: "m", label: "모델", type: "select", options: st.models.map(([id, n, i, o]) => [id, st.mode === "api" ? `${n} (100만 토큰당 입력 $${i}, 출력 $${o})` : n]), value: st.model }], ok: "저장", extra: done => h("button", { type: "button", className: "btn", onclick: () => done("change") }, st.mobile ? "API 키 바꾸기" : "연결 방식 바꾸기") });
  if (!f) return; if (f === "change") { if (!log.querySelector(".me")) return log.replaceChildren(setup()); await fresh(); return log.replaceChildren(setup()); } await desk.aiConfig({ model: f.m }); st = null; await refresh();
}

// ── 보내기 ──
const ask = guard(async kind => { const t = S.cur?.text?.str?.trim(); aiToggle(true); if (!t) return; const q = { explain: "선택한 부분을 쉽게 설명해 줘.", translate: "선택한 부분을 번역해 줘. 한국어면 영어로, 다른 언어면 한국어로.", polish: "선택한 부분을 뜻은 그대로 두고 더 정확하고 간결하게 다듬어 줘. 먼저 고친 글을 보여 주고, 본문을 바꿀지 물어봐." }[kind]; if (q) await submit(q); });
async function submit(q) {
  const text = (q ?? input.value).trim(); if (!text || running) return; if (!st) await refresh(); if (!usable()) { toast("먼저 Claude를 연결하세요"); return log.replaceChildren(setup()); }
  const d = S.cur, sel = d?.text?.str?.trim(), sp = sel && Object.keys(d.text.quads).filter(k => d.text.quads[k].length).map(k => +k + 1); if (!log.querySelector(".me")) log.replaceChildren(); if (q === undefined) { input.value = ""; size(); }
  const scr = d ? `<화면>\n파일: ${d.name} (${d.pages.length}쪽)\n보고 있는 쪽: ${d.page + 1}${sel ? `\n선택한 글자(${sp.join(", ")}쪽):\n${sel.slice(0, 20000)}` : ""}\n</화면>\n\n` : "<화면>\n열린 문서 없음\n</화면>\n\n";
  log.append(h("div", { className: "me" }, sel ? h("blockquote", {}, sel.length > 140 ? sel.slice(0, 140) + "…" : sel) : null, text)); turn = { d, all: false, n: 0, rev: 0, box: h("div", { className: "ans" }), md: "", node: null }; log.append(turn.box); think(true); mode(true); down(true);
  try { await desk.aiSend({ text: scr + text }); } catch (e) { event({ type: "error", text: e.message }); }
}
const think = v => { turn?.th?.remove(); if (v && turn) { turn.th = h("div", { className: "th" }, h("i"), "생각하는 중"); turn.box.append(turn.th); } down(); };
let raf = 0; const paint = () => { raf = 0; if (turn?.node) { turn.node.replaceChildren(...markdown(turn.md, turn.d)); down(); } };
const seal = () => { if (raf) { cancelAnimationFrame(raf); paint(); } if (turn?.node) { (turn.texts ||= []).push(turn.md); turn.node = null; turn.md = ""; } };
function event(e) {
  if (!turn) return; if (e.type === "text") { think(false); if (!turn.node) { turn.md = ""; turn.box.append(turn.node = h("div", { className: "md" })); } turn.md += e.text; raf ||= requestAnimationFrame(paint); return; }
  if (e.type === "think") { seal(); return think(true); } if (e.type === "retry") { turn.node?.remove(); turn.node = null; turn.md = ""; return think(true); }
  seal(); if (e.type === "note") return turn.box.append(h("p", { className: "muted" }, e.text)); think(false);
  if (e.type === "error") turn.box.append(h("div", { className: "er", role: "alert" }, e.text, e.fix === "login" && h("button", { className: "btn s", onclick: guard(() => desk.aiLogin()) }, "로그인 창 열기"), e.fix === "settings" && h("button", { className: "btn s", onclick: () => log.replaceChildren(setup()) }, "연결 설정"), e.fix === "new" && h("button", { className: "btn s", onclick: fresh }, "새 대화"))); if (e.type === "stopped") turn.box.append(h("p", { className: "muted" }, "중지했습니다."));
  finish(turn, e); turn = null; mode(false); down();
}
function finish(t, e) {
  const text = (t.texts || []).join("\n\n").trim(), bar = h("div", { className: "acts" });
  if (t.n) bar.append(h("button", { className: "btn s", onclick: guard(async ev => { const b = ev.currentTarget; if (!S.docs.includes(t.d) || t.d.state.rev !== t.rev) throw new Error("그 뒤에 문서가 또 바뀌어 한꺼번에 되돌릴 수 없습니다. Ctrl+Z로 하나씩 되돌리세요."); if (S.cur !== t.d) throw new Error("고친 문서를 먼저 여세요"); b.disabled = true; for (let i = 0; i < t.n; i++) await undo("undo"); b.textContent = "되돌렸습니다"; }) }, ic("undo-2"), `수정 ${t.n}건 되돌리기`));
  if (text) bar.append(h("button", { className: "btn s", onclick: guard(async () => { await navigator.clipboard.writeText(text); toast("복사했습니다"); }) }, ic("copy"), "복사"), h("button", { className: "btn s", onclick: guard(async () => { const r = await rpc("textToPdf", { text: text.replace(/\*\*(.+?)\*\*/g, "$1").replace(/^#+\s*/gm, "") }); await openData(r.data ?? r, (t.d ? base(t.d.name) + "-" : "") + "Claude 답변.pdf"); }) }, ic("file-text"), "PDF로"));
  if (e.cost) bar.append(h("span", { className: "muted" }, `이 대화 약 $${e.cost < .01 ? e.cost.toFixed(4) : e.cost.toFixed(2)}`)); if (bar.childNodes.length) t.box.append(bar);
}

// ── 도구 실행과 확인 카드 ──
const cards = new Map(); let lock = Promise.resolve();
const pend = () => { const l = [...cards.values()]; wait.hidden = l.length < 2; if (l.length > 1) wait.replaceChildren(h("span", {}, `확인 대기 ${l.length}건`), h("button", { className: "btn s p", onclick: () => l.forEach(c => c.yes()) }, "모두 적용"), h("button", { className: "btn s", onclick: () => l.forEach(c => c.no()) }, "모두 건너뛰기")); };
async function tool({ id, name, input: a, edit }) {
  const t = turn, reply = r => desk.aiResult(id, r).catch(() => { }); if (!t) return reply({ err: "대화가 끝났습니다" }); seal(); think(false); const d = t.d;
  const range = a.page ? ` · ${a.page}쪽` : a.from ? ` · ${a.from}${a.to > a.from ? "~" + a.to : ""}쪽` : a.query ? ` · “${a.query}”` : "", row = h("div", { className: "tl" }, ic(edit ? "pencil" : "eye"), h("span", {}, (LABEL[name] || "수정 준비") + range)); t.box.append(row); down();
  try {
    if (!d || !S.docs.includes(d)) throw new Error(d ? "사용자가 그 문서를 닫았습니다" : "열린 문서가 없습니다. 사용자에게 PDF를 먼저 열어 달라고 하세요");
    if (!edit) { const content = await READ[name](d, a); return reply({ content }); }
    const p = await PLAN[name](d, a), card = h("div", { className: "card", dataset: {} }), say = s => { card.querySelector(".cb").replaceChildren(h("span", { className: "muted" }, s)); }; row.replaceWith(card); if (S.cur === d && !cards.size) go(p.page); let settled = false;
    const done = f => { if (settled) return false; settled = true; cards.delete(id); pend(); f?.(); return true; };
    const yes = () => done(() => { say("적용하는 중…"); lock = lock.then(async () => { try { const n = await p.apply() || []; t.n++; t.rev = d.state.rev; card.classList.add("ok"); say(["적용함", ...n].join(" · ")); if (S.cur === d) go(Math.min(p.page, d.pages.length - 1)); await reply({ content: ["적용했습니다", ...n].join(". ") }); } catch (e) { card.classList.add("no"); say("적용하지 못함: " + e.message); await reply({ err: e.message }); } }); });
    const no = () => done(() => { card.classList.add("no"); say("건너뜀"); reply({ content: "사용자가 이 수정을 건너뛰었습니다. 적용되지 않았습니다." }); });
    card.append(h("button", { className: "ct", title: "이 쪽으로 이동", onclick: () => S.cur === d && go(Math.min(p.page, d.pages.length - 1)) }, h("b", {}, p.title), h("span", {}, `${p.page + 1}쪽`)), h("div", { className: "cc" }, p.body), h("div", { className: "cb" }, h("button", { className: "btn s p", onclick: yes }, "적용"), h("button", { className: "btn s", onclick: no }, "건너뛰기"), h("button", { className: "lk", onclick: () => { t.all = true; [...cards.values()].forEach(c => c.yes()); } }, "이번 답변은 모두 적용")));
    cards.set(id, { yes, no, cancel: () => done(() => { card.classList.add("no"); say("중지됨"); }) }); pend(); down(true); if (t.all || !store.get("ai.ask", true)) yes();
  } catch (e) { row.classList.add("bad"); row.lastChild.textContent = (edit ? "수정하지 못함" : LABEL[name] + " 실패") + range; row.title = e.message; reply({ err: e.message }); }
}

// ── 답변 표시: HTML을 쓰지 않고 요소를 직접 만든다. 이미지와 바로 열리는 링크는 만들지 않는다. ──
function inline(s, d) {
  const out = []; let p = 0; for (const m of s.matchAll(/`([^`]+)`|\*\*(.+?)\*\*|\[([^\]]+)\]\((https?:[^)\s]+)\)|(\d{1,4})(?:\s?[~-]\s?\d{1,4})?쪽/g)) {
    if (m.index > p) out.push(s.slice(p, m.index)); p = m.index + m[0].length; const n = +m[5];
    out.push(m[1] ? h("code", {}, m[1]) : m[2] ? h("strong", {}, inline(m[2], d)) : m[3] ? h("button", { className: "lk", title: m[4], onclick: () => follow({ page: -1, uri: m[4] }) }, m[3]) : d && n >= 1 && n <= d.pages.length ? h("button", { className: "lk", onclick: () => S.docs.includes(d) && S.cur === d && go(n - 1) }, m[0]) : m[0]);
  } if (p < s.length) out.push(s.slice(p)); return out;
}
export function markdown(src, d) {
  const L = src.split("\n"), out = []; let i = 0; const cells = s => s.trim().replace(/^\||\|$/g, "").split("|").map(x => x.trim());
  while (i < L.length) {
    const s = L[i]; let m; if (!s.trim()) { i++; continue; }
    if (/^\s*```/.test(s)) { const b = []; i++; while (i < L.length && !/^\s*```/.test(L[i])) b.push(L[i++]); i++; out.push(h("pre", {}, b.join("\n"))); continue; }
    if ((m = s.match(/^(#{1,6})\s+(.*)/))) { out.push(h("h4", {}, inline(m[2], d))); i++; continue; } if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(s)) { out.push(h("hr")); i++; continue; }
    if (s.includes("|") && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(L[i + 1] || "")) { const hd = cells(s), rows = []; i += 2; while (i < L.length && L[i].includes("|")) rows.push(cells(L[i++])); out.push(h("div", { className: "tw" }, h("table", {}, h("thead", {}, h("tr", {}, hd.map(c => h("th", {}, inline(c, d))))), h("tbody", {}, rows.map(r => h("tr", {}, r.map(c => h("td", {}, inline(c, d))))))))); continue; }
    if (/^\s*([-*+]|\d+[.)])\s+/.test(s)) { const box = h(/^\s*\d/.test(s) ? "ol" : "ul"); const n0 = s.match(/^\s*(\d+)/); if (n0) box.setAttribute("start", n0[1]); let sub = null; while (i < L.length && (m = L[i].match(/^(\s*)([-*+]|\d+[.)])\s+(.*)/))) { const li = h("li", {}, inline(m[3], d)); if (m[1].length >= 2 && box.lastChild) { if (!sub) box.lastChild.append(sub = h("ul")); sub.append(li); } else { sub = null; box.append(li); } i++; while (i < L.length && /^\s{2,}\S/.test(L[i]) && !/^\s*([-*+]|\d+[.)])\s/.test(L[i])) li.append(" ", ...inline(L[i++].trim(), d)); } out.push(box); continue; }
    if (/^\s*>/.test(s)) { const b = []; while (i < L.length && /^\s*>/.test(L[i])) b.push(L[i++].replace(/^\s*>\s?/, "")); out.push(h("blockquote", {}, inline(b.join(" "), d))); continue; }
    const b = [s]; i++; while (i < L.length && L[i].trim() && !/^\s*(#{1,6}\s|[-*+]\s|\d+[.)]\s|>|```)/.test(L[i]) && !L[i].includes("|")) b.push(L[i++]); out.push(h("p", {}, b.flatMap((x, k) => k ? [h("br"), ...inline(x, d)] : inline(x, d))));
  } return out;
}
