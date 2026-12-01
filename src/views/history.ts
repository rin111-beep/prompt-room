import { diffRules } from "../ai/tasks";
import { fmtDate, h, roomColor, toast } from "../dom";
import * as db from "../storage";
import type { Room } from "../types";
import { changeList, rulesPanel } from "./room";

export function renderHistory(root: HTMLElement, id: string): void {
  const room = db.getRoom(id);
  if (!room) {
    root.replaceChildren(h("a", { class: "back", href: "#home" }, "← 작업방 목록"), h("div", { class: "empty" }, h("h2", null, "작업방을 찾을 수 없어요")));
    return;
  }
  const list = room.versionHistory.slice().sort((a, b) => b.version - a.version);

  const revert = (target: number) => {
    const cur = db.getRoom(id)!;
    const t = cur.versionHistory.find((x) => x.version === target);
    if (!t) return;
    const time = db.now();
    const next: Room = {
      ...cur,
      rules: t.rules.map((r) => ({ ...r })),
      baseInstruction: t.baseInstruction,
      outputFormat: t.outputFormat,
      version: cur.version + 1,
      updatedAt: time,
      versionHistory: [
        ...cur.versionHistory,
        {
          version: cur.version + 1,
          createdAt: time,
          rules: t.rules.map((r) => ({ ...r })),
          baseInstruction: t.baseInstruction,
          outputFormat: t.outputFormat,
          reason: `v${target}의 규칙으로 되돌림`,
          changes: diffRules(cur.rules, t.rules),
        },
      ],
    };
    db.upsertRoom(next);
    toast(`v${target} 규칙으로 되돌렸어요. (새 버전 v${next.version})`);
    renderHistory(root, id);
  };

  root.replaceChildren(
    h("a", { class: "back", href: "#room-" + id }, `← ${room.name}`),
    h(
      "header",
      { class: "room-head", style: `--c:${roomColor(room.color)}` },
      h("div", null, h("h1", null, "버전 기록"), h("p", null, `${room.name} · 현재 v${room.version} · 버전 ${room.versionHistory.length}개`)),
    ),
    h("p", { class: "muted" }, "되돌려도 기록은 지워지지 않아요. 선택한 버전의 규칙이 새 버전으로 다시 저장돼요."),
    h(
      "ol",
      { class: "timeline" },
      list.map((ver) => {
        const isCur = ver.version === room.version;
        const prev = room.versionHistory.find((x) => x.version === ver.version - 1);
        const changes = ver.changes.length || !prev ? ver.changes : diffRules(prev.rules, ver.rules);
        let armed = false;
        const btn = h("button", { class: "btn ghost small", "data-revert": String(ver.version) }, `v${ver.version}로 되돌리기`);
        btn.addEventListener("click", () => {
          if (!armed) {
            armed = true;
            btn.textContent = "한 번 더 누르면 되돌려요";
            setTimeout(() => {
              armed = false;
              btn.textContent = `v${ver.version}로 되돌리기`;
            }, 4000);
            return;
          }
          revert(ver.version);
        });
        return h(
          "li",
          { class: "ver" + (isCur ? " current" : ""), id: "v" + ver.version },
          h(
            "div",
            { class: "ver-head" },
            h("b", null, `v${ver.version}`),
            isCur ? h("span", { class: "badge success" }, "현재") : "",
            h("span", { class: "muted nowrap" }, fmtDate(ver.createdAt)),
            isCur ? "" : btn,
          ),
          h("p", { class: "reason" }, ver.reason),
          ver.version === 1 && !changes.length ? h("p", { class: "muted small" }, "처음 만든 버전이에요.") : changeList(changes),
          h(
            "details",
            null,
            h("summary", null, "이 버전의 전체 규칙 보기"),
            rulesPanel({ ...room, rules: ver.rules, baseInstruction: ver.baseInstruction, outputFormat: ver.outputFormat }),
          ),
        );
      }),
    ),
  );
}
