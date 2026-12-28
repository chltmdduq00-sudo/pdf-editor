let M, api, lang;
self.onmessage = async ({ data: { i, m, a } }) => {
  try {
    if (m === "init") { M = await TesseractCore({ wasmBinary: a.wasm, print() { }, printErr() { } }); for (const k in a.langs) M.FS.writeFile("/" + k + ".traineddata", new Uint8Array(a.langs[k])); return postMessage({ i, r: true }); }
    if (!api || lang !== a.lang) { if (api) api.End(); api = new M.TessBaseAPI(); if (api.Init("/", a.lang, 1)) throw new Error("OCR 엔진을 시작하지 못했습니다"); lang = a.lang; }
    M.FS.writeFile("/input", new Uint8Array(a.image)); let best = null;
    // 3 = 자동 배치, 4 = 한 단. 자동 배치가 줄을 통째로 빠뜨리는 일이 있어 둘 다 돌리고 더 많이 읽은 쪽을 쓴다(다단 문서를 지키려고 자동 배치를 우선한다).
    for (const psm of ["3", "4"]) { api.SetVariable("tessedit_pageseg_mode", psm); api.SetVariable("preserve_interword_spaces", "1"); if (api.SetImageFile(1, 0) === 1) throw new Error("이미지를 읽을 수 없습니다"); api.Recognize(null); const r = words(api.GetTSVText(0), api.GetUTF8Text()), n = r.reduce((s, w) => s + (w.c > 60 ? w.t.length : 0), 0); if (!best || n > best.n * 1.08) best = { n, r }; }
    postMessage({ i, r: best.r });
  } catch (e) { postMessage({ i, e: String(e?.message || e) }); }
};
// 한글은 음절마다 조각나서 나온다. 띄어쓰기는 전체 텍스트 쪽이 정확하므로 그것을 따라 조각을 다시 잇는다.
function words(tsv, txt) {
  const out = []; let pos = 0; for (const l of tsv.split("\n")) { const c = l.split("\t"); if (c[0] !== "5" || !c[11]?.trim()) continue; const t = c[11].trim(); while (/\s/.test(txt[pos] || "")) pos++; const at = txt.indexOf(t, pos); if (at >= 0 && at - pos < 80) pos = at + t.length; out.push({ t, c: +c[10], k: c.slice(1, 5).join(), r: [+c[6], +c[7], +c[6] + +c[8], +c[7] + +c[9]], glue: at >= 0 && at - pos < 80 && pos < txt.length && !/\s/.test(txt[pos]) }); } return out;
}
