// PDF 엔진: 문서 열기/저장/렌더링/텍스트/주석. 좌표는 모두 "화면 좌표"(페이지 왼쪽 위 원점, y 아래 방향, pt 단위).
import * as mu from "mupdf";
import { scanObjects } from "./content.js";
const { Matrix } = mu;
const RGB = mu.ColorSpace.DeviceRGB;

export const n = v => String(Math.round(v * 10000) / 10000);
export const latin1 = u8 => { let s = ""; for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192)); return s; };
export const bytes = s => { const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i) & 255; return u; };
const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const rectOf = pts => { const x = pts.map(p => p[0]), y = pts.map(p => p[1]); return [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)]; };
const quadRect = q => rectOf([[q[0], q[1]], [q[2], q[3]], [q[4], q[5]], [q[6], q[7]]]);
const mapRect = (r, m) => rectOf([apply(m, r[0], r[1]), apply(m, r[2], r[1]), apply(m, r[0], r[3]), apply(m, r[2], r[3])]);
const stripTag = s => s.replace(/^[A-Z]{6}\+/, "");
const colorOps = (c, stroke) => c && c.length ? c.map(n).join(" ") + (stroke ? [, " G", , " RG", " K"][c.length] : [, " g", , " rg", " k"][c.length]) + "\n" : "";
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const isNull = o => !o || o.isNull();

// 편집으로 쪼개진 같은 줄의 조각을 다시 한 줄로 묶고, 문단 사이에 새로 쓰인 줄을 제자리에 끼워 넣는다.
function joinLines(lines) {
  const flat = l => Math.abs(l.dir[1]) < .01 && l.dir[0] > 0, out = [];
  for (const l of lines) {
    if (flat(l)) {
      const near = k => { const y = l.chars[0].o[1], sz = l.chars[0].size; return flat(k) && Math.abs(k.chars[0].o[1] - y) < sz * .2 && Math.abs(k.chars[0].size - sz) < sz * .35 && l.bbox[0] < k.bbox[2] + sz * 1.1 && l.bbox[2] > k.bbox[0] - sz * 1.1; }; let at = -1, i;
      while ((i = out.findLastIndex(near)) >= 0) { const m = out.splice(i, 1)[0]; at = i; l.block = m.block; l.chars = [...m.chars, ...l.chars].sort((a, b) => a.o[0] - b.o[0]); l.bbox = [Math.min(m.bbox[0], l.bbox[0]), Math.min(m.bbox[1], l.bbox[1]), Math.max(m.bbox[2], l.bbox[2]), Math.max(m.bbox[3], l.bbox[3])]; l.joined = true; }
      if (at >= 0) { out.splice(at, 0, l); continue; }
      if (lines.length < 3000) { const i = out.findIndex((k, i) => { const nx = out[i + 1]; return nx && nx.block === k.block && k.bbox[1] < l.bbox[1] - 1 && nx.bbox[1] > l.bbox[1] + 1 && l.bbox[0] < k.bbox[2] && l.bbox[2] > k.bbox[0]; }); if (i >= 0) { l.block = out[i].block; out.splice(i + 1, 0, l); continue; } }
    }
    out.push(l);
  }
  for (const l of out) if (l.joined && l.chars.some(c => c.c.trim())) l.chars = l.chars.filter(c => c.c.trim()); // 조각난 줄의 공백은 간격으로 다시 계산
  for (const l of out) if (flat(l)) l.chars = l.chars.flatMap((c, i, a) => { const p = a[i - 1]; return p && p.c.trim() && c.c.trim() && c.q[0] - p.q[2] > c.size * .22 ? [{ ...c, c: " ", virtual: true, o: [p.q[2], p.o[1]], q: [p.q[2], p.q[3], c.q[0], c.q[1], p.q[6], p.q[7], c.q[4], c.q[5]] }, c] : [c]; });
  // 줄 간격·크기·왼쪽 정렬이 같고 앞줄이 폭을 꽉 채웠으면 같은 문단으로 본다
  for (let i = 1; i < out.length; i++) { const p = out[i - 1], l = out[i]; if (p.block === l.block || !flat(l) || !flat(p)) continue; const a = p.chars[0], b = l.chars[0], g = b.o[1] - a.o[1]; if (g > 0 && g < b.size * 1.95 && Math.abs(a.size - b.size) < .3 && a.font === b.font && Math.abs(p.bbox[0] - l.bbox[0]) < b.size * 1.2 && p.bbox[2] - p.bbox[0] > b.size * 18 && p.bbox[2] > l.bbox[2] - b.size * 3) { const from = l.block; for (let k = i; k < out.length && out[k].block === from; k++) out[k].block = p.block; } }
  return out;
}

export class Engine {
  constructor(assets) {
    this.docs = new Map(); this.next = 1; this.fonts = new Map(); this.fontData = new Map(Object.entries(assets.fonts || {}));
    mu.setLog({ error() { }, warning() { } });
  }
  // ───── 문서 수명 주기 ─────
  D(id) { const d = this.docs.get(id); if (!d) throw new Error("문서를 찾을 수 없습니다"); return d; }
  open({ data, name = "문서.pdf", password = "" }) {
    data = new Uint8Array(data);
    let doc, converted = false;
    const isPdf = latin1(data.subarray(0, 1024)).includes("%PDF-");
    if (isPdf) {
      try { doc = mu.Document.openDocument(data, "application/pdf"); } catch (e) { throw new Error("PDF를 열 수 없습니다. 파일이 손상되었을 수 있습니다. (" + e.message + ")"); }
      if (doc.needsPassword()) {
        if (!password) return { needPassword: true };
        if (!doc.authenticatePassword(password)) return { needPassword: true, wrong: true };
      }
    } else { doc = new mu.PDFDocument(this.convert(data, name)); converted = true; name = name.replace(/\.[^.]+$/, "") + ".pdf"; }
    return this.adopt(doc, { name, password, data: converted ? null : data, dirty: converted });
  }
  adopt(doc, { name, password = "", data = null, dirty = false }) {
    if (doc.countPages() < 1) throw new Error("페이지가 없는 PDF입니다");
    const id = this.next++, enc = doc.getMetaData("encryption");
    const perms = {}; for (const p of ["print", "copy", "edit", "annotate", "form", "assemble"]) perms[p] = doc.hasPermission(p);
    doc.enableJournal();
    const d = { id, doc, name, password, data, encrypted: !!enc && enc !== "None", perms, st: new Map(), fontRefs: new Map(), rev: 0, savedPos: dirty ? -1 : 0, fullSave: false, touchedFonts: false, resFonts: new Map() };
    this.docs.set(id, d);
    d.signed = this.signatureFields(d).some(s => s.signed);
    return { id, name, encrypted: d.encrypted, perms, signed: d.signed, repaired: doc.wasRepaired(), state: this.state(d, true) };
  }
  close({ id }) { const d = this.docs.get(id); if (d) { this.docs.delete(id); d.doc.destroy(); mu.emptyStore(); } }
  state(d, structure = true) {
    const j = d.doc.getJournal(), s = { rev: d.rev, undo: d.doc.canUndo(), redo: d.doc.canRedo(), undoName: j.steps[j.position - 1], redoName: j.steps[j.position], dirty: j.position !== d.savedPos, pageCount: d.doc.countPages() };
    if (structure) { s.pages = []; for (let i = 0; i < s.pageCount; i++) s.pages.push(this.page(d, i, p => { const b = p.getBounds(); return { w: b[2] - b[0], h: b[3] - b[1] }; })); }
    return s;
  }
  page(d, i, fn) {
    if (!(i >= 0 && i < d.doc.countPages())) throw new Error("페이지 번호가 범위를 벗어났습니다");
    const p = d.doc.loadPage(i); try { return fn(p); } finally { p.destroy(); }
  }
  // 모든 수정은 op()을 거친다: 실패하면 되돌리고, 성공하면 실행취소 단위가 된다.
  op(d, name, pages, fn) {
    if (d.nested) { const r = fn(); this.invalidate(d); return { r, touched: pages }; } // 이미 묶음 작업 안이면 한 단계로 합친다
    const j = d.doc.getJournal(); if (d.savedPos > j.position) d.savedPos = -1; // 저장 지점이 redo 쪽에 있으면 사라진다
    d.doc.beginOperation(name); d.nested = true; let r;
    try { r = fn(); d.doc.endOperation(); } catch (e) { d.doc.abandonOperation(); d.fontRefs.clear(); this.invalidate(d); throw e; } finally { d.nested = false; }
    this.invalidate(d);
    return { r, touched: pages, state: this.state(d, pages === null) };
  }
  invalidate(d) { d.rev++; d.st.clear(); d.resFonts.clear(); }
  undo({ id }) { const d = this.D(id); if (!d.doc.canUndo()) return { state: this.state(d) }; d.doc.undo(); d.fontRefs.clear(); this.invalidate(d); return { touched: null, state: this.state(d) }; }
  redo({ id }) { const d = this.D(id); if (!d.doc.canRedo()) return { state: this.state(d) }; d.doc.redo(); d.fontRefs.clear(); this.invalidate(d); return { touched: null, state: this.state(d) }; }

  // ───── 저장 ─────
  raw(d) { const c = this.clone(d), o = c.saveToBuffer("garbage=compact").asUint8Array().slice(); c.destroy(); return o; }
  // MuPDF의 saveToBuffer는 원본 문서의 실행취소 기록을 망가뜨린다. 그래서 저장은 항상 개체 단위로 복사한 사본에서 한다.
  clone(d) {
    const src = d.doc, dst = new mu.PDFDocument(), map = new Map(), queue = [];
    const conv = o => {
      if (o.isIndirect()) { const k = o.asIndirect(); let r = map.get(k); if (!r) { map.set(k, r = dst.createObject()); queue.push(k); } return r; }
      if (o.isDictionary()) { const r = dst.newDictionary(); o.forEach((v, k) => { r.put(k, conv(v)); v.destroy(); }); return r; }
      if (o.isArray()) { const r = dst.newArray(); for (let i = 0, L = o.length; i < L; i++) { const v = o.get(i); r.push(conv(v)); v.destroy(); } return r; }
      if (o.isName()) return dst.newName(o.asName()); if (o.isString()) return dst.newByteString(o.asByteString());
      if (o.isBoolean()) return dst.newBoolean(o.asBoolean()); if (o.isInteger()) return dst.newInteger(o.asNumber()); if (o.isNumber()) return dst.newReal(o.asNumber()); return dst.newNull();
    };
    const tr = src.getTrailer(); dst.getTrailer().put("Root", conv(tr.get("Root"))); if (!isNull(tr.get("Info"))) dst.getTrailer().put("Info", conv(tr.get("Info")));
    for (let q = 0; q < queue.length; q++) {
      const o = src.newIndirect(queue[q]), t = map.get(queue[q]), r = o.resolve(); if (isNull(r)) { t.writeObject(null); continue; }
      const c = conv(r); t.writeObject(c); if (o.isStream()) t.writeRawStream(o.readRawStream()); if (c !== t) c.destroy(); r.destroy(); o.destroy();
    }
    return dst;
  }
  // 저장된 바이트로 문서를 다시 연다(증분 저장·암호 유지 저장 뒤). 실행취소 기록은 비워진다.
  rebase(d, data) {
    const doc = mu.Document.openDocument(data, "application/pdf"); if (doc.needsPassword()) doc.authenticatePassword(d.password);
    d.doc.destroy(); doc.enableJournal(); Object.assign(d, { doc, data, fullSave: false, touchedFonts: false, savedPos: 0 }); d.fontRefs.clear(); this.invalidate(d); d.signed = this.signatureFields(d).some(s => s.signed);
  }
  save({ id, incremental, compress, security, markSaved = true }) {
    const d = this.D(id); let out, note = null;
    const canInc = d.data && !d.fullSave && !security && !d.newSecurity && d.doc.canBeSavedIncrementally();
    if (security) d.newSecurity = security;
    if ((incremental || d.signed) && canInc) { out = d.doc.saveToBuffer("incremental=yes").asUint8Array().slice(); this.rebase(d, out); return { data: out, note: "incremental", touched: null, state: this.state(d) }; }
    else if (d.encrypted && !d.newSecurity) { // 원래 암호(소유자 암호 포함)를 그대로 유지
      out = d.doc.saveToBuffer("garbage=compact,compress=yes").asUint8Array().slice(); this.rebase(d, out); return { data: out, note: "kept-encryption", touched: null, state: this.state(d) };
    } else {
      const sec = d.newSecurity, c = this.clone(d);
      if (d.touchedFonts) try { c.subsetFonts(); } catch { }
      let o = "garbage=compact,compress=yes" + (compress ? ",objstms=yes,compress-images=yes,compress-fonts=yes" : "");
      if (sec) {
        if (!sec.none) {
          for (const p of [sec.user, sec.owner]) if (/,/.test(p || "")) throw new Error("비밀번호에 쉼표(,)는 쓸 수 없습니다");
          let P = -4; const off = { print: 4 | 2048, edit: 8 | 1024, copy: 16, annotate: 32, form: 256 };
          for (const k in off) if (sec.perms && sec.perms[k] === false) P &= ~off[k];
          o += `,encrypt=aes-256,user-password=${sec.user || ""},owner-password=${sec.owner || sec.user},permissions=${P}`;
        }
      }
      out = c.saveToBuffer(o).asUint8Array().slice(); c.destroy(); if (d.signed) note = "signature-broken";
    }
    this.verify(d, out);
    if (markSaved) d.savedPos = d.doc.getJournal().position;
    return { data: out, note, state: this.state(d, false) };
  }
  snapshot({ id }) { const d = this.D(id); return { data: this.raw(d) }; }
  // 저장 결과를 다시 열어 페이지 수와 모든 스트림이 온전한지 확인한다. (MuPDF 1.28의 garbage=deduplicate는 스트림을 잃는 버그가 있어 쓰지 않는다.)
  verify(d, out) {
    const doc = mu.Document.openDocument(out, "application/pdf"); try {
      if (doc.needsPassword()) doc.authenticatePassword(d.newSecurity?.user || d.newSecurity?.owner || d.password); let bad = doc.countPages() !== d.doc.countPages();
      const N = doc.countObjects(); if (N < 200000) for (let i = 1; i < N && !bad; i++) { const o = doc.newIndirect(i); if (o.isDictionary()) { const L = o.get("Length"), S = o.get("Subtype"); if (!isNull(L) && !isNull(S) && /^\/(Image|Form)$/.test(S.toString()) && !o.isStream()) bad = true; } o.destroy(); }
      if (bad) throw new Error("저장 결과 검증에 실패했습니다. 원본 파일은 그대로입니다. 다른 이름으로 다시 저장해 보세요.");
    } finally { doc.destroy(); }
  }
  extract({ id, pages, name }) { return { data: this.subset(this.D(id), pages), name }; }
  subset(d, pages) {
    const c = this.clone(d); c.rearrangePages(pages); if (d.touchedFonts) try { c.subsetFonts(); } catch { }
    const o = c.saveToBuffer("garbage=compact,compress=yes").asUint8Array().slice(); c.destroy(); return o;
  }

  // ───── 렌더링 ─────
  render({ id, page, scale, clip, annots = true, widgets, mono }) {
    const d = this.D(id);
    return this.page(d, page, p => {
      const b = p.getBounds(), w = (b[2] - b[0]) * scale, h = (b[3] - b[1]) * scale;
      const box = clip ? [Math.floor(clip[0]), Math.floor(clip[1]), Math.ceil(clip[2]), Math.ceil(clip[3])] : [0, 0, Math.max(1, Math.round(w)), Math.max(1, Math.round(h))];
      const pix = new mu.Pixmap(RGB, box, true); pix.clear(255);
      const m = [scale, 0, 0, scale, -b[0] * scale, -b[1] * scale], dev = new mu.DrawDevice(m, pix);
      if (annots) p.run(dev, Matrix.identity); else { p.runPageContents(dev, Matrix.identity); if (widgets) p.runPageWidgets(dev, Matrix.identity); }
      dev.close(); dev.destroy();
      const out = { w: pix.getWidth(), h: pix.getHeight(), px: pix.getPixels().slice().buffer }; pix.destroy();
      return out;
    });
  }
  image({ id, page, dpi = 150, format = "png", quality = 85, clip }) {
    return this.page(this.D(id), page, p => {
      const s = dpi / 72, b = p.getBounds(), r = clip || [0, 0, b[2] - b[0], b[3] - b[1]];
      const pix = new mu.Pixmap(RGB, [Math.floor(r[0] * s), Math.floor(r[1] * s), Math.ceil(r[2] * s), Math.ceil(r[3] * s)], false); pix.clear(255); pix.setResolution(dpi, dpi);
      const dev = new mu.DrawDevice([s, 0, 0, s, -b[0] * s, -b[1] * s], pix); p.run(dev, Matrix.identity); dev.close();
      const data = (format === "jpg" ? pix.asJPEG(quality) : pix.asPNG()).slice(), out = { data, w: pix.getWidth(), h: pix.getHeight() }; pix.destroy(); return out;
    });
  }

  // ───── 텍스트 ─────
  stext(d, i) {
    let e = d.st.get(i); if (e) return e;
    e = this.page(d, i, p => {
      const st = p.toStructuredText("preserve-whitespace"), lines = []; let block = -1, line;
      st.walk({
        beginTextBlock() { block++; },
        beginLine(bbox, wmode, dir) { line = { block, bbox: [...bbox], dir: [...dir], wmode, chars: [] }; lines.push(line); },
        onChar(c, o, font, size, q, color) { line.chars.push({ c, o: [...o], size, q: [...q], color: [...color], font: font.getName(), bold: font.isBold(), italic: font.isItalic(), serif: font.isSerif(), mono: font.isMono() }); },
      });
      let ink = 0, ghost = 0; const dev = new mu.Device({ fillText() { ink++; }, strokeText() { ink++; }, ignoreText() { ghost++; } }); p.run(dev, Matrix.identity); dev.close();
      st.destroy(); return { scanned: ghost > 0 && !ink, lines: joinLines(lines.filter(l => l.chars.length)) };
    });
    if (d.st.size > 40) d.st.delete(d.st.keys().next().value);
    d.st.set(i, e); return e;
  }
  select({ id, page, p, q, mode = "chars" }) { // p, q가 없으면 페이지 처음/끝까지
    const { lines } = this.stext(this.D(id), page); if (!lines.length) return { quads: [], text: "" };
    const hit = pt => { let best = null; lines.forEach((l, li) => { const b = l.bbox, dx = Math.max(b[0] - pt[0], 0, pt[0] - b[2]), dy = Math.max(b[1] - pt[1], 0, pt[1] - b[3]), s = dy * 3 + dx; if (!best || s < best.s) best = { s, li }; }); const l = lines[best.li], along = v => v[0] * l.dir[0] + v[1] * l.dir[1], t = along(pt); let ci = l.chars.findIndex(c => t < (along([c.q[0], c.q[1]]) + along([c.q[2], c.q[3]])) / 2); return [best.li, ci < 0 ? l.chars.length : ci]; };
    let a = p ? hit(p) : [0, 0], b = q ? hit(q) : [lines.length - 1, 1e9]; if (a[0] > b[0] || (a[0] === b[0] && a[1] > b[1])) [a, b] = [b, a];
    if (mode === "words") { const sp = c => !c || !c.c.trim(), L = lines[a[0]].chars, R = lines[b[0]].chars; if (a[0] === b[0] && a[1] === b[1] && sp(L[a[1]]) && !sp(L[a[1] - 1])) { a = [a[0], a[1] - 1]; } let i = a[1], j = b[1]; while (i > 0 && !sp(L[i - 1])) i--; while (j < R.length && !sp(R[j])) j++; a = [a[0], i]; b = [b[0], j]; }
    if (mode === "lines") { a = [a[0], 0]; b = [b[0], 1e9]; }
    const quads = []; let text = ""; for (let i = a[0]; i <= b[0]; i++) { const cs = lines[i].chars.slice(i === a[0] ? a[1] : 0, i === b[0] ? b[1] : undefined); if (i > a[0]) text += "\n"; if (!cs.length) continue; text += cs.map(c => c.c).join(""); const f = cs[0].q, e = cs[cs.length - 1].q; quads.push([f[0], f[1], e[2], e[3], f[4], f[5], e[6], e[7]]); }
    return { quads, text };
  }
  lineText(i, d) { const { lines } = this.stext(d, i); let s = "", b = null; for (const l of lines) { if (b !== null) s += l.block === b ? "\n" : "\n\n"; s += l.chars.map(c => c.c).join("").trimEnd(); b = l.block; } return s + "\n"; }
  text({ id, pages }) { const d = this.D(id); return (pages || [...Array(d.doc.countPages()).keys()]).map(i => this.lineText(i, d)); }
  html({ id, pages }) { const d = this.D(id); return pages.map(i => this.page(d, i, p => p.toStructuredText("preserve-images,preserve-whitespace").asHTML(i + 1))); }
  pageChars(d, i) { // 검색용: 줄바꿈 정보를 포함한 평탄화된 글자 배열
    const e = this.stext(d, i); if (e.flat) return e.flat; let s = "", idx = [];
    e.lines.forEach((l, li) => { if (li) { s += "\n"; idx.push(null); } for (const ch of l.chars) for (const u of ch.c) { s += u; for (let k = 0; k < u.length; k++) idx.push([li, ch]); } });
    return e.flat = { s, idx };
  }
  pattern({ needle, matchCase, wholeWord, regex }) {
    if (!needle) throw new Error("검색어를 입력하세요");
    let src; if (regex) { try { new RegExp(needle, "u"); } catch { throw new Error("정규식이 올바르지 않습니다"); } src = needle; }
    else src = [...needle.trim()].map(c => /\s/.test(c) ? "\\s+" : esc(c) + "\\n?").join("").replace(/\\n\?(?=\\s\+)/g, "").replace(/\\n\?$/, "");
    if (wholeWord) src = "(?<![\\p{L}\\p{N}_])(?:" + src + ")(?![\\p{L}\\p{N}_])";
    return new RegExp(src, matchCase ? "gu" : "giu");
  }
  search({ id, page, ...o }) {
    const d = this.D(id), { s, idx } = this.pageChars(d, page), re = this.pattern(o), out = []; let m;
    while ((m = re.exec(s)) && out.length < 5000) {
      if (!m[0].length) { re.lastIndex++; continue; }
      const quads = []; let last = null;
      for (let k = m.index; k < m.index + m[0].length; k++) {
        const e = idx[k]; if (!e) continue; const [li, ch] = e;
        if (last && last.li === li) { last.q[2] = ch.q[2]; last.q[3] = ch.q[3]; last.q[6] = ch.q[6]; last.q[7] = ch.q[7]; } else quads.push((last = { li, q: [...ch.q] }).q);
      }
      out.push({ page, start: m.index, len: m[0].length, quads, text: m[0], before: s.slice(Math.max(0, m.index - 24), m.index).replace(/\n/g, " "), after: s.slice(m.index + m[0].length, m.index + m[0].length + 30).replace(/\n/g, " ") });
    }
    return out;
  }

  // ───── 글꼴 ─────
  addFontFile({ key, data }) { const f = new mu.Font(key, new Uint8Array(data)); this.fonts.set(key, f); return { name: f.getName() }; }
  font(key) {
    let f = this.fonts.get(key); if (f) return f;
    if (this.fontData.has(key)) f = new mu.Font({ sans: "NanumGothic", sansb: "NanumGothicBold", serif: "NanumMyeongjo" }[key] || key, this.fontData.get(key));
    else f = new mu.Font({ helv: "Helvetica", helvb: "Helvetica-Bold", times: "Times-Roman", timesb: "Times-Bold", cour: "Courier", courb: "Courier-Bold", ko: "ko" }[key] || "ko");
    this.fonts.set(key, f); return f;
  }
  // doc.addFont는 문서별 내부 캐시를 쓰는데, 실행취소로 사라진 개체를 그대로 돌려줘 글자가 깨진다. 별도 문서에 만들어 두고 매번 복사해 온다.
  embedFont(doc, key) { const L = this.fontLib ||= { doc: new mu.PDFDocument(), m: new Map() }; let r = L.m.get(key); if (!r) L.m.set(key, r = L.doc.addFont(this.font(key))); return doc.graftObject(r); }
  embedImage(doc, im) { const t = new mu.PDFDocument(), r = doc.graftObject(t.addImage(im)); t.destroy(); return r; }
  // 굵기는 전용 글꼴이 있으면 그것을, 없으면 윤곽선으로 합성한다.
  face(key, bold) { const b = { sans: "sansb", helv: "helvb", times: "timesb", cour: "courb" }[key]; return bold && b ? [b, false] : [key, !!bold]; }
  shape(text, key, size) {
    const runs = []; let w = 0;
    for (const ch of text) {
      if (ch === "\n" || ch === "\r") continue;
      const cp = ch === "\t" ? 32 : ch.codePointAt(0); let k, g = 0;
      for (k of [key, "sans", "ko"]) if ((g = this.font(k).encodeCharacter(cp)) > 0) break;
      const a = this.font(k).advanceGlyph(g) * size, r = runs[runs.length - 1];
      if (r && r.k === k) { r.g.push(g); r.w += a; } else runs.push({ k, g: [g], w: a });
      w += a;
    }
    return { runs, w };
  }
  width(text, key, size) { return this.shape(text, key, size).w; }
  wrap(text, key, size, maxW) {
    const out = [];
    for (const para of text.replace(/\r/g, "").split("\n")) {
      let cur = "";
      for (const tok of para.match(/\s+|\S+/g) || [""]) {
        if (this.width(cur + tok, key, size) <= maxW || !tok.trim()) { cur += tok; continue; }
        if (cur.trim()) { out.push(cur.trimEnd()); cur = ""; }
        for (const c of tok) { if (cur && this.width(cur + c, key, size) > maxW) { out.push(cur); cur = ""; } cur += c; }
      }
      out.push(cur.trimEnd());
    }
    return out;
  }
  fontRef(d, key, res) {
    let r = d.fontRefs.get(key); if (!r) { r = this.embedFont(d.doc, key); d.fontRefs.set(key, r); d.touchedFonts = true; }
    const name = "PEF" + r.asIndirect(); (res.Font ||= {})[name] = r; return name;
  }
  // y-아래 좌표계에서 한 줄을 그리는 연산자 문자열. u = 글줄 방향 단위벡터
  drawLine(d, res, { text, key, size, x, y, color = [0, 0, 0], bold, italic, hscale = 1, u = [1, 0], invisible, sw, alpha, ls }) {
    const [k, synth] = this.face(key, bold), { runs } = this.shape(text, k, size), v = [u[1], -u[0]], sk = italic ? .2 : 0;
    let s = "q\n" + (alpha < .995 ? this.gstate(d, res, alpha) : "") + "BT\n" + colorOps(color) + (ls ? n(ls) + " Tc\n" : "") + (invisible ? "3 Tr\n" : synth || sw ? colorOps(color, 1) + "2 Tr " + n(sw || size * .03) + " w\n" : "") + (hscale !== 1 ? n(hscale * 100) + " Tz\n" : "");
    s += [u[0], u[1], v[0] + u[0] * sk, v[1] + u[1] * sk, x, y].map(n).join(" ") + " Tm\n";
    for (const r of runs) s += "/" + this.fontRef(d, r.k, res) + " " + n(size) + " Tf <" + r.g.map(g => g.toString(16).padStart(4, "0")).join("") + "> Tj\n";
    return s + "ET\nQ\n";
  }
  // 상자 안에 여러 줄 텍스트
  drawBox(d, res, o) {
    const { text, key, size, x, y, w, align = 0, leading = 1.35, bold, wrap = true } = o, [k] = this.face(key, bold);
    const lines = wrap ? this.wrap(text, k, size, w) : text.split("\n"); let s = "", yy = y + size * .92;
    for (const l of lines) { const lw = this.width(l, k, size); s += l ? this.drawLine(d, res, { ...o, text: l, x: x + (align === 1 ? (w - lw) / 2 : align === 2 ? w - lw : 0), y: yy }) : ""; yy += size * leading; }
    return { s, h: lines.length * size * leading, lines: lines.length };
  }

  // ───── 페이지 콘텐츠 추가 ─────
  resources(d, pobj) {
    let r = pobj.get("Resources"); if (isNull(r)) { r = pobj.getInheritable("Resources"); r = isNull(r) ? pobj.put("Resources", d.doc.newDictionary()) : pobj.put("Resources", r); }
    return pobj.get("Resources");
  }
  mergeRes(d, pobj, res) {
    const R = this.resources(d, pobj);
    for (const cat in res) { let c = R.get(cat); if (isNull(c)) { R.put(cat, d.doc.newDictionary()); c = R.get(cat); } for (const k in res[cat]) c.put(k, res[cat][k]); }
  }
  gstate(d, res, opacity, blend) { const o = d.doc.addObject({ Type: "ExtGState", ca: opacity, CA: opacity, ...(blend ? { BM: blend } : {}) }), nm = "PEG" + o.asIndirect(); (res.ExtGState ||= {})[nm] = o; return "/" + nm + " gs\n"; }
  image_(d, res, data) { const im = new mu.Image(new Uint8Array(data)), o = this.embedImage(d.doc, im), nm = "PEI" + o.asIndirect(); (res.XObject ||= {})[nm] = o; return { name: nm, w: im.getWidth(), h: im.getHeight(), ref: o }; }
  addContent(d, page, ops, res, { under = false, tag = "" } = {}) {
    const po = page.getObject(), inv = Matrix.invert(page.getTransform());
    this.mergeRes(d, po, res);
    const st = d.doc.addStream(bytes("q\n" + inv.map(v => n(v)).join(" ") + " cm\n" + ops + "Q\n"), tag ? { PETag: tag } : {});
    const old = po.get("Contents"), list = []; if (!isNull(old)) { if (old.isArray()) for (let i = 0; i < old.length; i++) list.push(old.get(i)); else list.push(old); }
    if (isNull(po.get("PEWrap"))) { if (list.length) { list.unshift(d.doc.addStream(bytes("q\n"), {})); list.push(d.doc.addStream(bytes("\nQ\n"), {})); } po.put("PEWrap", true); }
    if (under) list.unshift(st); else list.push(st);
    const arr = d.doc.newArray(); for (const x of list) arr.push(x); po.put("Contents", arr);
  }
  removeTagged({ id, tag }) {
    const d = this.D(id); return this.op(d, "제거", null, () => {
      let c = 0; for (let i = 0; i < d.doc.countPages(); i++) {
        const po = d.doc.findPage(i), old = po.get("Contents"); if (isNull(old) || !old.isArray()) continue; const arr = d.doc.newArray(); let hit = 0;
        for (let k = 0; k < old.length; k++) { const s = old.get(k), t = s.get("PETag"); if (!isNull(t) && t.asName() === tag) hit++; else arr.push(s); }
        if (hit) { po.put("Contents", arr); c += hit; }
      } if (!c) throw new Error("이 프로그램으로 추가한 항목이 없습니다"); return c;
    });
  }

  // ───── 본문 텍스트 편집 ─────
  textItems({ id, page, mode = "line" }) {
    const { lines } = this.stext(this.D(id), page), out = [];
    const sty = l => { const c = l.chars.find(c => c.c.trim()) || l.chars[0]; return { size: c.size, color: c.color, font: stripTag(c.font), bold: c.bold, italic: c.italic, serif: c.serif, mono: c.mono }; };
    if (mode === "line") lines.forEach((l, i) => { const t = l.chars.map(c => c.c).join(""); if (t.trim()) out.push({ key: "l" + i, bbox: rectOf(l.chars.flatMap(c => [[c.q[0], c.q[1]], [c.q[2], c.q[3]], [c.q[4], c.q[5]], [c.q[6], c.q[7]]])), text: t.trimEnd(), dir: l.dir, ...sty(l) }); });
    else {
      const g = new Map(); lines.forEach(l => { if (!g.has(l.block)) g.set(l.block, []); g.get(l.block).push(l); });
      for (const [b, ls] of g) {
        const t = ls.map(l => l.chars.map(c => c.c).join("").trimEnd()).join(" ").replace(/-\s(?=[a-z])/g, ""); if (!t.trim()) continue;
        const y = ls.map(l => l.chars[0].o[1]), lead = ls.length > 1 ? (y[y.length - 1] - y[0]) / (ls.length - 1) : 0, s = sty(ls[0]);
        out.push({ key: "b" + b, bbox: rectOf(ls.flatMap(l => [[l.bbox[0], l.bbox[1]], [l.bbox[2], l.bbox[3]]])), text: t, dir: ls[0].dir, lead: lead > 0 ? lead / s.size : 1.35, lines: ls.length, ...s });
      }
    }
    return out;
  }
  removeChars(page, chars) {
    const qs = chars.filter(c => !c.virtual).filter(c => c.c.trim() || c.q[2] !== c.q[0]).map(({ q }) => { // 이웃 글자·윗줄을 건드리지 않도록 글자 한가운데만 지정
      const at = (u, v) => [0, 1].map(k => q[k] * (1 - u) * (1 - v) + q[2 + k] * u * (1 - v) + q[4 + k] * (1 - u) * v + q[6 + k] * u * v);
      return [...at(.3, .4), ...at(.7, .4), ...at(.3, .6), ...at(.7, .6)];
    }); if (!qs.length) return;
    const a = page.createAnnotation("Redact"); a.setQuadPoints(qs); a.applyRedaction(0, 0, 0, 0);
  }
  // 글자를 지우고, 그 여파로 밀려난 뒤쪽 글자를 원래 자리에 복원한다.
  // (MuPDF는 문자열 중간의 한 글자만 지우면 빈 자리를 메워 뒤 글자를 당긴다.) 복원에 필요한 그리기 연산자를 돌려준다.
  cut(d, i, page, chars, res) {
    this.annotate(d, i, page);
    const all = this.stext(d, i).lines.flatMap(l => l.chars.filter(c => !c.virtual).map(c => ({ ...c, u: l.dir }))), gone = new Set(chars), src = this.stext(d, i).lines.flatMap(l => l.chars.filter(c => !c.virtual)), keep = all.filter((c, k) => !gone.has(src[k]) && c.c.trim());
    this.keepLineWidth(d, page); this.removeChars(page, chars); return this.heal(d, i, page, keep, res, all.filter((c, k) => gone.has(src[k])));
  }
  // 밀리는 것은 지운 글자와 같은 줄뿐이다. 다른 줄(특히 반투명 워터마크)은 건드리지 않는다.
  heal(d, i, page, keep, res, gone) {
    const near = o => gone.some(g => Math.abs((o[0] - g.o[0]) * g.u[1] - (o[1] - g.o[1]) * g.u[0]) < g.size * .3); keep = keep.filter(c => near(c.o) && gone.some(g => g.u[0] * c.u[0] + g.u[1] * c.u[1] > .999));
    const fonts = this.pageFonts(d, page, i); let missing = keep;
    for (let turn = 0; turn < 4; turn++) {
      const now = this.page(d, i, p => { const st = p.toStructuredText("preserve-whitespace"), o = []; st.walk({ onChar(c, pt, f, size, q) { if (c.trim()) o.push({ c, o: [...pt], q: [...q] }); } }); st.destroy(); return o; }), by = new Map();
      for (const c of now) { if (!by.has(c.c)) by.set(c.c, []); by.get(c.c).push(c); }
      missing = []; for (const c of keep) { const l = by.get(c.c), k = l ? l.findIndex(x => !x.used && Math.abs(x.o[0] - c.o[0]) < .25 && Math.abs(x.o[1] - c.o[1]) < .25) : -1; if (k < 0) missing.push(c); else l[k].used = true; }
      const stray = now.filter(c => !c.used && near(c.o) && gone.some(g => { const w = [c.q[2] - c.q[0], c.q[3] - c.q[1]], L = Math.hypot(...w); return !L || (w[0] * g.u[0] + w[1] * g.u[1]) / L > .99; })); if (!stray.length) break; this.removeChars(page, stray);
    }
    return this.emitChars(d, fonts, missing, res);
  }
  // 이미 있던 글자를 각자의 자리에 원본 글꼴로 다시 쓴다(자간·커닝 유지)
  emitChars(d, fonts, chars, res) {
    let ops = "", run = null; const flush = () => { if (!run) return; const c = run[0], t = run.map(x => x.c).join(""), last = run[run.length - 1], W = Math.hypot(last.q[2] - c.o[0], last.q[3] - c.q[1]) || 1, o = this.origLine(fonts, stripTag(c.font), t, c.size);
      if (o) ops += this.origOps(d, res, o, { ...c, x: c.o[0], y: c.o[1] });
      else { const key = this.matchFont({ font: stripTag(c.font), text: t, serif: c.serif, mono: c.mono }), [k] = this.face(key, c.bold), w = this.width(t, k, c.size); ops += this.drawLine(d, res, { ...c, text: t, key, x: c.o[0], y: c.o[1], hscale: w ? Math.min(1.3, Math.max(.7, W / w)) : 1 }); } run = null; };
    for (const c of chars) { const p = run && run[run.length - 1]; if (p && !(p.font === c.font && p.size === c.size && p.sw === c.sw && p.alpha === c.alpha && String(p.color) === String(c.color) && Math.abs(c.o[0] - p.q[2]) < .06 && Math.abs(c.o[1] - p.o[1]) < .1 && c.u[1] === 0)) flush(); (run ||= []).push(c); } flush(); return ops;
  }
  origOps(d, res, o, { x, y, u, size, color, sw, alpha, ls, tz }) {
    const v = [u[1], -u[0]]; let s = "q\n" + (alpha < .995 ? this.gstate(d, res, alpha) : "") + "BT\n" + colorOps(color) + (sw ? colorOps(color, 1) + "2 Tr " + n(sw) + " w\n" : "") + (ls ? n(ls) + " Tc\n" : "") + (tz ? n(tz) + " Tz\n" : "") + [u[0], u[1], v[0], v[1], x, y].map(n).join(" ") + " Tm\n";
    for (const r of o.runs) s += "/" + r.f.res + " " + n(size) + " Tf <" + r.c.map(c => c.toString(16).padStart(r.f.bytes * 2, "0")).join("") + "> Tj\n"; return s + "ET\nQ\n";
  }
  // 글자마다 불투명도와 외곽선 두께(가짜 굵게)를 알아낸다. 텍스트 추출 결과에는 이 정보가 없다.
  annotate(d, i, page) {
    const st = this.stext(d, i); if (st.marked) return; st.marked = true; const map = new Map(), put = (text, ctm, f) => text.walk({ showGlyph(font, trm) { const m = Matrix.concat(trm, ctm), k = Math.round(m[4]) + "," + Math.round(m[5]); if (!map.has(k)) map.set(k, []); const l = map.get(k); let g = l.find(z => Math.abs(z.x - m[4]) < .05 && Math.abs(z.y - m[5]) < .05); if (!g) l.push(g = { x: m[4], y: m[5], a: 1, sw: 0 }); f(g); } });
    const dev = new mu.Device({ fillText(t, ctm, cs, c, a) { put(t, ctm, g => g.a = a); }, strokeText(t, stroke, ctm, cs, c, a) { const w = stroke.getLineWidth() * Math.sqrt(Math.abs(ctm[0] * ctm[3] - ctm[1] * ctm[2])); put(t, ctm, g => { g.sw = w; }); } }); try { page.runPageContents(dev, Matrix.identity); dev.close(); } catch { return; }
    for (const l of st.lines) for (const c of l.chars) { if (c.virtual) continue; const X = Math.round(c.o[0]), Y = Math.round(c.o[1]); find: for (const dx of [0, -1, 1]) for (const dy of [0, -1, 1]) { const g = map.get((X + dx) + "," + (Y + dy))?.find(z => Math.abs(z.x - c.o[0]) < .3 && Math.abs(z.y - c.o[1]) < .3); if (g) { if (g.a < 1) c.alpha = g.a; if (g.sw && g.sw < c.size * .15) c.sw = g.sw; break find; } } }
  }
  // MuPDF는 글자를 지울 때 스트림을 다시 쓰면서 글자 외곽선 두께(w)를 빠뜨려, 외곽선으로 굵게 만든 다른 글자의 굵기가 변한다.
  // 두께 지정을 그래픽 상태(gs)로 바꿔 두면 그대로 보존된다.
  keepLineWidth(d, page) {
    const po = page.getObject(), C = po.get("Contents"); if (isNull(C)) return; const list = C.isArray() ? Array.from({ length: C.length }, (_, k) => C.get(k)) : [C]; let src; try { src = list.map(o => o.readStream().asString()); } catch { return; }
    if (!src.some(s => /[1256]\s+Tr\b/.test(s))) return; const names = new Map(), res = {}, arr = d.doc.newArray(); let any = false;
    src.forEach((s, k) => { const edits = []; scanObjects(s, (op, args, end) => { if (op === "w" && args.length === 1 && typeof args[0] === "number" && args[0] > 0) edits.push([args.at_, end, args[0]]); }); if (!edits.length) return arr.push(list[k]); any = true; let out = "", p = 0; for (const [a, b, v] of edits) { if (!names.has(v)) { const o = d.doc.addObject({ Type: "ExtGState", LW: v }), nm = "PEW" + o.asIndirect(); names.set(v, nm); (res.ExtGState ||= {})[nm] = o; } out += s.slice(p, a) + " /" + names.get(v) + " gs "; p = b; } arr.push(d.doc.addStream(bytes(out + s.slice(p)), {})); });
    if (!any) return; this.mergeRes(d, po, res); po.put("Contents", arr);
  }
  // 원본 글꼴 재사용: 페이지 글꼴의 ToUnicode를 뒤집어 문자→코드 표를 만든다.
  pageFonts(d, page, i) {
    if (d.resFonts.has(i)) return d.resFonts.get(i);
    const out = [], F = page.getObject().getInheritable("Resources"), fd = isNull(F) ? null : F.get("Font");
    if (!isNull(fd)) fd.forEach((f, name) => {
      try {
        const type0 = f.get("Subtype").asName() === "Type0", tu = f.get("ToUnicode"); if (f.get("Subtype").asName() === "Type3" || isNull(tu) || !tu.isStream()) return;
        const map = new Map(), txt = tu.readStream().asString(), u = h => { let s = ""; for (let k = 0; k + 3 < h.length; k += 4) s += String.fromCharCode(parseInt(h.substr(k, 4), 16)); return s; };
        let len = 0; const add = (code, s, l) => { len = l / 2; if ([...s].length === 1 && !map.has(s)) map.set(s, code); };
        for (const b of txt.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) for (const m of b[1].matchAll(/<([0-9a-f]+)>\s*<([0-9a-f]+)>/gi)) add(parseInt(m[1], 16), u(m[2]), m[1].length);
        for (const b of txt.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) for (const m of b[1].matchAll(/<([0-9a-f]+)>\s*<([0-9a-f]+)>\s*(?:<([0-9a-f]+)>|\[([^\]]*)\])/gi)) {
          const lo = parseInt(m[1], 16), hi = Math.min(parseInt(m[2], 16), lo + 65535);
          if (m[3]) { const s = u(m[3]); if (s.length === 1) for (let c = lo; c <= hi; c++) add(c, String.fromCharCode(s.charCodeAt(0) + c - lo), m[1].length); }
          else [...m[4].matchAll(/<([0-9a-f]+)>/gi)].forEach((x, k) => add(lo + k, u(x[1]), m[1].length));
        }
        const wid = new Map(); let dw = 1000;
        if (type0) {
          const df = f.get("DescendantFonts").get(0), W = df.get("W"); if (!isNull(df.get("DW"))) dw = df.get("DW").asNumber();
          if (f.get("Encoding").toString() !== "/Identity-H") return;
          if (!isNull(W)) for (let k = 0; k < W.length;) { const a = W.get(k).asNumber(), b = W.get(k + 1); if (b.isArray()) { for (let z = 0; z < b.length; z++) wid.set(a + z, b.get(z).asNumber()); k += 2; } else { const w = W.get(k + 2).asNumber(); for (let z = a; z <= Math.min(b.asNumber(), a + 65535); z++) wid.set(z, w); k += 3; } }
        } else { const fc = f.get("FirstChar"), W = f.get("Widths"); if (isNull(W)) return; dw = 0; for (let k = 0; k < W.length; k++) wid.set(fc.asNumber() + k, W.get(k).asNumber()); }
        out.push({ obj: f, seen: new Map(), res: name, base: stripTag(f.get("BaseFont").asName()), map, bytes: type0 ? 2 : len || 1, w: c => (wid.get(c) ?? dw) / 1000 });
      } catch { }
    });
    d.resFonts.set(i, out); return out;
  }
  // 부분 내장 글꼴은 문자표에는 있는데 윤곽선이 비어 있는 글자가 흔하다. 실제로 그려 보고 잉크가 있는지 확인한다.
  inked(f, ch, code) {
    if (!ch.trim()) return true; if (f.seen.has(ch)) return f.seen.get(ch); let ok = false;
    try {
      const t = f.probe ||= new mu.PDFDocument(), g = f.ref ||= t.graftObject(f.obj); t.insertPage(-1, t.addPage([0, 0, 90, 90], 0, { Font: { F: g } }, `BT /F 48 Tf 20 25 Td <${code.toString(16).padStart(f.bytes * 2, "0")}> Tj ET`));
      const pg = t.loadPage(t.countPages() - 1), px = pg.toPixmap(Matrix.scale(.5, .5), mu.ColorSpace.DeviceGray, false, false); ok = px.getPixels().some(v => v < 200); px.destroy(); pg.destroy();
    } catch { }
    f.seen.set(ch, ok); return ok;
  }
  origLine(fonts, base, text, size) {
    const fs = fonts.filter(f => f.base.replace(/[ ,-]/g, "") === base.replace(/[ ,-]/g, "")); if (!fs.length) return null; const runs = []; let w = 0;
    for (const ch of text) { const f = fs.find(f => f.map.has(ch) && f.w(f.map.get(ch)) > 0 && this.inked(f, ch, f.map.get(ch))); if (!f) return null; const c = f.map.get(ch), a = f.w(c) * size; let r = runs[runs.length - 1]; if (!r || r.f !== f) runs.push(r = { f, c: [] }); r.c.push(c); w += a; }
    return { runs, w };
  }
  editText({ id, page, key, text, style }) {
    const d = this.D(id), { lines } = this.stext(d, page), items = this.textItems({ id, page, mode: key[0] === "b" ? "block" : "line" }), it = items.find(x => x.key === key);
    if (!it) throw new Error("편집할 텍스트를 찾을 수 없습니다"); text = text.replace(/\r/g, "");
    if (this.stext(d, page).scanned) throw new Error("이 페이지의 글자는 스캔 이미지입니다. OCR 글자층은 보이지 않는 검색용이라 직접 고칠 수 없습니다. ‘가리기’ 도형과 텍스트 상자를 쓰세요.");
    const st = { size: it.size, color: it.color, font: "orig", bold: it.bold, italic: it.italic, dx: 0, dy: 0, ...style };
    const fallback = st.font !== "orig" ? st.font : this.matchFont(it), info = { substituted: false, font: it.font };
    const restyle = style && ("size" in style || "color" in style || ("font" in style && style.font !== "orig") || "bold" in style || "italic" in style || style.dx || style.dy);
    return this.op(d, "텍스트 편집", [page], () => this.page(d, page, p => {
      const fonts = this.pageFonts(d, p, page), res = {}; let ops = "";
      const natural = (t, s) => { const o = st.font === "orig" ? this.origLine(fonts, it.font, t, s.size) : null; return (o ? o.w : this.width(t, this.face(fallback, s.bold)[0], s.size)) + (s.ls || 0) * [...t].length; }, measure = natural;
      const put = (t, x, y, u, s, fitW) => {
        const o = st.font === "orig" ? this.origLine(fonts, it.font, t, s.size) : null, w = natural(t, s), tz = fitW && w > 0 ? 100 * fitW / w : 0;
        if (o) { ops += this.origOps(d, res, o, { ...s, x, y, u, tz }); return w; }
        if (st.font === "orig" && t.trim()) info.substituted = true;
        if (t.trim()) ops += this.drawLine(d, res, { ...s, text: t, key: fallback, x, y, u, hscale: tz ? tz / 100 : 1 }); return w;
      };
      this.annotate(d, page, p); // 자간: 이웃한 글자 사이가 글꼴 고유 폭보다 일정하게 넓거나 좁은 정도
      const spacing = L => { const g = []; for (let k = 1; k < L.chars.length; k++) { const a = L.chars[k - 1], b = L.chars[k]; if (!a.virtual && !b.virtual && a.c.trim() && b.c.trim() && a.size === b.size) g.push(Math.hypot(b.o[0] - a.o[0], b.o[1] - a.o[1]) - Math.hypot(a.q[2] - a.q[0], a.q[3] - a.q[1])); } if (g.length < 2) return 0; g.sort((a, b) => a - b); const m = g[g.length >> 1]; return Math.abs(m) > .02 * it.size && Math.abs(m) < it.size ? m : 0; };
      const src = key[0] === "l" ? lines[+key.slice(1)] : lines.find(l => l.block === +key.slice(1)), c0 = src.chars.find(c => !c.virtual) || {}, ls = spacing(src); Object.assign(st, { ls: ls * st.size / it.size, sw: st.bold && !it.bold ? 0 : (c0.sw || 0) * st.size / it.size, alpha: c0.alpha });
      if (key[0] === "l") {
        const L = lines[+key.slice(1)], u = L.dir, ch = L.chars, old = ch.map(c => c.c);
        if (restyle || text.includes("\n")) {
          ops += this.cut(d, page, p, ch, res); text.split("\n").forEach((t, k) => put(t, ch[0].o[0] + st.dx + k * -u[1] * st.size * 1.35, ch[0].o[1] + st.dy + k * u[0] * st.size * 1.35, u, st));
        } else {
          while (old.length && !old[old.length - 1].trim()) old.pop();
          const neu = [...text.trimEnd()]; let a = 0; while (a < old.length && a < neu.length && old[a] === neu[a]) a++;
          let b = 0; while (b < old.length - a && b < neu.length - a && old[old.length - 1 - b] === neu[neu.length - 1 - b]) b++;
          const mid = neu.slice(a, neu.length - b).join(""), o0 = a < ch.length ? ch[a].o : [ch[a - 1].q[2], ch[a - 1].o[1]], tail = ch.slice(old.length - b, old.length), S = c => c ? { size: c.size, color: c.color, bold: c.bold, italic: c.italic, sw: c.sw, alpha: c.alpha, ls } : st;
          const s0 = S(ch[Math.min(a, ch.length - 1)]), len = (p1, p2) => (p2[0] - p1[0]) * u[0] + (p2[1] - p1[1]) * u[1];
          const oldW = b ? len(o0, tail[0].o) : 0, newW = mid ? measure(mid, s0) : 0;
          if (!b || Math.abs(newW - oldW) < .12 * oldW || (!mid && !oldW)) { ops += this.cut(d, page, p, ch.slice(a, old.length - b), res); if (mid) put(mid, o0[0], o0[1], u, s0, b && oldW > 0 ? oldW : 0); }
          else { ops += this.cut(d, page, p, ch.slice(a), res); const w = mid ? put(mid, o0[0], o0[1], u, s0) : 0; const sh = [o0[0] + u[0] * w - tail[0].o[0], o0[1] + u[1] * w - tail[0].o[1]]; ops += this.emitChars(d, fonts, tail.filter(c => !c.virtual).map(c => ({ ...c, u, o: [c.o[0] + sh[0], c.o[1] + sh[1]], q: c.q.map((v, k) => v + sh[k % 2]) })), res); }
        }
      } else {
        const ls = lines.filter(l => l.block === +key.slice(1)), u = ls[0].dir; ops += this.cut(d, page, p, ls.flatMap(l => l.chars), res); const o0 = ls[0].chars[0].o, W = Math.max(st.width || 0, ls.length === 1 && u[0] > .9 ? p.getBounds()[2] - o0[0] - 40 : 0, ...ls.map(l => l.bbox[2] - l.bbox[0])) + 1;
        const out = []; for (const para of text.split("\n")) { let cur = ""; for (const tok of para.match(/\s+|\S+/g) || [""]) { if (measure(cur + tok, st) <= W || !tok.trim()) cur += tok; else { if (cur.trim()) { out.push(cur.trimEnd()); cur = ""; } for (const c of tok) { if (cur && measure(cur + c, st) > W) { out.push(cur); cur = ""; } cur += c; } } } out.push(cur.trimEnd()); }
        const lead = (st.lead || it.lead) * st.size; out.forEach((t, k) => t && put(t, o0[0] + st.dx - u[1] * k * lead, o0[1] + st.dy + u[0] * k * lead, u, st));
      }
      if (ops) this.addContent(d, p, ops, res); d.fullSave = true; return info;
    }));
  }
  matchFont(it) {
    const want = it.font.replace(/[\s,_-]/g, "").toLowerCase();
    for (const [k, f] of this.fonts) if (k.startsWith("u:")) { const a = k.slice(2).replace(/[\s,_-]/g, "").toLowerCase(); if (want.startsWith(a) || a.startsWith(want)) return k; }
    if (it.mono && !/[가-힣]/.test(it.text)) return "cour"; if (/^[\x00-\xff]*$/.test(it.text)) return it.serif ? "times" : "helv";
    return it.serif && !/gothic|dotum|gulim|sans|malgun|돋움|굴림|고딕/i.test(it.font) ? "serif" : "sans";
  }
  replaceAll({ id, replacement, ...o }) {
    const d = this.D(id); let count = 0, sub = 0; const re = this.pattern(o), pages = [];
    const res = this.op(d, "모두 바꾸기", pages, () => { for (let i = 0; i < d.doc.countPages(); i++) {
      let hit = false; const cnt = this.textItems({ id, page: i });
      for (const it of cnt) { re.lastIndex = 0; const t = it.text.replace(re, m => { count++; return o.regex ? m.replace(new RegExp(re.source, re.flags.replace("g", "")), replacement) : replacement; }); if (t !== it.text) { const r = this.editText({ id, page: i, key: this.textItems({ id, page: i }).find(x => x.text === it.text && Math.abs(x.bbox[1] - it.bbox[1]) < 2 && Math.abs(x.bbox[0] - it.bbox[0]) < 2).key, text: t }); if (r.r.substituted) sub++; hit = true; } }
      if (hit) pages.push(i);
    } if (!count) throw new Error("바꿀 내용을 찾지 못했습니다"); });
    return { ...res, r: { count, sub }, state: this.state(d, false) };
  }

  // ───── 이미지·개체 편집 ─────
  objects({ id, page }) {
    const d = this.D(id); return this.page(d, page, p => { const T = p.getTransform(); return this.scan(d, p).list.map((o, i) => ({ i, kind: o.kind, rect: mapRect(o.box, Matrix.concat(o.ctm, T)), w: o.pw, h: o.ph })); });
  }
  scan(d, p) {
    const po = p.getObject(), c = po.get("Contents"); let src = ""; if (!isNull(c)) { if (c.isArray()) for (let i = 0; i < c.length; i++) src += latin1(c.get(i).readStream().asUint8Array()) + "\n"; else src = latin1(c.readStream().asUint8Array()); }
    const R = po.getInheritable("Resources"), X = isNull(R) ? null : R.get("XObject"), list = [];
    for (const o of scanObjects(src)) { const x = isNull(X) ? null : X.get(o.name); if (isNull(x)) continue; const sub = x.get("Subtype").asName(); if (sub === "Image") list.push({ ...o, kind: "image", box: [0, 0, 1, 1], ref: x, pw: x.get("Width").asNumber(), ph: x.get("Height").asNumber() }); else if (sub === "Form") { const b = [0, 1, 2, 3].map(k => x.get("BBox").get(k).asNumber()), m = x.get("Matrix"); list.push({ ...o, kind: "form", box: isNull(m) ? b : mapRect(b, [0, 1, 2, 3, 4, 5].map(k => m.get(k).asNumber())), ref: x }); } }
    return { src, list, po };
  }
  editObject({ id, page, index, rect, remove, rotate, image }) {
    const d = this.D(id); return this.op(d, remove ? "개체 삭제" : "개체 편집", [page], () => this.page(d, page, p => {
      const { src, list, po } = this.scan(d, p), o = list[index]; if (!o) throw new Error("개체를 찾을 수 없습니다"); let rep = "";
      if (!remove) {
        const T = p.getTransform(), Ti = Matrix.invert(T), r0 = mapRect(o.box, Matrix.concat(o.ctm, T)), r1 = rect || r0; let name = o.name, C = o.ctm;
        let D = [(r1[2] - r1[0]) / (r0[2] - r0[0] || 1), 0, 0, (r1[3] - r1[1]) / (r0[3] - r0[1] || 1), 0, 0]; D[4] = r1[0] - r0[0] * D[0]; D[5] = r1[1] - r0[1] * D[3];
        if (rotate) { const cx = (r1[0] + r1[2]) / 2, cy = (r1[1] + r1[3]) / 2; D = Matrix.concat(Matrix.concat(Matrix.concat(D, [1, 0, 0, 1, -cx, -cy]), rotate > 0 ? [0, 1, -1, 0, 0, 0] : [0, -1, 1, 0, 0, 0]), [1, 0, 0, 1, cx, cy]); }
        if (image) { const res = {}, im = this.image_(d, res, image); this.mergeRes(d, po, res); name = im.name; }
        const P = Matrix.concat(Matrix.concat(T, D), Ti), X = Matrix.concat(Matrix.concat(C, P), Matrix.invert(C)); rep = "q " + X.map(v => String(+v.toFixed(8))).join(" ") + " cm /" + name + " Do Q";
      } else d.fullSave = true;
      po.put("Contents", d.doc.addStream(bytes(src.slice(0, o.start) + " " + rep + " " + src.slice(o.end)), {}));
    }));
  }
  objectImage({ id, page, index }) { const d = this.D(id); return this.page(d, page, p => { const o = this.scan(d, p).list[index]; if (!o || o.kind !== "image") throw new Error("이미지가 아닙니다"); let px = d.doc.loadImage(o.ref).toPixmap(); if (!px.getColorSpace() || !px.getColorSpace().isRGB()) px = px.convertToColorSpace(RGB, false); return { data: px.asPNG().slice() }; }); }
  addImage({ id, pages, data, rect }) {
    const d = this.D(id); return this.op(d, "이미지 삽입", pages, () => { const res = {}, im = this.image_(d, res, data); for (const i of pages) this.page(d, i, p => this.addContent(d, p, `${n(rect[2] - rect[0])} 0 0 ${n(rect[1] - rect[3])} ${n(rect[0])} ${n(rect[3])} cm /${im.name} Do\n`, res)); });
  }
}
export { mu, RGB, Matrix, apply, rectOf, mapRect, quadRect, isNull, colorOps, stripTag };
