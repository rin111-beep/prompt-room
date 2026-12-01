/** 규칙 하나. id는 버전이 바뀌어도 같은 규칙이면 유지된다. */
export type RuleCategory =
  | "목적"
  | "입력물"
  | "유지 규칙"
  | "말투"
  | "분량"
  | "구성"
  | "필수 포함"
  | "제외";

export const RULE_CATEGORIES: RuleCategory[] = [
  "목적",
  "입력물",
  "유지 규칙",
  "말투",
  "분량",
  "구성",
  "필수 포함",
  "제외",
];

export interface RuleItem {
  id: string;
  category: RuleCategory;
  text: string;
}

export type FileKind = "txt" | "md" | "pdf" | "jpg" | "png";
export const FILE_KINDS: FileKind[] = ["txt", "md", "pdf", "jpg", "png"];

/** 결과 모양: 문서형(Markdown) / 요약 카드형 / 퀴즈형 */
export type OutputKind = "markdown" | "summary" | "quiz";
export const OUTPUT_KINDS: { kind: OutputKind; label: string; desc: string }[] = [
  { kind: "markdown", label: "문서형", desc: "섹션 카드로 정리된 글" },
  { kind: "summary", label: "요약 카드형", desc: "한 문장 요약·개념 카드·흐름도·용어 사전" },
  { kind: "quiz", label: "퀴즈형", desc: "눌러서 바로 채점, 오답노트" },
];

export interface QuizQuestion {
  /** 문제 유형: 객관식 · OX · 빈칸 · 사례 적용 · 틀린 것 고르기 · 개념 짝짓기 */
  type?: string;
  q: string;
  options: string[];
  answer: number;
  explanation: string;
  concept: string;
}
export interface QuizData {
  kind: "quiz";
  title: string;
  questions: QuizQuestion[];
  /** 추가 문제를 만들 때 쓰는 자료 핵심 정리 */
  notes?: string;
  /** 지금까지 만든 회차 수 */
  rounds?: number;
  /** 자료에서 더 낼 문제가 없음 */
  exhausted?: boolean;
}
export interface SummaryData {
  kind: "summary";
  title: string;
  oneLine: string;
  concepts: { title: string; point: string; detail: string; tags: string[] }[];
  flow: { title: string; steps: string[] } | null;
  keywords: { term: string; desc: string }[];
  compare: { title: string; headers: string[]; rows: string[][] } | null;
}
export type ResultData = QuizData | SummaryData;

export interface WrongNote {
  id: string;
  roomId: string;
  question: QuizQuestion;
  sourceFile: string;
  wrongCount: number;
  lastWrongAt: string;
}

export interface RuleChange {
  type: "added" | "changed" | "removed";
  id: string;
  category: RuleCategory;
  before?: string;
  after?: string;
}

export interface RoomVersion {
  version: number;
  createdAt: string;
  rules: RuleItem[];
  baseInstruction: string;
  outputFormat: string;
  reason: string;
  changes: RuleChange[];
}

export interface Room {
  id: string;
  name: string;
  description: string;
  purpose: string;
  acceptedFileTypes: FileKind[];
  baseInstruction: string;
  outputFormat: string;
  rules: RuleItem[];
  version: number;
  versionHistory: RoomVersion[];
  createdAt: string;
  updatedAt: string;
  runCount: number;
  color: number;
  sample?: boolean;
  outputKind?: OutputKind;
}

export type RunStatus = "success" | "error" | "cancelled";

export interface RunHistory {
  id: string;
  roomId: string;
  inputFileName: string;
  inputFileType: FileKind;
  createdAt: string;
  output: string;
  roomVersion: number;
  status: RunStatus;
  errorMessage?: string;
  /** 퀴즈형·요약 카드형 결과의 구조화 데이터 */
  data?: ResultData;
}

/** AI가 대화에서 뽑아낸 작업방 초안 */
export interface ExtractedRoom {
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

/** AI가 제안한 규칙 개선안 */
export interface RuleProposal {
  rules: RuleItem[];
  baseInstruction: string;
  outputFormat: string;
  reason: string;
  /** AI가 설명한 규칙별 변경 이유(id → 이유) */
  why: Record<string, string>;
  /** 클라이언트가 직접 비교해 계산한 실제 차이 */
  changes: RuleChange[];
}

/** 실행에 넘기는 준비된 입력물 */
export interface PreparedInput {
  fileName: string;
  kind: FileKind;
  text?: string;
  textTruncated?: boolean;
  image?: Blob;
  /** 글자가 없는(스캔) PDF를 쪽별로 그린 이미지 */
  pageImages?: Blob[];
  /** PDF 전체 쪽수 */
  pageCount?: number;
  /** 원본 파일 크기(바이트) */
  size?: number;
}
