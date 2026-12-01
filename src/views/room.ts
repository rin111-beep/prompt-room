import { app, copyText, downloadText, go, provider, ready, safeFileName, setupGuide } from "../app";
import { AiError, messageFor } from "../ai/provider";
import { dataToMarkdown, improveRoomRules, moreQuestions, runRoom } from "../ai/tasks";
import { fmtDate, h, roomColor, toast } from "../dom";
import { FileError, KIND_LABEL, SIZE_LIMIT, acceptAttr, fmtSize, prepareFile } from "../files";
import { renderMarkdown, renderVisual } from "../markdown";
import * as db from "../storage";
import { OUTPUT_KINDS, RULE_CATEGORIES, type PreparedInput, type QuizData, type ResultData, type Room, type RuleChange, type RuleProposal } from "../types";
import { quizView } from "./quiz";
import { summaryView } from "./summary";
import { dropHandlers } from "./home";

interface View {
  input: PreparedInput | null;
  output: string;
  original: string;
  editing: boolean;
  phase: "idle" | "reading" | "running" | "done" | "error";
  error: string;
  truncated: boolean;
  runCtl: AbortController | null;
  learnCtl: AbortController | null;
  request: string;
  proposal: RuleProposal | null;
  learnError: string;
  startedAt: number;
  runVersion: number;
  stage: string;
  steps: string[];
  data?: ResultData;
  tab?: "card" | "doc";
  sourceFile: string;
  runId?: string;
}

const views = new Map<string, View>();

/* 결과 보기 방식: 카드(기본) / 문서 — 이 브라우저에 기억 */
let viewMode: "card" | "doc" = (() => {
  try {
    return localStorage.getItem("pr-view") === "doc" ? "doc" : "card";
  } catch {
    return "card";
  }
})();
function setViewMode(m: "card" | "doc") {
  viewMode = m;
  try {
    localStorage.setItem("pr-view", m);
  } catch {
    /* 저장 불가 */
  }
}

/** 결과 본문을 그린다. 카드 보기면 섹션 목록을 돌려준다. */
let viewModeOverride: "card" | "doc" | null = null;
function paintBody(body: HTMLElement, text: string): { id: string; title: string }[] {
  if ((viewModeOverride ?? viewMode) === "card") {
    const r = renderVisual(text);
    body.className = "md visual";
    body.innerHTML = r.html;
    return r.sections;
  }
  body.className = "md";
  body.innerHTML = renderMarkdown(text);
  return [];
}

function toc(sections: { id: string; title: string }[], scope: HTMLElement): HTMLElement | "" {
  if (sections.length < 3) return "";
  return h(
    "nav",
    { class: "toc", "aria-label": "결과 섹션 바로가기" },
    sections.map((s, k) =>
      h(
        "button",
        { on: { click: () => scope.querySelector("#" + s.id)?.scrollIntoView({ behavior: "smooth", block: "start" }) } },
        h("b", null, String(k + 1)),
        s.title,
      ),
    ),
  );
}
export const isBusy = () => [...views.values()].some((v) => v.runCtl || v.learnCtl);
const viewOf = (id: string): View => {
  let v = views.get(id);
  if (!v) {
    v = {
      input: null,
      output: "",
      original: "",
      editing: false,
      phase: "idle",
      error: "",
      truncated: false,
      runCtl: null,
      learnCtl: null,
      request: "",
      proposal: null,
      learnError: "",
      startedAt: 0,
      runVersion: 0,
      stage: "",
      steps: [],
      sourceFile: "",
    };
    views.set(id, v);
  }
  return v;
};

export const CHANGE_LABEL: Record<RuleChange["type"], string> = { added: "추가", changed: "변경", removed: "삭제" };

export function changeList(changes: RuleChange[], why: Record<string, string> = {}): HTMLElement {
  if (!changes.length) return h("p", { class: "muted" }, "규칙 목록은 그대로예요.");
  return h(
    "ul",
    { class: "changes" },
    changes.map((c) =>
      h(
        "li",
        { class: c.type },
        h("span", { class: "badge " + c.type }, CHANGE_LABEL[c.type]),
        h("span", { class: "cat" }, c.category),
        h(
          "div",
          { class: "ctext" },
          c.type === "changed" ? h("del", null, c.before ?? "") : "",
          c.type === "removed" ? h("del", null, c.before ?? "") : h("ins", null, c.after ?? ""),
          why[c.id] ? h("small", null, "이유: " + why[c.id]) : "",
        ),
      ),
    ),
  );
}

export function rulesPanel(room: Room): HTMLElement {
  return h(
    "div",
    { class: "rules" },
    h("h3", null, "결과 모양"),
    h("p", null, OUTPUT_KINDS.find((k) => k.kind === (room.outputKind ?? "markdown"))!.label),
    h("h3", null, "기본 지시"),
    h("p", null, room.baseInstruction),
    room.outputFormat ? h("h3", null, "결과 형식") : "",
    room.outputFormat ? h("p", null, room.outputFormat) : "",
    h("h3", null, "규칙"),
    h(
      "ul",
      null,
      RULE_CATEGORIES.flatMap((c) => room.rules.filter((r) => r.category === c)).map((r) =>
        h("li", null, h("span", { class: "cat" }, r.category), r.text),
      ),
    ),
  );
}

export function renderRoom(root: HTMLElement, id: string): void {
  const room = db.getRoom(id);
  if (!room) {
    root.replaceChildren(
      h("a", { class: "back", href: "#home" }, "← 작업방 목록"),
      h("div", { class: "empty" }, h("h2", null, "작업방을 찾을 수 없어요"), h("p", null, "삭제됐거나 다른 브라우저에서 만든 작업방이에요.")),
    );
    return;
  }
  const v = viewOf(id);
  const ai = provider();

  // 최근 기록에서 열었으면 그 결과를 불러온다
  if (app.openRun) {
    const run = db.runs().find((r) => r.id === app.openRun && r.roomId === id);
    app.openRun = null;
    if (run && run.status === "success") {
      Object.assign(v, { output: run.output, original: run.output, phase: "done", editing: false, proposal: null, error: "", runVersion: run.roomVersion, data: run.data, tab: undefined, sourceFile: run.inputFileName, runId: run.id });
      v.input = null;
    }
  }

  /* ---- 결과 영역 ---- */
  const resultBox = h("section", { class: "card result", id: "result", "aria-live": "polite", style: `--rc:${roomColor(room.color)}` });
  let raf = 0;
  const streamTo = (body: HTMLElement) => (text: string) => {
    v.output = text;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => paintBody(body, text));
  };

  const paintResult = () => {
    if (v.phase === "idle") {
      resultBox.replaceChildren(h("div", { class: "placeholder" }, h("p", null, "파일을 넣으면 결과가 여기에 나와요.")));
      return;
    }
    if (v.phase === "reading") {
      resultBox.replaceChildren(h("p", { class: "working" }, h("span", { class: "spin" }), h("span", { id: "stage-text" }, v.stage || `${v.input?.fileName ?? "파일"} 확인 중…`)));
      return;
    }
    if (v.phase === "error" && !v.output) {
      resultBox.replaceChildren(
        h("div", { class: "errbox", role: "alert" }, h("b", null, "실행하지 못했어요"), h("p", null, v.error)),
        v.input ? h("div", { class: "row" }, h("button", { class: "btn ghost", on: { click: () => execute(v.input!) } }, "다시 실행")) : "",
      );
      return;
    }
    const body = h("div", { class: "md", id: "result-body" });
    if (v.phase === "running") {
      const sec = h("span", { class: "sec muted" }, "");
      const tick = () => {
        if (!sec.isConnected) return;
        sec.textContent = Math.round((Date.now() - v.startedAt) / 1000) + "초";
        setTimeout(tick, 1000);
      };
      tick();
      if (v.output) paintBody(body, v.output);
      resultBox.replaceChildren(
        h(
          "div",
          { class: "res-head" },
          h("p", { class: "working" }, h("span", { class: "spin" }), h("span", { id: "stage-text" }, v.output ? "작성 중… " : v.stage || "Claude가 읽고 생각하는 중… "), " ", sec),
          h("button", { class: "btn ghost small", id: "stop", on: { click: () => v.runCtl?.abort() } }, "멈추기"),
        ),
        body,
      );
      (resultBox as unknown as { stream?: (t: string) => void }).stream = (t) => {
        const w = resultBox.querySelector("#stage-text");
        if (w) w.textContent = "작성 중… ";
        streamTo(body)(t);
      };
      return;
    }
    // done (또는 오류지만 일부 결과가 있음)
    const editor = h("textarea", { id: "result-edit", class: "editor", rows: 18, "aria-label": "결과 직접 편집" });
    editor.value = v.output;
    editor.addEventListener("input", () => (v.output = editor.value));
    const tab = v.tab ?? (v.data ? "card" : viewMode);
    let secs: { id: string; title: string }[] = [];
    let rich: HTMLElement | null = null;
    if (!v.editing && tab === "card" && v.data?.kind === "quiz") {
      rich = quizView({
        roomId: id,
        questions: v.data.questions,
        mode: "run",
        sourceFile: v.sourceFile,
        title: v.data.title,
        onSheet: () => ((v.tab = "doc"), paintResult()),
        onWrongsChanged: () => paintWrongs(),
        exhausted: v.data.exhausted,
        onMore: async (signal) => {
          await ready.p;
          const ai = provider();
          if (!ai) throw new Error("AI가 연결되지 않아 새 문제를 만들 수 없어요.");
          const d = v.data as QuizData;
          try {
            const r = await moreQuestions(ai, db.getRoom(id)!, d, v.input, signal);
            d.questions = [...d.questions, ...r.questions];
            d.rounds = (d.rounds ?? 1) + (r.questions.length ? 1 : 0);
            d.exhausted = r.exhausted && !r.questions.length;
            v.output = v.original = dataToMarkdown(d);
            if (v.runId) db.updateRun(v.runId, { data: d, output: v.output });
            paintRuns();
            return r;
          } catch (e) {
            throw new Error(e instanceof AiError ? e.message : "새 문제를 만들지 못했어요.");
          }
        },
      });
    } else if (!v.editing && tab === "card" && v.data?.kind === "summary") {
      rich = summaryView(v.data);
    } else if (!v.editing) {
      viewModeOverride = tab;
      secs = paintBody(body, v.output);
      viewModeOverride = null;
    }
    const labels = v.data?.kind === "quiz" ? ["퀴즈 풀기", "문제지 보기"] : v.data?.kind === "summary" ? ["요약 카드", "문서 보기"] : ["카드 보기", "문서 보기"];
    const setTab = (t: "card" | "doc") => {
      v.editing = false;
      v.tab = t;
      if (!v.data) setViewMode(t);
      paintResult();
    };
    const edited = v.output.trim() !== v.original.trim();
    const base = safeFileName(`${room.name}_${v.input?.fileName.replace(/\.[^.]+$/, "") ?? "결과"}`);
    resultBox.replaceChildren(
      h(
        "div",
        { class: "res-head" },
        h("h2", null, "결과", h("span", { class: "muted small" }, ` · v${v.runVersion} 규칙${edited ? " · 직접 수정함" : ""}`)),
        h(
          "div",
          { class: "seg small", role: "tablist" },
          h("button", { role: "tab", id: "card-tab", "aria-selected": String(!v.editing && tab === "card"), on: { click: () => setTab("card") } }, labels[0]),
          h("button", { role: "tab", id: "doc-tab", "aria-selected": String(!v.editing && tab === "doc"), on: { click: () => setTab("doc") } }, labels[1]),
          h("button", { role: "tab", id: "edit-tab", "aria-selected": String(v.editing), on: { click: () => ((v.editing = true), paintResult()) } }, "직접 편집"),
        ),
      ),
      v.phase === "error" ? h("p", { class: "err", role: "alert" }, v.error + " (아래는 멈추기 전까지 받은 내용)") : "",
      v.truncated ? h("p", { class: "muted small" }, "결과가 길이 제한에 걸려 중간에 끝났어요. 입력을 나눠서 다시 실행해 보세요.") : "",
      v.steps.length ? h("p", { class: "steps small" }, "처리 과정: " + v.steps.join(" → ") + " → 결과 작성") : "",
      v.input?.textTruncated ? h("p", { class: "muted small" }, "파일이 아주 길어 앞부분 30만 자까지만 처리했어요.") : "",
      v.editing || rich ? "" : toc(secs, body),
      v.editing ? editor : rich ?? body,
      v.editing && v.data ? h("p", { class: "muted small" }, "직접 편집은 복사·저장·규칙 학습에 쓰여요. 퀴즈·요약 카드 화면은 AI가 만든 원래 결과를 보여줘요.") : "",
      h(
        "div",
        { class: "row actions" },
        h(
          "button",
          {
            class: "btn ghost small",
            id: "copy",
            on: { click: async () => toast((await copyText(v.output)) ? "결과를 복사했어요." : "복사하지 못했어요. 직접 선택해 복사해 주세요.", "ok") },
          },
          "복사",
        ),
        h("button", { class: "btn ghost small", id: "dl-md", on: { click: () => save(base + ".md", "text/markdown") } }, "Markdown 저장"),
        h("button", { class: "btn ghost small", id: "dl-txt", on: { click: () => save(base + ".txt", "text/plain") } }, "TXT 저장"),
        v.input ? h("button", { class: "btn ghost small", id: "rerun", disabled: !ai, on: { click: () => execute(v.input!) } }, "다시 실행") : "",
      ),
      learnBox(),
    );
  };

  const save = async (name: string, mime: string) => {
    const r = await downloadText(name, v.output, mime);
    toast(r === "saved" ? `${name} 저장을 요청했어요.` : r === "declined" ? "저장을 취소했어요." : "저장하지 못했어요.", r === "failed" ? "error" : "ok");
  };

  /* ---- 수정에서 규칙 학습 ---- */
  const learnBox = (): HTMLElement => {
    const box = h("div", { class: "learn" });
    const req = h("textarea", {
      id: "learn-request",
      rows: 3,
      placeholder: "예: 도입부를 20초 이내로 줄이고, 마지막에 배운 점을 추가해 줘",
      "aria-label": "수정 요청",
    });
    req.value = v.request;
    req.addEventListener("input", () => (v.request = req.value));
    const msg = h("div", { "aria-live": "polite" }, v.learnError ? h("p", { class: "err", role: "alert" }, v.learnError) : "");
    const btn = h("button", { class: "btn", id: "learn", disabled: !ai || !!v.learnCtl }, "이 수정에서 규칙 학습");
    btn.addEventListener("click", async () => {
      if (!ai) return;
      const edited = v.output.trim() !== v.original.trim();
      if (!v.request.trim() && !edited) {
        v.learnError = "수정 요청을 적거나, '직접 편집'에서 결과를 고친 뒤 눌러 주세요.";
        return paintResult();
      }
      v.learnError = "";
      v.learnCtl = new AbortController();
      btn.disabled = true;
      msg.replaceChildren(h("p", { class: "working" }, h("span", { class: "spin" }), "수정에서 반복 규칙을 찾는 중…"));
      try {
        v.proposal = await improveRoomRules(ai, db.getRoom(id)!, v.original, v.output, v.request, v.learnCtl.signal);
      } catch (e) {
        v.learnError = e instanceof AiError ? e.message : "규칙 학습 중 오류가 났어요.";
      } finally {
        v.learnCtl = null;
        paintResult();
        paintProposal();
        document.getElementById(v.proposal ? "proposal" : "learn")?.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    });
    box.append(
      h("h3", null, "결과가 아쉬웠다면"),
      h("p", { class: "muted small" }, "수정 요청을 적거나 결과를 직접 고친 뒤 학습하면, 다음 실행부터 반영할 규칙을 제안해요. 승인해야만 새 버전으로 저장돼요."),
      req,
      h("div", { class: "row" }, btn),
      msg,
    );
    return box;
  };

  const proposalBox = h("div", { id: "proposal-slot" });
  const paintProposal = () => {
    const p = v.proposal;
    if (!p) return proposalBox.replaceChildren();
    const r = db.getRoom(id)!;
    const fmtChanged = p.baseInstruction !== r.baseInstruction || p.outputFormat !== r.outputFormat;
    proposalBox.replaceChildren(
      h(
        "section",
        { class: "card proposal", id: "proposal", style: `--c:${roomColor(r.color)}` },
        h("h2", null, `새 규칙 제안 · v${r.version} → v${r.version + 1}`),
        h("p", { class: "reason" }, p.reason),
        changeList(p.changes, p.why),
        fmtChanged
          ? h(
              "details",
              null,
              h("summary", null, "기본 지시 · 결과 형식도 바뀌었어요"),
              p.baseInstruction !== r.baseInstruction ? h("div", { class: "ctext" }, h("del", null, r.baseInstruction), h("ins", null, p.baseInstruction)) : "",
              p.outputFormat !== r.outputFormat ? h("div", { class: "ctext" }, h("del", null, r.outputFormat), h("ins", null, p.outputFormat)) : "",
            )
          : "",
        h("p", { class: "muted small" }, "변경 목록은 AI의 설명이 아니라 이전 규칙과 새 규칙을 직접 비교해 계산했어요."),
        h(
          "div",
          { class: "row" },
          h(
            "button",
            {
              class: "btn",
              id: "approve",
              on: {
                click: () => {
                  const cur = db.getRoom(id)!;
                  const t = db.now();
                  const next: Room = {
                    ...cur,
                    rules: p.rules,
                    baseInstruction: p.baseInstruction,
                    outputFormat: p.outputFormat,
                    version: cur.version + 1,
                    updatedAt: t,
                    versionHistory: [
                      ...cur.versionHistory,
                      {
                        version: cur.version + 1,
                        createdAt: t,
                        rules: p.rules,
                        baseInstruction: p.baseInstruction,
                        outputFormat: p.outputFormat,
                        reason: p.reason,
                        changes: p.changes,
                      },
                    ],
                  };
                  db.upsertRoom(next);
                  v.proposal = null;
                  v.request = "";
                  toast(`v${next.version}로 저장했어요. 다음 실행부터 반영돼요.`);
                  renderRoom(root, id);
                },
              },
            },
            `v${r.version + 1}로 저장`,
          ),
          h("button", { class: "btn ghost", on: { click: () => ((v.proposal = null), paintProposal()) } }, "적용하지 않기"),
        ),
      ),
    );
  };

  /* ---- 실행 ---- */
  const status = h("p", { class: "dz-status", "aria-live": "polite" });
  async function execute(input: PreparedInput) {
    await ready.p;
    const p = provider();
    if (!p) {
      v.phase = "error";
      v.output = "";
      v.error = "AI가 연결되지 않아 실행할 수 없어요. 위 안내를 확인해 주세요.";
      return paintResult();
    }
    const cur = db.getRoom(id)!;
    if ((input.pageImages?.length || input.image) && !p.supportsImages) {
      v.phase = "error";
      v.output = "";
      v.error = messageFor(input.pageImages ? "scan_needs_images" : "images_unavailable");
      return paintResult();
    }
    v.input = input;
    v.output = v.original = "";
    v.editing = false;
    v.proposal = null;
    v.learnError = "";
    v.truncated = false;
    v.data = undefined;
    v.tab = undefined;
    v.sourceFile = input.fileName;
    v.steps = [];
    v.stage = input.pageImages ? "스캔한 쪽의 글자를 읽는 중…" : "";
    v.phase = "running";
    v.startedAt = Date.now();
    v.runVersion = cur.version;
    v.runCtl = new AbortController();
    paintProposal();
    paintResult();
    resultBox.scrollIntoView({ behavior: "smooth", block: "start" });
    const runId = db.uid();
    v.runId = runId;
    const run = { id: runId, roomId: id, inputFileName: input.fileName, inputFileType: input.kind, createdAt: db.now(), roomVersion: cur.version };
    try {
      const res = await runRoom(
        p,
        cur,
        input,
        (t) => (resultBox as unknown as { stream?: (t: string) => void }).stream?.(t),
        v.runCtl.signal,
        (m) => setStage(m),
      );
      v.steps = res.steps;
      v.data = res.data;
      v.output = v.original = res.text.trim();
      v.truncated = res.truncated;
      v.phase = "done";
      db.addRun({ ...run, output: v.output, status: "success", data: res.data });
      db.upsertRoom({ ...db.getRoom(id)!, runCount: db.getRoom(id)!.runCount + 1, updatedAt: db.now() });
      refreshMeta();
    } catch (e) {
      const err = e instanceof AiError ? e : new AiError("upstream_error", messageFor("upstream_error"));
      v.output = v.original = (err.partial ?? "").trim();
      v.phase = "error";
      v.error = err.message;
      db.addRun({ ...run, output: v.output, status: err.code === "cancelled" ? "cancelled" : "error", errorMessage: err.message });
    } finally {
      v.runCtl = null;
      if (!resultBox.isConnected) {
        if (location.hash === "#room-" + id) renderRoom(root, id);
        return;
      }
      paintResult();
      paintRuns();
    }
  }

  function setStage(m: string) {
    v.stage = m;
    const el = resultBox.querySelector("#stage-text");
    if (el && (v.phase === "reading" || !v.output)) el.textContent = m || "Claude가 읽고 생각하는 중… ";
  }

  async function handleFile(file: File) {
    if (v.phase === "running") return toast("이전 실행이 끝난 뒤에 넣어 주세요.", "error");
    const cur = db.getRoom(id)!;
    v.phase = "reading";
    v.stage = "";
    v.input = { fileName: file.name, kind: "txt" };
    paintResult();
    try {
      const input = await prepareFile(file, cur.acceptedFileTypes, setStage);
      await execute(input);
    } catch (e) {
      v.phase = "error";
      v.output = "";
      v.error = e instanceof FileError ? e.message : "파일을 읽는 중 오류가 났어요.";
      v.input = null;
      paintResult();
    }
  }

  /* ---- 드롭 영역 ---- */
  const picker = h("input", { type: "file", id: "file-input", accept: acceptAttr(room.acceptedFileTypes), class: "sr-only" });
  picker.addEventListener("change", () => {
    const f = picker.files?.[0];
    picker.value = "";
    if (f) handleFile(f);
  });
  const dz = h(
    "label",
    { class: "dropzone", for: "file-input", style: `--c:${roomColor(room.color)}`, tabindex: "0" },
    h(
      "span",
      {
        class: "dz-art",
        "aria-hidden": "true",
        html: `<svg viewBox="0 0 120 84"><rect x="8" y="46" width="104" height="30" rx="8" fill="currentColor" opacity=".18"/><rect x="22" y="56" width="76" height="8" rx="4" fill="currentColor"/><g class="dz-paper"><path d="M42 6 H70 L80 16 V52 H42 Z" fill="#fff" stroke="currentColor" stroke-width="2"/><path d="M70 6 V16 H80" fill="none" stroke="currentColor" stroke-width="2"/><rect x="49" y="24" width="22" height="3" rx="1.5" fill="currentColor" opacity=".5"/><rect x="49" y="32" width="18" height="3" rx="1.5" fill="currentColor" opacity=".5"/></g></svg>`,
      },
    ),
    h("b", null, "파일을 끌어다 놓거나 눌러서 선택"),
    h(
      "span",
      { class: "muted small" },
      room.acceptedFileTypes.map((k) => `${KIND_LABEL[k]} ${fmtSize(SIZE_LIMIT[k])}`).join(" · "),
    ),
    status,
  );
  dz.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      picker.click();
    }
  });
  dropHandlers(dz, handleFile);

  /* ---- 오답노트(퀴즈형 작업방) ---- */
  const wrongBox = h("section", { class: "card wrongs", id: "wrongs", hidden: (room.outputKind ?? "markdown") !== "quiz" });
  let reviewing = false;
  const paintWrongs = () => {
    if ((db.getRoom(id)?.outputKind ?? "markdown") !== "quiz") return;
    const list = db.wrongs(id);
    if (reviewing) return;
    wrongBox.replaceChildren(
      h(
        "div",
        { class: "res-head" },
        h("h2", null, "오답노트 ", h("span", { class: "wn-count" }, `${list.length}문제`)),
        h(
          "div",
          { class: "row", style: "margin:0" },
          h(
            "button",
            {
              class: "btn small",
              id: "review-wrongs",
              disabled: !list.length,
              on: {
                click: () => {
                  reviewing = true;
                  wrongBox.replaceChildren(
                    h("div", { class: "res-head" }, h("h2", null, "오답 다시 풀기"), h("button", { class: "btn ghost small", on: { click: () => ((reviewing = false), paintWrongs()) } }, "닫기")),
                    quizView({ roomId: id, questions: list.map((w) => w.question), mode: "review", sourceFile: "오답노트", onWrongsChanged: () => {} }),
                  );
                  wrongBox.scrollIntoView({ behavior: "smooth", block: "start" });
                },
              },
            },
            "오답 다시 풀기",
          ),
          list.length ? h("button", { class: "btn ghost small", on: { click: () => (db.clearWrongs(id), paintWrongs()) } }, "비우기") : "",
        ),
      ),
      list.length
        ? h(
            "ul",
            { class: "wn-list" },
            list.slice(0, 5).map((w) =>
              h("li", null, h("b", null, w.question.q), h("small", null, `${w.wrongCount}번 틀림 · ${w.sourceFile}`)),
            ),
            list.length > 5 ? h("li", { class: "muted small" }, `외 ${list.length - 5}문제`) : "",
          )
        : h("p", { class: "muted" }, "틀린 문제가 생기면 여기에 쌓여요. 다시 풀어서 맞히면 빠져요."),
    );
  };

  /* ---- 이 작업방의 실행 기록 ---- */
  const runsBox = h("section", { class: "card" });
  const paintRuns = () => {
    const list = db.runs().filter((r) => r.roomId === id).slice(0, 6);
    runsBox.replaceChildren(
      h("h2", null, "이 작업방의 최근 실행"),
      list.length
        ? h(
            "ul",
            { class: "runs" },
            list.map((run) =>
              h(
                "li",
                null,
                h(
                  "button",
                  {
                    class: "linklike",
                    disabled: run.status !== "success",
                    on: {
                      click: () => {
                        Object.assign(v, { output: run.output, original: run.output, phase: "done", editing: false, proposal: null, error: "", input: null, runVersion: run.roomVersion, data: run.data, tab: undefined, sourceFile: run.inputFileName, runId: run.id });
                        paintProposal();
                        paintResult();
                        resultBox.scrollIntoView({ behavior: "smooth" });
                      },
                    },
                  },
                  h("span", { class: "file" }, run.inputFileName),
                  h("span", { class: "badge " + run.status }, run.status === "success" ? "완료" : run.status === "cancelled" ? "중단" : "오류"),
                  h("span", { class: "muted nowrap" }, `v${run.roomVersion} · ${fmtDate(run.createdAt)}`),
                ),
              ),
            ),
          )
        : h("p", { class: "muted" }, "아직 실행 기록이 없어요."),
    );
  };

  /* ---- 머리글 ---- */
  const meta = h("p", { class: "meta" });
  const refreshMeta = () => {
    const r = db.getRoom(id)!;
    meta.textContent = `현재 v${r.version} · ${r.runCount}회 실행 · 만든 날 ${fmtDate(r.createdAt)}`;
  };
  refreshMeta();
  let delArmed = false;
  const delBtn = h("button", { class: "btn ghost small danger" }, "삭제");
  delBtn.addEventListener("click", () => {
    if (!delArmed) {
      delArmed = true;
      delBtn.textContent = "정말 삭제할까요? 한 번 더 누르기";
      setTimeout(() => {
        delArmed = false;
        delBtn.textContent = "삭제";
      }, 4000);
      return;
    }
    db.deleteRoom(id);
    views.delete(id);
    toast("작업방을 삭제했어요.");
    go("#home");
  });

  root.replaceChildren(
    h("a", { class: "back", href: "#home" }, "← 작업방 목록"),
    h(
      "header",
      { class: "room-head", style: `--c:${roomColor(room.color)}` },
      h("div", null, h("h1", null, room.name), h("p", null, room.description || room.purpose), meta),
      h("div", { class: "row" }, h("a", { class: "btn ghost small", href: "#history-" + id }, "버전 기록"), delBtn),
    ),
    setupGuide() ?? "",
    h(
      "div",
      { class: "room-grid" },
      h("aside", null, h("details", { class: "card", open: window.innerWidth > 900 }, h("summary", null, `현재 규칙 (v${room.version})`), rulesPanel(room))),
      h("div", { class: "main-col" }, dz, picker, resultBox, proposalBox, wrongBox, runsBox),
    ),
  );
  paintResult();
  paintProposal();
  paintWrongs();
  paintRuns();

  if (app.pendingDrop) {
    const f = app.pendingDrop;
    app.pendingDrop = null;
    handleFile(f);
  }
}
