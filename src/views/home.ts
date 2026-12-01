import { app, go, setupGuide } from "../app";
import { fmtDate, h, roomColor, toast } from "../dom";
import { KIND_LABEL } from "../files";
import { sampleRooms } from "../samples";
import * as db from "../storage";
import type { Room } from "../types";

let query = "";
let sort: "recent" | "name" | "runs" = "recent";

function sorted(list: Room[]): Room[] {
  const q = query.trim().toLowerCase();
  const f = q
    ? list.filter((r) => (r.name + " " + r.description + " " + r.purpose).toLowerCase().includes(q))
    : list.slice();
  if (sort === "name") f.sort((a, b) => a.name.localeCompare(b.name, "ko"));
  else if (sort === "runs") f.sort((a, b) => b.runCount - a.runCount);
  else f.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return f;
}

function loadSamples(): void {
  const have = new Set(db.rooms().map((r) => r.name));
  const add = sampleRooms().filter((r) => !have.has(r.name));
  add.forEach((r, i) => db.upsertRoom({ ...r, color: (db.rooms().length + i) % 6 }));
  toast(add.length ? `샘플 작업방 ${add.length}개를 불러왔어요.` : "샘플 작업방이 이미 있어요.");
  go("#home");
}

function dropHandlers(el: HTMLElement, onFile: (f: File) => void) {
  let depth = 0;
  el.addEventListener("dragenter", (e) => {
    if (!e.dataTransfer?.types.includes("Files")) return;
    e.preventDefault();
    depth++;
    el.classList.add("drop");
  });
  el.addEventListener("dragover", (e) => {
    if (!e.dataTransfer?.types.includes("Files")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  });
  el.addEventListener("dragleave", () => {
    depth = Math.max(0, depth - 1);
    if (!depth) el.classList.remove("drop");
  });
  el.addEventListener("drop", (e) => {
    e.preventDefault();
    depth = 0;
    el.classList.remove("drop");
    const f = e.dataTransfer?.files?.[0];
    if (f) onFile(f);
  });
}
export { dropHandlers };

function card(r: Room): HTMLElement {
  const el = h(
    "a",
    { class: "room", href: "#room-" + r.id, style: `--c:${roomColor(r.color)}`, "aria-label": `${r.name} 작업방 열기` },
    h(
      "div",
      { class: "door", "aria-hidden": "true" },
      h("span", { class: "leaf" }),
      h("span", { class: "glyph" }, [...r.name.trim()][0] ?? "?"),
      h("span", { class: "knob" }),
    ),
    h("span", { class: "tab" }, `v${r.version} · ${r.runCount}회`),
    r.outputKind === "quiz" && db.wrongs(r.id).length ? h("span", { class: "wbadge" }, `오답 ${db.wrongs(r.id).length}`) : "",
    r.outputKind && r.outputKind !== "markdown" ? h("span", { class: "kbadge" }, r.outputKind === "quiz" ? "퀴즈형" : "요약 카드형") : "",
    h("h3", null, r.name),
    h("p", null, r.description || r.purpose),
    h("div", { class: "kinds" }, r.acceptedFileTypes.map((k) => h("span", null, KIND_LABEL[k]))),
    h("div", { class: "dropnote", "aria-hidden": "true" }, "여기에 놓으면 바로 실행"),
  );
  dropHandlers(el, (f) => {
    app.pendingDrop = f;
    go("#room-" + r.id);
  });
  return el;
}

/** 히어로 일러스트: 색이 다른 세 방과, 가운데 방으로 날아 들어가는 문서 */
function heroArt(): HTMLElement {
  const room = (x: number, c: string, w: number, hgt: number, label: string) => {
    const y = 250 - hgt;
    const r = w / 2;
    return `<g>
      <path d="M${x} 250 V${y + r} A${r} ${r} 0 0 1 ${x + w} ${y + r} V250 Z" fill="${c}"/>
      <path d="M${x + w * 0.22} 250 V${y + r + 12} A${r * 0.56} ${r * 0.56} 0 0 1 ${x + w * 0.78} ${y + r + 12} V250 Z" fill="#fff" opacity=".55"/>
      <circle cx="${x + w * 0.68}" cy="${y + r + 56}" r="3.5" fill="#2B2A33" opacity=".5"/>
      <text x="${x + w / 2}" y="${y + r + 40}" text-anchor="middle" font-size="13" font-weight="700" fill="#2B2A33">${label}</text>
    </g>`;
  };
  const svg = `<svg viewBox="0 0 520 280" role="img" aria-label="세 개의 작업방과 그 안으로 들어가는 문서 그림">
    <ellipse cx="260" cy="256" rx="250" ry="14" fill="#2B2A33" opacity=".06"/>
    <circle cx="470" cy="60" r="26" fill="#F5DC7A" opacity=".8"/>
    <circle cx="80" cy="120" r="8" fill="#F5A9C8"/><circle cx="440" cy="160" r="6" fill="#8FD9C4"/>
    ${room(28, "#8FD9C4", 130, 170, "발표 대본")}
    ${room(190, "#B8A9F5", 140, 214, "강의 요약")}
    ${room(362, "#FFB89A", 130, 150, "시험 문제")}
    <path class="arc" d="M40 40 C 140 -10, 250 10, 258 92" fill="none" stroke="#6C5CE7" stroke-width="2" stroke-dasharray="4 7" opacity=".55"/>
    <g class="paper"><g transform="translate(232 70) rotate(8)">
      <path d="M0 0 H38 L50 12 V64 H0 Z" fill="#fff" stroke="#2B2A33" stroke-opacity=".15"/><path d="M38 0 V12 H50" fill="#E9E4FF"/>
      <rect x="8" y="22" width="32" height="4" rx="2" fill="#c3c8d3"/><rect x="8" y="32" width="26" height="4" rx="2" fill="#c3c8d3"/><rect x="8" y="42" width="30" height="4" rx="2" fill="#c3c8d3"/>
    </g></g>
  </svg>`;
  return h("div", { class: "hero-art", html: svg });
}

export function renderHome(root: HTMLElement): void {
  const grid = h("div", { class: "rooms" });
  const paint = () => {
    const list = sorted(db.rooms());
    grid.replaceChildren(
      h(
        "a",
        { class: "room new", href: "#new" },
        h("div", { class: "door ghost", "aria-hidden": "true" }, h("span", { class: "plus" }, "+")),
        h("h3", null, "새 작업방 만들기"),
        h("p", null, "잘된 대화를 붙여 넣거나 직접 규칙을 적어요."),
      ),
      ...list.map(card),
    );
    if (query && !list.length) grid.append(h("p", { class: "empty-inline" }, `"${query}"와 맞는 작업방이 없어요.`));
  };
  paint();

  const search = h("input", {
    type: "search",
    placeholder: "작업방 검색",
    "aria-label": "작업방 검색",
    value: query,
    on: { input: (e) => ((query = (e.target as HTMLInputElement).value), paint()) },
  });
  const sel = h(
    "select",
    { "aria-label": "정렬", on: { change: (e) => ((sort = (e.target as HTMLSelectElement).value as typeof sort), paint()) } },
    h("option", { value: "recent" }, "최근 수정순"),
    h("option", { value: "name" }, "이름순"),
    h("option", { value: "runs" }, "실행 많은 순"),
  );
  sel.value = sort;

  const hasSamples = db.rooms().some((r) => r.sample);
  const empty = !db.rooms().length;
  const runs = db.runs().slice(0, 8);

  root.replaceChildren(
    h(
      "section",
      { class: "hero" },
      h(
        "div",
        { class: "hero-copy" },
        h("span", { class: "eyebrow" }, "Prompt Room"),
        h("h1", null, "잘된 AI 대화를", h("br"), "작업방으로."),
        h("p", null, "한 번 잘 나온 대화를 방으로 저장해 두고, 다음부터는 파일만 문 앞에 놓으세요. 저장된 규칙대로 같은 형식의 결과가 나와요."),
        h(
          "ol",
          { class: "how" },
          h("li", null, h("b", null, "1"), "잘된 대화 붙여 넣기"),
          h("li", null, h("b", null, "2"), "규칙 확인하고 방 만들기"),
          h("li", null, h("b", null, "3"), "파일을 방에 넣기"),
        ),
      ),
      heroArt(),
    ),
    setupGuide() ?? "",
    empty
      ? h(
          "div",
          { class: "empty" },
          h("h2", null, "아직 작업방이 없어요"),
          h("p", null, "샘플 작업방 3개로 먼저 써 보거나, 잘된 대화로 첫 작업방을 만들어 보세요."),
          h(
            "div",
            { class: "row center" },
            h("button", { class: "btn", on: { click: loadSamples } }, "샘플 작업방 불러오기"),
            h("a", { class: "btn ghost", href: "#new" }, "새 작업방 만들기"),
          ),
        )
      : h(
          "div",
          { class: "toolbar" },
          search,
          sel,
          hasSamples ? "" : h("button", { class: "btn ghost", on: { click: loadSamples } }, "샘플 작업방 불러오기"),
        ),
    empty ? "" : grid,
    h(
      "section",
      { class: "recent" },
      h("h2", null, "최근 실행 기록"),
      runs.length
        ? h(
            "ul",
            { class: "runs" },
            runs.map((run) => {
              const room = db.getRoom(run.roomId);
              return h(
                "li",
                null,
                h(
                  "a",
                  {
                    href: "#room-" + run.roomId,
                    on: { click: () => (app.openRun = run.id) },
                  },
                  h("span", { class: "dot", style: `background:${roomColor(room?.color ?? 5)}` }),
                  h("b", null, room?.name ?? "삭제된 작업방"),
                  h("span", { class: "file" }, run.inputFileName),
                  h("span", { class: "badge " + run.status }, run.status === "success" ? "완료" : run.status === "cancelled" ? "중단" : "오류"),
                  h("span", { class: "muted nowrap" }, `v${run.roomVersion} · ${fmtDate(run.createdAt)}`),
                ),
              );
            }),
          )
        : h("p", { class: "muted" }, "아직 실행한 기록이 없어요. 작업방에 파일을 넣으면 여기에 쌓여요."),
    ),
    db.isPersistent() ? "" : h("p", { class: "muted small" }, "이 브라우저에서는 저장소를 쓸 수 없어 새로고침하면 작업방이 사라질 수 있어요."),
  );
}
