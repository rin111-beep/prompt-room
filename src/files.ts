import type { FileKind, PreparedInput } from "./types";

export const KIND_LABEL: Record<FileKind, string> = {
  txt: "TXT",
  md: "Markdown",
  pdf: "PDF",
  jpg: "JPG",
  png: "PNG",
};

const EXT: Record<string, FileKind> = {
  txt: "txt",
  text: "txt",
  md: "md",
  markdown: "md",
  pdf: "pdf",
  jpg: "jpg",
  jpeg: "jpg",
  png: "png",
};

const MIME_OK: Record<FileKind, string[]> = {
  txt: ["", "text/plain"],
  md: ["", "text/markdown", "text/x-markdown", "text/plain"],
  pdf: ["application/pdf", ""],
  jpg: ["image/jpeg"],
  png: ["image/png"],
};

const MB = 1024 * 1024;
export const SIZE_LIMIT: Record<FileKind, number> = {
  txt: 5 * MB,
  md: 5 * MB,
  pdf: 50 * MB,
  jpg: 25 * MB,
  png: 25 * MB,
};

/** 한 번에 처리하는 글자 수 상한. 이보다 길면 여러 부분으로 나눠 처리한다. */
export const MAX_TEXT_CHARS = 300_000;
/** 스캔 PDF에서 이미지로 읽는 최대 쪽수 */
export const MAX_SCAN_PAGES = 30;
/** 글자 PDF에서 읽는 최대 쪽수 */
export const MAX_TEXT_PAGES = 300;
/** AI에 보내기 전 이미지 긴 변 상한(px) */
const IMAGE_EDGE = 1568;

export class FileError extends Error {
  constructor(
    public code: "unsupported" | "not_accepted" | "too_large" | "empty" | "corrupt" | "pdf_failed",
    message: string,
  ) {
    super(message);
  }
}

export function kindOf(file: File): FileKind | null {
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  const kind = EXT[ext];
  if (!kind) return null;
  const mime = (file.type || "").toLowerCase();
  if (!MIME_OK[kind].includes(mime)) return null;
  return kind;
}

export const acceptAttr = (kinds: FileKind[]) =>
  kinds
    .flatMap((k) => (k === "jpg" ? [".jpg", ".jpeg"] : k === "md" ? [".md", ".markdown"] : ["." + k]))
    .join(",");

export const fmtSize = (n: number) =>
  n >= MB ? (n / MB).toFixed(1) + "MB" : Math.max(1, Math.round(n / 1024)) + "KB";

async function head(file: File, n: number): Promise<Uint8Array> {
  return new Uint8Array(await file.slice(0, n).arrayBuffer());
}

async function checkMagic(file: File, kind: FileKind): Promise<boolean> {
  const b = await head(file, 8);
  if (kind === "png") return b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
  if (kind === "jpg") return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  if (kind === "pdf") return b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46;
  return true;
}

/** 파일을 검증하고 AI에 넘길 수 있는 형태로 준비한다. 실패하면 FileError. */
export async function prepareFile(
  file: File,
  accepted: FileKind[],
  onStage?: (msg: string) => void,
): Promise<PreparedInput> {
  const kind = kindOf(file);
  if (!kind) {
    throw new FileError(
      "unsupported",
      `${file.name}: 지원하지 않는 파일이에요. TXT, Markdown, PDF, JPG, PNG만 넣을 수 있어요.`,
    );
  }
  if (!accepted.includes(kind)) {
    throw new FileError(
      "not_accepted",
      `이 작업방은 ${accepted.map((k) => KIND_LABEL[k]).join(", ")} 파일만 받아요. (${KIND_LABEL[kind]} 파일을 넣었어요)`,
    );
  }
  if (file.size === 0) throw new FileError("empty", `${file.name}: 빈 파일이에요.`);
  if (file.size > SIZE_LIMIT[kind]) {
    throw new FileError(
      "too_large",
      `${file.name}: ${fmtSize(file.size)}로 너무 커요. ${KIND_LABEL[kind]}은(는) ${fmtSize(SIZE_LIMIT[kind])}까지 넣을 수 있어요.`,
    );
  }
  if (!(await checkMagic(file, kind))) {
    throw new FileError("corrupt", `${file.name}: 확장자는 ${KIND_LABEL[kind]}인데 내용이 달라요. 파일이 손상됐을 수 있어요.`);
  }

  if (kind === "jpg" || kind === "png") {
    onStage?.("이미지 크기 맞추는 중…");
    return { fileName: file.name, kind, size: file.size, image: await shrinkImage(file) };
  }

  if (kind === "pdf") {
    const doc = await openPdf(file);
    onStage?.(`PDF ${doc.numPages}쪽에서 글자 읽는 중…`);
    const text = await pdfText(doc, onStage);
    // 쪽당 평균 글자가 너무 적으면 스캔본으로 보고 쪽을 이미지로 그린다
    if (text.replace(/\s/g, "").length < Math.max(40, Math.min(doc.numPages, MAX_TEXT_PAGES) * 15)) {
      const n = Math.min(doc.numPages, MAX_SCAN_PAGES);
      const pageImages: Blob[] = [];
      for (let i = 1; i <= n; i++) {
        onStage?.(`스캔 PDF예요. 쪽을 이미지로 바꾸는 중… (${i}/${n}쪽)`);
        pageImages.push(await renderPage(doc, i));
      }
      return { fileName: file.name, kind, size: file.size, pageImages, pageCount: doc.numPages };
    }
    return { fileName: file.name, kind, size: file.size, pageCount: doc.numPages, ...clip(text) };
  }

  const raw = await file.text();
  if (!raw.trim()) throw new FileError("empty", `${file.name}: 글자가 없는 파일이에요.`);
  return { fileName: file.name, kind, size: file.size, ...clip(raw) };
}

function clip(text: string): { text: string; textTruncated: boolean } {
  const t = text.replace(/\r\n/g, "\n").trim();
  return t.length > MAX_TEXT_CHARS
    ? { text: t.slice(0, MAX_TEXT_CHARS), textTruncated: true }
    : { text: t, textTruncated: false };
}

/* ---------- 이미지: 큰 사진은 브라우저에서 줄여 보낸다 ---------- */
async function shrinkImage(file: Blob): Promise<Blob> {
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file);
  } catch {
    throw new FileError("corrupt", "이미지를 열 수 없어요. 손상된 파일일 수 있어요.");
  }
  const scale = Math.min(1, IMAGE_EDGE / Math.max(bmp.width, bmp.height));
  if (scale === 1 && file.size <= 1.5 * MB) {
    bmp.close();
    return file;
  }
  const out = await drawToJpeg(bmp.width * scale, bmp.height * scale, (ctx, w, h) => ctx.drawImage(bmp, 0, 0, w, h));
  bmp.close();
  return out;
}

async function drawToJpeg(
  w: number,
  h: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void | Promise<void>,
): Promise<Blob> {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  await draw(ctx, c.width, c.height);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("toBlob"))), "image/jpeg", 0.85));
}

/* ---------- PDF: pdf.js를 처음 쓸 때만 CDN에서 불러온다 ---------- */
const PDFJS = "https://cdn.jsdelivr.net/npm/pdfjs-dist@6.2.108/legacy/build/";

interface PdfPage {
  getTextContent(): Promise<{ items: { str?: string; hasEOL?: boolean }[] }>;
  getViewport(o: { scale: number }): { width: number; height: number };
  render(o: { canvasContext: CanvasRenderingContext2D; viewport: unknown; canvas?: HTMLCanvasElement }): { promise: Promise<void> };
}
interface PdfDoc {
  numPages: number;
  getPage(n: number): Promise<PdfPage>;
}
interface PdfJsLib {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument(src: { data: Uint8Array; isEvalSupported?: boolean }): { promise: Promise<PdfDoc> };
}

let pdfjsPromise: Promise<PdfJsLib> | null = null;
const dynImport = (u: string): Promise<unknown> => import(/* @vite-ignore */ u);

function loadPdfJs(): Promise<PdfJsLib> {
  if (!pdfjsPromise) {
    pdfjsPromise = (async () => {
      // 워커 모듈을 메인 스레드에 먼저 올려 두면 pdf.js가 별도 Worker 없이 동작한다(샌드박스 대응).
      const worker = (await dynImport(PDFJS + "pdf.worker.min.mjs")) as { WorkerMessageHandler?: unknown };
      (globalThis as unknown as { pdfjsWorker: unknown }).pdfjsWorker = worker;
      const lib = (await dynImport(PDFJS + "pdf.min.mjs")) as PdfJsLib;
      lib.GlobalWorkerOptions.workerSrc = PDFJS + "pdf.worker.min.mjs";
      return lib;
    })();
    pdfjsPromise.catch(() => (pdfjsPromise = null));
  }
  return pdfjsPromise;
}

async function openPdf(file: File): Promise<PdfDoc> {
  let lib: PdfJsLib;
  try {
    lib = await loadPdfJs();
  } catch {
    throw new FileError("pdf_failed", "PDF를 읽는 도구를 불러오지 못했어요. 인터넷 연결을 확인하거나 TXT로 바꿔 넣어 주세요.");
  }
  try {
    return await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise;
  } catch {
    throw new FileError("corrupt", `${file.name}: PDF를 열 수 없어요. 암호가 걸렸거나 손상된 파일일 수 있어요.`);
  }
}

async function pdfText(doc: PdfDoc, onStage?: (m: string) => void): Promise<string> {
  const pages = Math.min(doc.numPages, MAX_TEXT_PAGES);
  const out: string[] = [];
  for (let i = 1; i <= pages; i++) {
    if (pages > 20 && i % 10 === 0) onStage?.(`PDF에서 글자 읽는 중… (${i}/${pages}쪽)`);
    const tc = await (await doc.getPage(i)).getTextContent();
    out.push(tc.items.map((it) => (it.str ?? "") + (it.hasEOL ? "\n" : "")).join(""));
  }
  if (doc.numPages > pages) out.push(`\n(전체 ${doc.numPages}쪽 중 앞 ${pages}쪽만 읽었어요)`);
  return out.join("\n\n");
}

async function renderPage(doc: PdfDoc, n: number): Promise<Blob> {
  const page = await doc.getPage(n);
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(3, IMAGE_EDGE / Math.max(base.width, base.height));
  const vp = page.getViewport({ scale });
  return drawToJpeg(vp.width, vp.height, async (ctx) => {
    await page.render({ canvasContext: ctx, viewport: vp, canvas: ctx.canvas }).promise;
  });
}

export async function blobToBase64(b: Blob): Promise<string> {
  const buf = new Uint8Array(await b.arrayBuffer());
  let s = "";
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}
