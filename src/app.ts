import { detectProvider, type AiProvider, type AiStatus } from "./ai/provider";
import { h } from "./dom";

/** 화면 사이에서 공유하는 앱 상태 */
export const app = {
  status: { state: "checking" } as AiStatus,
  /** 대시보드 카드에 떨어뜨린 파일: 작업방 화면이 열리면 바로 실행 */
  pendingDrop: null as File | null,
  /** 최근 기록에서 연 실행 id */
  openRun: null as string | null,
};

type Listener = () => void;
const statusListeners = new Set<Listener>();
export const onStatusChange = (fn: Listener) => (statusListeners.add(fn), () => statusListeners.delete(fn));

export const ready = { p: Promise.resolve() as Promise<void> };
export function initAi(): Promise<void> {
  ready.p = detectProvider().then((s) => {
    app.status = s;
    statusListeners.forEach((f) => f());
  });
  return ready.p;
}

export const provider = (): AiProvider | null => (app.status.state === "ready" ? app.status.provider : null);

export const go = (hash: string) => {
  if (location.hash === hash) window.dispatchEvent(new HashChangeEvent("hashchange"));
  else location.hash = hash;
};

/* ---------- 복사 · 다운로드 ---------- */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = h("textarea", { style: "position:fixed;opacity:0" });
      ta.value = text;
      document.body.append(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

interface Downloads {
  save(o: { filename: string; data: string | Blob }): Promise<unknown>;
}

export async function downloadText(filename: string, text: string, mime: string): Promise<"saved" | "declined" | "failed"> {
  const w = window as unknown as { claude?: { use(n: string): Promise<unknown> } };
  if (w.claude?.use) {
    const dl = (await w.claude.use("downloads").catch(() => null)) as Downloads | null;
    if (dl) {
      try {
        await dl.save({ filename, data: new Blob([text], { type: mime + ";charset=utf-8" }) });
        return "saved";
      } catch (e) {
        const code = (e as { code?: string })?.code;
        return code === "declined" || code === "cancelled" ? "declined" : "failed";
      }
    }
  }
  try {
    const url = URL.createObjectURL(new Blob(["﻿" + text], { type: mime + ";charset=utf-8" }));
    const a = h("a", { href: url, download: filename });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    return "saved";
  } catch {
    return "failed";
  }
}

export const safeFileName = (s: string) => s.replace(/[\\/:*?"<>|\s]+/g, "_").slice(0, 60) || "결과";

/* ---------- AI 연결 상태 표시 ---------- */
export function statusPill(): HTMLElement {
  const s = app.status;
  if (s.state === "checking") return h("span", { class: "pill wait" }, "AI 연결 확인 중…");
  if (s.state === "ready") return h("span", { class: "pill ok", title: s.provider.label }, "AI 연결됨 · " + s.provider.label);
  return h("span", { class: "pill bad" }, "AI 미연결");
}

export function setupGuide(): HTMLElement | null {
  const s = app.status;
  if (s.state !== "unconfigured") return null;
  if (s.reason === "artifact_unavailable") {
    return h(
      "div",
      { class: "notice", role: "status" },
      h("b", null, "이 화면에서는 Claude를 부를 수 없어요."),
      h("p", null, "claude.ai에 로그인한 상태에서 이 페이지를 열면 AI 기능이 켜져요. 작업방 만들기·편집·기록 보기는 지금도 쓸 수 있어요."),
    );
  }
  if (s.reason === "no_key") {
    return h(
      "div",
      { class: "notice", role: "status" },
      h("b", null, "서버에 AI 키가 설정되지 않았어요."),
      h(
        "ol",
        null,
        h("li", null, "Google AI Studio에서 Gemini API 키를 무료로 발급받아요. (또는 Anthropic Console의 Claude 키)"),
        h("li", null, "Netlify → Site configuration → Environment variables에 GEMINI_API_KEY(또는 ANTHROPIC_API_KEY)를 추가해요."),
        h("li", null, "Deploys에서 다시 배포한 뒤 이 페이지를 새로고침해요."),
      ),
      h("p", { class: "muted" }, "키가 없으면 가짜 결과를 만들지 않고 실행을 막아 둬요."),
    );
  }
  return h(
    "div",
    { class: "notice", role: "status" },
    h("b", null, "AI 서버(/api/claude)를 찾지 못했어요."),
    h("p", null, "index.html을 파일로 직접 열었다면 AI가 연결되지 않아요. README의 방법대로 `netlify dev`로 실행하거나 Netlify에 배포한 주소로 열어 주세요."),
  );
}
