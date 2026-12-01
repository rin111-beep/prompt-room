import { h } from "../dom";
import * as db from "../storage";
import type { QuizQuestion } from "../types";

const MARK = ["①", "②", "③", "④", "⑤", "⑥"];

interface Item {
  /** 화면에 보이는 문제(보기 순서가 섞였을 수 있음) */
  shown: QuizQuestion;
  /** 오답노트에 저장·삭제할 때 쓰는 원래 문제 */
  original: QuizQuestion;
}

export interface QuizOptions {
  roomId: string;
  questions: QuizQuestion[];
  /** run: 새로 만든 퀴즈 / review: 오답노트 다시 풀기 */
  mode: "run" | "review";
  sourceFile: string;
  title?: string;
  onSheet?: () => void;
  onWrongsChanged?: () => void;
  /** 새 문제 더 만들기(없으면 버튼을 숨김) */
  onMore?: (signal: AbortSignal) => Promise<{ questions: QuizQuestion[]; exhausted: boolean; message: string }>;
  /** 이미 자료에서 낼 문제를 다 냈는지 */
  exhausted?: boolean;
}

function shuffle(q: QuizQuestion): QuizQuestion {
  const order = q.options.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return { ...q, options: order.map((i) => q.options[i]), answer: order.indexOf(q.answer) };
}

/** 한 문제씩 푸는 퀴즈. 보기를 누르면 바로 채점하고 해설을 보여준다. */
export function quizView(o: QuizOptions): HTMLElement {
  const root = h("div", { class: "quiz", tabindex: "-1" });
  let items: Item[] = [];
  let picks: (number | null)[] = [];
  let idx = 0;
  let mode = o.mode;
  let round = 1;
  let banner = "";
  let exhausted = !!o.exhausted;
  let moreError = "";

  const start = (qs: QuizQuestion[], m: "run" | "review") => {
    mode = m;
    items = qs.map((q) => ({ original: q, shown: m === "review" ? shuffle(q) : q }));
    picks = items.map(() => null);
    idx = 0;
    paint();
    root.focus({ preventScroll: true });
  };

  const pick = (k: number) => {
    if (picks[idx] !== null || idx >= items.length) return;
    picks[idx] = k;
    const it = items[idx];
    if (k === it.shown.answer) db.resolveWrong(o.roomId, it.original);
    else db.addWrong(o.roomId, it.original, o.sourceFile);
    o.onWrongsChanged?.();
    paint();
    root.querySelector<HTMLButtonElement>(".q-next")?.focus({ preventScroll: true });
  };

  const next = () => {
    if (picks[idx] === null) return;
    idx++;
    paint();
    root.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const dots = () =>
    h(
      "ol",
      { class: "q-dots", "aria-hidden": "true" },
      items.map((it, i) =>
        h("li", {
          class:
            (i === idx ? "now " : "") +
            (picks[i] === null ? "" : picks[i] === it.shown.answer ? "ok" : "no"),
        }),
      ),
    );

  function paintQuestion() {
    const it = items[idx];
    const q = it.shown;
    const chosen = picks[idx];
    const done = chosen !== null;
    const right = done && chosen === q.answer;
    const score = picks.filter((p, i) => p !== null && p === items[i].shown.answer).length;
    root.replaceChildren(
      h(
        "div",
        { class: "q-top" },
        h("span", { class: "q-mode" }, mode === "review" ? "오답 다시 풀기" : round > 1 ? `새 문제 · ${round}회차` : o.title || "퀴즈"),
        h("span", { class: "q-count" }, h("b", null, String(idx + 1)), ` / ${items.length}`),
        h("span", { class: "q-score" }, `맞힌 문제 ${score}`),
      ),
      banner && idx === 0 ? h("p", { class: "q-banner" }, banner) : "",
      h("div", { class: "q-bar" }, h("i", { style: `width:${(idx / items.length) * 100}%` })),
      dots(),
      h(
        "article",
        { class: "q-card" + (done ? (right ? " is-ok" : " is-no") : "") },
        h(
          "div",
          { class: "q-meta" },
          h("span", { class: "q-num" }, `Q${idx + 1}`),
          h("span", { class: "q-type" + (q.type && q.type !== "객관식" ? " alt" : "") }, q.type || "객관식"),
          q.concept ? h("span", { class: "q-concept" }, q.concept) : "",
        ),
        h("h3", { class: "q-text" }, q.q),
        h(
          "div",
          { class: "q-opts", role: "group", "aria-label": "보기" },
          q.options.map((opt, k) => {
            const state = !done ? "" : k === q.answer ? "correct" : k === chosen ? "wrong" : "dim";
            return h(
              "button",
              {
                class: "q-opt " + state,
                "data-k": String(k),
                disabled: done,
                "aria-pressed": String(k === chosen),
                on: { click: () => pick(k) },
              },
              h("span", { class: "q-mark" }, state === "correct" ? "✓" : state === "wrong" ? "✕" : MARK[k] ?? String(k + 1)),
              h("span", { class: "q-opt-text" }, opt),
            );
          }),
        ),
        done
          ? h(
              "div",
              { class: "q-feedback " + (right ? "ok" : "no"), role: "status" },
              h("b", null, right ? "정답이에요!" : `아쉬워요. 정답은 ${MARK[q.answer] ?? q.answer + 1}번`),
              q.explanation ? h("p", null, q.explanation) : "",
              !right ? h("small", null, mode === "review" ? "오답노트에 그대로 남겨 둘게요." : "오답노트에 담았어요.") : mode === "review" ? h("small", null, "오답노트에서 뺐어요.") : "",
            )
          : h("p", { class: "q-hint muted small" }, "보기를 누르거나 숫자 키 1~" + q.options.length + "를 눌러 답해요."),
        done
          ? h(
              "div",
              { class: "row end" },
              h("button", { class: "btn q-next", on: { click: next } }, idx + 1 < items.length ? "다음 문제 →" : "결과 보기"),
            )
          : "",
      ),
    );
  }

  function paintEnd() {
    const results = items.map((it, i) => picks[i] === it.shown.answer);
    const score = results.filter(Boolean).length;
    const pct = Math.round((score / items.length) * 100);
    const wrongQs = items.filter((_, i) => !results[i]).map((it) => it.original);
    const noteCount = db.wrongs(o.roomId).length;
    const msg = pct === 100 ? "전부 맞혔어요!" : pct >= 80 ? "거의 다 왔어요." : pct >= 50 ? "절반 넘게 맞혔어요." : "다시 한 번 복습해 봐요.";
    root.replaceChildren(
      h(
        "div",
        { class: "q-end" },
        h(
          "div",
          { class: "q-ring", style: `--p:${pct}`, role: "img", "aria-label": `${items.length}문제 중 ${score}문제 맞힘` },
          h("div", null, h("b", null, String(score)), h("span", null, `/ ${items.length}`)),
        ),
        h("div", null, h("h3", null, msg), h("p", { class: "muted" }, mode === "review" ? `오답노트에 ${noteCount}문제가 남았어요.` : `틀린 문제 ${wrongQs.length}개를 오답노트에 담았어요.`)),
      ),
      h(
        "ol",
        { class: "q-review" },
        items.map((it, i) =>
          h(
            "li",
            { class: results[i] ? "ok" : "no" },
            h("span", { class: "q-mark" }, results[i] ? "✓" : "✕"),
            h(
              "div",
              null,
              h("b", null, it.shown.q),
              h("small", null, `정답 ${MARK[it.shown.answer] ?? ""} ${it.shown.options[it.shown.answer]}` + (results[i] ? "" : ` · 내 답 ${MARK[picks[i]!] ?? ""} ${it.shown.options[picks[i]!] ?? ""}`)),
            ),
          ),
        ),
      ),
      o.onMore && mode === "run"
        ? h(
            "div",
            { class: "q-more" },
            exhausted
              ? h("p", null, h("b", null, "자료에서 낼 수 있는 문제를 모두 냈어요."), " 오답노트로 틀린 문제를 다시 풀어 보세요.")
              : h(
                  "div",
                  null,
                  h("b", null, "같은 자료로 계속 풀기"),
                  h("p", { class: "muted small" }, "이미 낸 문제와 겹치지 않게 새로 만들어요. 더 낼 게 없으면 OX·빈칸·사례 적용처럼 유형을 바꿔요."),
                ),
            moreError ? h("p", { class: "err" }, moreError) : "",
            exhausted ? "" : h("button", { class: "btn", id: "more-q", on: { click: () => more() } }, "새 문제 더 만들기"),
          )
        : "",
      h(
        "div",
        { class: "row" },
        wrongQs.length ? h("button", { class: mode === "run" && o.onMore && !exhausted ? "btn ghost" : "btn", id: "retry-wrong", on: { click: () => start(wrongQs, "review") } }, `틀린 ${wrongQs.length}문제 다시 풀기`) : "",
        h("button", { class: "btn ghost", id: "retry-all", on: { click: () => start(items.map((it) => it.original), mode) } }, "처음부터 다시"),
        o.onSheet ? h("button", { class: "btn ghost", on: { click: o.onSheet } }, "문제지로 보기") : "",
      ),
    );
  }

  async function more() {
    if (!o.onMore) return;
    const ctl = new AbortController();
    moreError = "";
    root.replaceChildren(
      h(
        "div",
        { class: "q-loading" },
        h("p", { class: "working" }, h("span", { class: "spin" }), "이미 낸 문제와 겹치지 않는 새 문제를 만드는 중…"),
        h("button", { class: "btn ghost small", on: { click: () => ctl.abort() } }, "멈추기"),
      ),
    );
    try {
      const r = await o.onMore(ctl.signal);
      exhausted = r.exhausted && !r.questions.length ? true : r.exhausted;
      if (r.questions.length) {
        round++;
        banner = r.message || "";
        start(r.questions, "run");
        return;
      }
      exhausted = true;
    } catch (e) {
      moreError = (e as { message?: string })?.message || "새 문제를 만들지 못했어요.";
    }
    idx = items.length;
    paint();
  }

  function paint() {
    if (!items.length) {
      root.replaceChildren(h("p", { class: "muted" }, "풀 문제가 없어요."));
      return;
    }
    if (idx >= items.length) paintEnd();
    else paintQuestion();
  }

  root.addEventListener("keydown", (e) => {
    if (idx >= items.length || (e.target as HTMLElement).closest("textarea,input")) return;
    const n = Number(e.key);
    if (n >= 1 && n <= items[idx].shown.options.length) {
      e.preventDefault();
      pick(n - 1);
    } else if ((e.key === "Enter" || e.key === "ArrowRight") && picks[idx] !== null) {
      e.preventDefault();
      next();
    }
  });

  start(o.questions, o.mode);
  return root;
}
