// 워커 진입점: 메시지 {i, m, a} → Engine 메서드 호출 → {i, r} 또는 {i, e}
let engine;
self.onmessage = async ({ data: { i, m, a } }) => {
  try {
    if (m === "init") {
      globalThis.$libmupdf_wasm_Module = { wasmBinary: a.wasm };
      const { Engine } = await import("./engine.js"); engine = new Engine({ fonts: a.fonts }); return postMessage({ i, r: true });
    }
    const r = await engine[m](a), t = new Set();
    if (m === "render" && a.bmp && self.createImageBitmap) { r.bmp = await createImageBitmap(new ImageData(new Uint8ClampedArray(r.px), r.w, r.h)); delete r.px; t.add(r.bmp); }
    const walk = (v, k = 0) => { if (!v || k > 4) return; if (v instanceof ArrayBuffer) t.add(v); else if (ArrayBuffer.isView(v)) { if (v.byteLength === v.buffer.byteLength) t.add(v.buffer); } else if (typeof v === "object") for (const x of Object.values(v)) if (x && typeof x === "object") walk(x, k + 1); };
    if (["render", "image", "save", "snapshot", "extract", "merge", "sign", "optimize", "rasterize", "objectImage"].includes(m)) walk(r);
    postMessage({ i, r }, [...t]);
  } catch (e) { const s = String(e?.message || e); postMessage({ i, e: /[가-힣]/.test(s) ? s : "작업 중 오류가 발생했습니다: " + s }); }
};
