import type { QuizQuestion, Room, RunHistory, WrongNote } from "./types";

const KEY = "prompt-room-v1";
const MAX_RUNS = 60;
const MAX_OUTPUT_CHARS = 30000;

interface Store {
  rooms: Room[];
  runs: RunHistory[];
  wrongs: WrongNote[];
}

let mem: Store = { rooms: [], runs: [], wrongs: [] };
let persistent = true;

export function load(): Store {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Store>;
      mem = {
        rooms: Array.isArray(parsed.rooms) ? parsed.rooms : [],
        runs: Array.isArray(parsed.runs) ? parsed.runs : [],
        wrongs: Array.isArray(parsed.wrongs) ? parsed.wrongs : [],
      };
      // 예전에 불러온 샘플 작업방에 새 결과 모양을 붙인다
      for (const r of mem.rooms) {
        if (r.sample && !r.outputKind) r.outputKind = r.name === "시험 문제방" ? "quiz" : r.name === "강의 요약방" ? "summary" : "markdown";
        if (r.sample && r.name === "강의 요약방" && /꼭 기억할 것|점검 질문/.test(r.outputFormat)) {
          r.outputFormat = r.outputFormat.replace(/\s*→\s*꼭 기억할 것[^→]*/, "").replace(/\s*→\s*스스로 점검 질문[^→]*/, "");
        }
      }
    }
  } catch {
    persistent = false;
  }
  return mem;
}

function save(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(mem));
    persistent = true;
  } catch {
    persistent = false;
  }
}

export const isPersistent = () => persistent;
export const rooms = () => mem.rooms;
export const runs = () => mem.runs;
export const getRoom = (id: string) => mem.rooms.find((r) => r.id === id);

export function upsertRoom(room: Room): void {
  const i = mem.rooms.findIndex((r) => r.id === room.id);
  if (i >= 0) mem.rooms[i] = room;
  else mem.rooms.push(room);
  save();
}

export function deleteRoom(id: string): void {
  mem.rooms = mem.rooms.filter((r) => r.id !== id);
  mem.runs = mem.runs.filter((r) => r.roomId !== id);
  mem.wrongs = mem.wrongs.filter((w) => w.roomId !== id);
  save();
}

/* ---------- 오답노트 ---------- */
export const wrongs = (roomId?: string) => (roomId ? mem.wrongs.filter((w) => w.roomId === roomId) : mem.wrongs);
const qKey = (q: QuizQuestion) => q.q.trim().replace(/\s+/g, " ");

export function addWrong(roomId: string, question: QuizQuestion, sourceFile: string): void {
  const hit = mem.wrongs.find((w) => w.roomId === roomId && qKey(w.question) === qKey(question));
  if (hit) {
    hit.wrongCount++;
    hit.lastWrongAt = now();
  } else {
    mem.wrongs.unshift({ id: uid(), roomId, question, sourceFile, wrongCount: 1, lastWrongAt: now() });
    mem.wrongs = mem.wrongs.slice(0, 300);
  }
  save();
}

/** 오답노트에서 맞히면 빠진다 */
export function resolveWrong(roomId: string, question: QuizQuestion): void {
  mem.wrongs = mem.wrongs.filter((w) => !(w.roomId === roomId && qKey(w.question) === qKey(question)));
  save();
}

export function clearWrongs(roomId: string): void {
  mem.wrongs = mem.wrongs.filter((w) => w.roomId !== roomId);
  save();
}

export function updateRun(id: string, patch: Partial<RunHistory>): void {
  const r = mem.runs.find((x) => x.id === id);
  if (!r) return;
  Object.assign(r, patch);
  if (r.output.length > MAX_OUTPUT_CHARS) r.output = r.output.slice(0, MAX_OUTPUT_CHARS);
  save();
}

export function addRun(run: RunHistory): void {
  const copy = { ...run, output: run.output.slice(0, MAX_OUTPUT_CHARS) };
  mem.runs.unshift(copy);
  mem.runs = mem.runs.slice(0, MAX_RUNS);
  save();
}

export function uid(): string {
  return Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
}

export const now = () => new Date().toISOString();
