// 업데이트 꾸러미를 만들고 서명한다. UPDATE_KEY=서명키.pem node tools/release.mjs "바뀐 점" [--setup]
// 서명키는 저장소 밖에 둔다. 결과는 release/update/ 에 나오고, 이 내용을 updates 브랜치에 더해 올린다. --setup은 verify.mjs의 SHELL을 올렸을 때만 붙인다.
import fs from "node:fs"; import path from "node:path"; import crypto from "node:crypto"; import zlib from "node:zlib";
import { APP, SHELL, PART, readManifest, sha } from "../desktop/verify.mjs";
const notes = process.argv[2] || "", key = fs.readFileSync(process.env.UPDATE_KEY), out = process.env.UPDATE_OUT || "release/update", src = process.env.UPDATE_SRC || "out/app", version = process.env.UPDATE_VERSION || JSON.parse(fs.readFileSync("package.json")).version;
if (path.resolve(process.env.UPDATE_KEY).startsWith(process.cwd() + path.sep)) throw new Error("서명키를 프로젝트 폴더 안에 두지 마세요");
fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out + "/files", { recursive: true });
const files = [], add = (p, f) => { const b = fs.readFileSync(f), s = sha(b); if (/sk-ant-[A-Za-z0-9_-]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----\\?\s*[A-Za-z0-9+/]{40}/.test(b.toString("latin1"))) throw new Error("비밀 값으로 보이는 내용: " + p); files.push({ p, size: b.length, sha: s }); fs.writeFileSync(path.join(out, "files", s.slice(0, 32) + ".gz"), zlib.gzipSync(b, { level: 9 })); };
const walk = d => { for (const e of fs.readdirSync(path.join(src, d), { withFileTypes: true })) { const p = d ? d + "/" + e.name : e.name; if (e.isDirectory()) walk(p); else if (!["package.json", "boot.cjs"].includes(p)) add(p, path.join(src, p)); } }; walk(""); if (fs.existsSync("out/helper/PrintHelper.exe")) add("PrintHelper.exe", "out/helper/PrintHelper.exe");
const S = "release/PDFEditor-Setup.exe", m = { app: APP, version, shell: +(process.env.UPDATE_SHELL || SHELL), date: new Date().toISOString().slice(0, 10), notes, files };
if (process.argv.includes("--setup")) { const b = fs.readFileSync(S); m.setup = { name: path.basename(S), size: b.length, sha: sha(b) }; for (let i = 0; i * PART < b.length; i++) fs.writeFileSync(path.join(out, "files", m.setup.sha.slice(0, 32) + "." + i), b.subarray(i * PART, (i + 1) * PART)); }
const json = Buffer.from(JSON.stringify(m)), sig = crypto.sign(null, json, crypto.createPrivateKey(key)); fs.writeFileSync(path.join(out, "latest.txt"), Buffer.concat([Buffer.from(sig.toString("base64") + "\n"), json]));
readManifest(json, sig, fs.readFileSync("desktop/update-public.pem")); console.log(`v${version}: 파일 ${files.length}개, 서명 확인됨`);
