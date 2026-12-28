// 자동 업데이트 화면. 받기와 검사는 desktop/update.mjs가 한다.
import { h, dlg, confirm_, toast, guard, busy } from "./core.js";
const D = window.desktop; let restart = () => { };
const ready = r => toast(`새 버전 ${r.version}을 받아 두었습니다. 다음에 켤 때 바뀝니다.`, { action: ["지금 다시 켜기", () => restart()] });
export async function initUpdates(f) {
  restart = f; D.onUpdate(ready); const s = await D.updateStatus();
  if (s.rolled) toast(`버전 ${s.rolled.from}에 문제가 있어 ${s.version}으로 되돌렸습니다.`, { error: true }); else if (s.fresh) toast(`버전 ${s.version}으로 바뀌었습니다. ${s.fresh}`, { action: ["확인", () => { }] });
}
const said = r => !r ? "아직 확인하지 않았습니다." : new Date(r.t).toLocaleString("ko-KR", { month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }) + " 확인: " + ({ latest: "최신 버전입니다.", staged: `버전 ${r.version}을 받아 두었습니다. 다음에 켤 때 바뀝니다.`, skipped: `버전 ${r.version}은 문제가 있어 되돌렸으므로 건너뜁니다.`, manual: `버전 ${r.version} 자동 설치에 실패했습니다. 설치 파일을 직접 받아 설치하세요.`, error: "확인하지 못했습니다. " + r.why }[r.kind] || "");
export const updateDlg = guard(async () => {
  let s = await D.updateStatus(); const line = h("p", { className: "note", role: "status" }, said(s.last)), go = h("button", { type: "button", className: "btn", hidden: !s.staged }, "지금 다시 켜기"); let close;
  const check = h("button", { type: "button", className: "btn", onclick: guard(async () => { check.disabled = true; line.textContent = "확인하는 중입니다"; try { const r = await D.updateCheck(); line.textContent = said(r); go.hidden = r.kind !== "staged"; } finally { check.disabled = false; } }) }, "지금 확인");
  const back = h("button", { type: "button", className: "btn", hidden: !s.canBack, onclick: guard(async () => { if (!await confirm_("이전 버전으로 되돌릴까요?", `버전 ${s.version}은 다시 설치하지 않습니다. 이보다 새 버전이 나오면 그때 바뀝니다.`, "되돌리기")) return; await D.updateBack(); close(null); restart(); }) }, "이전 버전으로 되돌리기");
  go.onclick = () => { close(null); restart(); };
  const f = await dlg({ title: "업데이트", note: `지금 버전은 ${s.version}입니다.`, fields: [{ id: "auto", label: "새 버전을 자동으로 받기", type: "check", value: s.auto }, { id: "l", type: "html", el: line }], ok: "저장", extra: done => { close = done; return h("span", { style: { marginRight: "auto", display: "flex", gap: "8px", flexWrap: "wrap" } }, check, back, go); } });
  if (f) await D.updateAuto(f.auto);
});
