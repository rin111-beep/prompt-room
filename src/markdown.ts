/**
 * AI 결과를 안전하게 보여주는 Markdown 렌더러. 모든 글자를 먼저 이스케이프한다.
 * - renderMarkdown: 문서 보기
 * - renderVisual: 카드 보기(요약 상자, 섹션 카드, 용어 카드, 강조 상자, 태그, 체크리스트, 보기 목록)
 */
export const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function inline(s: string): string {
  return esc(s)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>");
}

const CALLOUT: Record<string, { cls: string; label: string }> = {
  요약: { cls: "summary", label: "요약" },
  핵심: { cls: "summary", label: "핵심" },
  결론: { cls: "summary", label: "결론" },
  중요: { cls: "important", label: "중요" },
  기억: { cls: "important", label: "꼭 기억" },
  주의: { cls: "warn", label: "주의" },
  경고: { cls: "warn", label: "주의" },
  팁: { cls: "tip", label: "팁" },
  참고: { cls: "tip", label: "참고" },
  note: { cls: "tip", label: "참고" },
  tip: { cls: "tip", label: "팁" },
  important: { cls: "important", label: "중요" },
  warning: { cls: "warn", label: "주의" },
  caution: { cls: "warn", label: "주의" },
};

const LIST = /^\s*([-*+]|\d+[.)])\s+/;
const DEF = /^\s*[-*+]\s+\*\*(.+?)\*\*\s*[:：—–-]\s*(.+)$/;
const CHECK = /^\s*[-*+]\s+\[( |x|X)\]\s+(.*)$/;
const OPT = /^\s*[①②③④⑤⑥]/;
const TAGS = /^\s*(?:(?:태그|키워드|tags?)\s*[:：]\s*)(.+)$/i;
const HASHLINE = /^\s*(#[^\s#]+\s*){2,}$/;

/** 블록 하나씩 HTML로 바꾼다. visual이면 카드용 요소를 쓴다. */
function blocks(lines: string[], visual: boolean): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (/^```/.test(line)) {
      const buf: string[] = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
      i++;
      out.push(`<pre><code>${esc(buf.join("\n"))}</code></pre>`);
      continue;
    }
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) {
      const lv = Math.min(5, h[1].length + 1);
      out.push(`<h${lv}>${inline(h[2])}</h${lv}>`);
      i++;
      continue;
    }
    // 강조 상자: > [!요약] 내용
    const co = line.match(/^>\s*\[!([^\]]+)\]\s*(.*)$/);
    if (co) {
      const key = co[1].trim().toLowerCase();
      const meta = CALLOUT[key] ?? CALLOUT[co[1].trim()] ?? { cls: "tip", label: co[1].trim() };
      const body: string[] = co[2] ? [co[2]] : [];
      i++;
      while (i < lines.length && /^>\s?/.test(lines[i]) && !/^>\s*\[!/.test(lines[i])) body.push(lines[i++].replace(/^>\s?/, ""));
      const inner = blocks(body, visual).join("");
      out.push(
        visual
          ? `<aside class="callout ${meta.cls}"><b class="co-label">${esc(meta.label)}</b><div>${inner}</div></aside>`
          : `<blockquote><strong>${esc(meta.label)}</strong> ${inner}</blockquote>`,
      );
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      const rows: string[][] = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) {
        const cells = lines[i].trim().slice(1, -1).split("|").map((c) => c.trim());
        if (!cells.every((c) => /^:?-{2,}:?$/.test(c))) rows.push(cells);
        i++;
      }
      const [head, ...body] = rows;
      out.push(
        `<div class="tbl"><table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>${body
          .map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`)
          .join("")}</tbody></table></div>`,
      );
      continue;
    }
    // 태그 줄
    const tg = line.match(TAGS);
    if (visual && (tg || HASHLINE.test(line))) {
      const raw = tg ? tg[1] : line;
      const tags = raw.split(/[,，·\s]+/).map((t) => t.replace(/^#/, "").trim()).filter(Boolean);
      if (tags.length) {
        out.push(`<div class="tags">${tags.map((t) => `<span>#${esc(t)}</span>`).join("")}</div>`);
        i++;
        continue;
      }
    }
    // 체크리스트
    if (CHECK.test(line)) {
      const items: string[] = [];
      while (i < lines.length && CHECK.test(lines[i])) {
        const m = lines[i++].match(CHECK)!;
        const done = m[1].toLowerCase() === "x";
        items.push(`<li class="${done ? "done" : ""}"><span class="box" aria-hidden="true">${done ? "✓" : ""}</span>${inline(m[2])}</li>`);
      }
      out.push(`<ul class="checks">${items.join("")}</ul>`);
      continue;
    }
    // 용어: 설명 목록이 2개 이상 이어지면 용어 카드
    if (visual && DEF.test(line) && i + 1 < lines.length && DEF.test(lines[i + 1])) {
      const items: string[] = [];
      while (i < lines.length && DEF.test(lines[i])) {
        const m = lines[i++].match(DEF)!;
        items.push(`<div class="def"><dt>${inline(m[1])}</dt><dd>${inline(m[2])}</dd></div>`);
      }
      out.push(`<dl class="defs">${items.join("")}</dl>`);
      continue;
    }
    if (LIST.test(line)) {
      const ordered = /^\s*\d+[.)]\s+/.test(line);
      const items: string[] = [];
      while (i < lines.length && LIST.test(lines[i]) && !CHECK.test(lines[i])) {
        items.push(`<li>${inline(lines[i].replace(LIST, ""))}</li>`);
        i++;
      }
      out.push(ordered ? `<ol class="${visual ? "steps-list" : ""}">${items.join("")}</ol>` : `<ul>${items.join("")}</ul>`);
      continue;
    }
    // 객관식 보기 ①~⑤
    if (OPT.test(line)) {
      const items: string[] = [];
      while (i < lines.length && OPT.test(lines[i])) items.push(`<li>${inline(lines[i++].trim())}</li>`);
      out.push(`<ul class="opts">${items.join("")}</ul>`);
      continue;
    }
    if (/^>\s?/.test(line)) {
      // 첫 줄은 무조건 소비(덜 쓴 "> [!" 줄에서 무한 반복 방지)
      const buf: string[] = [inline(lines[i++].replace(/^>\s?/, ""))];
      while (i < lines.length && /^>\s?/.test(lines[i]) && !/^>\s*\[!/.test(lines[i])) buf.push(inline(lines[i++].replace(/^>\s?/, "")));
      out.push(`<blockquote>${buf.join("<br>")}</blockquote>`);
      continue;
    }
    if (/^\s*(---|\*\*\*)\s*$/.test(line)) {
      out.push("<hr>");
      i++;
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    // 문단: 첫 줄은 무조건 소비한다(스트리밍 중 덜 쓴 표 줄 등에서 무한 반복 방지)
    const buf: string[] = [inline(lines[i++])];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(#{1,4}\s|```|\s*\||\s*([-*+]|\d+[.)])\s|>)/.test(lines[i]) &&
      !OPT.test(lines[i]) &&
      !TAGS.test(lines[i])
    )
      buf.push(inline(lines[i++]));
    out.push(`<p>${buf.join("<br>")}</p>`);
  }
  return out;
}

export function renderMarkdown(src: string): string {
  return blocks(src.replace(/\r\n/g, "\n").split("\n"), false).join("\n");
}

export interface VisualResult {
  html: string;
  sections: { id: string; title: string }[];
}

/** 카드 보기: ## 제목마다 번호 붙은 섹션 카드로 묶는다. # 제목은 맨 위 큰 제목. */
export function renderVisual(src: string): VisualResult {
  const lines = src.replace(/\r\n/g, "\n").split("\n");
  let title = "";
  const intro: string[] = [];
  const secs: { title: string; lines: string[] }[] = [];
  for (const line of lines) {
    const h1 = line.match(/^#\s+(.*)$/);
    const h2 = line.match(/^##\s+(.*)$/);
    if (h1 && !title && !secs.length) title = h1[1];
    else if (h2) secs.push({ title: h2[1], lines: [] });
    else (secs.length ? secs[secs.length - 1].lines : intro).push(line);
  }
  const sections = secs.map((s, k) => ({ id: "sec-" + (k + 1), title: s.title.replace(/\*\*/g, "") }));
  const html =
    (title ? `<h2 class="v-title">${inline(title)}</h2>` : "") +
    (intro.some((l) => l.trim()) ? `<div class="v-intro">${blocks(intro, true).join("")}</div>` : "") +
    secs
      .map(
        (s, k) =>
          `<section class="v-sec" id="sec-${k + 1}"><header><span class="num">${k + 1}</span><h3>${inline(s.title)}</h3></header><div class="v-body">${blocks(s.lines, true).join("")}</div></section>`,
      )
      .join("");
  return { html, sections };
}
