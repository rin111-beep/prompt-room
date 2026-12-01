// 렌더러 안전성 테스트: 스트리밍처럼 모든 접두어를 그려도 멈추지 않고, 스크립트가 끼어들지 않는다.
import assert from "node:assert/strict";
import { renderMarkdown, renderVisual } from "../src/markdown.ts";
const samples = [
  "> [!요약] 회의 결과를 한눈에 정리했어요.\n\n## 결과 제목\n\n- 첫째 항목\n- 둘째 항목\n\n## 핵심 개념\n- **스택**: 나중에 넣은 것을 먼저 꺼내요\n- **큐**: 먼저 넣은 것을 먼저 꺼내요\n\n> [!중요] 기한 없는 일은 미정\n> 둘째 줄\n\n태그: #회의 #할일\n\n## 할 일\n| 담당 | 기한 |\n|---|---|\n| A | 11/25 |\n\n- [ ] 시안 공유\n- [x] 회의록 정리\n\n1. 첫 단계\n2. 둘째 단계\n\n**1. 질문**\n① 하나\n② 둘\n#a #b\n```\ncode\n```\n---\n> 인용",
  "# 큰 제목\n앞말\n## A\n본문 *기울임* `코드`",
];
for (const full of samples) {
  for (let i = 0; i <= full.length; i++) {
    const p = full.slice(0, i);
    const t = Date.now();
    renderMarkdown(p);
    renderVisual(p);
    assert.ok(Date.now() - t < 200, "느림: " + JSON.stringify(p.slice(-20)));
  }
}
const evil = '<img src=x onerror=alert(1)>\n> [!<script>] x\n- **<b>**: <i>\n태그: #<svg/onload=1>';
for (const html of [renderMarkdown(evil), renderVisual(evil).html]) {
  assert.ok(!/<(img|script|svg|i)[\s>/]/i.test(html), html);
  assert.ok(html.includes("&lt;img") && html.includes("&lt;b&gt;"));
}
const v = renderVisual(samples[0]);
assert.equal(v.sections.length, 3);
console.log("PASS  Markdown 렌더러: 모든 접두어 렌더, 이스케이프, 섹션 3개");
