import { h } from "../dom";
import type { SummaryData } from "../types";

const head = (label: string, title: string, count?: number) =>
  h(
    "header",
    { class: "sm-head" },
    h("span", { class: "sm-label" }, label),
    h("h3", null, title),
    count ? h("span", { class: "sm-count" }, String(count)) : "",
  );

/** 요약 카드형 결과: 한 문장 요약 → 개념 카드 → 흐름도 → 용어 사전 → 비교 표 */
export function summaryView(d: SummaryData): HTMLElement {
  const tags = [...new Set(d.concepts.flatMap((c) => c.tags))].slice(0, 10);
  const stats: [string, number][] = [
    ["핵심 개념", d.concepts.length],
    ["용어", d.keywords.length],
  ];
  if (d.flow) stats.push(["흐름 단계", d.flow.steps.length]);
  return h(
    "div",
    { class: "sm" },
    h(
      "section",
      { class: "sm-hero" },
      h("span", { class: "sm-kicker" }, d.title),
      h("p", { class: "sm-one" }, d.oneLine),
      tags.length ? h("div", { class: "sm-tags" }, tags.map((t) => h("span", null, "#" + t))) : "",
      h("dl", { class: "sm-stats" }, stats.map(([k, n]) => h("div", null, h("dt", null, k), h("dd", null, String(n))))),
    ),
    d.concepts.length
      ? h(
          "section",
          { class: "sm-block" },
          head("CONCEPTS", "핵심 개념", d.concepts.length),
          h(
            "div",
            { class: "sm-concepts" },
            d.concepts.map((c, i) =>
              h(
                "article",
                { class: "sm-card" },
                h("span", { class: "sm-idx" }, String(i + 1).padStart(2, "0")),
                h("h4", null, c.title),
                h("p", { class: "sm-point" }, c.point),
                c.detail ? h("p", { class: "sm-detail" }, c.detail) : "",
                c.tags.length ? h("div", { class: "sm-ctags" }, c.tags.map((t) => h("span", null, t))) : "",
              ),
            ),
          ),
        )
      : "",
    d.flow
      ? h(
          "section",
          { class: "sm-block" },
          head("FLOW", d.flow.title || "흐름"),
          h(
            "ol",
            { class: "sm-flow" },
            d.flow.steps.map((s, i) => h("li", null, h("b", null, String(i + 1)), h("span", null, s))),
          ),
        )
      : "",
    d.keywords.length
      ? h(
          "section",
          { class: "sm-block" },
          head("GLOSSARY", "용어 사전", d.keywords.length),
          h(
            "dl",
            { class: "sm-gloss" },
            d.keywords.map((k) => h("div", null, h("dt", null, k.term), h("dd", null, k.desc))),
          ),
        )
      : "",
    d.compare
      ? h(
          "section",
          { class: "sm-block" },
          head("COMPARE", d.compare.title || "비교"),
          h(
            "div",
            { class: "tbl" },
            h(
              "table",
              { class: "sm-table" },
              h("thead", null, h("tr", null, d.compare.headers.map((x) => h("th", null, x)))),
              h("tbody", null, d.compare.rows.map((r) => h("tr", null, r.map((c, i) => (i === 0 ? h("th", { scope: "row" }, c) : h("td", null, c)))))),
            ),
          ),
        )
      : "",
  );
}
