// 리눅스에서 묶을 때는 wine이 필요하다
// node build-desktop.mjs [--pack] → out/app (실행 코드), --pack이면 release/ 에 Windows 설치 파일
import { build } from "esbuild"; import fs from "fs"; import path from "path"; import os from "os"; import { execFileSync } from "child_process";
execFileSync("node", ["build.mjs"], { stdio: "inherit" }); fs.rmSync("out/app", { recursive: true, force: true }); fs.mkdirSync("out/app", { recursive: true });
await build({ entryPoints: { main: "desktop/main.mjs", boot: "desktop/boot.mjs" }, bundle: true, outdir: "out/app", outExtension: { ".js": ".cjs" }, loader: { ".pem": "text" }, platform: "node", format: "cjs", target: "node22", external: ["electron"], minify: true, charset: "utf8", legalComments: "none", logLevel: "error" });
fs.copyFileSync("desktop/preload.cjs", "out/app/preload.cjs"); fs.copyFileSync("desktop/icon.png", "out/app/icon.png"); fs.cpSync("dist/web", "out/app/web", { recursive: true });
// 스크립트를 파일로 빼서 보안 정책(CSP)이 화면 안 인라인 스크립트를 모두 막게 한다
const f = "out/app/web/index.html", html = fs.readFileSync(f, "utf8"), a = html.lastIndexOf("<script>"), b = html.lastIndexOf("</script>"); fs.writeFileSync("out/app/web/app.js", html.slice(a + 8, b)); fs.writeFileSync(f, html.slice(0, a) + '<script src="app.js"></script>' + html.slice(b + 9));
const { version } = JSON.parse(fs.readFileSync("package.json")), ev = JSON.parse(fs.readFileSync("node_modules/electron/package.json")).version;
fs.writeFileSync("out/app/package.json", JSON.stringify({ name: "pdf-editor-kr", productName: "PDF 편집기", version, description: "PDF 편집기", author: "PDF Editor", license: "AGPL-3.0-or-later", main: "boot.cjs" }, null, 1));
if (process.argv.includes("--pack")) {
  const { build: pack, Platform } = await import("electron-builder");
  // 프로젝트 밖으로 옮겨서 묶는다. 안에서 묶으면 electron-builder가 상위 node_modules를 통째로 넣는다
  const app = fs.mkdtempSync(path.join(os.tmpdir(), "pdfapp-")); fs.cpSync("out/app", app, { recursive: true });
  // 인쇄 도우미(C). 리눅스에서는 mingw-w64가 필요하다
  fs.mkdirSync("out/helper", { recursive: true }); execFileSync("x86_64-w64-mingw32-gcc", ["-O2", "-Wall", "-Wno-unused-parameter", "-Wno-misleading-indentation", "-municode", "-mwindows", "-static", "-s", "-o", "out/helper/PrintHelper.exe", "desktop/printhelper.c", "-lgdi32", "-lwinspool", "-lgdiplus", "-lshell32"], { stdio: "inherit" });
  await pack({ targets: Platform.WINDOWS.createTarget(process.argv.includes("--dir") ? "dir" : "nsis"), publish: "never", config: {
    appId: "kr.pdfeditor.desktop", productName: "PDF 편집기", electronVersion: ev, publish: null, directories: { app, output: "release", buildResources: "desktop" }, compression: "maximum", afterPack: c => { for (const f of ["dxcompiler.dll", "dxil.dll"]) fs.rmSync(path.join(c.appOutDir, f), { force: true }); }, // WebGPU 전용이라 뺀다
    npmRebuild: false, extraResources: [{ from: path.resolve("out/helper/PrintHelper.exe"), to: "PrintHelper.exe" }], electronLanguages: ["ko", "en-US"], files: ["**/*", "!node_modules"],
    win: { icon: "desktop/icon.ico", executableName: "PDFEditor", fileAssociations: [{ ext: "pdf", name: "PDFEditorKR.pdf", description: "PDF 문서", icon: "desktop/doc.ico", role: "Editor" }] },
    nsis: { oneClick: true, perMachine: false, artifactName: "PDFEditor-Setup.${ext}", shortcutName: "PDF 편집기", uninstallDisplayName: "PDF 편집기", include: "desktop/installer.nsh", installerLanguages: ["ko_KR"], language: "1042", createDesktopShortcut: "always", differentialPackage: false, deleteAppDataOnUninstall: false } } });
  fs.rmSync(app, { recursive: true, force: true });
  for (const x of fs.readdirSync("release")) { const s = fs.statSync("release/" + x); if (s.isFile()) console.log(x, (s.size / 1e6).toFixed(1) + "MB"); }
}
