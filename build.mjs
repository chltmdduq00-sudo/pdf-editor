// node build.mjs → dist/PDF편집기.html (단일 파일, 오프라인) + dist/web/ (웹 게시용: 자산 분리)
import { build } from "esbuild"; import fs from "fs"; import zlib from "zlib";
const nm = f => new URL("node_modules/" + f, import.meta.url).pathname, rd = f => fs.readFileSync(f);
const js = async (entry, format) => (await build({ entryPoints: [entry], bundle: true, write: false, format, target: "es2022", minify: true, charset: "utf8", define: { "import.meta.url": "\"file:///x/\"" }, external: ["node:*", "fs", "module", "crypto", "path", "url"], legalComments: "none", logLevel: "error" })).outputFiles[0].text;
const engine = `(()=>{${await js("src/engine-worker.js", "esm")}\n})()`, ocr = rd(nm("tesseract.js-core/tesseract-core-simd-lstm.js")).toString() + "\n" + rd("src/ocr-worker.js"), app = (await build({ entryPoints: ["src/app.js"], bundle: true, write: false, format: "iife", target: "es2022", charset: "utf8", logLevel: "error" })).outputFiles[0].text;
const lits = ["app", "features", "panels", "tools", "viewer", "core", "ai", "desk"].map(f => rd(`src/${f}.js`)).join("\n"), used = new Set([...rd("src/index.html").toString().matchAll(/(?:data-ic="|#i-)([a-z0-9-]+)/g)].map(m => m[1]));
for (const m of lits.matchAll(/"([a-z][a-z0-9-]+)"/g)) if (fs.existsSync(nm(`lucide-static/icons/${m[1]}.svg`))) used.add(m[1]); // 문자열 중 아이콘 이름과 같은 것은 모두 포함
for (const m of lits.matchAll(/(?:\bic\(|\bghost\()"([a-z0-9-]+)"|\b(?:tool|c)\("[^"]*", "[^"]*", "([a-z0-9-]+)"/g)) used.add(m[1] || m[2]); // 직접 쓰인 이름은 없으면 빌드를 멈춘다
const icons = [...used].map(k => { const f = nm(`lucide-static/icons/${k}.svg`); if (!fs.existsSync(f)) throw new Error("아이콘 없음: " + k); return `<symbol id="i-${k}" viewBox="0 0 24 24">${rd(f).toString().replace(/<!--.*?-->/gs, "").match(/<svg[^>]*>([\s\S]*)<\/svg>/)[1].replace(/\s+/g, " ")}</symbol>`; }).join("");
const gz = b => zlib.gzipSync(b, { level: 9 }).toString("base64");
const assets = { wasm: rd(nm("mupdf/dist/mupdf-wasm.wasm")), "engine-js": Buffer.from(engine), "ocr-js": Buffer.from(ocr), "ocr-wasm": rd(nm("tesseract.js-core/tesseract-core-simd-lstm.wasm")), kor: rd("assets/kor.traineddata"), eng: rd("assets/eng.traineddata"), sans: rd("assets/NanumGothic-Regular.ttf"), sansb: rd("assets/NanumGothic-Bold.ttf"), serif: rd("assets/NanumMyeongjo-Regular.ttf") };
const page = extra => rd("src/index.html").toString().replace("/*CSS*/", () => rd("src/style.css").toString()).replace("<!--ICONS-->", () => icons).replace("<!--ASSETS-->", () => extra).replace("/*APP*/", () => app.replace(/<\/script/g, "<\\/script"));
fs.rmSync("dist", { recursive: true, force: true }); fs.mkdirSync("dist/web/assets", { recursive: true });
fs.writeFileSync("dist/PDF편집기.html", page(Object.entries(assets).map(([k, v]) => `<script type="text/plain" id="a-${k}">${gz(v)}</script>`).join("\n")));
fs.writeFileSync("dist/web/index.html", page("")); for (const k in assets) fs.writeFileSync(`dist/web/assets/${k}.txt`, gz(assets[k]));
for (const f of ["dist/PDF편집기.html", "dist/web/index.html"]) console.log(f, (fs.statSync(f).size / 1e6).toFixed(2) + "MB");
