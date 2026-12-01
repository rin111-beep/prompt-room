import { blobToBase64 } from "../files";

export type AiTask = "extractRoomRules" | "runRoom" | "improveRoomRules";

export interface AiRequest {
  task: AiTask;
  prompt: string;
  images?: Blob[];
  onText?: (text: string) => void;
  signal?: AbortSignal;
}

export interface AiResult {
  text: string;
  truncated: boolean;
}

export interface AiProvider {
  kind: "artifact" | "server";
  label: string;
  supportsImages: boolean;
  /** 한 번 호출에 보낼 수 있는 이미지 수 */
  maxImages: number;
  complete(req: AiRequest): Promise<AiResult>;
}

export class AiError extends Error {
  constructor(public code: string, message: string, public partial?: string) {
    super(message);
  }
}

export type AiStatus =
  | { state: "checking" }
  | { state: "ready"; provider: AiProvider }
  | { state: "unconfigured"; reason: "no_key" | "no_server" | "artifact_unavailable"; detail?: string };

/* ---------- 오류 문구 ---------- */
const MESSAGES: Record<string, string> = {
  not_granted: "Claude 사용을 허용하지 않아서 실행할 수 없어요. 페이지를 새로고침한 뒤 다시 허용해 주세요.",
  sampling_disabled: "이 계정에서는 Claude를 사용할 수 없어요.",
  rate_limited: "요청이 너무 많거나 사용 한도에 도달했어요. 잠시 후 다시 시도해 주세요.",
  session_expired: "로그인이 만료됐어요. claude.ai에 다시 로그인해 주세요.",
  image_rejected: "이미지를 처리할 수 없어요. 다른 JPG·PNG 파일로 시도해 주세요.",
  images_unavailable: "이 화면에서는 이미지를 보낼 수 없어요. 텍스트 파일을 넣어 주세요.",
  refused: "AI가 이 입력에 대한 답변을 거절했어요. 입력 내용을 바꿔 다시 시도해 주세요.",
  empty_completion: "AI가 빈 결과를 돌려줬어요. 입력을 줄이거나 다시 시도해 주세요.",
  prompt_too_large: "입력이 너무 길어요. 파일 내용을 줄여 다시 시도해 주세요.",
  invalid_json: "AI 응답 형식이 올바르지 않아요. 다시 시도해 주세요.",
  cancelled: "실행을 멈췄어요.",
  scan_needs_images: "스캔 PDF는 쪽을 이미지로 읽어야 하는데, 이 화면에서는 이미지를 보낼 수 없어요.",
  no_key: "서버에 ANTHROPIC_API_KEY가 설정되지 않았어요.",
  network: "서버에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.",
  upstream_error: "AI 서버에서 오류가 났어요. 잠시 후 다시 시도해 주세요.",
};
export const messageFor = (code: string, fallback?: string) =>
  MESSAGES[code] ?? fallback ?? MESSAGES.upstream_error;

/* ---------- 1) 이 환경(Claude 아티팩트)의 기본 Claude 호출 ---------- */
interface SampleFn {
  (input: string, opts?: Record<string, unknown>): Promise<{ text: string; truncated: boolean }>;
  limits(): Promise<{ images?: { maxCount: number } }>;
}

function artifactProvider(sample: SampleFn, maxImages: number): AiProvider {
  const images = maxImages > 0;
  return {
    kind: "artifact",
    label: "Claude (이 페이지 기본 연결)",
    supportsImages: images,
    maxImages,
    async complete(req) {
      if (req.images?.length && !images) throw new AiError("images_unavailable", messageFor("images_unavailable"));
      try {
        const res = await sample(req.prompt, {
          modelTier: "default",
          cache: false,
          signal: req.signal,
          images: req.images?.length ? req.images : undefined,
          onText: req.onText ? ({ text }: { text: string }) => req.onText!(text) : undefined,
        });
        return { text: res.text, truncated: res.truncated };
      } catch (e) {
        const err = e as { code?: string; message?: string; text?: string };
        const code = err?.code ?? "upstream_error";
        throw new AiError(code, messageFor(code), err?.text);
      }
    },
  };
}

/* ---------- 2) 배포 서버의 /api/claude (API 키는 서버 환경변수) ---------- */
const API = "/api/claude";

function serverProvider(model: string, name: string): AiProvider {
  return {
    kind: "server",
    label: `${name === "gemini" ? "Gemini" : "Claude"} API (${model})`,
    supportsImages: true,
    maxImages: 3,
    async complete(req) {
      const body = {
        task: req.task,
        prompt: req.prompt,
        images: await Promise.all(
          (req.images ?? []).map(async (b) => ({ mediaType: b.type || "image/png", data: await blobToBase64(b) })),
        ),
      };
      let res: Response;
      try {
        res = await fetch(API, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
          signal: req.signal,
        });
      } catch (e) {
        if ((e as Error).name === "AbortError") throw new AiError("cancelled", messageFor("cancelled"));
        throw new AiError("network", messageFor("network"));
      }
      const ct = res.headers.get("content-type") ?? "";
      if (!ct.includes("ndjson") || !res.body) {
        // 시작 전에 거절된 요청: JSON 오류
        let data: { error?: { code: string; message: string } } = {};
        try {
          data = await res.json();
        } catch {
          /* 본문 없음 */
        }
        const code = data.error?.code ?? "upstream_error";
        throw new AiError(code, data.error?.message || messageFor(code));
      }
      // 결과를 줄 단위(NDJSON)로 받으며 화면에 바로 보여준다
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      let text = "";
      let truncated = false;
      let finished = false;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i: number;
          while ((i = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, i).trim();
            buf = buf.slice(i + 1);
            if (!line) continue;
            const m = JSON.parse(line) as { t?: string; done?: boolean; truncated?: boolean; error?: { code: string; message: string } };
            if (m.t) {
              text += m.t;
              req.onText?.(text);
            } else if (m.done) {
              finished = true;
              truncated = !!m.truncated;
            } else if (m.error) {
              throw new AiError(m.error.code, m.error.message || messageFor(m.error.code), text);
            }
          }
        }
      } catch (e) {
        if (e instanceof AiError) throw e;
        if ((e as Error).name === "AbortError") throw new AiError("cancelled", messageFor("cancelled"), text);
        throw new AiError("network", "AI 응답을 받는 중 연결이 끊겼어요. 다시 시도해 주세요.", text);
      }
      if (!finished) throw new AiError("network", "AI 응답이 중간에 끊겼어요. 다시 시도해 주세요.", text);
      if (!text.trim()) throw new AiError("empty_completion", messageFor("empty_completion"));
      return { text, truncated };
    },
  };
}

/* ---------- 연결 자동 선택 ---------- */
export async function detectProvider(): Promise<AiStatus> {
  const w = window as unknown as { claude?: { use(name: string): Promise<unknown> } };
  if (w.claude && typeof w.claude.use === "function") {
    const sample = (await w.claude.use("sample").catch(() => null)) as SampleFn | null;
    if (sample) {
      const lim = await sample.limits().catch(() => null);
      return { state: "ready", provider: artifactProvider(sample, Math.min(lim?.images?.maxCount ?? 0, 5)) };
    }
    return { state: "unconfigured", reason: "artifact_unavailable" };
  }
  try {
    const res = await fetch(API, { method: "GET" });
    const ct = res.headers.get("content-type") ?? "";
    if (!ct.includes("json")) return { state: "unconfigured", reason: "no_server" };
    const data = (await res.json()) as { configured?: boolean; model?: string; provider?: string; message?: string };
    if (data.configured) return { state: "ready", provider: serverProvider(data.model ?? "AI", data.provider ?? "anthropic") };
    return { state: "unconfigured", reason: "no_key", detail: data.message };
  } catch {
    return { state: "unconfigured", reason: "no_server" };
  }
}
