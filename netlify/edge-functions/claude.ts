/**
 * Prompt Room 서버 API — /api/claude (Netlify Edge Function)
 * - 브라우저는 API 키를 모르고, 이 함수만 환경변수의 키로 AI를 부른다.
 *   ANTHROPIC_API_KEY가 있으면 Claude, 없고 GEMINI_API_KEY가 있으면 Google Gemini(무료 등급 가능)를 쓴다.
 * - Edge Function은 응답을 흘려보내는(스트리밍) 동안 오래 실행될 수 있어서, 긴 AI 작업도 시간 초과 없이 끝난다.
 * - GET: 키 설정 여부와 모델 이름만 알려준다(키 값은 절대 돌려주지 않는다).
 * - POST: 결과를 NDJSON 줄로 흘려보낸다. {"t":"글자"} … {"done":true,"truncated":false} 또는 {"error":{...}}
 */

const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
const DEFAULT_MODEL = "claude-sonnet-5-5";
const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/";
const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
const TASKS = new Set(["extractRoomRules", "runRoom", "improveRoomRules"]);
const IMAGE_TYPES = new Set(["image/png", "image/jpeg"]);
const MAX_PROMPT_CHARS = 120_000;
const MAX_IMAGES = 3;
const MAX_IMAGE_B64 = 6_200_000; // 약 4.5MB 원본(브라우저가 미리 줄여서 보냄)
const MAX_TOKENS: Record<string, number> = { extractRoomRules: 3000, runRoom: 8000, improveRoomRules: 3000 };

type Env = { get(name: string): string | undefined };
function env(): Env {
  const n = (globalThis as { Netlify?: { env: Env } }).Netlify;
  return n?.env ?? { get: (k) => (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env[k] };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
const fail = (status: number, code: string, message: string, detail?: string) =>
  json(status, { error: detail ? { code, message, detail } : { code, message } });

/** 문제를 찾을 수 있게 업스트림 상태와 메시지 일부를 남긴다(키는 들어가지 않는다). */
const upDetail = (who: string, status: number, body: { error?: { status?: string; type?: string; message?: string } }) => {
  const d = `${who} ${status} ${body.error?.status ?? body.error?.type ?? ""}: ${(body.error?.message ?? "").slice(0, 300)}`;
  console.error("[prompt-room] upstream error", d);
  return d;
};

interface Body {
  task?: unknown;
  prompt?: unknown;
  images?: unknown;
}
type Block =
  | { type: "text"; text: string }
  | { type: "image"; source: { type: "base64"; media_type: string; data: string } };

/** 요청 본문을 검증하고 Anthropic 메시지 블록으로 바꾼다. 문제가 있으면 오류 Response. */
export function buildContent(body: Body): { task: string; content: Block[] } | Response {
  const task = String(body.task ?? "");
  if (!TASKS.has(task)) return fail(400, "invalid_request", "알 수 없는 작업이에요.");
  if (typeof body.prompt !== "string" || !body.prompt.trim()) return fail(400, "invalid_request", "프롬프트가 비어 있어요.");
  if (body.prompt.length > MAX_PROMPT_CHARS) return fail(413, "prompt_too_large", "입력이 너무 길어요. 파일 내용을 줄여 주세요.");
  const content: Block[] = [];
  const images = Array.isArray(body.images) ? body.images : [];
  if (images.length > MAX_IMAGES) return fail(400, "image_rejected", `이미지는 한 번에 ${MAX_IMAGES}장까지 보낼 수 있어요.`);
  for (const img of images) {
    const o = img as { mediaType?: unknown; data?: unknown };
    const mt = String(o?.mediaType ?? "");
    const data = String(o?.data ?? "");
    if (!IMAGE_TYPES.has(mt)) return fail(415, "image_rejected", "JPG·PNG 이미지만 처리할 수 있어요.");
    if (!data || data.length > MAX_IMAGE_B64 || !/^[A-Za-z0-9+/=]+$/.test(data.slice(0, 200)))
      return fail(413, "image_rejected", "이미지가 너무 크거나 올바르지 않아요.");
    content.push({ type: "image", source: { type: "base64", media_type: mt, data } });
  }
  content.push({ type: "text", text: body.prompt });
  return { task, content };
}

function upstreamError(status: number, type: string, message: string, model: string): { code: string; message: string } {
  if (status === 401) return { code: "no_key", message: "API 키가 올바르지 않아요. ANTHROPIC_API_KEY를 확인해 주세요." };
  if (status === 404 || /not_found/.test(type)) return { code: "upstream_error", message: `모델(${model})을 찾을 수 없어요. ANTHROPIC_MODEL 값을 확인해 주세요.` };
  if (status === 429 || /rate_limit/.test(type)) return { code: "rate_limited", message: "요청이 너무 많아요. 잠시 후 다시 시도해 주세요." };
  if (status === 413 || /too.?large|too long/i.test(message)) return { code: "prompt_too_large", message: "입력이 너무 길어요." };
  if (/overloaded/.test(type)) return { code: "upstream_error", message: "AI 서버가 바빠요. 잠시 후 다시 시도해 주세요." };
  return { code: "upstream_error", message: "AI 서버에서 오류가 났어요. 잠시 후 다시 시도해 주세요." };
}

type Provider = { name: "anthropic" | "gemini"; key: string; model: string; base?: string };

/**
 * 키 고르기: 사용자가 직접 넣은 GEMINI_API_KEY를 먼저 쓴다.
 * (Netlify는 AI Gateway용 ANTHROPIC_API_KEY·ANTHROPIC_BASE_URL을 자동으로 넣기도 해서,
 *  그 키가 있다고 Claude를 먼저 고르면 사용자가 고른 Gemini가 무시된다.)
 * ANTHROPIC_BASE_URL이 있으면 그 주소(게이트웨이)로 보낸다.
 */
function pickProvider(): Provider | null {
  const e = env();
  const gk = e.get("GEMINI_API_KEY")?.trim();
  if (gk) return { name: "gemini", key: gk, model: e.get("GEMINI_MODEL")?.trim() || DEFAULT_GEMINI_MODEL };
  const ak = e.get("ANTHROPIC_API_KEY")?.trim();
  if (ak) {
    const base = e.get("ANTHROPIC_BASE_URL")?.trim().replace(/\/+$/, "");
    return { name: "anthropic", key: ak, model: e.get("ANTHROPIC_MODEL")?.trim() || DEFAULT_MODEL, base };
  }
  return null;
}

function geminiError(status: number, body: { error?: { status?: string; message?: string } }, model: string): { code: string; message: string } {
  const st = body.error?.status ?? "";
  const msg = body.error?.message ?? "";
  if (status === 429 || st === "RESOURCE_EXHAUSTED") return { code: "rate_limited", message: "무료 사용 한도에 걸렸어요. 1분쯤 뒤에 다시 시도해 주세요." };
  if (/api key/i.test(msg) || status === 401 || status === 403) return { code: "no_key", message: "Gemini API 키가 올바르지 않아요. GEMINI_API_KEY를 확인해 주세요." };
  if (status === 404) return { code: "upstream_error", message: `모델(${model})을 찾을 수 없어요. GEMINI_MODEL 값을 확인해 주세요.` };
  if (/too large|exceeds|token/i.test(msg)) return { code: "prompt_too_large", message: "입력이 너무 길어요." };
  return { code: "upstream_error", message: "AI 서버에서 오류가 났어요. 잠시 후 다시 시도해 주세요." };
}

/** 업스트림 SSE 본문을 NDJSON 줄({t}/{done}/{error})로 바꿔 흘려보낸다. */
function relay(body: ReadableStream<Uint8Array>, onEvent: (ev: Record<string, unknown>, send: (o: unknown) => void, state: { any: boolean; truncated: boolean; stop?: boolean }) => void): Response {
  const enc = new TextEncoder();
  const reader = body.getReader();
  const dec = new TextDecoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(ctl) {
      const send = (o: unknown) => ctl.enqueue(enc.encode(JSON.stringify(o) + "\n"));
      const state = { any: false, truncated: false, stop: false };
      let buf = "";
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i: number;
          while ((i = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, i).trim();
            buf = buf.slice(i + 1);
            if (!line.startsWith("data:")) continue;
            let ev: Record<string, unknown>;
            try {
              ev = JSON.parse(line.slice(5));
            } catch {
              continue;
            }
            onEvent(ev, send, state);
            if (state.stop) {
              ctl.close();
              reader.cancel().catch(() => {});
              return;
            }
          }
        }
        send(state.any ? { done: true, truncated: state.truncated } : { error: { code: "empty_completion", message: "AI가 빈 결과를 돌려줬어요." } });
      } catch {
        send({ error: { code: "upstream_error", message: "AI 응답을 받는 중 연결이 끊겼어요. 다시 시도해 주세요." } });
      }
      ctl.close();
    },
    cancel() {
      reader.cancel().catch(() => {});
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" },
  });
}

async function callAnthropic(p: Provider, task: string, content: Block[]): Promise<Response> {
  let up: Response;
  try {
    up = await fetch(p.base ? `${p.base}/v1/messages` : ANTHROPIC_URL, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": p.key, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: p.model, max_tokens: MAX_TOKENS[task] ?? 4000, stream: true, messages: [{ role: "user", content }] }),
    });
  } catch {
    return fail(502, "network", "AI 서버에 연결하지 못했어요.");
  }
  if (!up.ok || !up.body) {
    let e: { error?: { type?: string; message?: string } } = {};
    try {
      e = await up.json();
    } catch {
      /* 본문 없음 */
    }
    const err = upstreamError(up.status, e.error?.type ?? "", e.error?.message ?? "", p.model);
    return fail(up.status === 429 ? 429 : 502, err.code, err.message, upDetail("anthropic", up.status, e));
  }
  return relay(up.body, (ev, send, st) => {
    const d = ev.delta as { type?: string; text?: string; stop_reason?: string } | undefined;
    if (ev.type === "content_block_delta" && d?.type === "text_delta" && d.text) {
      st.any = true;
      send({ t: d.text });
    } else if (ev.type === "message_delta" && d?.stop_reason === "max_tokens") st.truncated = true;
    else if (ev.type === "error") {
      const er = ev.error as { type?: string; message?: string } | undefined;
      send({ error: upstreamError(500, er?.type ?? "", er?.message ?? "", p.model) });
      st.stop = true;
    }
  });
}

/** 모델이 붐비거나(503) 한도에 걸리면 다음 모델로 넘어간다(모두 무료 등급 지원 모델). */
const GEMINI_FALLBACKS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.6-flash", "gemini-3.8-flash"];
/** 모델이 응답을 시작하지 않고 붙잡고 있으면 이 시간 뒤 다음 모델로 넘어간다 */
const FIRST_BYTE_MS = 20_000;
const RETRYABLE = new Set([404, 429, 500, 503, 504]);

/**
 * 응답 머리를 바로 돌려주고, 모델 고르기·대기·결과 전달은 스트림 안에서 한다.
 * (Edge Function은 일정 시간 안에 응답을 시작해야 해서, AI가 생각하는 동안에도 10초마다 신호를 보낸다)
 */
function callGemini(p: Provider, task: string, content: Block[]): Response {
  const parts = content.map((b) => (b.type === "text" ? { text: b.text } : { inline_data: { mime_type: b.source.media_type, data: b.source.data } }));
  const models = [p.model, ...GEMINI_FALLBACKS.filter((m) => m !== p.model)];
  const enc = new TextEncoder();
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  const stream = new ReadableStream<Uint8Array>({
    async start(ctl) {
      let open = true;
      const send = (o: unknown) => {
        if (open) ctl.enqueue(enc.encode(JSON.stringify(o) + "\n"));
      };
      const ping = setInterval(() => send({ ping: 1 }), 10_000);
      const finish = () => {
        clearInterval(ping);
        if (open) {
          open = false;
          ctl.close();
        }
      };
      send({ ping: 1 });
      let lastStatus = 0;
      let lastBody: { error?: { status?: string; message?: string } } = {};
      let lastModel = p.model;
      try {
        for (const model of models) {
          let up: Response;
          const ac = new AbortController();
          const timer = setTimeout(() => ac.abort(), FIRST_BYTE_MS);
          try {
            up = await fetch(`${GEMINI_URL}${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
              method: "POST",
              headers: { "content-type": "application/json", "x-goog-api-key": p.key },
              signal: ac.signal,
              body: JSON.stringify({
                contents: [{ role: "user", parts }],
                generationConfig: { maxOutputTokens: (MAX_TOKENS[task] ?? 4000) * 3 },
              }),
            });
          } catch (x) {
            clearTimeout(timer);
            if (ac.signal.aborted) {
              // 응답이 너무 늦으면 붐비는 것으로 보고 다음 모델로
              lastStatus = 504;
              lastModel = model;
              lastBody = { error: { status: "TIMEOUT", message: `${FIRST_BYTE_MS / 1000}초 안에 응답이 없음` } };
              console.warn("[prompt-room] timeout", model);
              continue;
            }
            send({ error: { code: "network", message: "AI 서버에 연결하지 못했어요.", detail: String(x).slice(0, 200) } });
            return finish();
          }
          clearTimeout(timer);
          if (up.ok && up.body) {
            if (model !== p.model) console.warn(`[prompt-room] ${p.model} 대신 ${model} 사용`);
            reader = up.body.getReader();
            const dec = new TextDecoder();
            let buf = "";
            let any = false;
            let truncated = false;
            for (;;) {
              const { value, done } = await reader.read();
              if (done) break;
              buf += dec.decode(value, { stream: true });
              let i: number;
              while ((i = buf.indexOf("\n")) >= 0) {
                const line = buf.slice(0, i).trim();
                buf = buf.slice(i + 1);
                if (!line.startsWith("data:")) continue;
                let ev: Record<string, unknown>;
                try {
                  ev = JSON.parse(line.slice(5));
                } catch {
                  continue;
                }
                if (ev.error) {
                  send({ error: geminiError(500, ev as { error?: { status?: string; message?: string } }, model) });
                  return finish();
                }
                const cand = (ev.candidates as { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[] | undefined)?.[0];
                const text = (cand?.content?.parts ?? []).filter((x) => !x.thought && x.text).map((x) => x.text).join("");
                if (text) {
                  any = true;
                  send({ t: text });
                }
                if (cand?.finishReason === "MAX_TOKENS") truncated = true;
                if (cand?.finishReason === "SAFETY" || cand?.finishReason === "PROHIBITED_CONTENT") {
                  send({ error: { code: "refused", message: "AI가 이 입력에 대한 답변을 거절했어요. 입력 내용을 바꿔 다시 시도해 주세요." } });
                  return finish();
                }
              }
            }
            send(any ? { done: true, truncated } : { error: { code: "empty_completion", message: "AI가 빈 결과를 돌려줬어요." } });
            return finish();
          }
          lastStatus = up.status;
          lastModel = model;
          lastBody = {};
          try {
            lastBody = await up.json();
          } catch {
            /* 본문 없음 */
          }
          upDetail("gemini " + model, up.status, lastBody);
          if (!RETRYABLE.has(up.status)) break; // 키 오류·잘못된 요청은 다른 모델로 해도 같다
        }
        const err = geminiError(lastStatus, lastBody, lastModel);
        const busy = lastStatus === 503 || lastStatus === 500 || lastStatus === 504;
        send({
          error: {
            code: busy ? "upstream_error" : err.code,
            message: busy ? "지금 Gemini 무료 모델들이 모두 붐벼요. 잠시 후 다시 시도해 주세요." : err.message,
            detail: upDetail("gemini " + lastModel, lastStatus, lastBody),
          },
        });
      } catch {
        send({ error: { code: "upstream_error", message: "AI 응답을 받는 중 연결이 끊겼어요. 다시 시도해 주세요." } });
      }
      finish();
    },
    cancel() {
      reader?.cancel().catch(() => {});
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" },
  });
}

export default async function handler(req: Request): Promise<Response> {
  const p = pickProvider();
  if (req.method === "GET") {
    return json(200, p ? { configured: true, model: p.model, provider: p.name } : { configured: false, message: "ANTHROPIC_API_KEY 또는 GEMINI_API_KEY 환경변수가 설정되지 않았어요." });
  }
  if (req.method !== "POST") return fail(405, "invalid_request", "POST로 요청해 주세요.");
  if (!p) return fail(503, "no_key", "서버에 AI 키(GEMINI_API_KEY 또는 ANTHROPIC_API_KEY)가 설정되지 않았어요. README의 'API 설정'을 확인해 주세요.");
  if (Number(req.headers.get("content-length") ?? 0) > 20_000_000) return fail(413, "prompt_too_large", "요청이 너무 커요.");

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return fail(400, "invalid_request", "요청 형식이 올바르지 않아요.");
  }
  const built = buildContent(body);
  if (built instanceof Response) return built;
  return p.name === "gemini" ? callGemini(p, built.task, built.content) : callAnthropic(p, built.task, built.content);
}

export const config = { path: "/api/claude" };
