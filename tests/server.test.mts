// 서버 함수와 규칙 비교 로직 단위 테스트 (node --experimental-strip-types)
import assert from "node:assert/strict";
import handler, { buildContent } from "../netlify/edge-functions/claude.ts";
import { diffRules, findOneOffLeaks, parseJsonLoose } from "../src/ai/tasks.ts";

let n = 0;
const ok = (name: string, fn: () => Promise<void> | void) =>
  Promise.resolve(fn()).then(() => (n++, console.log("PASS  " + name)));

delete process.env.ANTHROPIC_API_KEY;
delete process.env.GEMINI_API_KEY;
await ok("키 없을 때 GET은 configured:false (키 값 노출 없음)", async () => {
  const r = await handler(new Request("http://x/api/claude"));
  const j = await r.json();
  assert.equal(j.configured, false);
});
await ok("키 없을 때 POST는 503 no_key, 가짜 결과 없음", async () => {
  const r = await handler(new Request("http://x/api/claude", { method: "POST", body: JSON.stringify({ task: "runRoom", prompt: "hi" }) }));
  assert.equal(r.status, 503);
  assert.equal((await r.json()).error.code, "no_key");
});

process.env.ANTHROPIC_API_KEY = "sk-unit";
process.env.ANTHROPIC_MODEL = "claude-unit-model";
await ok("GET은 모델 이름만 알려주고 키는 숨김", async () => {
  const r = await handler(new Request("http://x/api/claude"));
  const t = await r.text();
  assert.ok(t.includes("claude-unit-model") && !t.includes("sk-unit"));
});
await ok("알 수 없는 작업 거부", () => {
  const r = buildContent({ task: "deleteAll", prompt: "x" });
  assert.ok(r instanceof Response && r.status === 400);
});
await ok("허용되지 않은 이미지 형식 거부(415)", () => {
  const r = buildContent({ task: "runRoom", prompt: "x", images: [{ mediaType: "image/gif", data: "AAAA" }] });
  assert.ok(r instanceof Response && r.status === 415);
});
await ok("너무 긴 입력 거부(413)", () => {
  const r = buildContent({ task: "runRoom", prompt: "가".repeat(130_000) });
  assert.ok(r instanceof Response && r.status === 413);
});
const sse = (events: object[]) =>
  new Response(events.map((e) => `event: x\ndata: ${JSON.stringify(e)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
const readNd = async (r: Response) => (await r.text()).trim().split("\n").map((l) => JSON.parse(l));

await ok("Anthropic 요청 형식(키 헤더·모델 환경변수·이미지 블록·stream) + NDJSON 스트리밍", async () => {
  let sent: any;
  globalThis.fetch = (async (_u: string, init: any) => {
    sent = { headers: init.headers, body: JSON.parse(init.body) };
    return sse([
      { type: "message_start" },
      { type: "content_block_delta", delta: { type: "text_delta", text: "결" } },
      { type: "content_block_delta", delta: { type: "text_delta", text: "과" } },
      { type: "message_delta", delta: { stop_reason: "max_tokens" } },
    ]);
  }) as any;
  const r = await handler(
    new Request("http://x/api/claude", {
      method: "POST",
      body: JSON.stringify({ task: "runRoom", prompt: "p", images: [{ mediaType: "image/png", data: "iVBORw0KGgo=" }] }),
    }),
  );
  assert.ok(r.headers.get("content-type")!.includes("ndjson"));
  const lines = await readNd(r);
  assert.equal(lines.filter((l) => l.t).map((l) => l.t).join(""), "결과");
  assert.deepEqual(lines.at(-1), { done: true, truncated: true });
  assert.equal(sent.headers["x-api-key"], "sk-unit");
  assert.equal(sent.body.model, "claude-unit-model");
  assert.equal(sent.body.stream, true);
  assert.deepEqual(sent.body.messages[0].content.map((b: any) => b.type), ["image", "text"]);
});
await ok("스트림 중 오류 이벤트는 error 줄로 전달", async () => {
  globalThis.fetch = (async () => sse([{ type: "content_block_delta", delta: { type: "text_delta", text: "일부" } }, { type: "error", error: { type: "overloaded_error" } }])) as any;
  const r = await handler(new Request("http://x/api/claude", { method: "POST", body: JSON.stringify({ task: "runRoom", prompt: "p" }) }));
  const lines = await readNd(r);
  assert.equal(lines.at(-1).error.code, "upstream_error");
});
await ok("잘못된 키(401)는 설정 확인 안내로 변환", async () => {
  globalThis.fetch = (async () => new Response(JSON.stringify({ error: { type: "authentication_error" } }), { status: 401 })) as any;
  const r = await handler(new Request("http://x/api/claude", { method: "POST", body: JSON.stringify({ task: "runRoom", prompt: "p" }) }));
  const j = await r.json();
  assert.equal(j.error.code, "no_key");
  assert.ok(!JSON.stringify(j).includes("sk-unit"));
});
await ok("빈 응답은 empty_completion 오류", async () => {
  globalThis.fetch = (async () => sse([{ type: "message_start" }, { type: "message_stop" }])) as any;
  const r = await handler(new Request("http://x/api/claude", { method: "POST", body: JSON.stringify({ task: "runRoom", prompt: "p" }) }));
  assert.equal((await readNd(r)).at(-1).error.code, "empty_completion");
});
await ok("긴 글 나누기: 문단 경계, 내용 손실 없음", async () => {
  const { chunkText } = await import("../src/ai/tasks.ts");
  const t = Array.from({ length: 50 }, (_, i) => `문단${i} ` + "가".repeat(1500)).join("\n\n");
  const parts = chunkText(t, 30000);
  assert.ok(parts.length >= 3 && parts.every((p) => p.length <= 30000));
  assert.equal(parts.join("").replace(/\s/g, ""), t.replace(/\s/g, ""));
});

// ---------- Gemini(무료 키) 경로 ----------
await ok("Gemini: ANTHROPIC 키가 없고 GEMINI 키가 있으면 Gemini 사용", async () => {
  delete process.env.ANTHROPIC_API_KEY;
  process.env.GEMINI_API_KEY = "gm-unit";
  delete process.env.GEMINI_MODEL;
  const r = await handler(new Request("http://x/api/claude"));
  const t = await r.text();
  const j = JSON.parse(t);
  assert.equal(j.provider, "gemini");
  assert.equal(j.model, "gemini-3.8-flash");
  assert.ok(!t.includes("gm-unit"));
});
await ok("Gemini: 요청 형식(모델 URL·키 헤더·이미지 inline_data) + 생각 부분 제외 + 스트리밍", async () => {
  let sent: any;
  globalThis.fetch = (async (u: string, init: any) => {
    sent = { url: u, headers: init.headers, body: JSON.parse(init.body) };
    const ev = (o: object) => `data: ${JSON.stringify(o)}\r\n\r\n`;
    return new Response(
      ev({ candidates: [{ content: { parts: [{ text: "생각 중", thought: true }] } }] }) +
        ev({ candidates: [{ content: { parts: [{ text: "결" }] } }] }) +
        ev({ candidates: [{ content: { parts: [{ text: "과" }] }, finishReason: "STOP" }] }),
      { headers: { "content-type": "text/event-stream" } },
    );
  }) as any;
  const r = await handler(
    new Request("http://x/api/claude", {
      method: "POST",
      body: JSON.stringify({ task: "runRoom", prompt: "p", images: [{ mediaType: "image/jpeg", data: "/9j/4AAQ" }] }),
    }),
  );
  const lines = await readNd(r);
  assert.equal(lines.filter((l) => l.t).map((l) => l.t).join(""), "결과");
  assert.deepEqual(lines.at(-1), { done: true, truncated: false });
  assert.ok(sent.url.includes("models/gemini-3.8-flash:streamGenerateContent?alt=sse"));
  assert.equal(sent.headers["x-goog-api-key"], "gm-unit");
  assert.deepEqual(Object.keys(sent.body.contents[0].parts[0]), ["inline_data"]);
  assert.equal(sent.body.contents[0].parts[0].inline_data.mime_type, "image/jpeg");
  assert.equal(sent.body.contents[0].parts[1].text, "p");
});
await ok("Gemini: 무료 한도(429)와 잘못된 키 안내", async () => {
  globalThis.fetch = (async () => new Response(JSON.stringify({ error: { status: "RESOURCE_EXHAUSTED", message: "quota" } }), { status: 429 })) as any;
  let r = await handler(new Request("http://x/api/claude", { method: "POST", body: JSON.stringify({ task: "runRoom", prompt: "p" }) }));
  assert.equal((await r.json()).error.code, "rate_limited");
  globalThis.fetch = (async () => new Response(JSON.stringify({ error: { status: "INVALID_ARGUMENT", message: "API key not valid. Please pass a valid API key." } }), { status: 400 })) as any;
  r = await handler(new Request("http://x/api/claude", { method: "POST", body: JSON.stringify({ task: "runRoom", prompt: "p" }) }));
  const j = await r.json();
  assert.equal(j.error.code, "no_key");
  assert.ok(!JSON.stringify(j).includes("gm-unit"));
});
await ok("Gemini: 최대 길이 도달 표시", async () => {
  globalThis.fetch = (async () =>
    new Response(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: "긴 글" }] }, finishReason: "MAX_TOKENS" }] })}\n\n`)) as any;
  const r = await handler(new Request("http://x/api/claude", { method: "POST", body: JSON.stringify({ task: "runRoom", prompt: "p" }) }));
  assert.deepEqual((await readNd(r)).at(-1), { done: true, truncated: true });
  delete process.env.GEMINI_API_KEY;
});

await ok("규칙 비교: 추가·변경·삭제를 직접 계산", () => {
  const a = [
    { id: "1", category: "말투" as const, text: "존댓말" },
    { id: "2", category: "분량" as const, text: "3분" },
    { id: "3", category: "제외" as const, text: "과장" },
  ];
  const b = [
    { id: "1", category: "말투" as const, text: "존댓말" },
    { id: "2", category: "분량" as const, text: "3분, 도입 15% 이하" },
    { id: "9", category: "구성" as const, text: "결론에 배운 점" },
  ];
  const d = diffRules(a, b).map((c) => c.type + c.id).sort();
  assert.deepEqual(d, ["added9", "changed2", "removed3"]);
});
await ok("일회성 정보 누출 감지", () => {
  const leaks = findOneOffLeaks([{ id: "1", category: "필수 포함", text: "가온의 인터뷰 일정을 넣는다" }], [], ["가온, 하람", "11월 20일"]);
  assert.deepEqual(leaks, ["가온"]);
  assert.deepEqual(findOneOffLeaks([{ id: "1", category: "구성", text: "할 일마다 담당자와 기한" }], [], ["가온, 하람"]), []);
});
await ok("JSON 응답 관대하게 읽기(코드 펜스·앞뒤 문장)", () => {
  assert.deepEqual(parseJsonLoose('여기요\n```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(parseJsonLoose('결과: {"a":2} 끝'), { a: 2 });
  assert.throws(() => parseJsonLoose("JSON 없음"));
});
console.log(`\n서버·로직 테스트 ${n}개 통과`);
