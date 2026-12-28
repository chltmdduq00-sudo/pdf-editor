// Claude 연결. 두 방식 모두 같은 도구를 쓴다.
//  api: Anthropic SDK로 직접 호출(사용자의 API 키)
//  cli: 사용자가 설치하고 로그인한 Claude Code를 그대로 실행하고, 도구는 이 PC 안의 MCP 서버로 제공
import { spawn, execFile } from "node:child_process";
import http from "node:http"; import crypto from "node:crypto"; import fs from "node:fs"; import path from "node:path"; import os from "node:os";
import { TOOLS, SYSTEM } from "./tools.mjs"; import { AiCore, MODELS } from "./ai-core.mjs";
export { MODELS };

const win = process.platform === "win32";
const run = (f, a, o = {}) => new Promise(ok => execFile(f, a, { windowsHide: true, timeout: 20000, ...o }, (e, out, err) => ok({ code: e ? e.code ?? 1 : 0, out: String(out), err: String(err) })));

export class Ai extends AiCore {
  // ── Claude Code ──
  async findCli() { // 네이티브 설치본(.exe)을 먼저 찾고, 없으면 npm 설치본(.cmd)
    const home = os.homedir(), c = win ? [path.join(home, ".local", "bin", "claude.exe"), ...(await run("where.exe", ["claude"])).out.split(/\r?\n/), path.join(process.env.APPDATA || "", "npm", "claude.cmd")] : [...(await run("which", ["claude"])).out.split("\n"), path.join(home, ".local/bin/claude")];
    const l = c.map(s => s.trim()).filter(s => s && (!win || /\.(exe|cmd)$/i.test(s)) && fs.existsSync(s)); return l.find(s => /\.exe$/i.test(s)) || l[0] || null;
  }
  args(cli, a) { // .cmd는 cmd.exe로만 실행된다. 인자는 모두 우리가 만든 값이고 사용자 글은 표준 입력으로만 보낸다.
    if (!/\.cmd$/i.test(cli)) return [cli, a, {}]; return [process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", `"${[cli, ...a].map(x => `"${x}"`).join(" ")}"`], { windowsVerbatimArguments: true }];
  }
  env() { const e = { ...process.env, MCP_TOOL_TIMEOUT: "86400000" }; delete e.ELECTRON_RUN_AS_NODE; return e; }
  async cliStatus() {
    const cli = await this.findCli(); if (!cli) return { installed: false }; const [f, a, o] = this.args(cli, ["auth", "status"]), r = await run(f, a, { ...o, env: this.env() });
    try { const j = JSON.parse(r.out.slice(r.out.indexOf("{"))); return { installed: true, loggedIn: !!j.loggedIn, method: j.authMethod, plan: j.subscriptionType || "" }; } catch { return { installed: true, loggedIn: r.code === 0 }; }
  }
  async viaCli(text, model, effort, signal) {
    const cli = await this.findCli(); if (!cli) throw new Error("Claude Code가 설치되어 있지 않습니다. 패널 위 설정에서 설치 방법을 확인하세요."); await this.serve(signal);
    const work = path.join(this.dir, "claude"); fs.mkdirSync(work, { recursive: true }); const sys = path.join(work, "system.txt"), mcp = path.join(work, "mcp.json");
    fs.writeFileSync(sys, SYSTEM); fs.writeFileSync(mcp, JSON.stringify({ mcpServers: { pdf: { type: "http", url: `http://127.0.0.1:${this.port}/mcp`, headers: { Authorization: "Bearer " + this.token } } } }), { mode: 0o600 });
    // --tools "" 로 파일·명령 실행 도구를 모두 끄고 PDF 도구만 남긴다.
    const a = ["-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--model", model, "--effort", effort, "--system-prompt-file", sys, "--mcp-config", mcp, "--strict-mcp-config", "--tools", "", "--allowedTools", "mcp__pdf", "--disable-slash-commands", ...(this.session ? ["--resume", this.session] : [])];
    const [f, args, o] = this.args(cli, a), p = spawn(f, args, { ...o, cwd: work, env: this.env(), windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    const kill = () => { if (win) execFile("taskkill", ["/pid", String(p.pid), "/t", "/f"], { windowsHide: true }, () => { }); else p.kill(); }; signal.addEventListener("abort", kill, { once: true });
    let buf = "", err = "", result = null; p.stdin.on("error", () => { }); p.stdin.end(text); p.stdout.setEncoding("utf8"); p.stderr.setEncoding("utf8"); p.stderr.on("data", d => err = (err + d).slice(-4000));
    const line = s => {
      let j; try { j = JSON.parse(s); } catch { return; }
      if (j.type === "system" && j.subtype === "init") { this.session = j.session_id; const m = j.mcp_servers?.find(x => x.name === "pdf"); if (m && !["connected", "pending"].includes(m.status)) this.emit({ type: "note", text: "PDF 도구 연결에 실패해서 문서를 읽지 못할 수 있습니다." }); }
      if (j.type === "stream_event" && !j.parent_tool_use_id) { const e = j.event; if (e.type === "message_start") this.emit({ type: "think" }); if (e.type === "content_block_delta" && e.delta.type === "text_delta") this.emit({ type: "text", text: e.delta.text }); }
      if (j.type === "result") result = j;
    };
    p.stdout.on("data", d => { buf += d; let k; while ((k = buf.indexOf("\n")) >= 0) { line(buf.slice(0, k)); buf = buf.slice(k + 1); } });
    const code = await new Promise((ok, no) => { p.on("error", no); p.on("close", ok); }); if (buf) line(buf); signal.removeEventListener("abort", kill);
    if (signal.aborted) throw new Error("중단"); if (result && !result.is_error) return;
    const m = result?.result || err.trim() || `Claude Code가 오류 코드 ${code}로 끝났습니다`; if (/No conversation found/i.test(m)) this.session = null; throw Object.assign(new Error(m), { cli: true });
  }
  // 이 PC(127.0.0.1)에서만, 실행마다 바뀌는 토큰을 가진 요청만 받는 MCP 서버
  async serve(signal) {
    this.signal = signal; if (this.server) return; this.token = crypto.randomBytes(32).toString("hex"); const want = Buffer.from("Bearer " + this.token);
    this.server = http.createServer(async (q, r) => {
      const got = Buffer.from(q.headers.authorization || ""); if (q.headers.origin || got.length !== want.length || !crypto.timingSafeEqual(got, want)) { r.writeHead(401).end(); return; }
      if (q.method !== "POST") { r.writeHead(405).end(); return; } let b = "", n = 0; q.setEncoding("utf8"); for await (const c of q) { b += c; if ((n += c.length) > 4e6) { r.writeHead(413).end(); return; } }
      let m; try { m = JSON.parse(b); } catch { r.writeHead(400).end(); return; } if (m.id === undefined) { r.writeHead(202).end(); return; }
      const reply = x => ({ jsonrpc: "2.0", id: m.id, ...x }), json = x => { r.writeHead(200, { "content-type": "application/json" }); r.end(JSON.stringify(reply(x))); };
      if (m.method === "initialize") return json({ result: { protocolVersion: m.params?.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "pdf-editor", version: "1.0.0" } } });
      if (m.method === "ping") return json({ result: {} });
      if (m.method === "tools/list") return json({ result: { tools: TOOLS.map(t => ({ name: t.name, description: t.description, inputSchema: t.input_schema, annotations: { readOnlyHint: !t.edit } })) } });
      if (m.method !== "tools/call") return json({ error: { code: -32601, message: "Method not found" } });
      // 사용자가 확인을 누를 때까지 오래 걸릴 수 있어 연결이 끊기지 않게 신호를 보낸다
      r.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" }); r.write(": ok\n\n"); const ping = setInterval(() => r.write(": ping\n\n"), 15000); let res;
      try { const c = await this.call(m.params.name, m.params.arguments || {}, this.signal); res = { content: (typeof c === "string" ? [{ type: "text", text: c }] : c).map(x => x.type === "image" ? { type: "image", data: x.source.data, mimeType: x.source.media_type } : x) }; } catch (e) { res = { isError: true, content: [{ type: "text", text: e.message || "실패" }] }; }
      clearInterval(ping); r.end(`event: message\ndata: ${JSON.stringify(reply({ result: res }))}\n\n`);
    });
    this.server.requestTimeout = 0; await new Promise((ok, no) => { this.server.once("error", no); this.server.listen(0, "127.0.0.1", ok); }); this.port = this.server.address().port;
  }
  close() { this.stop(); this.server?.close(); this.server?.closeAllConnections(); }

  // 키를 넣지 않아도 이 PC에 Anthropic 로그인(ant auth login)이나 환경 변수가 있으면 SDK가 알아서 쓴다
  ambient() { const e = process.env, d = e.ANTHROPIC_CONFIG_DIR || (win ? path.join(e.APPDATA || "", "Anthropic") : path.join(os.homedir(), ".config", "anthropic")); return !!(e.ANTHROPIC_API_KEY || e.ANTHROPIC_AUTH_TOKEN || fs.existsSync(path.join(d, "credentials"))); }
}
