// 업데이트 검증. 서명이 맞지 않거나 목록에 없는 것은 하나도 받아들이지 않는다.
import crypto from "node:crypto"; import fs from "node:fs"; import path from "node:path";
export const APP = "kr.pdfeditor.desktop", SHELL = 1, PART = 40e6; // PART: GitHub는 100MB 넘는 파일을 받지 않아 설치 파일은 잘라서 올린다. SHELL: 설치 파일째 바꿔야 하는 부분(Electron, 시작 코드)의 세대
export const sha = b => crypto.createHash("sha256").update(b).digest("hex");
export const newer = (a, b) => { const x = String(a).split(".").map(Number), y = String(b).split(".").map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
const HEX = /^[0-9a-f]{64}$/, NAME = /^(?!.*\.\.)[A-Za-z0-9_-][A-Za-z0-9._-]*(\/[A-Za-z0-9_-][A-Za-z0-9._-]*){0,3}$/;
export function readManifest(json, sig, pub) {
  if (!crypto.verify(null, json, crypto.createPublicKey(pub), sig)) throw new Error("서명이 맞지 않습니다");
  const m = JSON.parse(json.toString("utf8")), bad = () => { throw new Error("업데이트 목록이 잘못되었습니다"); };
  if (m.app !== APP || !/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(m.version) || !Number.isInteger(m.shell) || !Array.isArray(m.files) || m.files.length > 200) bad();
  let total = 0; const seen = new Set(); for (const f of m.files) { if (!NAME.test(f.p) || seen.has(f.p.toLowerCase()) || !HEX.test(f.sha) || !Number.isInteger(f.size) || f.size < 0) bad(); seen.add(f.p.toLowerCase()); total += f.size; } if (total > 300e6 || !seen.has("main.cjs")) bad();
  if (m.setup && (!HEX.test(m.setup.sha) || !(m.setup.size > 0 && m.setup.size < 400e6) || m.setup.name !== "PDFEditor-Setup.exe")) bad(); return m;
}
// 받아 둔 폴더를 켤 때마다 다시 검사한다. 파일이 하나라도 바뀌었으면 쓰지 않는다.
export function openPack(dir, pub) { const m = readManifest(fs.readFileSync(path.join(dir, "update.json")), fs.readFileSync(path.join(dir, "update.sig")), pub); for (const f of m.files) { const b = fs.readFileSync(path.join(dir, f.p)); if (b.length !== f.size || sha(b) !== f.sha) throw new Error("바뀐 파일: " + f.p); } return m; }
