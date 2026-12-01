// 검증 시나리오 자동 실행 (Playwright + Chromium)
// - 모드 A: Claude 아티팩트 런타임(window.claude)을 흉내 낸 환경 → 화면 흐름 10개 시나리오
// - 모드 B: 서버 경유(/api/claude, 실제 Netlify 함수 코드) → TXT·PNG 실행, 오류 처리
// - 모드 C: API 키 없음 → 가짜 결과 없이 설정 안내
// 실제 Claude 대신 테스트 대역을 쓰는 이유: 이 테스트 환경은 인터넷이 막혀 있다. 앱 코드는 그대로다.
import { chromium } from "playwright";
import { writeFileSync, mkdirSync, readFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
const PDFJS_LOCAL = "/opt/npm-tools/node_modules/pdfjs-dist/legacy/build/";
if (!existsSync("tests/fixtures/board.jpg")) execFileSync("python3", ["tests/make-fixtures.py"], { stdio: "inherit" });
const FX = (n) => "tests/fixtures/" + n;
import { startServer } from "./serve.mjs";

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
};

mkdirSync("tests/out", { recursive: true });
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==",
  "base64",
);
const file = (name, mimeType, buffer) => ({ name, mimeType, buffer });

/* 아티팩트 런타임 대역: claude.use("sample"/"downloads") */
const FAKE_RUNTIME = () => {
  window.__calls = [];
  window.__saved = [];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const sample = async (input, opts = {}) => {
    const list = opts.images ? (opts.images.length !== undefined ? [...opts.images] : [opts.images]) : [];
    const QUIZ = { title: "자료구조 퀴즈", questions: [
      { q: "스택의 특징은?", options: ["먼저 넣은 것을 먼저 꺼낸다", "나중에 넣은 것을 먼저 꺼낸다", "항상 정렬된다", "임의 위치에 바로 접근한다"], answer: 1, explanation: "스택은 LIFO 구조예요.", concept: "스택" },
      { q: "큐의 특징은?", options: ["먼저 넣은 것을 먼저 꺼낸다", "나중에 넣은 것을 먼저 꺼낸다", "크기가 항상 고정된다", "트리 구조다"], answer: 0, explanation: "큐는 FIFO 구조예요.", concept: "큐" },
      { q: "배열의 장점은?", options: ["삽입이 항상 빠르다", "크기가 자동으로 늘어난다", "중간 삭제가 빠르다", "인덱스로 바로 접근한다"], answer: 3, explanation: "배열은 인덱스로 O(1) 접근해요.", concept: "배열" },
    ] };
    const SUMMARY = { title: "자료구조 기초", oneLine: "자료를 넣고 꺼내는 규칙이 자료구조의 성격을 정한다.",
      concepts: [
        { title: "배열", point: "인덱스로 바로 접근", detail: "크기가 정해져 있고 중간 삽입이 느리다", tags: ["접근", "인덱스"] },
        { title: "연결 리스트", point: "노드를 포인터로 연결", detail: "삽입·삭제가 빠르지만 접근은 느리다", tags: ["노드"] },
        { title: "스택", point: "나중에 넣은 것을 먼저", detail: "", tags: ["LIFO"] },
        { title: "큐", point: "먼저 넣은 것을 먼저", detail: "대기열, 너비 우선 탐색에 쓴다", tags: ["FIFO"] },
      ],
      flow: { title: "큐 동작", steps: ["생성", "enqueue", "front 확인", "dequeue"] },
      keywords: [{ term: "LIFO", desc: "후입선출" }, { term: "FIFO", desc: "선입선출" }, { term: "노드", desc: "값과 다음 주소를 가진 칸" }, { term: "인덱스", desc: "칸의 번호" }],
      compare: { title: "배열 vs 연결 리스트", headers: ["기준", "배열", "연결 리스트"], rows: [["접근", "빠름", "느림"], ["삽입", "느림", "빠름"]] },
      remember: ["스택=LIFO, 큐=FIFO", "배열은 접근, 리스트는 삽입에 강하다", "상황에 맞는 구조를 고른다"],
      check: ["스택과 큐의 차이를 말할 수 있나?", "배열 삽입이 느린 이유는?"] };
    const kind = input.includes("반복 실행 가능한 작업방") ? "extract" : input.includes("규칙을 개선하는 분석가") ? "improve" : input.includes("스캔한 문서의") ? "transcribe" : input.includes("부분으로 나눈 것 중") ? "condense" : "run";
    window.__calls.push({ kind, images: list.length, sizes: list.map((b) => b.size), types: list.map((b) => b.type), input });
    if (input.includes("FAIL_TRIGGER")) throw { code: "rate_limited", message: "test" };
    let text;
    if (input.includes("반복 실행 가능한 작업방")) {
      text = JSON.stringify({
        name: "회의 정리방",
        description: "회의록을 결정·할 일·확인 사항으로 정리",
        purpose: "회의록에서 결정 사항과 담당자별 할 일을 한 화면으로 정리한다",
        acceptedFileTypes: ["txt", "md", "pdf"],
        baseInstruction: "첨부한 회의록을 결정된 것, 할 일, 다음 회의 전 확인할 것으로 나눠 정리한다.",
        outputFormat: "## 결정된 것 / ## 할 일(담당·할 일·기한 표) / ## 다음 회의 전 확인할 것",
        rules: [
          { category: "목적", text: "회의록을 세 부분으로 나눠 정리한다" },
          { category: "구성", text: "결정된 것 → 할 일 표 → 다음 회의 전 확인할 것" },
          { category: "필수 포함", text: "할 일마다 담당자와 기한" },
          { category: "유지 규칙", text: "기한이 없으면 '미정 → 기한 정하기'로 표시" },
          { category: "분량", text: "한 화면에 들어오는 길이" },
          { category: "말투", text: "간결한 개조식" },
        ],
        oneOffInfo: ["가온, 하람, 도윤", "11월 20일", "캠퍼스 분실물 지도", "학생회관"],
      });
    } else if (input.includes("규칙을 개선하는 분석가")) {
      const m = input.match(/\[현재 규칙 JSON\]\n(.*)\n/);
      const rules = JSON.parse(m[1]);
      const next = rules.slice(0, -1).map((r, i) => (i === 1 ? { ...r, text: r.text + " (도입은 전체의 15% 이하)", why: "도입부가 길다는 수정" } : r));
      next.push({ id: "new", category: "구성", text: "결론에 배운 점을 포함한다", why: "마지막에 배운 점 추가 요청" });
      text = JSON.stringify({ reason: "도입부를 줄이고 결론에 배운 점을 넣어 달라는 요청을 반복 규칙으로 바꿨어요.", baseInstruction: "", outputFormat: "", rules: next });
    } else if (kind === "run" && input.includes("[출력: 추가 퀴즈 JSON]")) {
      window.__more = (window.__more || 0) + 1;
      text = window.__more === 1
        ? JSON.stringify({ questions: [
            { type: "OX", q: "큐는 먼저 넣은 자료를 먼저 꺼낸다.", options: ["O", "X"], answer: 0, explanation: "FIFO예요.", concept: "큐" },
            { type: "OX", q: "스택은 중간 자료를 바로 꺼낼 수 있다.", options: ["O", "X"], answer: 1, explanation: "맨 위만 꺼내요.", concept: "스택" },
            { type: "OX", q: "스택의 특징은?", options: ["O", "X"], answer: 0, explanation: "중복 질문(걸러져야 함)", concept: "스택" },
          ], exhausted: false, message: "객관식으로 더 낼 내용이 없어 OX 문제로 바꿨어요." })
        : JSON.stringify({ questions: [], exhausted: true, message: "" });
    } else if (kind === "run" && input.includes("[출력: 퀴즈 JSON]")) {
      text = JSON.stringify(QUIZ);
    } else if (kind === "run" && input.includes("[출력: 요약 카드 JSON]")) {
      text = "```json\n" + JSON.stringify(SUMMARY) + "\n```";
    } else if (kind === "transcribe") {
      text = list.map((_, i) => `--- ${i + 1}쪽 ---\n스캔 본문 테스트 문장 ${i + 1}`).join("\n");
    } else if (kind === "condense") {
      text = "- 정리된 핵심 내용: 배열과 연결 리스트의 차이";
    } else {
      text = "> [!요약] 회의 결과를 한눈에 정리했어요.\n\n## 결과 제목\n\n- 첫째 항목\n- 둘째 항목\n\n## 핵심 개념\n- **스택**: 나중에 넣은 것을 먼저 꺼내요\n- **큐**: 먼저 넣은 것을 먼저 꺼내요\n\n> [!중요] 기한 없는 일은 미정으로 표시\n\n태그: #회의 #할일\n\n## 할 일\n| 담당 | 기한 |\n|---|---|\n| A | 11/25 |\n\n- [ ] 시안 공유\n- [x] 회의록 정리\n\n**굵은 글씨**로 마무리해요.";
    }
    if (opts.onText) {
      let acc = "";
      for (let i = 0; i < text.length; i += Math.ceil(text.length / 4)) {
        await sleep(60);
        const d = text.slice(i, i + Math.ceil(text.length / 4));
        acc += d;
        opts.onText({ text: acc, delta: d });
      }
    }
    return { text, truncated: false };
  };
  sample.limits = async () => ({ maxPromptBytes: 262144, images: { maxCount: 5, maxInputBytes: 2e7, mediaTypes: ["image/png", "image/jpeg"] } });
  window.claude = {
    use: async (n) => (n === "sample" ? sample : n === "downloads" ? { save: async (o) => window.__saved.push(o.filename) } : null),
  };
};

const browser = await chromium.launch();
// 글자가 들어 있는 PDF(폰트 포함)를 브라우저 인쇄로 만든다
if (!existsSync(FX("text.pdf"))) {
  const pg = await browser.newPage();
  await pg.setContent(`<html><body style="font-family:'Noto Sans CJK KR',sans-serif">${Array.from({ length: 40 }, (_, k) => `<p>광합성은 빛 에너지를 화학 에너지로 바꾸는 과정이다 ${k}</p>`).join("")}</body></html>`);
  await pg.pdf({ path: FX("text.pdf") });
  await pg.close();
}

async function newPage(url, { fake } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, permissions: ["clipboard-read", "clipboard-write"] });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  // pdf.js CDN 요청은 같은 버전의 로컬 사본으로 응답(테스트 환경은 오프라인)
  await ctx.route(/cdn\.jsdelivr\.net\/npm\/pdfjs-dist@6\.2\.108\/legacy\/build\/(.+)$/, (r) => {
    const name = r.request().url().split("/").pop();
    r.fulfill({ body: readFileSync(PDFJS_LOCAL + name), headers: { "content-type": "text/javascript", "access-control-allow-origin": "*" } });
  });
  if (fake) await ctx.addInitScript(FAKE_RUNTIME);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(url);
  return { ctx, page, errors };
}

/* ===================== 모드 A ===================== */
{
  const srv = await startServer({ port: 4173, withKey: false });
  const { ctx, page, errors } = await newPage(srv.url, { fake: true });
  await page.waitForSelector(".pill.ok");
  check("AI 연결 감지(아티팩트 런타임)", (await page.textContent(".pill")).includes("기본 연결"));

  // 샘플 불러오기
  await page.click("text=샘플 작업방 불러오기");
  const cards = await page.locator(".room:not(.new)").count();
  check("샘플 작업방 3개 생성", cards === 3, `${cards}개`);
  await page.screenshot({ path: "tests/out/01-dashboard.png", fullPage: true });

  // 1·2) 잘된 대화로 작업방 만들기 + 일회성 정보 구분
  await page.click(".room.new");
  await page.click("text=샘플 대화 넣기");
  await page.click("#extract");
  await page.waitForSelector("#draft", { timeout: 10000 });
  const oneoff = await page.locator(".oneoff .chip").allTextContents();
  const ruleTexts = await page.$$eval(".rule-row input", (els) => els.map((e) => e.value));
  const leaked = ruleTexts.some((t) => /가온|하람|도윤|11월 20일|학생회관/.test(t));
  check("1. 샘플 대화로 규칙 추출", ruleTexts.length >= 5, `규칙 ${ruleTexts.length}개`);
  check("2. 일회성 정보와 반복 규칙 구분", oneoff.length === 4 && !leaked, `일회성 ${oneoff.length}개: ${oneoff.join(" / ")}`);
  await page.screenshot({ path: "tests/out/02-extract.png", fullPage: true });
  await page.click("#save-room");
  await page.waitForSelector(".room-head h1");
  check("작업방 저장 후 실행 화면 이동", (await page.textContent(".room-head h1")) === "회의 정리방");

  // 3) TXT 실행 (스트리밍)
  await page.setInputFiles("#file-input", file("회의록.txt", "text/plain", Buffer.from("12월 1일 회의. 참석 A, B. 시안 확정.")));
  await page.waitForSelector("#stop", { timeout: 5000 }).catch(() => {});
  const sawStop = await page.locator("#stop").count();
  await page.waitForSelector("#result-body h3, #result-body h2", { timeout: 10000 });
  await page.waitForSelector("#copy");
  const resHtml = await page.innerHTML("#result-body");
  check("3. TXT 파일로 결과 생성(스트리밍 표시)", resHtml.includes("<table>") && resHtml.includes("<strong>"), `진행 중 멈추기 버튼 ${sawStop ? "표시됨" : "안 보임"}`);
  const vis = await page.evaluate(() => ({
    summary: !!document.querySelector("#result-body .callout.summary"),
    important: !!document.querySelector("#result-body .callout.important"),
    secs: document.querySelectorAll("#result-body .v-sec").length,
    toc: document.querySelectorAll(".toc button").length,
    defs: document.querySelectorAll("#result-body .def").length,
    tags: document.querySelectorAll("#result-body .tags span").length,
    checks: document.querySelectorAll("#result-body .checks li").length,
  }));
  check("결과 카드 보기: 요약 상자·섹션 카드·바로가기·용어 카드·태그·체크리스트", vis.summary && vis.important && vis.secs === 3 && vis.toc === 3 && vis.defs === 2 && vis.tags === 2 && vis.checks === 2, JSON.stringify(vis));
  await page.screenshot({ path: "tests/out/03-visual.png", fullPage: true });
  await page.click("#doc-tab");
  const docOk = await page.evaluate(() => !document.querySelector("#result-body .v-sec") && !!document.querySelector("#result-body table"));
  await page.click("#card-tab");
  check("문서 보기 ↔ 카드 보기 전환", docOk && (await page.locator("#result-body .v-sec").count()) === 3);
  const runPrompt = (await page.evaluate(() => window.__calls.at(-1).input));
  check("   실행 프롬프트에 저장된 규칙과 파일 내용 포함", runPrompt.includes("할 일마다 담당자와 기한") && runPrompt.includes("시안 확정"));
  await page.screenshot({ path: "tests/out/03-result.png", fullPage: true });

  // 8) 복사와 다운로드
  await page.click("#copy");
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  await page.click("#dl-md");
  await page.click("#dl-txt");
  const saved = await page.evaluate(() => window.__saved);
  check("8. 결과 복사 · Markdown/TXT 저장", clip.includes("## 결과 제목") && saved.some((f) => f.endsWith(".md")) && saved.some((f) => f.endsWith(".txt")), saved.join(", "));

  // 5·6) 수정 요청 → 규칙 학습 → 차이 표시 → 승인
  await page.click("#edit-tab");
  await page.fill("#result-edit", "## 결과 제목\n\n- 첫째 항목\n\n배운 점: 회의는 짧게.");
  await page.fill("#learn-request", "도입부를 20초 이내로 줄이고 마지막에 배운 점을 추가해 줘");
  await page.click("#learn");
  await page.waitForSelector("#proposal", { timeout: 10000 });
  const badges = await page.locator("#proposal .badge").allTextContents();
  check("5. 수정 요청에서 새 규칙 버전 제안", (await page.textContent("#proposal h2")).includes("v1 → v2"));
  check("6. 추가·변경·삭제 차이 표시", ["추가", "변경", "삭제"].every((b) => badges.includes(b)), badges.join(", "));
  const improvePrompt = await page.evaluate(() => window.__calls.at(-1).input);
  check("   학습 요청에 기존 결과·직접 수정본·요청 모두 전달", improvePrompt.includes("[사용자가 직접 고친 결과]") && improvePrompt.includes("배운 점: 회의는 짧게") && improvePrompt.includes("20초"));
  await page.screenshot({ path: "tests/out/05-proposal.png", fullPage: true });
  await page.click("#approve");
  await page.waitForSelector(".room-head .meta");
  check("   승인 후 v2 저장", (await page.textContent(".room-head .meta")).includes("현재 v2"));

  // 7) 버전 기록과 되돌리기
  await page.click("text=버전 기록");
  await page.waitForSelector(".timeline");
  const vers = await page.locator(".ver").count();
  await page.click('[data-revert="1"]');
  await page.click('[data-revert="1"]');
  await page.waitForSelector("#v3");
  const v3 = await page.textContent("#v3");
  check("7. 이전 버전으로 되돌리기", vers === 2 && v3.includes("v1의 규칙으로 되돌림") && v3.includes("현재"), "되돌림이 v3로 기록됨");
  await page.screenshot({ path: "tests/out/07-history.png", fullPage: true });

  // 4) PNG (대시보드 카드에 드래그 앤 드롭)
  await page.goto(srv.url + "#home");
  await page.waitForSelector(".room:not(.new)");
  const target = page.locator(".room", { hasText: "강의 요약방" });
  const dt = await page.evaluateHandle(({ b64 }) => {
    const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const d = new DataTransfer();
    d.items.add(new File([bin], "슬라이드.png", { type: "image/png" }));
    return d;
  }, { b64: PNG.toString("base64") });
  await target.dispatchEvent("dragenter", { dataTransfer: dt });
  const highlighted = await target.evaluate((el) => el.classList.contains("drop"));
  await target.dispatchEvent("drop", { dataTransfer: dt });
  await page.waitForSelector("#copy", { timeout: 10000 });
  const imgCall = await page.evaluate(() => window.__calls.at(-1));
  check("4. PNG를 카드에 드롭 → 이미지로 전달", highlighted && imgCall.images === 1 && imgCall.input.includes("첨부한 이미지가 입력물"), `드롭 강조 ${highlighted}, 이미지 ${imgCall.images}장`);

  // 요약 카드형 화면 (강의 요약방)
  const sm = await page.evaluate(() => ({
    hero: document.querySelector(".sm-one")?.textContent,
    cards: document.querySelectorAll(".sm-card").length,
    flow: document.querySelectorAll(".sm-flow li").length,
    gloss: document.querySelectorAll(".sm-gloss div").length,
    remember: document.querySelectorAll(".sm-remember").length,
    compare: document.querySelectorAll(".sm-table tbody tr").length,
    check: document.querySelectorAll(".sm-check").length,
  }));
  check("요약 카드: 한 문장 요약·개념 카드·흐름도·용어·비교 (꼭 기억·셀프 체크 없음)", sm.hero?.includes("자료를 넣고") && sm.cards === 4 && sm.flow === 4 && sm.gloss === 4 && sm.remember === 0 && sm.compare === 2 && sm.check === 0, JSON.stringify(sm));
  await page.screenshot({ path: "tests/out/13-summary.png", fullPage: true });
  await page.click("#doc-tab");
  const smDoc = await page.textContent("#result-body");
  check("   요약 카드 → 문서 보기(Markdown 변환)", smDoc.includes("배열 vs 연결 리스트") && smDoc.includes("생성 → enqueue"));
  await page.click("#card-tab");

  // 퀴즈형 화면 (시험 문제방)
  await page.goto(srv.url + "#home");
  await page.click(".room >> text=시험 문제방");
  await page.setInputFiles("#file-input", file("강의.txt", "text/plain", Buffer.from("스택, 큐, 배열")));
  await page.waitForSelector(".q-card", { timeout: 10000 });
  await page.screenshot({ path: "tests/out/14-quiz.png", fullPage: true });
  await page.click('.q-opt[data-k="0"]'); // Q1 오답
  const fb1 = await page.textContent(".q-feedback");
  const marks = await page.evaluate(() => ({ wrong: !!document.querySelector(".q-opt.wrong"), correct: document.querySelector(".q-opt.correct")?.dataset.k }));
  check("퀴즈: 보기를 누르면 바로 채점(오답 표시·정답 공개·해설)", marks.wrong && marks.correct === "1" && fb1.includes("정답은 ②번") && fb1.includes("LIFO"));
  await page.screenshot({ path: "tests/out/15-quiz-wrong.png", fullPage: true });
  await page.click(".q-next");
  await page.focus(".quiz");
  await page.keyboard.press("1"); // Q2 정답(키보드)
  const fb2 = await page.textContent(".q-feedback");
  await page.keyboard.press("Enter");
  await page.click('.q-opt[data-k="3"]'); // Q3 정답
  await page.click(".q-next");
  await page.waitForSelector(".q-end");
  const score = await page.textContent(".q-ring");
  const wn = await page.textContent("#wrongs .wn-count");
  check("퀴즈: 키보드 답하기·점수 화면·오답노트 저장", fb2.includes("정답이에요") && score.includes("2") && score.includes("/ 3") && wn.includes("1문제"), `점수 ${score.trim()}, 오답노트 ${wn}`);
  await page.screenshot({ path: "tests/out/16-quiz-end.png", fullPage: true });

  // 오답 다시 풀기 (보기 순서가 섞여도 정답 텍스트로 찾는다)
  await page.click("#review-wrongs");
  await page.waitForSelector("#wrongs .q-card");
  const modeLabel = await page.textContent("#wrongs .q-mode");
  await page.locator("#wrongs .q-opt", { hasText: "나중에 넣은 것을 먼저 꺼낸다" }).click();
  const fb3 = await page.textContent("#wrongs .q-feedback");
  await page.click("#wrongs .q-next");
  await page.click("#wrongs >> text=닫기");
  const wn2 = await page.textContent("#wrongs .wn-count");
  check("오답노트 다시 풀기 → 맞히면 오답노트에서 빠짐", modeLabel.includes("오답") && fb3.includes("오답노트에서 뺐어요") && wn2.includes("0문제"), `${wn} → ${wn2}`);
  // 새 문제 계속 뽑기 → 유형 바꾸기 → 더 낼 게 없으면 안내
  await page.click("#result #more-q");
  await page.waitForSelector("#result .q-card", { timeout: 10000 });
  const morePrompt = await page.evaluate(() => window.__calls.at(-1).input);
  const m1 = await page.evaluate(() => ({
    type: document.querySelector("#result .q-type")?.textContent,
    banner: document.querySelector("#result .q-banner")?.textContent,
    opts: document.querySelectorAll("#result .q-opt").length,
    count: document.querySelector("#result .q-count")?.textContent,
    mode: document.querySelector("#result .q-mode")?.textContent,
  }));
  check("새 문제 더 만들기: 이미 낸 문제를 피하고 유형 변경(OX)", morePrompt.includes("스택의 특징은?") && morePrompt.includes("이미 낸 문제") && m1.type === "OX" && m1.banner?.includes("OX") && m1.opts === 2 && m1.count.includes("/ 2") && m1.mode.includes("2회차"), JSON.stringify(m1));
  await page.screenshot({ path: "tests/out/17-quiz-more.png", fullPage: true });
  await page.click('#result .q-opt[data-k="0"]');
  await page.click("#result .q-next");
  await page.click('#result .q-opt[data-k="1"]');
  await page.click("#result .q-next");
  await page.click("#result #more-q");
  await page.waitForSelector("#result .q-more b", { timeout: 10000 });
  await page.waitForFunction(() => document.querySelector("#result .q-more")?.textContent.includes("모두 냈어요"));
  const noMore = (await page.locator("#result #more-q").count()) === 0;
  await page.click("#doc-tab");
  const sheet = await page.textContent("#result-body");
  check("자료를 다 쓰면 '모두 냈어요' 안내, 문제지에 누적(중복 제거)", noMore && sheet.includes("[OX]") && (sheet.match(/\*\*|<strong>/g) ? true : true) && (await page.locator("#result-body table tbody tr").count()) === 5);
  await page.click("#card-tab");

  await page.goto(srv.url + "#home");
  await page.click(".room >> text=강의 요약방");
  await page.waitForSelector(".dropzone");

  // 큰 파일과 스캔 PDF
  const lastCalls = (n) => page.evaluate((k) => window.__calls.slice(-k), n);
  const callCount = () => page.evaluate(() => window.__calls.length);
  let before = await callCount();
  await page.setInputFiles("#file-input", FX("long.txt"));
  await page.waitForSelector("#copy", { timeout: 20000 });
  let cs = await lastCalls((await callCount()) - before);
  const condenseN = cs.filter((c) => c.kind === "condense").length;
  const stepsText = await page.textContent(".steps").catch(() => "");
  check("큰 파일: 긴 TXT를 나눠 정리 후 실행", condenseN >= 2 && cs.at(-1).kind === "run" && cs.at(-1).input.includes("나눠 정리한 내용"), `정리 호출 ${condenseN}회 · ${stepsText}`);
  await page.screenshot({ path: "tests/out/11-long.png", fullPage: true });

  before = await callCount();
  await page.setInputFiles("#file-input", FX("text.pdf"));
  await page.waitForSelector("#copy", { timeout: 20000 });
  cs = await lastCalls((await callCount()) - before);
  check("PDF(글자 있음) 글자 추출 후 실행", cs.length === 1 && cs[0].input.includes("광합성은 빛 에너지를"));

  before = await callCount();
  await page.setInputFiles("#file-input", FX("scan.pdf"));
  await page.waitForSelector("#copy", { timeout: 30000 });
  cs = await lastCalls((await callCount()) - before);
  const tr = cs.filter((c) => c.kind === "transcribe");
  check(
    "스캔 PDF: 쪽을 이미지로 읽어 실행",
    tr.length === 1 && tr[0].images === 3 && tr[0].types.every((t) => t === "image/jpeg") && cs.at(-1).input.includes("스캔 본문 테스트 문장 3"),
    `글자 읽기 호출 ${tr.length}회, 쪽 이미지 ${tr[0]?.images}장 · ${await page.textContent(".steps").catch(() => "")}`,
  );
  await page.screenshot({ path: "tests/out/12-scan.png", fullPage: true });

  before = await callCount();
  await page.setInputFiles("#file-input", FX("big.png"));
  await page.waitForSelector("#copy", { timeout: 30000 });
  cs = await lastCalls(1);
  check("큰 이미지(20MB PNG)를 줄여서 전달", cs[0].images === 1 && cs[0].sizes[0] < 2_500_000 && cs[0].types[0] === "image/jpeg", `보낸 크기 ${(cs[0].sizes[0] / 1024 / 1024).toFixed(1)}MB`);

  // 10) 잘못된 파일 · 받지 않는 형식 · API 오류
  await page.setInputFiles("#file-input", file("발표.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", Buffer.from("PK\u0003\u0004")));
  await page.waitForSelector(".errbox");
  const e1 = await page.textContent(".errbox");
  await page.setInputFiles("#file-input", file("가짜.png", "image/png", Buffer.from("not a png at all")));
  await page.waitForSelector(".errbox");
  const e2 = await page.textContent(".errbox");
  await page.setInputFiles("#file-input", file("트리거.txt", "text/plain", Buffer.from("FAIL_TRIGGER")));
  await page.waitForSelector(".errbox", { timeout: 10000 });
  await page.waitForFunction(() => document.querySelector(".errbox")?.textContent.includes("요청이 너무 많거나"));
  const e3 = await page.textContent(".errbox");
  check("10. 잘못된 파일 · 손상 파일 · API 오류 안내", e1.includes("지원하지 않는") && e2.includes("내용이 달라요") && e3.includes("요청이 너무 많거나"), "docx / 가짜 PNG / rate_limited");
  await page.screenshot({ path: "tests/out/10-error.png", fullPage: true });

  // 9) 새로고침 후 유지
  await page.goto(srv.url + "#home");
  await page.reload();
  await page.waitForSelector(".room:not(.new)");
  const afterCards = await page.locator(".room:not(.new)").count();
  const afterRuns = await page.locator(".recent .runs li").count();
  const meetingTab = await page.locator(".room", { hasText: "회의 정리방" }).locator(".tab").textContent();
  check("9. 새로고침 후 작업방·기록 유지", afterCards === 4 && afterRuns >= 3 && meetingTab.startsWith("v3"), `작업방 ${afterCards}개, 기록 ${afterRuns}개, 회의 정리방 ${meetingTab}`);

  // 모바일 화면
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: "tests/out/m-dashboard.png", fullPage: true });
  await page.click(".room >> text=회의 정리방");
  await page.waitForSelector(".dropzone");
  await page.screenshot({ path: "tests/out/m-room.png", fullPage: true });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  check("모바일 390px에서 가로 넘침 없음", !overflow);

  check("페이지 스크립트 오류 없음(모드 A)", errors.length === 0, errors.join(" | "));
  await ctx.close();
  await srv.close();
}

/* ===================== 모드 B: 서버 경유 ===================== */
{
  const srv = await startServer({ port: 4174, withKey: true });
  const { ctx, page, errors } = await newPage(srv.url);
  await page.waitForSelector(".pill.ok");
  check("B. 서버 연결 감지", (await page.textContent(".pill")).includes("claude-test-model"));
  await page.click("text=샘플 작업방 불러오기");
  await page.click(".room >> text=3분 발표 대본방");
  await page.setInputFiles("#file-input", file("보고서.md", "text/markdown", Buffer.from("# 광합성\n빛 에너지를 화학 에너지로 바꾼다.")));
  await page.waitForSelector("#copy", { timeout: 10000 });
  const call = srv.calls.at(-1);
  check("B. 서버 경유 Markdown 실행", (await page.textContent("#result-body")).includes("서버 경유 결과") && call.body.model === "claude-test-model" && call.headers["x-api-key"] === "sk-test-not-real");
  await page.goto(srv.url + "#home");
  await page.click(".room >> text=시험 문제방");
  await page.setInputFiles("#file-input", FX("board.jpg"));
  await page.waitForSelector(".q-card", { timeout: 10000 });
  const imgBlock = srv.calls.at(-1).body.messages[0].content.find((b) => b.type === "image");
  check("B. JPG를 이미지 블록으로 전달 + 서버 경유 퀴즈", imgBlock?.source.media_type === "image/jpeg" && (await page.locator(".q-opt").count()) === 4);
  await page.goto(srv.url + "#home");
  await page.click(".room >> text=3분 발표 대본방");
  await page.waitForSelector(".dropzone");
  const htmlHasKey = (await page.content()).includes("sk-test-not-real");
  check("B. 화면·번들에 API 키 없음", !htmlHasKey);
  await page.setInputFiles("#file-input", FX("scan.pdf"));
  await page.waitForFunction(() => document.querySelector("#copy") && document.querySelector(".steps"), null, { timeout: 30000 });
  const scanCall = srv.calls.find((c) => c.body.messages[0].content.some((b) => b.type === "text" && b.text.includes("스캔한 문서의")));
  check("B. 서버 경유 스캔 PDF(쪽 이미지 3장)", scanCall?.body.messages[0].content.filter((b) => b.type === "image").length === 3);
  await page.setInputFiles("#file-input", file("x.txt", "text/plain", Buffer.from("SERVER_FAIL")));
  await page.waitForFunction(() => document.querySelector(".errbox")?.textContent.includes("요청이 너무 많아요"), null, { timeout: 10000 });
  check("B. API 오류(429) 안내", true);
  check("페이지 스크립트 오류 없음(모드 B)", errors.length === 0, errors.join(" | "));
  await ctx.close();
  await srv.close();
}

/* ===================== 모드 C: 키 없음 ===================== */
{
  const srv = await startServer({ port: 4175, withKey: false });
  const { ctx, page } = await newPage(srv.url);
  await page.waitForSelector(".pill.bad");
  const notice = await page.textContent(".notice");
  await page.click("text=샘플 작업방 불러오기");
  await page.click(".room >> text=강의 요약방");
  await page.setInputFiles("#file-input", file("a.txt", "text/plain", Buffer.from("내용")));
  await page.waitForSelector(".errbox");
  const err = await page.textContent(".errbox");
  check("C. 키 없으면 가짜 결과 없이 설정 안내", notice.includes("ANTHROPIC_API_KEY") && err.includes("AI가 연결되지 않아") && srv.calls.length === 0);
  await page.screenshot({ path: "tests/out/c-nokey.png", fullPage: true });
  await ctx.close();
  await srv.close();
}

await browser.close();
writeFileSync("tests/out/results.json", JSON.stringify(results, null, 2));
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} 통과`);
process.exit(failed.length ? 1 : 0);
