// 데스크톱(EXE) 전용 연결부. 브라우저에서는 desk가 null이고 아래 대체 함수도 설치되지 않는다.
import { confirm_ } from "./core.js";
export const desk = window.desktop || null;
const abort = () => new DOMException("취소", "AbortError");
// 브라우저의 파일 핸들과 같은 모양으로 감싸서 열기·저장 코드를 그대로 쓴다
export const handleOf = ({ token, name, ro, dir }) => ({
  token, name, ro, dir, async requestPermission() { return "granted"; }, async getFile() { return new File([await desk.read(token)], name); },
  async createWritable() { let b; return { async write(d) { b = d; }, async close() { if (await desk.write(token, b) !== "changed") return; if (!await confirm_("다른 프로그램이 이 파일을 바꿨습니다", name + " — 여기서 저장하면 그쪽 변경이 사라집니다. 둘 다 남기려면 취소하고 ‘다른 이름’으로 저장하세요.", "덮어쓰기")) throw abort(); await desk.write(token, b, true); } }; }
});
let near = () => null; export const setNear = f => near = f;
if (desk) {
  window.showOpenFilePicker = async () => { const l = await desk.open(); if (!l.length) throw abort(); return l.map(handleOf); };
  window.showSaveFilePicker = async ({ suggestedName }) => { const g = await desk.saveAs(suggestedName, near()); if (!g) throw abort(); return handleOf(g); };
}
