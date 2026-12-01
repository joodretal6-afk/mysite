// 🧪 كود صفحة المقر (السكربت الكبير + الملفات المساعدة) لازم ينقرأ بدون أخطاء صياغة
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { execFileSync } from "node:child_process";
let fail = 0;
const html = fs.readFileSync("public/features-hq.html", "utf8");
const blocks = [...html.matchAll(/<script type="module">([\s\S]*?)<\/script>/g)].map(m => m[1]);
const files = [...blocks.map((b, i) => { const f = path.join(os.tmpdir(), `hq-syntax-${process.pid}-${i}.mjs`); fs.writeFileSync(f, b); return f; }),
  ...fs.readdirSync("public").filter(f => /^hq-.*\.js$/.test(f)).map(f => path.join("public", f))];
for (const f of files) {
  try { execFileSync(process.execPath, ["--check", f], { stdio: "pipe" }); console.log("✅ " + path.basename(f)); }
  catch (e) { fail++; console.log("❌ " + path.basename(f) + ": " + String(e.stderr || e.message).split("\n").slice(0, 4).join(" ")); }
}
console.log(`\n${fail ? "🔴" : "🟢"} ${files.length - fail}/${files.length}`); process.exit(fail ? 1 : 0);
