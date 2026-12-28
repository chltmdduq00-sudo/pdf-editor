// Claude API 대화의 공통 부분. Windows 프로그램(Node)과 휴대폰 앱(WebView)이 같이 쓴다.
import Anthropic from "@anthropic-ai/sdk";
import { TOOLS, SYSTEM, check } from "./tools.mjs";

export const MODELS = { "claude-opus-5-6": { name: "Opus 5.6", in: 4, out: 20, read: .2, write: 5 }, "claude-sonnet-5-6": { name: "Sonnet 5.6", in: 2, out: 10, read: .1, write: 2.5 }, "claude-haiku-5-5": { name: "Haiku 5.5", in: .1, out: .5, read: .01, write: .125 } };
const byName = Object.fromEntries(TOOLS.map(t => [t.name, t]));

export class AiCore {
  // emit(이벤트)로 화면에 알리고, tool(이름, 입력)로 화면의 편집기에 일을 시킨다.
  constructor({ dir, emit, tool, getKey }) { Object.assign(this, { dir, emit, tool, getKey }); this.reset(); }
  reset() { this.stop(); this.messages = []; this.session = null; this.cost = 0; }
  stop() { this.ac?.abort(); this.ac = null; }
  get busy() { return !!this.ac; }

  async call(name, input, signal) { // 도구 한 번 실행 → API 형식의 content
    const t = byName[name]; if (!t) throw new Error("없는 도구입니다: " + name); check(t.input_schema, input);
    return this.tool(name, input, !!t.edit, signal);
  }
  async send({ text, mode, model, effort = "medium" }) {
    if (this.busy) throw new Error("앞의 답변이 끝나지 않았습니다"); if (!MODELS[model]) throw new Error("모르는 모델입니다"); const ac = this.ac = new AbortController();
    if (this.mode && this.mode !== mode) { this.messages = []; this.session = null; } this.mode = mode;
    try { await (mode === "cli" ? this.viaCli(text, model, effort, ac.signal) : this.viaApi(text, model, effort, ac.signal)); this.emit({ type: "done", cost: mode === "api" ? this.cost : null }); }
    catch (e) { this.emit(ac.signal.aborted ? { type: "stopped" } : { type: "error", ...explain(e) }); } finally { if (this.ac === ac) this.ac = null; }
  }

  // ── API ──
  client(key) { return new Anthropic(key ? { apiKey: key } : {}); }
  async viaApi(text, model, effort, signal) {
    const key = this.getKey(), client = this.client(key), M = this.messages; let retry = 0; const n0 = M.length; M.push({ role: "user", content: text });
    const tools = TOOLS.map(({ name, description, input_schema }) => ({ name, description, input_schema, eager_input_streaming: true })), fb = model !== "claude-haiku-5-5";
    for (; ;) {
      const stream = client.beta.messages.stream({ model, max_tokens: 64000, system: SYSTEM, tools, messages: M, cache_control: { type: "ephemeral" }, output_config: { effort }, ...(fb ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" } : {}) }, { signal });
      let shown = false; stream.on("text", d => { shown = true; this.emit({ type: "text", text: d }); }); let msg;
      try { msg = await stream.finalMessage(); retry = 0; }
      catch (e) { if (signal.aborted || e instanceof Anthropic.APIError || retry++ >= 2) { if (M.length === n0 + 1) M.pop(); throw e; } if (shown) this.emit({ type: "retry" }); continue; } // 도구 입력이 깨졌거나 연결이 끊긴 경우만 다시 시도
      const u = msg.usage, p = MODELS[model], big = model === "claude-haiku-5-5" && u.input_tokens + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) > 1e5 ? 5 : 1;
      this.cost += big * (u.input_tokens * p.in + u.output_tokens * p.out + (u.cache_read_input_tokens || 0) * p.read + (u.cache_creation_input_tokens || 0) * p.write) / 1e6;
      if (msg.stop_reason === "refusal") { M.push({ role: "assistant", content: "(답변이 안전 기준으로 중단됨)" }); throw new Error("Claude가 안전 기준에 따라 이 요청의 답변을 중단했습니다. 질문을 바꿔 보세요."); }
      if (msg.stop_reason === "schema_enforcement_failed") { if (retry++ < 2) continue; throw new Error("답변 형식 오류가 반복됩니다. 다시 보내 주세요."); }
      const uses = msg.content.filter(b => b.type === "tool_use");
      if (msg.stop_reason === "max_tokens" || (uses.length && !["tool_use", "pause_turn"].includes(msg.stop_reason))) { // 잘린 도구 입력은 실행하지 않는다
        M.push({ role: "assistant", content: msg.content }); if (uses.length) M.push({ role: "user", content: uses.map(b => ({ type: "tool_result", tool_use_id: b.id, is_error: true, content: "입력이 잘려서 실행하지 않았습니다" })) });
        this.emit({ type: "note", text: "답변이 길이 제한에서 잘렸습니다. ‘계속’이라고 보내면 이어집니다." }); return;
      }
      M.push({ role: "assistant", content: msg.content }); if (msg.stop_reason === "pause_turn") continue; if (!uses.length) return;
      const out = await Promise.all(uses.map(async b => { try { if (signal.aborted) throw new Error("사용자가 중단했습니다"); return { type: "tool_result", tool_use_id: b.id, content: await this.call(b.name, b.input, signal) }; } catch (e) { return { type: "tool_result", tool_use_id: b.id, is_error: true, content: e.message || "실패" }; } }));
      M.push({ role: "user", content: out }); if (signal.aborted) throw new Error("중단"); this.emit({ type: "think" });
    }
  }
  async testKey(key) { try { await this.client(key).models.list({ limit: 1 }); return { ok: true }; } catch (e) { return { ok: false, ...explain(e) }; } }
}

export function explain(e) {
  const m = String(e?.message || e);
  if (e?.cli) { if (/login|log in|authenticat|OAuth|401/i.test(m)) return { text: "Claude Code에 로그인되어 있지 않거나 로그인이 만료됐습니다.", fix: "login" }; if (/limit/i.test(m)) return { text: "구독 사용 한도에 걸렸습니다. " + m }; return { text: m }; }
  if (e instanceof Anthropic.AuthenticationError) return { text: "API 키가 맞지 않습니다.", fix: "settings" };
  if (e instanceof Anthropic.PermissionDeniedError) return { text: "이 API 키로는 쓸 수 없는 기능입니다. " + m };
  if (e instanceof Anthropic.RateLimitError) return { text: "요청이 많아 제한에 걸렸습니다. 잠시 뒤 다시 보내세요." };
  if (e instanceof Anthropic.BadRequestError) { if (/credit balance/i.test(m)) return { text: "Anthropic 계정의 크레딧이 부족합니다. console에서 충전하세요." }; if (/too long|too large|exceed/i.test(m)) return { text: "대화가 너무 길어졌습니다. ‘새 대화’로 시작하세요.", fix: "new" }; return { text: "요청이 거부됐습니다: " + m }; }
  if (e instanceof Anthropic.APIConnectionError) return { text: "인터넷에 연결할 수 없습니다." };
  if (e instanceof Anthropic.APIError && e.status >= 500) return { text: "Claude 서버가 혼잡합니다. 잠시 뒤 다시 보내세요." };
  if (/authentication method|apiKey/i.test(m)) return { text: "API 키를 먼저 넣으세요.", fix: "settings" };
  return { text: m };
}
