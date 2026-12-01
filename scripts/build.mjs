// TypeScript(src/main.ts)를 번들해 CSS·JS가 모두 들어간 dist/index.html 한 파일을 만든다.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";

mkdirSync("dist", { recursive: true });
const tmp = "dist/.app.js";
let built = false;
try {
  const esbuild = await import("esbuild");
  await esbuild.build({ entryPoints: ["src/main.ts"], bundle: true, format: "iife", target: "es2020", minify: true, outfile: tmp, charset: "utf8" });
  built = true;
} catch (e) {
  if (e?.code !== "ERR_MODULE_NOT_FOUND") throw e;
}
if (!built) {
  // esbuild가 없으면 bun으로 번들(이 저장소의 개발 환경용)
  execFileSync("bun", ["build", "src/main.ts", "--outfile", tmp, "--minify", "--target", "browser", "--format", "iife"], { stdio: "inherit" });
}
const js = readFileSync(tmp, "utf8").replace(/<\/script/gi, "<\\/script");
const css = readFileSync("src/styles.css", "utf8");
const html = readFileSync("index.html", "utf8")
  .replace("/*__CSS__*/", () => css)
  .replace('<p style="padding:24px;font-family:sans-serif">Prompt Room을 불러오는 중…</p>\n', "")
  .replace("/*__JS__*/", () => js);
writeFileSync("dist/index.html", html);
if (existsSync(tmp)) rmSync(tmp);
console.log(`dist/index.html 생성 (${(html.length / 1024).toFixed(0)}KB)`);
