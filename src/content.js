// 콘텐츠 스트림 스캐너: `/이름 Do` 호출의 위치와 그 시점의 변환행렬(CTM)을 찾는다.
const mul = (a, b) => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];
const WS = /[\0\t\n\f\r ]/, DELIM = /[()<>[\]{}\/%]/;
// onOp(연산자, 인자들, 연산자 끝 위치)를 주면 모든 연산자를 알려 준다. 숫자 인자의 시작 위치는 args.at_에 담긴다.
export function scanObjects(s, onOp) {
  const out = [], stack = []; let ctm = [1, 0, 0, 1, 0, 0], args = [], i = 0; const L = s.length;
  while (i < L) {
    const c = s[i];
    if (WS.test(c)) { i++; continue; }
    if (c === "%") { while (i < L && s[i] !== "\n" && s[i] !== "\r") i++; continue; }
    if (c === "(") { let dep = 1; i++; while (i < L && dep) { if (s[i] === "\\") i++; else if (s[i] === "(") dep++; else if (s[i] === ")") dep--; i++; } args.push(null); continue; }
    if (c === "<" && s[i + 1] !== "<") { while (i < L && s[i] !== ">") i++; i++; args.push(null); continue; }
    if (c === "<" || (c === ">" && s[i + 1] === ">")) { i += 2; continue; }
    if (c === "/") { const st = i++; while (i < L && !WS.test(s[i]) && !DELIM.test(s[i])) i++; args.push({ name: s.slice(st + 1, i).replace(/#([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), start: st }); continue; }
    if (DELIM.test(c)) { i++; continue; }
    const st = i; while (i < L && !WS.test(s[i]) && !DELIM.test(s[i])) i++; const t = s.slice(st, i);
    if (/^[-+.\d]/.test(t)) { args.push(parseFloat(t) || 0); args.at_ = st; continue; }
    onOp?.(t, args, i);
    if (t === "q") stack.push(ctm); else if (t === "Q") { if (stack.length) ctm = stack.pop(); }
    else if (t === "cm") { const m = args.slice(-6); if (m.length === 6 && m.every(v => typeof v === "number")) ctm = mul(m, ctm); }
    else if (t === "Do") { const a = args[args.length - 1]; if (a && a.name !== undefined) out.push({ name: a.name, start: a.start, end: i, ctm }); }
    else if (t === "ID") { i++; for (; i < L; i++) if (s[i] === "E" && s[i + 1] === "I" && WS.test(s[i - 1]) && (i + 2 >= L || WS.test(s[i + 2]))) { i += 2; break; } }
    args = [];
  }
  return out;
}
