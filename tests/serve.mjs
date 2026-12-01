// 테스트용 로컬 서버: dist/를 서빙하고 /api/claude는 실제 Netlify 함수 코드로 처리한다.
// Anthropic API 호출만 가짜 응답으로 바꾼다(테스트 환경은 인터넷이 막혀 있음). 앱 코드는 바뀌지 않는다.
import http from "node:http";
import { readFileSync } from "node:fs";

export async function startServer({ port = 4173, withKey = true } = {}) {
  if (withKey) process.env.ANTHROPIC_API_KEY = "sk-test-not-real";
  else delete process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_MODEL = "claude-test-model";
  const { default: handler } = await import("../netlify/edge-functions/claude.ts");
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith("https://api.anthropic.com/")) {
      const body = JSON.parse(init.body);
      calls.push({ headers: init.headers, body });
      const blocks = body.messages[0].content;
      const text = blocks.find((b) => b.type === "text").text;
      const hasImage = blocks.some((b) => b.type === "image");
      let out = "## 서버 경유 결과\n- 입력을 처리했어요." + (hasImage ? `\n- 이미지 ${blocks.filter((b) => b.type === "image").length}장을 받았어요.` : "");
      if (text.includes("SERVER_FAIL")) {
        return new Response(JSON.stringify({ error: { type: "rate_limit_error", message: "slow down" } }), { status: 429 });
      }
      if (text.includes("스캔한 문서의")) out = "--- 1쪽 ---\n서버에서 읽은 스캔 본문";
      if (text.includes("[출력: 퀴즈 JSON]"))
        out = JSON.stringify({ title: "서버 퀴즈", questions: [{ q: "그림에 있는 도형은?", options: ["원", "사각형", "삼각형", "별"], answer: 1, explanation: "파란 사각형이 있어요.", concept: "도형" }] });
      // Anthropic 스트리밍(SSE) 흉내
      const ev = (o) => `event: x\ndata: ${JSON.stringify(o)}\n\n`;
      const parts = [ev({ type: "message_start" })];
      for (let i = 0; i < out.length; i += 12) parts.push(ev({ type: "content_block_delta", delta: { type: "text_delta", text: out.slice(i, i + 12) } }));
      parts.push(ev({ type: "message_delta", delta: { stop_reason: "end_turn" } }), ev({ type: "message_stop" }));
      const enc = new TextEncoder();
      const stream = new ReadableStream({
        async start(c) {
          for (const p of parts) {
            c.enqueue(enc.encode(p));
            await new Promise((r) => setTimeout(r, 5));
          }
          c.close();
        },
      });
      return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
    }
    return realFetch(url, init);
  };
  const html = readFileSync(new URL("../dist/index.html", import.meta.url));
  const server = http.createServer(async (req, res) => {
    if (req.url.startsWith("/api/claude")) {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const r = await handler(
        new Request("http://localhost" + req.url, {
          method: req.method,
          headers: req.headers,
          body: req.method === "POST" ? Buffer.concat(chunks) : undefined,
        }),
      );
      res.writeHead(r.status, Object.fromEntries(r.headers));
      if (r.body) for await (const chunk of r.body) res.write(chunk);
      res.end();
      return;
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(html);
  });
  await new Promise((ok) => server.listen(port, ok));
  return { url: `http://localhost:${port}/`, calls, close: () => new Promise((ok) => server.close(ok)) };
}
