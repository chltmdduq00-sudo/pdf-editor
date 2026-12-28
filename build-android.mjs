// node build-android.mjs [--debug] → release/PDFEditor.apk
// 필요: JDK, 그리고 우분투의 aapt zipalign apksigner dalvik-exchange 패키지. ANDROID_JAR는 Android 14 이상의 android.jar(또는 Robolectric android-all)
import { build } from "esbuild"; import fs from "fs"; import crypto from "crypto"; import { execFileSync } from "child_process";
const run = (f, a, o = {}) => execFileSync(f, a, { stdio: ["ignore", "pipe", "inherit"], maxBuffer: 1e9, ...o }), dbg = process.argv.includes("--debug"), JAR = process.env.ANDROID_JAR; if (!JAR || !fs.existsSync(JAR)) throw new Error("ANDROID_JAR를 지정하세요");
const { version } = JSON.parse(fs.readFileSync("package.json")), [a, b, c] = version.split(".").map(Number), code = a * 10000 + b * 100 + c;
const O = "out/android"; fs.rmSync(O, { recursive: true, force: true }); for (const d of ["assets/web", "classes", "gen"]) fs.mkdirSync(`${O}/${d}`, { recursive: true });
run("node", ["build.mjs"]);
// 화면: 웹 버전의 HTML에서 스크립트만 앱용 묶음으로 바꾼다
const app = (await build({ entryPoints: ["src/mobile.js"], bundle: true, write: false, format: "iife", target: "chrome100", charset: "utf8", minify: true, legalComments: "none", logLevel: "error" })).outputFiles[0].text;
let html = fs.readFileSync("dist/web/index.html", "utf8"); const i = html.lastIndexOf("<script>"), j = html.lastIndexOf("</script>"); html = html.slice(0, i) + '<script src="app.js"></script>' + html.slice(j + 9);
// 업데이트가 안 된 WebView는 CSS light-dark()를 모른다. 밝은색·어두운색 변수로 풀어 쓴다.
const vars = []; html = html.replace(/<style>[\s\S]*?<\/style>/, s => {
  const out = s.replace(/light-dark\(([^(),]+),([^(),]+)\)/g, (_, l, d) => { let k = vars.findIndex(v => v[0] === l && v[1] === d); if (k < 0) k = vars.push([l, d]) - 1; return `var(--ld${k})`; }), set = n => vars.map((v, k) => `--ld${k}:${v[n]}`).join(";"); if (out.includes("light-dark(")) throw new Error("못 푼 light-dark()가 있습니다");
  return out.replace("<style>", `<style>:root{${set(0)}}@media(prefers-color-scheme:dark){:root:not([data-theme=light]){${set(1)}}}:root[data-theme=dark]{${set(1)}}`);
}).replace('content="width=device-width,initial-scale=1"', 'content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover"');
fs.writeFileSync(`${O}/assets/web/index.html`, html); fs.writeFileSync(`${O}/assets/web/app.js`, app); fs.cpSync("dist/web/assets", `${O}/assets/web/assets`, { recursive: true });
run("aapt", ["package", "-f", "-m", "-J", `${O}/gen`, "-M", "android/AndroidManifest.xml", "-S", "android/res", "-A", `${O}/assets`, "-I", JAR, "-F", `${O}/base.apk`, "--version-name", version, "--version-code", String(code), "--min-sdk-version", "26", "--target-sdk-version", "34", ...(dbg ? ["--debug-mode"] : [])]);
const D = "android/java/kr/pdfeditor/app"; run("javac", ["-nowarn", "-Xlint:-options", "-encoding", "UTF-8", "--release", "8", "-classpath", JAR, "-d", `${O}/classes`, ...fs.readdirSync(D).map(f => `${D}/${f}`)]);
run("dalvik-exchange", ["--dex", "--min-sdk-version=26", `--output=${O}/classes.dex`, `${O}/classes`]); run("aapt", ["add", "base.apk", "classes.dex"], { cwd: O }); run("zipalign", ["-f", "4", `${O}/base.apk`, `${O}/aligned.apk`]);
// 서명키: 업데이트하려면 늘 같은 키여야 한다. 없으면 새로 만든다. 남에게 주면 안 된다.
const K = "android/signing"; if (!fs.existsSync(`${K}/release.p12`)) { fs.mkdirSync(K, { recursive: true, mode: 0o700 }); fs.writeFileSync(`${K}/password.txt`, crypto.randomBytes(18).toString("base64url"), { mode: 0o600 }); run("keytool", ["-genkeypair", "-keystore", `${K}/release.p12`, "-storetype", "PKCS12", "-storepass:file", `${K}/password.txt`, "-alias", "app", "-keyalg", "RSA", "-keysize", "3072", "-validity", "18250", "-dname", "CN=PDF Editor"]); }
fs.mkdirSync("release", { recursive: true }); const out = dbg ? `${O}/debug.apk` : "release/PDFEditor.apk"; run("apksigner", ["sign", "--ks", `${K}/release.p12`, "--ks-pass", `file:${K}/password.txt`, "--ks-key-alias", "app", "--min-sdk-version", "26", "--out", out, `${O}/aligned.apk`]);
console.log(out, (fs.statSync(out).size / 1e6).toFixed(1) + "MB");
