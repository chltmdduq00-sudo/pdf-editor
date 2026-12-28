// PDF 엔진 2부: 주석, 양식, 페이지 관리, 워터마크, 보안, 서명, 변환
import forge from "node-forge";
import { PAPER, sheetPlan } from "./printplan.js";
import { Engine, mu, RGB, Matrix, apply, rectOf, mapRect, isNull, n, latin1, bytes } from "./engine-core.js";
const S = (d, s) => d.doc.newString(String(s));
const pad = (v, l = 2) => String(v).padStart(l, "0");
const arr = o => { const a = []; if (!isNull(o)) for (let i = 0; i < o.length; i++) a.push(o.get(i).asNumber()); return a; };
const n4 = v => +v.toFixed(4), Buffer_ = u => new Uint8Array(u), join = l => { const o = new Uint8Array(l.reduce((s, b) => s + b.length + 1, 0)); let p = 0; for (const b of l) { o.set(b, p); p += b.length; o[p++] = 10; } return o; };
const GEO = new Set(["Line", "Square", "Circle", "Polygon", "PolyLine", "Ink", "Highlight", "Underline", "StrikeOut", "Squiggly", "Redact"]);

class Full extends Engine {
  // ───── 주석 ─────
  annotInfo(a) {
    const o = a.getObject(), type = a.getType(), r = { id: o.asIndirect(), type, rect: a.getBounds ? a.getBounds() : a.getRect(), contents: a.getContents(), opacity: a.getOpacity(), color: a.getColor(), flags: a.getFlags() };
    try { r.author = a.hasAuthor() ? a.getAuthor() : ""; } catch { r.author = ""; }
    try { r.date = +a.getModificationDate() || 0; } catch { r.date = 0; }
    if (a.hasRect()) r.rect = a.getRect();
    if (a.hasInteriorColor()) r.fill = a.getInteriorColor();
    if (a.hasBorder()) { r.width = a.getBorderWidth(); r.dash = a.getBorderDashCount() > 0; }
    if (a.hasLine()) { r.line = a.getLine(); r.ends = a.getLineEndingStyles(); }
    if (a.hasVertices()) r.vertices = a.getVertices();
    if (a.hasQuadPoints()) r.quads = a.getQuadPoints();
    const ped = o.get("PEd"); if (!isNull(ped)) try { r.ped = JSON.parse(ped.asString()); } catch { }
    return r;
  }
  annots({ id, page }) {
    const d = this.D(id);
    return this.page(d, page, p => ({
      annots: p.getAnnotations().filter(a => a.getType() !== "Popup").map(a => this.annotInfo(a)),
      widgets: p.getWidgets().map(w => this.widgetInfo(w)),
      links: p.getLinks().map((l, i) => { const uri = l.getURI(), ext = l.isExternal(); let to = -1; if (!ext) try { to = d.doc.resolveLink(l); } catch { } return { i, rect: l.getBounds(), uri, page: ext ? -1 : to }; }),
    }));
  }
  allAnnots({ id }) { const d = this.D(id), out = []; for (let i = 0; i < d.doc.countPages(); i++) this.page(d, i, p => { for (const a of p.getAnnotations()) if (!["Popup", "Link", "Widget"].includes(a.getType())) out.push({ page: i, ...this.annotInfo(a) }); }); return out; }
  find(p, id) { const a = p.getAnnotations().find(a => a.getObject().asIndirect() === id); if (!a) throw new Error("주석을 찾을 수 없습니다"); return a; }
  style(a, s) {
    if (s.color !== undefined) a.setColor(s.color || []);
    if (s.fill !== undefined && a.hasInteriorColor()) a.setInteriorColor(s.fill || []);
    if (s.width !== undefined && a.hasBorder()) a.setBorderWidth(s.width);
    if (s.dash !== undefined && a.hasBorder()) a.setBorderDashPattern(s.dash ? [4, 3] : []);
    if (s.opacity !== undefined) a.setOpacity(s.opacity);
    if (s.contents !== undefined) a.setContents(s.contents);
    if (s.author !== undefined && a.hasAuthor()) a.setAuthor(s.author);
    if (s.ends && a.hasLineEndingStyles()) a.setLineEndingStyles(s.ends[0], s.ends[1]);
    if (s.cloud && a.hasBorderEffect()) { a.setBorderEffect("Cloudy"); a.setBorderEffectIntensity(1); }
    a.setModificationDate(new Date());
  }
  // 화면 좌표(y 아래)로 그린 모양을 주석 외형으로 등록한다. 글꼴이 파일에 내장되므로 다른 뷰어에서도 똑같이 보인다.
  setAP(d, page, a, w, h, ops, res) {
    const t = Matrix.invert(page.getTransform());
    a.setAppearance(null, null, [t[0], t[1], t[2], t[3], 0, 0], [0, 0, w, h], res, bytes(ops));
  }
  paint(d, page, a, ped, contents, opacity) { // PEd(자체 속성)를 기준으로 외형 재생성
    const r = a.getRect(), w = r[2] - r[0], h = r[3] - r[1], res = {}; let ops = "q\n" + (opacity < 1 ? this.gstate(d, res, opacity) : ""), H = h;
    if (ped.kind === "text") {
      const pd = ped.pad ?? 3, sz = ped.size;
      const b = this.drawBox(d, res, { text: contents, key: ped.font, size: sz, x: pd, y: pd, w: w - pd * 2, color: ped.color, bold: ped.bold, italic: ped.italic, align: ped.align || 0 });
      H = Math.max(ped.fixed ? h : 0, b.h + pd * 2); const bw = ped.border ? ped.bw || 1 : 0;
      if (ped.bg) ops += ped.bg.map(n).join(" ") + ` rg 0 0 ${n(w)} ${n(H)} re f\n`;
      if (bw) ops += ped.border.map(n).join(" ") + ` RG ${n(bw)} w ${n(bw / 2)} ${n(bw / 2)} ${n(w - bw)} ${n(H - bw)} re S\n`;
      ops += b.s;
    } else if (ped.kind === "stamp") {
      const c = ped.color, bw = Math.max(1.2, h * .05), lines = contents.split("\n"), key = "sansb"; let sz = h * .62 / (1 + (lines.length - 1) * .9); const mw = Math.max(...lines.map(l => this.width(l, key, 1))); sz = Math.min(sz, (w - bw * 6) / mw);
      ops += c.map(n).join(" ") + ` RG ${n(bw)} w ${round(bw / 2, bw / 2, w - bw, h - bw, h * .14)} S\n`; const tot = lines.length * sz * 1.15; let y = (h - tot) / 2 + sz * .93;
      for (const l of lines) { ops += this.drawLine(d, res, { text: l, key, size: sz, x: (w - this.width(l, key, sz)) / 2, y, color: c }); y += sz * 1.15; }
    } else if (ped.kind === "image") {
      (res.XObject ||= {}).Im = a.getObject().get("PEImg"); ops += `${n(w)} 0 0 ${n(-h)} 0 ${n(h)} cm /Im Do\n`; // 개체 번호는 저장 때 바뀌므로 참조로 보관
    }
    if (H !== h) a.setRect([r[0], r[1], r[2], r[1] + H]);
    a.getObject().put("PEd", S(d, JSON.stringify(ped))); this.setAP(d, page, a, w, H, ops + "Q\n", res);
  }
  addAnnot({ id, page, spec }) {
    const d = this.D(id);
    return this.op(d, spec.label || "주석 추가", [page], () => this.page(d, page, p => {
      const type = spec.type, a = p.createAnnotation(type); let ped = spec.ped;
      if (spec.quads) a.setQuadPoints(spec.quads); if (spec.line) a.setLine(...spec.line); if (spec.vertices) a.setVertices(spec.vertices); if (spec.ink) a.setInkList(spec.ink);
      if (spec.rect && a.hasRect()) a.setRect(spec.rect);
      this.style(a, { author: "", ...spec }); a.setCreationDate(new Date()); a.setFlags(4);
      if (type === "Text") a.setIcon(spec.icon || "Note");
      if (type === "Redact") a.getObject().put("OC", d.doc.newNull());
      if (spec.caption) a.setLineCaption(true);
      if (spec.image) { const im = this.embedImage(d.doc, new mu.Image(new Uint8Array(spec.image))); a.getObject().put("PEImg", im); ped = { kind: "image" }; }
      if (ped) { if (type === "FreeText") a.setDefaultAppearance("Helv", ped.size, ped.color); if (type === "Stamp") a.getObject().put("Name", "PEStamp"); a.update(); if (spec.rect) a.setRect(spec.rect); this.paint(d, p, a, ped, spec.contents || "", spec.opacity ?? 1); }
      else a.update();
      return a.getObject().asIndirect();
    }));
  }
  updateAnnot({ id, page, annot, patch }) {
    const d = this.D(id);
    return this.op(d, patch.rect ? "주석 이동" : "주석 수정", [page], () => this.page(d, page, p => {
      const a = this.find(p, annot), info = this.annotInfo(a); let ped = info.ped;
      const { rect, ped: pp, ...st } = patch; if (ped && pp) ped = { ...ped, ...pp };
      if (rect) this.moveAnnot(d, p, a, info, rect, !!ped);
      this.style(a, st);
      if (patch.line) a.setLine(...patch.line);
      if (ped) { if (rect && ped.kind === "text" && Math.abs((rect[3] - rect[1]) - (info.rect[3] - info.rect[1])) > .5) ped.fixed = true; this.paint(d, p, a, ped, a.getContents(), a.getOpacity()); }
      else if (GEO.has(info.type) && !this.pureMove(info.rect, rect)) a.update();
      else if (info.type === "FreeText" && Object.keys(st).length) { // 다른 프로그램이 만든 텍스트 상자 → 내장 글꼴로 다시 그림
        const da = a.getDefaultAppearance(); this.paint(d, p, a, { kind: "text", font: "sans", size: da.size || 12, color: da.color?.length === 3 ? da.color : [0, 0, 0] }, a.getContents(), a.getOpacity());
      } else if (info.type === "Text") a.update();
    }));
  }
  pureMove(a, b) { return b && Math.abs((a[2] - a[0]) - (b[2] - b[0])) < .05 && Math.abs((a[3] - a[1]) - (b[3] - b[1])) < .05; }
  moveAnnot(d, p, a, info, r1, custom) {
    const r0 = info.rect, sx = (r1[2] - r1[0]) / (r0[2] - r0[0] || 1), sy = (r1[3] - r1[1]) / (r0[3] - r0[1] || 1), f = q => [r1[0] + (q[0] - r0[0]) * sx, r1[1] + (q[1] - r0[1]) * sy];
    if (!custom && this.pureMove(r0, r1)) { const T = p.getTransform(); return this.transformObj(a.getObject(), Matrix.concat(Matrix.concat(T, [1, 0, 0, 1, r1[0] - r0[0], r1[1] - r0[1]]), Matrix.invert(T))); }
    if (a.hasLine()) return a.setLine(f(info.line[0]), f(info.line[1]));
    if (a.hasVertices()) return a.setVertices(info.vertices.map(f));
    if (a.hasInkList()) return a.setInkList(a.getInkList().map(s => s.map(f)));
    if (a.hasQuadPoints() && info.quads.length) return a.setQuadPoints(info.quads.map(q => [0, 2, 4, 6].flatMap(k => f([q[k], q[k + 1]]))));
    if (a.hasRect()) a.setRect(r1); else a.getObject().put("Rect", mapRect(r1, Matrix.invert(p.getTransform())));
  }
  transformObj(o, M) { // PDF 좌표계에서 주석 사전의 모든 기하 정보를 변환
    const pts = v => { const r = []; for (let i = 0; i + 1 < v.length; i += 2) r.push(...apply(M, v[i], v[i + 1])); return r; };
    const R = arr(o.get("Rect")); if (R.length === 4) o.put("Rect", mapRect(R, M));
    for (const k of ["QuadPoints", "Vertices", "L", "CL"]) if (!isNull(o.get(k))) o.put(k, pts(arr(o.get(k))));
    const ink = o.get("InkList"); if (!isNull(ink)) { const l = []; for (let i = 0; i < ink.length; i++) l.push(pts(arr(ink.get(i)))); o.put("InkList", l); }
  }
  deleteAnnots({ id, page, annots }) { const d = this.D(id); return this.op(d, "주석 삭제", [page], () => this.page(d, page, p => { for (const x of annots) p.deleteAnnotation(this.find(p, x)); })); }
  copyAnnot({ id, page, annot, toPage, dx = 12, dy = 12 }) {
    const d = this.D(id); return this.op(d, "주석 복제", [toPage], () => {
      const src = this.page(d, page, p => this.find(p, annot).getObject()), c = d.doc.newDictionary(); src.forEach((v, k) => { if (!["P", "Popup", "NM", "IRT"].includes(k)) c.put(k, v); });
      const ref = d.doc.addObject(c); this.page(d, toPage, p => { const T = p.getTransform(); this.transformObj(ref, Matrix.concat(Matrix.concat(T, [1, 0, 0, 1, dx, dy]), Matrix.invert(T))); const po = p.getObject(); ref.put("P", po); this.pushTo(d, po, "Annots", ref); }); return ref.asIndirect();
    });
  }
  pushTo(d, o, key, v) { const old = o.get(key), a = d.doc.newArray(); if (!isNull(old)) for (let i = 0; i < old.length; i++) a.push(old.get(i)); a.push(v); o.put(key, a); }
  flatten({ id, annots = true, widgets = true }) { const d = this.D(id); return this.op(d, "병합(평면화)", null, () => d.doc.bake(annots, widgets)); }
  clearAnnots({ id }) { const d = this.D(id); return this.op(d, "모든 주석 삭제", null, () => { for (let i = 0; i < d.doc.countPages(); i++) this.page(d, i, p => { for (const a of [...p.getAnnotations()]) if (!["Link", "Widget"].includes(a.getType())) p.deleteAnnotation(a); }); }); }

  // ───── 영구 삭제(redaction) ─────
  applyRedactions({ id, black = true }) {
    const d = this.D(id), pages = []; for (let i = 0; i < d.doc.countPages(); i++) this.page(d, i, p => { if (p.getAnnotations().some(a => a.getType() === "Redact")) pages.push(i); });
    if (!pages.length) throw new Error("영구 삭제로 표시된 영역이 없습니다");
    return this.op(d, "영구 삭제 적용", pages, () => { for (const i of pages) this.page(d, i, p => {
      const zones = p.getAnnotations().filter(a => a.getType() === "Redact").flatMap(a => a.getQuadPoints().length ? a.getQuadPoints().map(q => [Math.min(q[0], q[4]), Math.min(q[1], q[3]), Math.max(q[2], q[6]), Math.max(q[5], q[7])]) : [a.getRect()]), st = this.stext(d, i); this.annotate(d, i, p);
      const every = st.lines.flatMap(l => l.chars.filter(c => !c.virtual && c.c.trim()).map(c => ({ ...c, u: l.dir }))), keep = every.filter(c => { const b = [Math.min(c.q[0], c.q[4]), Math.min(c.q[1], c.q[3]), Math.max(c.q[2], c.q[6]), Math.max(c.q[5], c.q[7])]; return !zones.some(z => b[0] < z[2] && b[2] > z[0] && b[1] < z[3] && b[3] > z[1]); });
      this.annotate(d, i, p); this.keepLineWidth(d, p); p.applyRedactions(black, 2, 2, 0); if (st.scanned) return; const res = {}, kept = new Set(keep), ops = this.heal(d, i, p, keep, res, every.filter(c => !kept.has(c))); if (ops) this.addContent(d, p, ops, res);
    }); d.fullSave = true; return pages.length; });
  }
  markRedact({ id, hits }) {
    const d = this.D(id), by = new Map(); for (const h of hits) by.set(h.page, [...(by.get(h.page) || []), h]);
    return this.op(d, "삭제 표시", [...by.keys()], () => { for (const [i, hs] of by) this.page(d, i, p => { for (const h of hs) { const a = p.createAnnotation("Redact"); a.setQuadPoints(h.quads.map(q => { const v = [...q], h = (q[5] - q[1]) * .12; if (h > 0) { v[1] += h; v[3] += h; v[5] -= h; v[7] -= h; } return v; })); a.setColor([1, 0, 0]); a.update(); } }); return hits.length; });
  }
  markup({ id, page, kind, quads, color, opacity, author, contents = "" }) { return this.addAnnot({ id, page, spec: { type: kind, quads, color, opacity, author, contents, label: "텍스트 마크업" } }); }

  // ───── 링크·책갈피·첨부·레이어 ─────
  addLink({ id, page, rect, uri, toPage }) { const d = this.D(id); return this.op(d, "링크 추가", [page], () => this.page(d, page, p => { p.createLink(rect, toPage >= 0 ? `#page=${toPage + 1}&view=Fit` : uri); })); }
  deleteLink({ id, page, index }) { const d = this.D(id); return this.op(d, "링크 삭제", [page], () => this.page(d, page, p => p.deleteLink(p.getLinks()[index]))); }
  outline({ id }) { const f = l => (l || []).map(o => ({ title: o.title || "", page: o.page ?? -1, uri: o.uri, open: o.open, kids: f(o.down) })); try { return f(this.D(id).doc.loadOutline()); } catch { return []; } }
  setOutline({ id, tree }) {
    const d = this.D(id); return this.op(d, "책갈피 편집", [], () => {
      const root = d.doc.getTrailer().get("Root"); if (!tree.length) { root.delete("Outlines"); return; }
      const top = d.doc.addObject({ Type: "Outlines" }), build = (list, parent) => {
        const refs = list.map(() => d.doc.addObject({})); let c = 0;
        list.forEach((it, i) => { const o = refs[i]; o.put("Title", S(d, it.title)); o.put("Parent", parent); if (i) o.put("Prev", refs[i - 1]); if (i < refs.length - 1) o.put("Next", refs[i + 1]);
          if (it.page >= 0 && it.page < d.doc.countPages()) o.put("Dest", [d.doc.findPage(it.page), "XYZ", null, null, null]); else if (it.uri) o.put("A", { S: "URI", URI: S(d, it.uri) });
          c++; if (it.kids?.length) { const k = build(it.kids, o); o.put("Count", it.open === false ? -k : k); if (it.open !== false) c += k; } });
        parent.put("First", refs[0]); parent.put("Last", refs[refs.length - 1]); return c;
      }; top.put("Count", build(tree, top)); root.put("Outlines", top);
    });
  }
  attachments({ id }) { const d = this.D(id), e = d.doc.getEmbeddedFiles(); return Object.keys(e).map(k => { let size = 0; try { size = d.doc.getEmbeddedFileContents(e[k])?.length || 0; } catch { } return { name: k, size }; }); }
  addAttachment({ id, name, mime, data }) { const d = this.D(id); return this.op(d, "파일 첨부", [], () => { const t = new Date(); const u = new Uint8Array(data), date = S(d, `D:${t.getFullYear()}${pad(t.getMonth() + 1)}${pad(t.getDate())}${pad(t.getHours())}${pad(t.getMinutes())}${pad(t.getSeconds())}`), f = d.doc.addStream(u, { Type: "EmbeddedFile", Subtype: mime || "application/octet-stream", Params: { Size: u.length, ModDate: date } });
    d.doc.insertEmbeddedFile(name, d.doc.addObject({ Type: "Filespec", F: S(d, name), UF: S(d, name), EF: { F: f, UF: f } })); }); }
  getAttachment({ id, name }) { const d = this.D(id); return { data: d.doc.getEmbeddedFileContents(d.doc.getEmbeddedFiles()[name]).asUint8Array().slice() }; }
  deleteAttachment({ id, name }) { const d = this.D(id); return this.op(d, "첨부 삭제", [], () => { d.doc.deleteEmbeddedFile(name); d.fullSave = true; }); }
  layers({ id }) { const d = this.D(id), o = []; for (let i = 0; i < d.doc.countLayers(); i++) o.push({ i, name: d.doc.getLayerName(i), on: d.doc.isLayerVisible(i) }); return o; }
  setLayer({ id, index, on }) { const d = this.D(id); d.doc.setLayerVisible(index, on); this.invalidate(d); return { touched: null, state: this.state(d, false) }; }
  meta({ id }) { const d = this.D(id), g = k => d.doc.getMetaData("info:" + k) || "", v = d.doc.getVersion(); return { Title: g("Title"), Author: g("Author"), Subject: g("Subject"), Keywords: g("Keywords"), Creator: g("Creator"), Producer: g("Producer"), CreationDate: g("CreationDate"), ModDate: g("ModDate"), version: (v / 10).toFixed(1), encryption: d.doc.getMetaData("encryption") || "없음", objects: d.doc.countObjects() }; }
  setMeta({ id, meta }) { const d = this.D(id); return this.op(d, "문서 속성", [], () => { for (const k in meta) d.doc.setMetaData("info:" + k, meta[k]); }); }

  // ───── 양식 ─────
  widgetInfo(w) {
    const t = w.getFieldType(), o = w.getObject(), r = { id: o.asIndirect(), type: t, rect: w.getRect(), name: w.getName(), label: w.getLabel(), value: "", ro: w.isReadOnly() };
    try { r.value = w.getValue(); } catch { }
    if (t === "text") { r.multi = w.isMultiline(); r.max = w.getMaxLen(); r.pw = w.isPassword(); r.comb = w.isComb(); }
    if (t === "combobox" || t === "listbox") r.options = w.getOptions();
    if (t === "checkbox" || t === "radiobutton") { const as = o.get("AS"); r.on = !isNull(as) && as.asName() !== "Off"; if (t === "radiobutton") { const N = o.get("AP"); if (!isNull(N) && !isNull(N.get("N"))) N.get("N").forEach((_, k) => { if (k !== "Off") r.opt = k; }); } }
    if (t === "signature") r.signed = !isNull(o.getInheritable("V")) && o.getInheritable("V").isDictionary();
    return r;
  }
  acro(d) { const root = d.doc.getTrailer().get("Root"); let f = root.get("AcroForm"); if (isNull(f)) { root.put("AcroForm", d.doc.addObject({ Fields: [], DR: { Font: { Helv: d.doc.addObject({ Type: "Font", Subtype: "Type1", BaseFont: "Helvetica", Encoding: "WinAnsiEncoding" }) } }, DA: S(d, "/Helv 0 Tf 0 g") })); f = root.get("AcroForm"); } if (isNull(f.get("Fields"))) f.put("Fields", d.doc.newArray()); return f; }
  fillWidget({ id, page, widget, value }) {
    const d = this.D(id); return this.op(d, "양식 입력", null, () => this.page(d, page, p => {
      const w = p.getWidgets().find(w => w.getObject().asIndirect() === widget); if (!w) throw new Error("양식 필드를 찾을 수 없습니다"); this.setWidget(d, p, w, value);
    }));
  }
  setWidget(d, p, w, value) {
    const t = w.getFieldType();
    if (t === "checkbox" || t === "radiobutton") { const as = w.getObject().get("AS"), on = !isNull(as) && as.asName() !== "Off"; if (on !== !!value) w.toggle(); w.update(); return; }
    if (t === "text") w.setTextValue(value); else if (t === "combobox" || t === "listbox") w.setChoiceValue(value); else return;
    w.update(); const o = w.getObject(), par = o.get("Parent"), kids = !isNull(par) && isNull(o.get("T")) ? par.get("Kids") : null, targets = []; if (isNull(kids)) targets.push(o); else for (let i = 0; i < kids.length; i++) targets.push(kids.get(i));
    const af = d.doc.getTrailer().get("Root").get("AcroForm"); if (!isNull(af) && !isNull(af.get("NeedAppearances"))) af.delete("NeedAppearances");
    if (/[^\x00-\x7e]/.test(value)) for (const k of targets) this.widgetAP(d, k, value, w); // 한글 값은 내장 글꼴로 외형 생성
  }
  widgetAP(d, o, value, w) {
    const R = arr(o.get("Rect")), rot = isNull(o.get("MK")) || isNull(o.get("MK").get("R")) ? 0 : o.get("MK").get("R").asNumber(), W = Math.abs(rot % 180 ? R[3] - R[1] : R[2] - R[0]), H = Math.abs(rot % 180 ? R[2] - R[0] : R[3] - R[1]), res = {};
    let da = o.getInheritable("DA"); if (isNull(da)) da = d.doc.getTrailer().get("Root").get("AcroForm").get("DA"); da = isNull(da) ? "" : da.asString(); const multi = w.getFieldType() === "text" && w.isMultiline(), max = w.getMaxLen?.() || 0;
    let size = parseFloat((da.match(/([\d.]+)\s+Tf/) || [])[1]) || 0; if (!size) size = multi ? 11 : Math.min(12, H * .68);
    const cm = da.match(/((?:[\d.]+\s+)+)(g|rg|k)\b/), color = cm ? cm[1].trim().split(/\s+/).map(Number) : [0], q = o.getInheritable("Q"), align = isNull(q) ? 0 : q.asNumber(); let s = "q\n";
    const mk = o.get("MK"); if (!isNull(mk)) { const bg = arr(mk.get("BG")), bc = arr(mk.get("BC")); if (bg.length) s += bg.map(n).join(" ") + [, " g", , " rg", " k"][bg.length] + ` 0 0 ${n(W)} ${n(H)} re f\n`; if (bc.length) s += bc.map(n).join(" ") + [, " G", , " RG", " K"][bc.length] + ` 1 w .5 .5 ${n(W - 1)} ${n(H - 1)} re S\n`; }
    s += `/Tx BMC q 1 1 ${n(W - 2)} ${n(H - 2)} re W n\n`; if (w.getFieldType() === "text" && w.isPassword()) value = "*".repeat(value.length);
    if (w.getFieldType() === "text" && w.isComb() && max) [...value].forEach((c, i) => s += this.drawLine(d, res, { text: c, key: "sans", size, x: W / max * (i + .5) - this.width(c, "sans", size) / 2, y: H / 2 + size * .36, color }));
    else if (multi) s += this.drawBox(d, res, { text: value, key: "sans", size, x: 3, y: 2, w: W - 6, color, align, leading: 1.25 }).s;
    else { const tw = this.width(value, "sans", size), k = tw > W - 4 && !parseFloat((da.match(/([\d.]+)\s+Tf/) || [])[1]) ? (W - 4) / tw : 1; s += this.drawLine(d, res, { text: value, key: "sans", size: size * k, x: align === 1 ? (W - tw * k) / 2 : align === 2 ? W - 2 - tw * k : 2, y: H / 2 + size * k * .36, color }); }
    // 외형은 y-위 좌표계여야 하므로 행렬로 뒤집는다
    const ap = d.doc.addStream(bytes(`q 1 0 0 -1 0 ${n(H)} cm\n` + s + "Q EMC Q\nQ\n"), { Type: "XObject", Subtype: "Form", BBox: [0, 0, W, H], Resources: res, ...(rot ? { Matrix: { 90: [0, 1, -1, 0, H, 0], 180: [-1, 0, 0, -1, W, H], 270: [0, -1, 1, 0, 0, W] }[rot] } : {}) }); o.put("AP", { N: ap });
  }
  addField({ id, page, rect, kind, name, options = [], multi, required, value, tip }) {
    const d = this.D(id); if (!name) throw new Error("필드 이름을 입력하세요");
    return this.op(d, "양식 필드 추가", null, () => this.page(d, page, p => {
      const f = this.acro(d), F = f.get("Fields"), T = Matrix.invert(p.getTransform()), R = mapRect(rect, T), W = R[2] - R[0], H = R[3] - R[1];
      const o = { Type: "Annot", Subtype: "Widget", Rect: R, F: 4, P: p.getObject(), DA: S(d, "/Helv 0 Tf 0 g"), MK: { BC: [.45], BG: [1] }, Ff: required ? 2 : 0 };
      const box = extra => d.doc.addStream(`1 g 0 0 ${n(W)} ${n(H)} re f .45 G 1 w .5 .5 ${n(W - 1)} ${n(H - 1)} re S\n${extra}`, { Type: "XObject", Subtype: "Form", BBox: [0, 0, W, H], Resources: {} });
      if (kind !== "radio") for (let i = 0; i < F.length; i++) { const t = F.get(i).get("T"); if (!isNull(t) && t.asString() === name) throw new Error("같은 이름의 필드가 이미 있습니다: " + name); }
      if (tip) o.TU = S(d, tip);
      if (kind === "text") { o.FT = "Tx"; if (multi) o.Ff |= 4096; o.AP = { N: box("") }; }
      if (kind === "combo") { if (!options.length) throw new Error("선택 항목을 입력하세요"); o.FT = "Ch"; o.Ff |= 131072; o.Opt = options.map(x => S(d, x)); o.AP = { N: box("") }; }
      if (kind === "sign") { o.FT = "Sig"; o.AP = { N: box("") }; }
      if (kind === "check") { o.FT = "Btn"; o.AS = "Off"; o.V = "Off"; const m = Math.min(W, H); o.AP = { N: { Yes: box(`0 g ${n(m * .13)} w 1 J 1 j ${n(W * .24)} ${n(H * .52)} m ${n(W * .43)} ${n(H * .28)} l ${n(W * .78)} ${n(H * .74)} l S`), Off: box("") } }; }
      if (kind === "radio") {
        o.FT = "Btn"; o.AS = "Off"; const val = (value || "opt" + Date.now()).replace(/[^\w]/g, "_") || "opt", r = Math.min(W, H) / 2 - 1, cx = W / 2, cy = H / 2, k = .5523, c = q => `${n(cx + q)} ${n(cy)} m ${n(cx + q)} ${n(cy + q * k)} ${n(cx + q * k)} ${n(cy + q)} ${n(cx)} ${n(cy + q)} c ${n(cx - q * k)} ${n(cy + q)} ${n(cx - q)} ${n(cy + q * k)} ${n(cx - q)} ${n(cy)} c ${n(cx - q)} ${n(cy - q * k)} ${n(cx - q * k)} ${n(cy - q)} ${n(cx)} ${n(cy - q)} c ${n(cx + q * k)} ${n(cy - q)} ${n(cx + q)} ${n(cy - q * k)} ${n(cx + q)} ${n(cy)} c h`;
        const ap = x => d.doc.addStream(`1 g .45 G 1 w ${c(r)} B ${x}`, { Type: "XObject", Subtype: "Form", BBox: [0, 0, W, H], Resources: {} }); o.AP = { N: { [val]: ap("0 g " + c(r * .5) + " f"), Off: ap("") } };
        let par = null; for (let i = 0; i < F.length; i++) { const t = F.get(i).get("T"); if (!isNull(t) && t.asString() === name) par = F.get(i); }
        if (par && isNull(par.get("Kids"))) throw new Error("같은 이름의 필드가 이미 있습니다: " + name);
        if (!par) { par = d.doc.addObject({ FT: "Btn", Ff: 32768 | 16384, T: S(d, name), V: "Off", Kids: [] }); this.pushTo(d, f, "Fields", par); }
        delete o.Ff; delete o.FT; o.Parent = par; const ref = d.doc.addObject(o); this.pushTo(d, par, "Kids", ref); this.pushTo(d, p.getObject(), "Annots", ref); return ref.asIndirect();
      }
      o.T = S(d, name); const ref = d.doc.addObject(o); this.pushTo(d, f, "Fields", ref); this.pushTo(d, p.getObject(), "Annots", ref); return ref.asIndirect();
    }));
  }
  deleteField({ id, page, widget }) {
    const d = this.D(id); return this.op(d, "양식 필드 삭제", null, () => this.page(d, page, p => {
      const drop = (o, key) => { const a = o.get(key); if (isNull(a)) return; const b = d.doc.newArray(); for (let i = 0; i < a.length; i++) if (a.get(i).asIndirect() !== widget) b.push(a.get(i)); o.put(key, b); };
      const o = d.doc.newIndirect(widget), par = o.get("Parent"); drop(p.getObject(), "Annots"); drop(this.acro(d), "Fields"); if (!isNull(par)) drop(par, "Kids");
    }));
  }
  updateField({ id, page, widget, rect }) { const d = this.D(id); return this.op(d, "양식 필드 이동", [page], () => this.page(d, page, p => { d.doc.newIndirect(widget).put("Rect", mapRect(rect, Matrix.invert(p.getTransform()))); })); }
  formData({ id }) { const d = this.D(id), o = {}; for (let i = 0; i < d.doc.countPages(); i++) this.page(d, i, p => { for (const w of p.getWidgets()) { const f = this.widgetInfo(w); if (f.type === "signature" || f.type === "button") continue; o[f.name] = f.type === "checkbox" ? f.on : f.type === "radiobutton" ? (f.on ? w.getObject().get("AS").asName() : o[f.name] ?? "") : f.value; } }); return o; }
  importForm({ id, data }) {
    const d = this.D(id); return this.op(d, "양식 데이터 가져오기", null, () => { let c = 0; for (let i = 0; i < d.doc.countPages(); i++) this.page(d, i, p => { for (const w of p.getWidgets()) { const nm = w.getName(), t = w.getFieldType(); if (!(nm in data)) continue; const v = data[nm]; if (t === "radiobutton") { let on = false; w.getObject().get("AP").get("N").forEach((_, k) => { if (k === v) on = true; }); if (on) { this.setWidget(d, p, w, true); c++; } } else { this.setWidget(d, p, w, t === "checkbox" ? !!v : String(v)); c++; } } }); return c; });
  }
  resetForm({ id }) { const d = this.D(id); return this.op(d, "양식 초기화", null, () => { for (let i = 0; i < d.doc.countPages(); i++) this.page(d, i, p => { for (const w of p.getWidgets()) { const t = w.getFieldType(), dv = w.getObject().getInheritable("DV"); this.setWidget(d, p, w, t === "checkbox" || t === "radiobutton" ? false : isNull(dv) || !dv.isString() ? "" : dv.asString()); } }); }); }

  // ───── 페이지 ─────
  rearrange({ id, order, label = "페이지 순서 변경" }) { const d = this.D(id); if (!order.length) throw new Error("모든 페이지를 삭제할 수는 없습니다"); return this.op(d, label, null, () => d.doc.rearrangePages(order)); }
  duplicate({ id, pages }) {
    const d = this.D(id); return this.op(d, "페이지 복제", null, () => { for (const i of [...pages].sort((a, b) => b - a)) { const src = d.doc.findPage(i), c = d.doc.newDictionary(); for (const k of ["Type", "Contents", "Annots"]) if (!isNull(src.get(k))) c.put(k, src.get(k)); for (const k of ["Resources", "MediaBox", "CropBox", "Rotate"]) if (!isNull(src.getInheritable(k))) c.put(k, src.getInheritable(k));
      const ref = d.doc.addObject(c), an = src.get("Annots"); if (!isNull(an)) { const a = d.doc.newArray(); for (let k = 0; k < an.length; k++) { const x = an.get(k), y = d.doc.newDictionary(); if (["Popup", "Widget"].includes(x.get("Subtype").asName())) continue; x.forEach((v, kk) => { if (!["P", "Popup", "NM", "IRT"].includes(kk)) y.put(kk, v); }); y.put("P", ref); a.push(d.doc.addObject(y)); } ref.put("Annots", a); } d.doc.insertPage(i + 1, ref); } });
  }
  rotate({ id, pages, by }) { const d = this.D(id); return this.op(d, "페이지 회전", null, () => { for (const i of pages) { const o = d.doc.findPage(i), r = o.getInheritable("Rotate"); o.put("Rotate", (((isNull(r) ? 0 : r.asNumber()) + by) % 360 + 360) % 360); } }); }
  insertBlank({ id, at, count = 1, w = 595.28, h = 841.89 }) { const d = this.D(id); return this.op(d, "빈 페이지 삽입", null, () => { for (let i = 0; i < count; i++) d.doc.insertPage(at, d.doc.addPage([0, 0, w, h], 0, {}, "")); }); }
  crop({ id, pages, rect, margins }) {
    const d = this.D(id); return this.op(d, "페이지 자르기", null, () => { for (const i of pages) this.page(d, i, p => { const b = p.getBounds(), T = Matrix.invert(p.getTransform()); let r = rect || [margins[3], margins[0], b[2] - margins[1], b[3] - margins[2]]; r = [Math.max(r[0], 0), Math.max(r[1], 0), Math.min(r[2], b[2]), Math.min(r[3], b[3])]; if (r[2] - r[0] < 10 || r[3] - r[1] < 10) throw new Error("자를 영역이 너무 작습니다"); p.getObject().put("CropBox", mapRect(r, T)); }); });
  }
  uncrop({ id, pages }) { const d = this.D(id); return this.op(d, "자르기 해제", null, () => { for (const i of pages) { const o = d.doc.findPage(i); o.put("CropBox", o.getInheritable("MediaBox")); } }); }
  resize({ id, pages, size, landscape, fit = true }) {
    const d = this.D(id); return this.op(d, "페이지 크기 변경", null, () => { for (const i of pages) this.page(d, i, p => {
      const o = p.getObject(), rot = isNull(o.getInheritable("Rotate")) ? 0 : o.getInheritable("Rotate").asNumber(); let [W, H] = Array.isArray(size) ? size : PAPER[size]; const b = p.getBounds(), land = landscape === "auto" ? b[2] > b[3] : !!landscape; if (land !== W > H) [W, H] = [H, W]; if (rot % 180) [W, H] = [H, W];
      const c = isNull(o.getInheritable("CropBox")) ? arr(o.getInheritable("MediaBox")) : arr(o.getInheritable("CropBox")), cw = c[2] - c[0], ch = c[3] - c[1], s = fit ? Math.min(W / cw, H / ch) : 1, M = [s, 0, 0, s, (W - cw * s) / 2 - c[0] * s, (H - ch * s) / 2 - c[1] * s];
      const old = o.get("Contents"), a = d.doc.newArray(); a.push(d.doc.addStream(`q ${M.map(n).join(" ")} cm\n${c.slice(0, 2).map(n).join(" ")} ${n(cw)} ${n(ch)} re W n\n`, {})); if (!isNull(old)) { if (old.isArray()) for (let k = 0; k < old.length; k++) a.push(old.get(k)); else a.push(old); } a.push(d.doc.addStream("\nQ\n", {})); o.put("Contents", a);
      const an = o.get("Annots"); if (!isNull(an)) for (let k = 0; k < an.length; k++) this.transformObj(an.get(k), M);
      o.put("MediaBox", [0, 0, W, H]); for (const k of ["CropBox", "TrimBox", "BleedBox", "ArtBox"]) if (!isNull(o.getInheritable(k))) o.put(k, [0, 0, W, H]);
    }); });
  }
  // 인쇄용 배치: 고른 용지 크기의 새 문서에 원본 쪽을 벡터 그대로 얹는다. margin·gap은 pt, paper는 이름 또는 [가로, 세로] 또는 null(원본 크기)
  printLayout({ id, pages, paper = "A4", orient = "auto", scale = "fit", margin = 14.17, nup = 1, annots = true }) {
    const d = this.D(id), src = this.clone(d), out = new mu.PDFDocument(), g = out.newGraftMap(), items = [], N = +nup; let first = null;
    try {
      src.rearrangePages(pages);
      for (let i = 0; i < pages.length; i++) { const l = src.findPage(i).get("Annots"); if (isNull(l) || !l.isArray()) continue; for (let k = l.length - 1; k >= 0; k--) { const f = l.get(k).get("F"), v = isNull(f) ? 0 : f.asNumber(); if (v & 2 || (v & 32 && !(v & 4))) l.delete(k); } } // 숨긴 항목은 인쇄하지 않는다
      src.bake(!!annots, true);
      for (let i = 0; i < pages.length; i++) {
        const o = src.findPage(i), num = k => { const v = o.getInheritable(k); return isNull(v) ? 0 : v.asNumber(); }, box = v => { const a = arr(v); return [Math.min(a[0], a[2]), Math.min(a[1], a[3]), Math.max(a[0], a[2]), Math.max(a[1], a[3])]; };
        const mb = isNull(o.getInheritable("MediaBox")) ? [0, 0, 612, 792] : box(o.getInheritable("MediaBox")); if (mb[2] - mb[0] < 1 || mb[3] - mb[1] < 1) mb.splice(0, 4, 0, 0, 612, 792); let c = mb; if (!isNull(o.getInheritable("CropBox"))) { const k = box(o.getInheritable("CropBox")), x = [Math.max(k[0], mb[0]), Math.max(k[1], mb[1]), Math.min(k[2], mb[2]), Math.min(k[3], mb[3])]; if (x[2] > x[0] && x[3] > x[1]) c = x; }
        const rot = ((num("Rotate") % 360) + 360) % 360, u = isNull(o.get("UserUnit")) ? 1 : o.get("UserUnit").asNumber() || 1, w = (c[2] - c[0]) * u, h = (c[3] - c[1]) * u, [x0, y0, x1, y1] = c;
        const M = (rot === 90 ? [0, -1, 1, 0, -y0, x1] : rot === 180 ? [-1, 0, 0, -1, x1, y1] : rot === 270 ? [0, 1, -1, 0, y1, -x0] : [1, 0, 0, 1, -x0, -y0]).map(v => v * u);
        const ct = o.get("Contents"), parts = isNull(ct) ? [] : ct.isArray() ? [...Array(ct.length).keys()].map(k => ct.get(k)) : [ct], bufs = parts.filter(p => p.isStream()).map(p => Buffer_(p.readStream().asUint8Array()));
        const dict = { Type: "XObject", Subtype: "Form", BBox: c, Resources: isNull(o.getInheritable("Resources")) ? {} : g.graftObject(o.getInheritable("Resources")) };
        items.push({ w: rot % 180 ? h : w, h: rot % 180 ? w : h, M, ref: out.addStream(join(bufs), dict), group: isNull(o.get("Group")) ? null : g.graftObject(o.get("Group")) });
      }
      for (let i = 0; i < items.length; i += N) {
        const set = items.slice(i, i + N), { W, H, cells } = sheetPlan(set, { paper, orient, scale, margin, nup: N }), xo = {}; first ||= [W, H]; let ops = "";
        set.forEach((it, k) => { const { cx, cy, cw, ch, s, x, y } = cells[k], M = it.M, ty = H - y - it.h * s; xo["P" + k] = it.ref; ops += `q ${[cx, H - cy - ch, cw, ch].map(n4).join(" ")} re W n ${[M[0] * s, M[1] * s, M[2] * s, M[3] * s, M[4] * s + x, M[5] * s + ty].map(n4).join(" ")} cm /P${k} Do Q\n`; });
        const sheet = out.addPage([0, 0, W, H], 0, { XObject: xo }, ops), gr = set.find(x => x.group)?.group; if (gr) sheet.put("Group", gr); out.insertPage(-1, sheet); // 색 섞기 기준은 쪽에 둔다. 양식 개체에 두면 MuPDF가 안쪽 투명도를 잃는다
      }
      const oc = src.getTrailer().get("Root").get("OCProperties"); // 화면에서 끈 레이어는 인쇄에서도 끈다
      if (!isNull(oc) && !isNull(oc.get("OCGs"))) { const l = oc.get("OCGs"), refs = [...Array(l.length).keys()].map(k => g.graftObject(l.get(k))), off = refs.filter((_, k) => k < d.doc.countLayers() && !d.doc.isLayerVisible(k)); out.getTrailer().get("Root").put("OCProperties", { OCGs: refs, D: { OFF: off, Order: refs } }); }
      return { data: out.saveToBuffer("garbage=compact,compress=yes").asUint8Array().slice(), size: first };
    } finally { src.destroy(); out.destroy(); }
  }
  insertFrom({ id, at, data, name, password, pages, bookmark }) {
    const d = this.D(id); let src; data = new Uint8Array(data);
    if (latin1(data.subarray(0, 1024)).includes("%PDF-")) { src = new mu.PDFDocument(data); if (src.needsPassword()) { if (!password) return { needPassword: true }; if (!src.authenticatePassword(password)) return { needPassword: true, wrong: true }; } } else src = new mu.PDFDocument(this.convert(data, name));
    const list = pages || [...Array(src.countPages()).keys()], tree = bookmark ? this.outline({ id }) : null, sub = bookmark ? (() => { const f = l => (l || []).map(o => ({ title: o.title || "", page: o.page === undefined || o.page < 0 ? -1 : at + o.page, kids: f(o.down) })); try { return f(src.loadOutline()); } catch { return []; } })() : null;
    const r = this.op(d, "페이지 삽입", null, () => { const g = d.doc.newGraftMap(); list.forEach((sp, k) => { if (sp < 0 || sp >= src.countPages()) throw new Error("가져올 페이지 범위가 잘못되었습니다"); g.graftPage(at + k, src, sp); this.graftAnnots(d, g, src, sp, at + k); }); return list.length; });
    if (bookmark) { const shift = l => l.map(o => ({ ...o, page: o.page >= at ? o.page : o.page, kids: shift(o.kids) })); this.setOutline({ id, tree: [...shift(tree), { title: bookmark, page: at, kids: sub, open: false }] }); r.state = this.state(d); }
    src.destroy(); return r;
  }
  graftAnnots(d, g, src, sp, dp) {
    const an = src.findPage(sp).get("Annots"); if (isNull(an)) return; const page = d.doc.findPage(dp), out = d.doc.newArray(); let af;
    for (let i = 0; i < an.length; i++) {
      const a = an.get(i), sub = a.get("Subtype"); if (isNull(sub) || sub.asName() === "Popup") continue; if (sub.asName() === "Link" && isNull(a.get("A"))) continue; if (sub.asName() === "Link" && a.get("A").get("S").toString() !== "/URI") continue;
      const c = d.doc.newDictionary(); a.forEach((v, k) => { if (!["P", "Parent", "Popup", "IRT", "StructParent", "AA"].includes(k)) c.put(k, g.graftObject(v)); }); c.put("P", page);
      if (sub.asName() === "Widget") { const nm = []; let o = a; while (!isNull(o)) { const t = o.get("T"); if (!isNull(t)) nm.unshift(t.asString()); o = o.get("Parent"); } for (const k of ["FT", "Ff", "V", "DA", "Opt", "MaxLen", "Q"]) if (isNull(c.get(k)) && !isNull(a.getInheritable(k))) c.put(k, g.graftObject(a.getInheritable(k))); af ||= this.acro(d); const used = new Set(), F = af.get("Fields"); for (let k = 0; k < F.length; k++) if (!isNull(F.get(k).get("T"))) used.add(F.get(k).get("T").asString()); let name = nm.join("_") || "field"; while (used.has(name)) name += "_"; c.put("T", S(d, name)); }
      const ref = d.doc.addObject(c); out.push(ref); if (sub.asName() === "Widget") this.pushTo(d, af, "Fields", ref);
    }
    if (out.length) page.put("Annots", out);
  }
  merge({ files }) { // 여러 파일을 새 문서로 합친다
    const doc = new mu.PDFDocument(); doc.enableJournal(); const d = { id: this.next++, doc, name: "합친 문서.pdf", password: "", data: null, encrypted: false, perms: {}, st: new Map(), fontRefs: new Map(), rev: 0, savedPos: -1, resFonts: new Map() }; this.docs.set(d.id, d);
    try { for (const f of files) { const r = this.insertFrom({ id: d.id, at: doc.countPages(), data: f.data, name: f.name, password: f.password, bookmark: f.name.replace(/\.[^.]+$/, "") }); if (r.needPassword) { this.close({ id: d.id }); return { needPassword: true, file: f.name, wrong: r.wrong }; } } } catch (e) { this.close({ id: d.id }); throw e; }
    const data = doc.saveToBuffer("garbage=compact,compress=yes").asUint8Array().slice(); this.close({ id: d.id }); return { data };
  }
  blank({ size = "A4", count = 1 }) { const doc = new mu.PDFDocument(), [w, h] = PAPER[size]; for (let i = 0; i < count; i++) doc.insertPage(-1, doc.addPage([0, 0, w, h], 0, {}, "")); return { data: doc.saveToBuffer("").asUint8Array().slice() }; }
  convert(data, name = "") {
    const ext = (name.match(/\.([^.]+)$/) || [])[1]?.toLowerCase() || "";
    if (/^(png|jpe?g|gif|bmp|tiff?|jp2|webp)$/.test(ext)) return this.imagesToPdf({ files: [{ data }], fit: "image" }).data;
    if (/^(txt|md|csv|log)$/.test(ext)) return this.textToPdf({ text: decode(data) }).data;
    if (!/^(xps|oxps|epub|cbz|svg|html?|xhtml|fb2|mobi|docx|xlsx|pptx)$/.test(ext)) throw new Error("지원하지 않는 형식입니다: " + (ext || name));
    const src = mu.Document.openDocument(data, name), buf = new mu.Buffer(), w = new mu.DocumentWriter(buf, "pdf", "");
    for (let i = 0; i < src.countPages(); i++) { const p = src.loadPage(i), dev = w.beginPage(p.getBounds()); p.run(dev, Matrix.identity); w.endPage(); p.destroy(); } w.close(); return buf.asUint8Array().slice();
  }
  imagesToPdf({ files, fit = "A4", margin = 0 }) {
    const doc = new mu.PDFDocument(); for (const f of files) { const im = new mu.Image(new Uint8Array(f.data)), ref = doc.addImage(im), iw = im.getWidth(), ih = im.getHeight(); let W, H; if (fit === "image") { const dpi = im.getXResolution() > 71 ? im.getXResolution() : 96; W = iw * 72 / dpi; H = ih * 72 / dpi; } else { [W, H] = PAPER[fit]; if (iw > ih) [W, H] = [H, W]; }
      const s = Math.min((W - margin * 2) / iw, (H - margin * 2) / ih), w = iw * s, h = ih * s; doc.insertPage(-1, doc.addPage([0, 0, W, H], 0, { XObject: { Im: ref } }, `q ${n(w)} 0 0 ${n(h)} ${n((W - w) / 2)} ${n((H - h) / 2)} cm /Im Do Q`)); } return { data: doc.saveToBuffer("compress=yes").asUint8Array().slice() };
  }
  textToPdf({ text, size = 11, font = "sans" }) {
    const doc = new mu.PDFDocument(), d = { doc, fontRefs: new Map() }, M = 56, [W, H] = PAPER.A4, lines = this.wrap(text.replace(/\t/g, "    "), font, size, W - M * 2), per = Math.floor((H - M * 2) / (size * 1.6));
    for (let i = 0; i < Math.max(1, lines.length); i += per) { const res = {}; let s = `1 0 0 -1 0 ${n(H)} cm\n`; lines.slice(i, i + per).forEach((l, k) => { if (l) s += this.drawLine(d, res, { text: l, key: font, size, x: M, y: M + size + k * size * 1.6 }); }); doc.insertPage(-1, doc.addPage([0, 0, W, H], 0, res, bytes(s))); }
    const c = new mu.PDFDocument(doc.saveToBuffer("").asUint8Array().slice()); try { c.subsetFonts(); } catch { } return { data: c.saveToBuffer("garbage=compact,compress=yes").asUint8Array().slice() };
  }

  // ───── 워터마크·머리글·배경 ─────
  watermark({ id, pages, text, image, font = "sansb", size = 60, color = [.6, .6, .6], opacity = .3, angle = -45, under = false, tile = false, scale = .5 }) {
    const d = this.D(id); if (!text && !image) throw new Error("워터마크 내용을 입력하세요"); const a = angle * Math.PI / 180, u = [Math.cos(a), Math.sin(a)], v = [u[1], -u[0]];
    return this.op(d, "워터마크", pages, () => { const base = {}, im = image ? this.image_(d, base, image) : null; for (const i of pages) this.page(d, i, p => {
      const b = p.getBounds(), res = { XObject: { ...base.XObject } }; let s = this.gstate(d, res, opacity); const lines = text ? text.split("\n") : [];
      const one = (cx, cy) => { if (im) { const w = b[2] * scale, h = w * im.h / im.w; s += `q ${[u[0] * w, u[1] * w, v[0] * h, v[1] * h, cx - u[0] * w / 2 - v[0] * h / 2, cy - u[1] * w / 2 - v[1] * h / 2].map(n).join(" ")} cm /${im.name} Do Q\n`; } else lines.forEach((l, k) => { const w = this.width(l, font, size), off = (k - (lines.length - 1) / 2) * size * 1.25 + size * .35; s += this.drawLine(d, res, { text: l, key: font, size, x: cx - u[0] * w / 2 - v[0] * off, y: cy - u[1] * w / 2 - v[1] * off, u, color }); }); };
      if (tile) { const w = im ? b[2] * scale : Math.max(...lines.map(l => this.width(l, font, size))), st = Math.max(w * .95, size * 4); for (let y = st / 2; y < b[3] + st / 2; y += st) for (let x = st / 2; x < b[2] + st / 2; x += st) one(x, y); } else one(b[2] / 2, b[3] / 2);
      this.addContent(d, p, s, res, { under, tag: "watermark" });
    }); });
  }
  headerFooter({ id, pages, slots, font = "sans", size = 9, color = [.2, .2, .2], margin = 28, start = 1, digits = 0, file = "" }) {
    const d = this.D(id), t = new Date(), date = `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`; if (!Object.values(slots).some(Boolean)) throw new Error("내용을 하나 이상 입력하세요");
    return this.op(d, "머리글/바닥글", pages, () => pages.forEach((i, k) => this.page(d, i, p => { const b = p.getBounds(), res = {}; let s = ""; for (const pos in slots) { if (!slots[pos]) continue; const txt = slots[pos].replace(/\{page\}/g, pad(start + k, digits)).replace(/\{total\}/g, pages.length + start - 1).replace(/\{date\}/g, date).replace(/\{file\}/g, file), w = this.width(txt, font, size), x = pos[1] === "l" ? margin : pos[1] === "c" ? (b[2] - w) / 2 : b[2] - margin - w; s += this.drawLine(d, res, { text: txt, key: font, size, color, x, y: pos[0] === "t" ? margin + size * .3 : b[3] - margin + size * .3 }); } this.addContent(d, p, s, res, { tag: "headerfooter" }); })));
  }
  background({ id, pages, color }) { const d = this.D(id); return this.op(d, "배경색", pages, () => { for (const i of pages) this.page(d, i, p => { const b = p.getBounds(); this.addContent(d, p, color.map(n).join(" ") + ` rg 0 0 ${n(b[2])} ${n(b[3])} re f\n`, {}, { under: true, tag: "background" }); }); }); }

  // ───── OCR 결과 텍스트층 ─────
  addOcr({ id, page, words }) {
    const d = this.D(id); return this.op(d, "OCR", [page], () => this.page(d, page, p => { const res = {}; let s = ""; for (const w of words) { const size = Math.max(3, (w.r[3] - w.r[1]) * .95), tw = this.width(w.t, "sans", size); if (tw > 0) s += this.drawLine(d, res, { text: w.t, key: "sans", size, x: w.r[0], y: w.r[3] - (w.r[3] - w.r[1]) * .15, hscale: (w.r[2] - w.r[0]) / tw, invisible: true }); } this.addContent(d, p, s, res, { tag: "ocr" }); return words.length; }));
  }

  // ───── 최적화·개인정보 정리 ─────
  optimize({ id, dpi = 150, quality = 75 }) {
    const d = this.D(id), before = this.raw(d).length, c = this.clone(d); let cnt = 0; const cap = Math.round(dpi * 11.7); if (d.touchedFonts) try { c.subsetFonts(); } catch { }
    for (let k = 1; k < c.countObjects(); k++) {
      let o; try { o = c.newIndirect(k); if (!o.isStream() || o.get("Subtype").toString() !== "/Image" || !isNull(o.get("ImageMask")) || !isNull(o.get("Mask"))) continue; } catch { continue; }
      try {
        const w = o.get("Width").asNumber(), h = o.get("Height").asNumber(), len = o.readRawStream().length, bpc = o.get("BitsPerComponent"); if (len < 20000 || (!isNull(bpc) && bpc.asNumber() < 8)) continue; const s = Math.min(1, cap / Math.max(w, h)), W = Math.max(1, Math.round(w * s)), H = Math.max(1, Math.round(h * s));
        const im = c.loadImage(o), gray = im.getColorSpace()?.isGray(), cs = gray ? mu.ColorSpace.DeviceGray : RGB, pix = new mu.Pixmap(cs, [0, 0, W, H], false); pix.clear(255);
        if (s === 1) { const src = im.toPixmap(), cv = src.convertToColorSpace(cs, false); pix.getPixels().set(cv.getPixels()); } else { const dev = new mu.DrawDevice(Matrix.identity, pix); dev.fillImage(im, [W, 0, 0, H, 0, 0], 1); dev.close(); }
        const j = pix.asJPEG(quality).slice(); pix.destroy(); if (j.length >= len * .92) continue; const sm = o.get("SMask"); if (o.get("DecodeParms")) o.delete("DecodeParms"); o.delete("Decode"); o.put("Filter", "DCTDecode"); o.put("ColorSpace", gray ? "DeviceGray" : "DeviceRGB"); o.put("Width", W); o.put("Height", H); o.put("BitsPerComponent", 8); if (!isNull(sm)) o.put("SMask", sm); o.writeRawStream(j); cnt++;
      } catch { }
    }
    const data = c.saveToBuffer("garbage=compact,compress=yes,compress-images=yes,compress-fonts=yes,objstms=yes").asUint8Array().slice(); c.destroy(); return { data, before: d.data ? d.data.length : before, after: data.length, images: cnt };
  }
  sanitize({ id, meta = true, js = true, files = true, comments = false, outline = false }) {
    const d = this.D(id); return this.op(d, "숨은 정보 제거", null, () => {
      const tr = d.doc.getTrailer(), root = tr.get("Root"), done = []; d.fullSave = true;
      if (meta) { if (!isNull(tr.get("Info"))) tr.delete("Info"); root.delete("Metadata"); root.delete("PieceInfo"); done.push("속성"); for (let i = 0; i < d.doc.countPages(); i++) { const p = d.doc.findPage(i); for (const k of ["Metadata", "PieceInfo", "Thumb", "LastModified"]) p.delete(k); } }
      if (js) { for (const k of ["OpenAction", "AA"]) root.delete(k); if (!isNull(root.get("Names"))) root.get("Names").delete("JavaScript"); for (let i = 0; i < d.doc.countPages(); i++) { const p = d.doc.findPage(i); p.delete("AA"); const an = p.get("Annots"); if (!isNull(an)) for (let k = 0; k < an.length; k++) { an.get(k).delete("AA"); const A = an.get(k).get("A"); if (!isNull(A) && /JavaScript|Launch/.test(A.get("S").toString())) an.get(k).delete("A"); } } done.push("스크립트"); }
      if (files) { if (!isNull(root.get("Names"))) root.get("Names").delete("EmbeddedFiles"); done.push("첨부"); }
      if (outline) root.delete("Outlines");
      if (comments) for (let i = 0; i < d.doc.countPages(); i++) this.page(d, i, p => { for (const a of [...p.getAnnotations()]) if (!["Link", "Widget"].includes(a.getType())) p.deleteAnnotation(a); });
      return done;
    });
  }
  rasterize({ id, dpi = 150, quality = 85 }) { const d = this.D(id), doc = new mu.PDFDocument(); for (let i = 0; i < d.doc.countPages(); i++) { const j = this.image({ id, page: i, dpi, format: "jpg", quality }), W = j.w * 72 / dpi, H = j.h * 72 / dpi, ref = doc.addImage(new mu.Image(j.data)); doc.insertPage(-1, doc.addPage([0, 0, W, H], 0, { XObject: { Im: ref } }, `q ${n(W)} 0 0 ${n(H)} 0 0 cm /Im Do Q`)); } return { data: doc.saveToBuffer("compress=yes").asUint8Array().slice() }; }

  willBreakSignature({ id }) { const d = this.D(id); return d.signed && (d.fullSave || !!d.newSecurity || !d.data || !d.doc.canBeSavedIncrementally()); }
  sample() { // 시작 화면의 체험용 문서(모든 내용은 가상)
    const doc = new mu.PDFDocument(), d = { id: this.next++, doc, name: "s", password: "", st: new Map(), fontRefs: new Map(), rev: 0, savedPos: 0, resFonts: new Map(), perms: {} }; doc.enableJournal(); this.docs.set(d.id, d); const id = d.id, W = 595.28;
    const T = (res, text, x, y, size, o = {}) => this.drawBox(d, res, { text, key: o.key || "sans", size, x, y, w: o.w || W - 2 * x, color: o.color || [.1, .1, .1], bold: o.bold, align: o.align, leading: 1.6 }).s;
    this.op(d, "s", null, () => { for (let i = 0; i < 3; i++) doc.insertPage(-1, doc.addPage([0, 0, W, 841.89], 0, {}, "")); });
    const pg = (i, f) => this.op(d, "s", [i], () => this.page(d, i, p => { const res = {}; this.addContent(d, p, f(res), res); }));
    pg(0, r => ".89 0 .17 rg 0 0 595.28 8 re f\n" + T(r, "업무 협약서 (샘플)", 56, 70, 28, { bold: true }) + T(r, "이 문서는 기능을 시험해 보기 위한 가상의 예시입니다. ‘본문 편집’을 누르고 이 문장을 클릭하면 원래 글꼴 그대로 고칠 수 있습니다. 문단 단위로 바꾸면 폭에 맞춰 줄이 다시 나뉩니다.", 56, 130, 11.5) + T(r, "제1조 (목적)", 56, 200, 14, { bold: true }) + T(r, "양 당사자는 공동 연구에 필요한 자료를 서로 제공하고, 제공받은 자료를 약정한 목적으로만 사용한다.", 56, 226, 11.5) + T(r, "제2조 (비용)", 56, 282, 14, { bold: true }) + T(r, "총 비용은 24,500,000원으로 하며 계약일로부터 30일 이내에 지급한다.", 56, 308, 11.5) + T(r, "연락처 (개인정보 찾기 시험용): 02-555-0142, hong@example.com", 56, 336, 11.5) + T(r, "신청서 — 아래 칸은 실제로 입력할 수 있습니다", 56, 400, 14, { bold: true }) + ["이름", "구분", "동의"].map((t, i) => T(r, t, 56, 436 + i * 34, 11.5)).join(""));
    pg(1, r => { const rows = [["항목", "수량", "단가", "금액"], ["자료 조사", "3", "1,200,000", "3,600,000"], ["현장 측정", "5", "980,000", "4,900,000"], ["보고서 작성", "2", "4,000,000", "8,000,000"], ["검수", "4", "2,000,000", "8,000,000"], ["합계", "", "", "24,500,000"]], x = [56, 230, 320, 430]; let s = T(r, "비용 내역", 56, 60, 22, { bold: true }) + T(r, "변환 탭의 Excel로 바꿔 보세요.", 56, 98, 11); rows.forEach((row, i) => { const y = 136 + i * 28; if (!i) s += `.93 .93 .93 rg 56 ${y} 483 28 re f\n`; s += `.7 .7 .7 RG .6 w 56 ${y} 483 28 re S\n`; row.forEach((c, k) => { if (c) s += T(r, c, x[k] + 8, y + 7, 11, { bold: !i || i === 5, w: 200 }); }); }); return s; });
    pg(2, r => T(r, "평면도 (샘플, 축척 1:100)", 56, 60, 22, { bold: true }) + T(r, "측정 탭에서 축척을 1:100으로 두고 벽 길이와 면적을 재 보세요.", 56, 98, 11) + "0 G 3 w 90 150 283.46 226.77 re S 1.4 w 231.73 150 m 231.73 290 l S 90 290 m 260 290 l S 300 290 m 373.46 290 l S .5 w 260 290 m 260 330 l S\n" + T(r, "거실", 110, 320, 12, { w: 100 }) + T(r, "침실 1", 130, 205, 12, { w: 100 }) + T(r, "침실 2", 270, 205, 12, { w: 100 }) + T(r, "10.0 m", 210, 128, 10, { w: 100 }) + T(r, "8.0 m", 382, 255, 10, { w: 100 }));
    this.addField({ id, page: 0, rect: [110, 434, 320, 456], kind: "text", name: "이름" }); this.addField({ id, page: 0, rect: [110, 468, 320, 490], kind: "combo", name: "구분", options: ["신규", "갱신", "해지"] }); this.addField({ id, page: 0, rect: [110, 504, 124, 518], kind: "check", name: "동의" });
    this.markup({ id, page: 0, kind: "Highlight", quads: this.search({ id, page: 0, needle: "24,500,000원" })[0].quads, color: [1, .86, 0], opacity: 1, author: "", contents: "금액 확인 필요" }); this.addAnnot({ id, page: 0, spec: { type: "Stamp", rect: [440, 62, 530, 98], contents: "초안", color: [.89, 0, .17], ped: { kind: "stamp", color: [.89, 0, .17] } } });
    this.setOutline({ id, tree: [{ title: "협약서", page: 0, kids: [] }, { title: "비용 내역", page: 1, kids: [] }, { title: "평면도", page: 2, kids: [] }] }); const data = this.save({ id }).data; this.close({ id }); return { data };
  }

  // ───── 전자서명(인증서) ─────
  signatureFields(d) { const out = [], af = d.doc.getTrailer().get("Root").get("AcroForm"); if (isNull(af) || isNull(af.get("Fields"))) return out; const seen = new Set(), rec = (f, depth) => { if (depth > 20) return; const k = f.asIndirect?.(); if (k) { if (seen.has(k)) return; seen.add(k); } const ft = f.getInheritable("FT"), kids = f.get("Kids"); if (!isNull(ft) && ft.toString() === "/Sig") { const v = f.get("V"); out.push({ name: isNull(f.get("T")) ? "" : f.get("T").asString(), signed: !isNull(v) && v.isDictionary(), v }); } else if (!isNull(kids)) for (let i = 0; i < kids.length; i++) rec(kids.get(i), depth + 1); }; const F = af.get("Fields"); for (let i = 0; i < F.length; i++) rec(F.get(i), 0); return out; }
  readP12(p12, pw) { let p; try { p = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(latin1(new Uint8Array(p12))), false, pw); } catch (e) { throw new Error(/MAC|password|Invalid/i.test(e.message) ? "인증서 비밀번호가 틀렸거나 지원하지 않는 형식입니다" : "인증서(.p12/.pfx) 파일을 읽을 수 없습니다"); } const kb = forge.pki.oids, b = p.getBags({ bagType: kb.pkcs8ShroudedKeyBag })[kb.pkcs8ShroudedKeyBag]?.[0] || p.getBags({ bagType: kb.keyBag })[kb.keyBag]?.[0], certs = (p.getBags({ bagType: kb.certBag })[kb.certBag] || []).map(x => x.cert).filter(Boolean); if (!b?.key || !certs.length) throw new Error("인증서에 RSA 개인키가 없습니다"); const cert = certs.find(c => c.publicKey.n?.equals(b.key.n)) || certs[0]; return { key: b.key, cert, certs }; }
  selfSigned({ name, org = "", password }) {
    const k = forge.pki.rsa.generateKeyPair(2048), c = forge.pki.createCertificate(); c.publicKey = k.publicKey; c.serialNumber = "01" + forge.util.bytesToHex(forge.random.getBytesSync(8)); c.validity.notBefore = new Date(); c.validity.notAfter = new Date(Date.now() + 3 * 365 * 864e5);
    const at = [{ name: "commonName", value: name, valueTagClass: forge.asn1.Type.UTF8 }]; if (org) at.push({ name: "organizationName", value: org, valueTagClass: forge.asn1.Type.UTF8 }); c.setSubject(at); c.setIssuer(at); c.setExtensions([{ name: "basicConstraints", cA: false }, { name: "keyUsage", digitalSignature: true, nonRepudiation: true }]); c.sign(k.privateKey, forge.md.sha256.create()); return { data: bytes(forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(k.privateKey, [c], password, { algorithm: "aes256" })).getBytes()) };
  }
  sign({ id, page, rect, p12, password, reason = "", location = "", image }) {
    const d = this.D(id), { key, cert, certs } = this.readP12(p12, password); if (new Date() > cert.validity.notAfter) throw new Error("만료된 인증서입니다"); const cn = utf8(cert.subject.getField("CN")?.value || "서명자"), t = new Date(), off = -t.getTimezoneOffset(), M = `D:${t.getFullYear()}${pad(t.getMonth() + 1)}${pad(t.getDate())}${pad(t.getHours())}${pad(t.getMinutes())}${pad(t.getSeconds())}${off < 0 ? "-" : "+"}${pad(Math.abs(off / 60 | 0))}'${pad(Math.abs(off) % 60)}'`;
    if (d.newSecurity && !d.newSecurity.none || (d.encrypted && !d.newSecurity?.none)) throw new Error("암호가 걸린 문서에는 서명할 수 없습니다. 먼저 암호를 해제하세요.");
    const HEX = 16384, c = d.signed && d.data && !d.fullSave && d.doc.canBeSavedIncrementally() ? null : this.clone(d); if (c && d.touchedFonts) try { c.subsetFonts(); } catch { }
    const inc = !c, D = inc ? { ...d, doc: new mu.PDFDocument(d.doc.saveToBuffer("incremental=yes").asUint8Array().slice()) } : { ...d, doc: c }; D.fontRefs = new Map(); D.st = new Map(); const doc = D.doc;
    const p = doc.loadPage(page), f = this.acro(D), R = mapRect(rect, Matrix.invert(p.getTransform())), w = rect[2] - rect[0], h = rect[3] - rect[1], res = {}; let s = "", tx = 6;
    if (image) { const im = this.image_(D, res, image), iw = Math.min(w * .42, h * im.w / im.h), ih = iw * im.h / im.w; s += `q ${n(iw)} 0 0 ${n(-ih)} 3 ${n((h + ih) / 2)} cm /${im.name} Do Q\n`; tx = iw + 9; }
    const info = `${cn}\n서명일 ${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())} ${pad(t.getHours())}:${pad(t.getMinutes())}` + (reason ? "\n사유 " + reason : "") + (location ? "\n장소 " + location : ""), nl = info.split("\n").length, sz = Math.min(11, (h - 6) / (nl * 1.4), (w - tx - 5) / Math.max(...info.split("\n").map(l => this.width(l, "sans", 1))));
    s = `.6 G .8 w .4 .4 ${n(w - .8)} ${n(h - .8)} re S\n` + s + this.drawBox(D, res, { text: info, key: "sans", size: sz, x: tx, y: (h - nl * sz * 1.35) / 2, w: w - tx - 3, wrap: false }).s; const T = Matrix.invert(p.getTransform()), ap = doc.addStream(bytes(s), { Type: "XObject", Subtype: "Form", BBox: [0, 0, w, h], Matrix: [T[0], T[1], T[2], T[3], 0, 0], Resources: res });
    const V = doc.addObject({ Type: "Sig", Filter: "Adobe.PPKLite", SubFilter: "adbe.pkcs7.detached", M: S(D, M), Name: S(D, cn), ...(reason ? { Reason: S(D, reason) } : {}), ...(location ? { Location: S(D, location) } : {}) }); V.put("ByteRange", [0, 999999999, 999999999, 999999999]); V.put("Contents", doc.newByteString(new Uint8Array(HEX / 2).fill(0xEE)));
    const ref = doc.addObject({ Type: "Annot", Subtype: "Widget", FT: "Sig", T: S(D, "Signature_" + Date.now()), Rect: R, F: 132, P: p.getObject(), V, AP: { N: ap } }); this.pushTo(D, f, "Fields", ref); this.pushTo(D, p.getObject(), "Annots", ref); f.put("SigFlags", 3); p.destroy();
    const out = doc.saveToBuffer(inc ? "incremental=yes" : "garbage=compact,compress=yes").asUint8Array().slice(); doc.destroy(); const txt = latin1(out), cs = txt.lastIndexOf("<" + "EE".repeat(16)) >= 0 ? txt.lastIndexOf("<" + "EE".repeat(HEX / 2) + ">") : txt.lastIndexOf("<" + "ee".repeat(HEX / 2) + ">"); if (cs < 0) throw new Error("서명 자리를 만들지 못했습니다"); const ce = cs + HEX + 2;
    const bm = [...txt.matchAll(/\[\s*0 999999999 999999999 999999999\s*\]/g)].pop(); if (!bm) throw new Error("서명 범위를 만들지 못했습니다"); const br = `[0 ${cs} ${ce} ${out.length - ce}]`; out.set(bytes(br.padEnd(bm[0].length, " ")), bm.index);
    const md = forge.md.sha256.create(); feed(md, out.subarray(0, cs)); feed(md, out.subarray(ce)); const p7 = forge.pkcs7.createSignedData(); p7.content = forge.util.createBuffer(""); for (const x of certs) p7.addCertificate(x);
    p7.addSigner({ key, certificate: cert, digestAlgorithm: forge.pki.oids.sha256, authenticatedAttributes: [{ type: forge.pki.oids.contentType, value: forge.pki.oids.data }, { type: forge.pki.oids.messageDigest }, { type: forge.pki.oids.signingTime, value: new Date() }] });
    p7.sign({ detached: true });
    return this.finishSign(p7, md, cert, key, out, cs, HEX);
  }
  finishSign(p7, md, cert, key, out, cs, HEX) {
    // forge는 content를 직접 해시하므로, ByteRange 해시로 messageDigest를 바꾼 뒤 서명값을 다시 계산한다.
    const a = forge.asn1, si = p7.signers[0], dg = md.digest().getBytes(), attrs = si.authenticatedAttributesAsn1; for (const at of attrs.value) if (a.derToOid(at.value[0].value) === forge.pki.oids.messageDigest) at.value[1].value[0].value = dg;
    const set = a.create(a.Class.UNIVERSAL, a.Type.SET, true, attrs.value), h = forge.md.sha256.create(); h.update(a.toDer(set).getBytes()); si.signature = key.sign(h); const s = p7.toAsn1(); // SignerInfo 안의 서명값과 속성을 교체
    const sd = s.value[1].value[0], infos = sd.value[sd.value.length - 1], one = infos.value[0]; for (let i = 0; i < one.value.length; i++) { const v = one.value[i]; if (v.type === a.Type.OCTETSTRING && v.tagClass === a.Class.UNIVERSAL) v.value = si.signature; }
    const tbs = cert.tbsCertificate.value, k0 = tbs[0].tagClass === a.Class.CONTEXT_SPECIFIC ? 1 : 0; one.value[1].value = [tbs[k0 + 2], tbs[k0]]; // 한글 발급자 이름이 이중 인코딩되지 않도록 원본 DER 사용
    const der = a.toDer(s).getBytes(), hex = forge.util.bytesToHex(der); if (hex.length > HEX) throw new Error("인증서 체인이 너무 커서 서명할 수 없습니다"); out.set(bytes(hex.padEnd(HEX, "0")), cs + 1); return { data: out };
  }
  signatures({ id }) {
    const d = this.D(id), src = d.data; return this.signatureFields(d).map(({ name, signed, v }) => {
      const r = { name, signed }; if (!signed) return r; const g = k => isNull(v.get(k)) ? "" : v.get(k).asString(); r.reason = g("Reason"); r.location = g("Location"); r.date = g("M"); r.signer = g("Name");
      try {
        const br = arr(v.get("ByteRange")), a = forge.asn1; if (!src || br.length !== 4) { r.status = "unknown"; return r; } const der = latin1(v.get("Contents").asByteString()), p7 = a.fromDer(forge.util.createBuffer(der), { parseAllBytes: false, strict: false }), sd = p7.value[1].value[0], si = sd.value[sd.value.length - 1].value[0], certs = sd.value.find(x => x.tagClass === a.Class.CONTEXT_SPECIFIC && x.type === 0)?.value.map(c => { try { return forge.pki.certificateFromAsn1(c); } catch { return null; } }).filter(Boolean) || [];
        const serial = forge.util.bytesToHex(si.value[1].value[1].value), cert = certs.find(c => c.serialNumber.replace(/^0+/, "") === serial.replace(/^0+/, "")) || certs[0]; if (cert) { r.signer = utf8(cert.subject.getField("CN")?.value || r.signer); r.issuer = utf8(cert.issuer.getField("CN")?.value || ""); r.selfSigned = cert.isIssuer(cert); r.expires = +cert.validity.notAfter; }
        const alg = { [forge.pki.oids.sha256]: "sha256", [forge.pki.oids.sha384]: "sha384", [forge.pki.oids.sha512]: "sha512", [forge.pki.oids.sha1]: "sha1" }[a.derToOid(si.value[2].value[0].value)], mk = () => forge.md[alg].create(), md = mk(); feed(md, src.subarray(br[0], br[0] + br[1])); feed(md, src.subarray(br[2], br[2] + br[3])); const dg = md.digest().getBytes(), at = si.value.find(x => x.tagClass === a.Class.CONTEXT_SPECIFIC && x.type === 0), sig = si.value.filter(x => x.type === a.Type.OCTETSTRING && x.tagClass === a.Class.UNIVERSAL).pop().value; let ok, hash;
        if (at) { const m = at.value.find(x => a.derToOid(x.value[0].value) === forge.pki.oids.messageDigest); ok = m.value[1].value[0].value === dg; hash = mk(); hash.update(a.toDer(a.create(a.Class.UNIVERSAL, a.Type.SET, true, at.value)).getBytes()); } else { ok = true; hash = md; }
        let sv = false; try { sv = cert.publicKey.verify(hash.digest().getBytes(), sig); } catch { } r.status = !ok || !sv ? "invalid" : br[2] + br[3] < src.length ? "extended" : "valid";
      } catch (e) { r.status = "unknown"; } return r;
    });
  }

  // ───── 변환용 구조 추출 ─────
  flow({ id, page, images = true }) {
    return this.page(this.D(id), page, p => { const st = p.toStructuredText("preserve-whitespace" + (images ? ",preserve-images" : "")), out = []; let blk, ln; const b = p.getBounds();
      st.walk({ onImageBlock(r, m, im) { try { if (r[2] - r[0] < 8 || r[3] - r[1] < 8) return; let px = im.toPixmap(); if (!px.getColorSpace()?.isRGB()) px = px.convertToColorSpace(RGB, false); out.push({ type: "image", rect: [...r], data: px.asPNG().slice() }); px.destroy(); } catch { } }, beginTextBlock(r) { blk = { type: "text", rect: [...r], lines: [] }; out.push(blk); }, beginLine(r) { ln = { rect: [...r], runs: [] }; blk.lines.push(ln); },
        onChar(c, o, f, size, q, color) { const k = [Math.round(size * 2) / 2, f.isBold(), f.isItalic(), color.map(v => Math.round(v * 255)).join()].join("|"); let r = ln.runs[ln.runs.length - 1]; if (!r || r.k !== k) ln.runs.push(r = { k, t: "", size: Math.round(size * 2) / 2, bold: f.isBold(), italic: f.isItalic(), color: [...color], x0: q[0], x1: q[2] }); r.t += c; r.x1 = q[2]; } }); st.destroy();
      return { w: b[2], h: b[3], blocks: out }; });
  }
  table({ id, page }) { // 표 추정: 글자 사이 큰 간격으로 셀을 나누고 x좌표로 열을 묶는다
    const { lines } = this.stext(this.D(id), page), cells = []; for (const l of lines) { if (Math.abs(l.dir[1]) > .1) continue; let cur = null; for (const c of l.chars) { if (!c.c.trim()) { if (cur) cur.sp = true; continue; } if (cur && c.q[0] - cur.x1 > c.size * 1.1) cur = null; if (!cur) cells.push(cur = { t: "", x0: c.q[0], x1: c.q[2], y: (c.q[1] + c.q[5]) / 2, h: c.size }); cur.t += (cur.sp ? " " : "") + c.c; cur.sp = false; cur.x1 = c.q[2]; } }
    cells.sort((a, b) => a.y - b.y); const rows = []; for (const c of cells) { const r = rows[rows.length - 1]; if (r && Math.abs(r.y - c.y) < c.h * .5) r.c.push(c); else rows.push({ y: c.y, c: [c] }); } const cols = []; for (const c of [...cells].filter(c => rows.find(r => r.c.includes(c)).c.length > 1).sort((a, b) => a.x0 - b.x0)) { const k = cols.find(k => c.x0 < k.x1 && c.x1 > k.x0); if (k) { k.x0 = Math.min(k.x0, c.x0); k.x1 = Math.max(k.x1, c.x1); } else cols.push({ x0: c.x0, x1: c.x1 }); } cols.sort((a, b) => a.x0 - b.x0);
    return rows.map(r => { const o = Array(Math.max(1, cols.length)).fill(""); for (const c of r.c.sort((a, b) => a.x0 - b.x0)) { let k = r.c.length > 1 ? cols.findIndex(k => c.x0 < k.x1 && c.x1 > k.x0) : 0; if (k < 0) k = 0; o[k] += (o[k] ? " " : "") + c.t; } return o; });
  }
}
const utf8 = s => { try { return forge.util.decodeUtf8(s); } catch { return s; } };
const feed = (md, u8) => { for (let i = 0; i < u8.length; i += 65536) md.update(latin1(u8.subarray(i, i + 65536))); };
const decode = u8 => { try { return new TextDecoder("utf-8", { fatal: true }).decode(u8); } catch { return new TextDecoder("euc-kr").decode(u8); } };
const round = (x, y, w, h, r) => { const k = r * .4477, X = x + w, Y = y + h, c = (...v) => v.map(n).join(" "); return `${c(x + r, y)} m ${c(X - r, y)} l ${c(X - k, y, X, y + k, X, y + r)} c ${c(X, Y - r)} l ${c(X, Y - k, X - k, Y, X - r, Y)} c ${c(x + r, Y)} l ${c(x + k, Y, x, Y - k, x, Y - r)} c ${c(x, y + r)} l ${c(x, y + k, x + k, y, x + r, y)} c h`; };
export { Full as Engine };
