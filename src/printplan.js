// 인쇄 배치 계산. 실제 인쇄(엔진)와 미리보기(화면)가 같은 함수를 써서 둘이 어긋나지 않게 한다. 단위는 pt, 원점은 왼쪽 위
export const PAPER = { A3: [841.89, 1190.55], A4: [595.28, 841.89], A5: [419.53, 595.28], B4: [728.5, 1031.81], B5: [515.91, 728.5], Letter: [612, 792], Legal: [612, 1008] };
// set: 한 장에 들어갈 쪽들의 크기 [{ w, h }], 돌려주는 값: 용지 크기와 쪽마다 { 칸 cx cy cw ch, 배율 s, 위치 x y, 잘림 cut }
export function sheetPlan(set, { paper = "A4", orient = "auto", scale = "fit", margin = 14.17, nup = 1 } = {}) {
  const N = +nup, a = set[0], wide = a.w > a.h, land = orient === "auto" ? (N === 2 ? !wide : wide) : orient === "land"; let [W, H] = Array.isArray(paper) ? paper : PAPER[paper] || [a.w, a.h];
  if (paper && land !== W > H && W !== H) [W, H] = [H, W]; if (!paper && N === 2 && land !== W > H) [W, H] = [H, W];
  const m = scale === "actual" ? 0 : Math.min(margin, W / 4, H / 4), cols = N === 4 ? 2 : N === 2 && W >= H ? 2 : 1, rows = N / cols, gap = N > 1 ? 8 : 0, cw = (W - m * 2 - gap * (cols - 1)) / cols, ch = (H - m * 2 - gap * (rows - 1)) / rows;
  return { W, H, cells: set.map((it, k) => { const fit = Math.min(cw / it.w, ch / it.h), s = scale === "actual" ? 1 : scale === "shrink" ? Math.min(1, fit) : fit, cx = m + (k % cols) * (cw + gap), cy = m + Math.floor(k / cols) * (ch + gap); return { cx, cy, cw, ch, s, x: cx + (cw - it.w * s) / 2, y: cy + (ch - it.h * s) / 2, cut: it.w * s > cw + 1 || it.h * s > ch + 1 }; }) };
}
