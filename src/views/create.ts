import { go, provider, setupGuide } from "../app";
import { AiError } from "../ai/provider";
import { extractRoomRules, findOneOffLeaks } from "../ai/tasks";
import { h, toast } from "../dom";
import { KIND_LABEL } from "../files";
import { SAMPLE_CONVERSATION } from "../samples";
import * as db from "../storage";
import { FILE_KINDS, OUTPUT_KINDS, RULE_CATEGORIES, type FileKind, type OutputKind, type Room, type RuleCategory, type RuleItem } from "../types";

interface Draft {
  name: string;
  description: string;
  purpose: string;
  acceptedFileTypes: FileKind[];
  baseInstruction: string;
  outputFormat: string;
  rules: RuleItem[];
  oneOffInfo: string[];
  outputKind: OutputKind;
}

let mode: "chat" | "manual" = "chat";
let chatPrompt = "";
let chatAnswer = "";
let draft: Draft | null = null;
let busy: AbortController | null = null;

const blankDraft = (): Draft => ({
  name: "",
  description: "",
  purpose: "",
  acceptedFileTypes: ["txt", "md", "pdf"],
  baseInstruction: "",
  outputFormat: "",
  rules: (["말투", "분량", "구성", "필수 포함", "제외"] as RuleCategory[]).map((c) => ({ id: db.uid(), category: c, text: "" })),
  oneOffInfo: [],
  outputKind: "markdown",
});

const PH: Partial<Record<RuleCategory, string>> = {
  말투: "예: 존댓말 구어체",
  분량: "예: A4 한 장 이내",
  구성: "예: 요약 → 근거 → 결론",
  "필수 포함": "예: 출처 표시",
  제외: "예: 원문에 없는 수치",
};

export function resetCreate(): void {
  draft = null;
  chatPrompt = chatAnswer = "";
  mode = "chat";
}

export function renderCreate(root: HTMLElement): void {
  const paint = () => renderCreate(root);
  const tabs = h(
    "div",
    { class: "seg", role: "tablist", "aria-label": "만드는 방법" },
    (["chat", "manual"] as const).map((m) =>
      h(
        "button",
        {
          role: "tab",
          "aria-selected": String(mode === m),
          on: {
            click: () => {
              mode = m;
              if (m === "manual" && !draft) draft = blankDraft();
              paint();
            },
          },
        },
        m === "chat" ? "잘된 대화로 만들기" : "직접 설정하기",
      ),
    ),
  );

  root.replaceChildren(
    h("a", { class: "back", href: "#home" }, "← 작업방 목록"),
    h("h1", { class: "page" }, "새 작업방 만들기"),
    tabs,
    mode === "chat" ? chatPanel(paint) : "",
    draft ? draftEditor(draft, paint) : "",
  );
}

function chatPanel(paint: () => void): HTMLElement {
  const ai = provider();
  const p = h("textarea", { id: "chat-prompt", rows: 6, placeholder: "그때 AI에게 보냈던 프롬프트를 붙여 넣어 주세요." });
  p.value = chatPrompt;
  p.addEventListener("input", () => (chatPrompt = p.value));
  const a = h("textarea", { id: "chat-answer", rows: 8, placeholder: "결과가 마음에 들었던 AI 답변을 붙여 넣어 주세요." });
  a.value = chatAnswer;
  a.addEventListener("input", () => (chatAnswer = a.value));
  const status = h("div", { class: "status", "aria-live": "polite" });
  const btn = h("button", { class: "btn", id: "extract", disabled: !ai }, "규칙 추출하기");
  const stop = h("button", { class: "btn ghost", hidden: true }, "멈추기");

  btn.addEventListener("click", async () => {
    if (!ai) return;
    if (chatPrompt.trim().length < 10 || chatAnswer.trim().length < 20) {
      status.replaceChildren(h("p", { class: "err" }, "프롬프트와 답변을 모두 넣어 주세요. (답변은 20자 이상)"));
      return;
    }
    busy = new AbortController();
    btn.disabled = true;
    stop.hidden = false;
    const t0 = Date.now();
    const tick = setInterval(() => {
      const s = status.querySelector(".sec");
      if (s) s.textContent = Math.round((Date.now() - t0) / 1000) + "초";
    }, 1000);
    status.replaceChildren(h("p", { class: "working" }, h("span", { class: "spin" }), "대화에서 반복 규칙을 찾는 중… ", h("span", { class: "sec muted" }, "0초")));
    try {
      const ex = await extractRoomRules(ai, chatPrompt, chatAnswer, busy.signal);
      draft = { ...ex };
      toast("규칙을 추출했어요. 확인하고 고쳐 주세요.");
      paint();
      document.getElementById("draft")?.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (e) {
      const msg = e instanceof AiError ? e.message : "규칙 추출 중 오류가 났어요.";
      status.replaceChildren(h("p", { class: "err", role: "alert" }, msg));
    } finally {
      clearInterval(tick);
      btn.disabled = false;
      stop.hidden = true;
      busy = null;
    }
  });
  stop.addEventListener("click", () => busy?.abort());

  return h(
    "section",
    { class: "card" },
    setupGuide() ?? "",
    h("label", { for: "chat-prompt" }, "1. 그때 쓴 프롬프트"),
    p,
    h("label", { for: "chat-answer" }, "2. 만족스러웠던 AI 답변"),
    a,
    h("p", { class: "muted small" }, "예시에만 나온 이름·날짜·숫자는 규칙에서 빼고, 반복해서 쓸 형식과 말투만 규칙으로 만들어요. 실제 개인정보는 넣지 마세요."),
    h(
      "div",
      { class: "row" },
      btn,
      stop,
      h(
        "button",
        {
          class: "btn ghost",
          on: {
            click: () => {
              chatPrompt = SAMPLE_CONVERSATION.prompt;
              chatAnswer = SAMPLE_CONVERSATION.answer;
              paint();
            },
          },
        },
        "샘플 대화 넣기",
      ),
    ),
    status,
  );
}

function field(label: string, el: HTMLElement, hint?: string): HTMLElement {
  return h("div", { class: "field" }, h("label", { for: el.id }, label), el, hint ? h("p", { class: "muted small" }, hint) : "");
}

function input(id: string, value: string, on: (v: string) => void, attrs: Record<string, unknown> = {}) {
  const el = h("input", { id, ...attrs });
  el.value = value;
  el.addEventListener("input", () => on(el.value));
  return el;
}

function area(id: string, value: string, on: (v: string) => void, rows = 3, ph = "") {
  const el = h("textarea", { id, rows, placeholder: ph });
  el.value = value;
  el.addEventListener("input", () => on(el.value));
  return el;
}

export function rulesEditor(rules: RuleItem[], onChange: () => void): HTMLElement {
  const list = h("div", { class: "rule-edit" });
  const paint = () => {
    list.replaceChildren(
      ...rules.map((r, i) => {
        const sel = h(
          "select",
          { "aria-label": "규칙 분류" },
          RULE_CATEGORIES.map((c) => h("option", { value: c, selected: c === r.category }, c)),
        );
        sel.addEventListener("change", () => ((r.category = sel.value as RuleCategory), onChange()));
        const txt = input("rule-" + r.id, r.text, (v) => ((r.text = v), onChange()), {
          placeholder: PH[r.category] ?? "규칙 한 문장",
          "aria-label": `${r.category} 규칙`,
        });
        return h(
          "div",
          { class: "rule-row" },
          sel,
          txt,
          h("button", { class: "x", "aria-label": "규칙 삭제", on: { click: () => (rules.splice(i, 1), onChange(), paint()) } }, "×"),
        );
      }),
      h(
        "button",
        {
          class: "btn ghost small",
          on: { click: () => (rules.push({ id: db.uid(), category: "유지 규칙", text: "" }), onChange(), paint()) },
        },
        "+ 규칙 추가",
      ),
    );
  };
  paint();
  return list;
}

function draftEditor(d: Draft, paint: () => void): HTMLElement {
  const err = h("p", { class: "err", role: "alert" });
  const leaks = findOneOffLeaks(d.rules, [d.baseInstruction, d.outputFormat], d.oneOffInfo);

  const kinds = h(
    "div",
    { class: "chips", role: "group", "aria-label": "받을 파일 형식" },
    FILE_KINDS.map((k) =>
      h(
        "button",
        {
          class: "chip",
          "aria-pressed": String(d.acceptedFileTypes.includes(k)),
          on: {
            click: (e) => {
              d.acceptedFileTypes = d.acceptedFileTypes.includes(k)
                ? d.acceptedFileTypes.filter((x) => x !== k)
                : [...d.acceptedFileTypes, k];
              (e.currentTarget as HTMLElement).setAttribute("aria-pressed", String(d.acceptedFileTypes.includes(k)));
            },
          },
        },
        KIND_LABEL[k],
      ),
    ),
  );

  const save = () => {
    const rules = d.rules.filter((r) => r.text.trim()).map((r) => ({ ...r, text: r.text.trim() }));
    if (!d.name.trim()) return (err.textContent = "작업방 이름을 적어 주세요.");
    if (!d.baseInstruction.trim()) return (err.textContent = "기본 지시사항을 적어 주세요.");
    if (!d.acceptedFileTypes.length) return (err.textContent = "받을 파일 형식을 하나 이상 골라 주세요.");
    if (!rules.length) return (err.textContent = "규칙을 하나 이상 적어 주세요.");
    const t = db.now();
    const room: Room = {
      id: db.uid(),
      name: d.name.trim(),
      description: d.description.trim(),
      purpose: d.purpose.trim() || d.baseInstruction.trim(),
      acceptedFileTypes: d.acceptedFileTypes,
      baseInstruction: d.baseInstruction.trim(),
      outputFormat: d.outputFormat.trim(),
      rules,
      version: 1,
      versionHistory: [],
      createdAt: t,
      updatedAt: t,
      runCount: 0,
      color: db.rooms().length % 6,
      outputKind: d.outputKind,
    };
    room.versionHistory = [
      {
        version: 1,
        createdAt: t,
        rules,
        baseInstruction: room.baseInstruction,
        outputFormat: room.outputFormat,
        reason: mode === "chat" ? "잘된 대화에서 규칙을 추출해 생성" : "직접 설정해 생성",
        changes: [],
      },
    ];
    db.upsertRoom(room);
    resetCreate();
    toast(`'${room.name}' 작업방을 만들었어요.`);
    go("#room-" + room.id);
  };

  return h(
    "section",
    { class: "card", id: "draft" },
    h("h2", null, mode === "chat" ? "3. 추출한 규칙 확인하고 고치기" : "작업방 설정"),
    d.oneOffInfo.length
      ? h(
          "div",
          { class: "oneoff" },
          h("b", null, "예시에만 있던 일회성 정보 — 규칙에서 뺐어요"),
          h("div", { class: "chips" }, d.oneOffInfo.map((x) => h("span", { class: "chip static" }, x))),
        )
      : "",
    leaks.length
      ? h(
          "div",
          { class: "notice warn", role: "alert" },
          h("b", null, "확인 필요: "),
          `일회성 정보(${leaks.join(", ")})가 규칙에 남아 있는 것 같아요. 다른 파일에도 쓸 수 있게 고쳐 주세요.`,
        )
      : "",
    h(
      "div",
      { class: "grid2" },
      field("작업방 이름 *", input("d-name", d.name, (v) => (d.name = v), { maxlength: 30, placeholder: "예: 회의 정리방" })),
      field("한 줄 설명", input("d-desc", d.description, (v) => (d.description = v), { maxlength: 80, placeholder: "카드에 보이는 설명" })),
    ),
    field("작업 목적", input("d-purpose", d.purpose, (v) => (d.purpose = v), { placeholder: "이 작업방이 하는 일 한 문장" })),
    h("div", { class: "field" }, h("span", { class: "label" }, "받을 파일 형식 *"), kinds),
    h(
      "div",
      { class: "field" },
      h("span", { class: "label" }, "결과 모양"),
      h(
        "div",
        { class: "kind-pick", role: "radiogroup", "aria-label": "결과 모양" },
        OUTPUT_KINDS.map((k) =>
          h(
            "button",
            {
              role: "radio",
              "aria-checked": String(d.outputKind === k.kind),
              "data-kind": k.kind,
              on: {
                click: (e) => {
                  d.outputKind = k.kind;
                  (e.currentTarget as HTMLElement).parentElement!.querySelectorAll("button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.kind === k.kind)));
                },
              },
            },
            h("b", null, k.label),
            h("span", null, k.desc),
          ),
        ),
      ),
    ),
    field("기본 지시사항 *", area("d-base", d.baseInstruction, (v) => (d.baseInstruction = v), 3, "매번 AI에게 줄 기본 지시")),
    field("결과 형식", area("d-format", d.outputFormat, (v) => (d.outputFormat = v), 2, "예: ## 요약 / ## 할 일 표(담당·기한)")),
    h("div", { class: "field" }, h("span", { class: "label" }, "규칙 (말투 · 분량 · 구성 · 필수 포함 · 제외 등)"), rulesEditor(d.rules, () => {})),
    err,
    h(
      "div",
      { class: "row" },
      h("button", { class: "btn", id: "save-room", on: { click: save } }, "작업방 저장"),
      h("button", { class: "btn ghost", on: { click: () => ((draft = mode === "manual" ? blankDraft() : null), paint()) } }, "다시 하기"),
    ),
  );
}
