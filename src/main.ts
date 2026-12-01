import { app, initAi, onStatusChange, statusPill } from "./app";
import { h } from "./dom";
import * as db from "./storage";
import { renderCreate } from "./views/create";
import { renderHistory } from "./views/history";
import { renderHome } from "./views/home";
import { isBusy, renderRoom } from "./views/room";

db.load();

const pillSlot = h("div", { class: "pill-slot" }, statusPill());
const root = h("main", { id: "view", tabindex: "-1" });
document.body.replaceChildren(
  h(
    "header",
    { class: "top" },
    h(
      "a",
      { class: "logo", href: "#home", "aria-label": "Prompt Room 홈" },
      h("span", { class: "mark", "aria-hidden": "true" }, h("i"), h("i"), h("i")),
      "Prompt Room",
    ),
    pillSlot,
  ),
  root,
);

function route(): void {
  const hash = location.hash.slice(1) || "home";
  if (hash.startsWith("room-")) renderRoom(root, hash.slice(5));
  else if (hash.startsWith("history-")) renderHistory(root, hash.slice(8));
  else if (hash === "new") renderCreate(root);
  else renderHome(root);
  document.title = "Prompt Room";
}

let lastHash = location.hash;
window.addEventListener("hashchange", () => {
  route();
  if (location.hash !== lastHash) {
    window.scrollTo({ top: 0 });
    root.focus({ preventScroll: true });
  }
  lastHash = location.hash;
});

// 드롭 영역 밖에 파일을 떨어뜨려도 브라우저가 파일을 열지 않게
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", (e) => e.preventDefault());

onStatusChange(() => {
  pillSlot.replaceChildren(statusPill());
  if (!isBusy()) route();
});

route();
initAi();
void app;
