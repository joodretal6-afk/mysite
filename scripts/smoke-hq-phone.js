// 🧪 تلفون المدير (واتساب داخلي) + مستشار السوق (بحث بالنت) + السكرتيرة
if (!process.env.DB_PATH || /platform\.db/.test(process.env.DB_PATH)) process.env.DB_PATH = "./data/smoke-hq-phone.db";
import fs from "node:fs";
const wipe = () => ["", "-wal", "-shm"].forEach(x => { try { fs.rmSync(process.env.DB_PATH + x); } catch {} });
wipe();
let fail = 0, pass = 0;
const ok = (c, m) => { if (c) { pass++; console.log("✅ " + m); } else { fail++; console.log("❌ " + m); } };
process.env.OPENAI_API_KEY = "test-key";
const { db } = await import("../src/db/database.js");
await new Promise(r => setTimeout(r, 500));
const calls = [];
globalThis.fetch = async (url, opts) => {
  const body = JSON.parse(opts && opts.body || "{}"); calls.push({ url: String(url), body });
  if (/\/responses$/.test(url)) return { ok: true, status: 200, json: async () => ({ output: [{ type: "message", content: [{ type: "output_text", text: "المنافس «أجبان س» سعره 18د وتوصيله 3 أيام وشكاوي على التأخير.", annotations: [{ type: "url_citation", url: "https://facebook.com/x", title: "x" }] }] }] }) };
  return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "تمام، المبيعات ماشية." } }] }) };
};
const hq = await import("../src/features/hq.js");
const reg = await import("../src/features/hq-registry.js");
const exec = reg.DEPARTMENTS.find(d => d.id === "executive");
ok(exec.name === "مكتب المدير العام", "القسم صار «مكتب المدير العام»");
ok(exec.employees.length === 0 && reg.allEmployees().some(e => e.secretary), "مكتب المدير فاضي إلا منه، والسكرتيرة بمكتب السكرتارية");
const saqr = hq.EMPLOYEES.find(e => e.id === "saqr");
ok(saqr && saqr.web, "مستشار السوق والمنافسين موجود ومعه بحث بالنت");
const w = await hq.webResearch("منافسين الأجبان بعمان");
ok(w.ok && /18د/.test(w.text) && w.sources[0].url === "https://facebook.com/x", "البحث بالنت بيرجّع نص + مصادر");
ok(calls.some(c => /\/responses$/.test(c.url) && c.body.tools && /web_search/.test(c.body.tools[0].type)), "البحث بيستعمل أداة web_search الحقيقية");
calls.length = 0;
const a = await hq.employeeAnswer("saqr", "شو نقاط ضعف المنافسين؟");
const prompt = (calls.find(c => /chat\/completions/.test(c.url)) || {}).body;
const ptxt = JSON.stringify(prompt || {});
ok(a.ok && /البحث الحقيقي بالنت/.test(a.facts) && /18د/.test(a.facts), "صقر بيبني جوابه على نتائج البحث الحقيقية");
ok(/قانونية/.test(ptxt) && /ممنوع تخترع/.test(ptxt), "خططه هجومية بس قانونية وبلا اختراع حقائق");
// البحث فاشل ⇒ بيقول بصراحة
globalThis.fetch = async () => ({ ok: false, status: 400, json: async () => ({ error: { message: "unsupported" } }) });
const w2 = await hq.webResearch("x");
ok(!w2.ok && /unsupported/.test(w2.error), "إذا البحث مش مدعوم ⇒ بيرجع السبب بدل ما يخترع");
// الواتساب
const th = hq.phoneThreads();
ok(th[0].id === "group" || th.some(t => t.id === "group"), "مجموعة الشركة موجودة بالتلفون");
ok(th.filter(t => !t.group).length === hq.EMPLOYEES.length, "كل موظف إله محادثة واتساب");
const n0 = db.prepare("SELECT COUNT(*) c FROM hq_chat").get().c; hq.phoneThreads();
ok(db.prepare("SELECT COUNT(*) c FROM hq_chat").get().c === n0, "رسائل الموظفين التلقائية ما بتتكرر");
wipe();
console.log(`\n${fail ? "🔴" : "🟢"} نجح ${pass} / فشل ${fail}`);
process.exit(fail ? 1 : 0);
