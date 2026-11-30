// 🧪 المحادثة الصوتية الجماعية بالغرفة: كل موظف بيعرف شو حكى اللي قبله،
// و«PASS» بيسكّت الموظف اللي ما عنده إضافة، وبدون ذكاء ما في أرقام مخترعة.
if (!process.env.DB_PATH || /platform\.db/.test(process.env.DB_PATH)) process.env.DB_PATH = "./data/smoke-hq-group.db";
if (/platform\.db/.test(process.env.DB_PATH)) { console.error("🔴 رفض: قاعدة الإنتاج"); process.exit(1); }
import fs from "node:fs";
const wipe = () => ["", "-wal", "-shm"].forEach(x => { try { fs.rmSync(process.env.DB_PATH + x); } catch {} });
wipe();
let fail = 0, pass = 0; const ok = (c, m) => { if (c) { pass++; console.log("✅ " + m); } else { fail++; console.log("❌ " + m); } };
const { db } = await import("../src/db/database.js"); await new Promise(r => setTimeout(r, 800));
for (const m of ["stock", "delivery", "cash", "marketing", "team", "service", "procure", "ops", "alerts", "botquality", "docs"]) await import(`../src/features/${m}.js`);

// 1) بدون ذكاء
delete process.env.OPENAI_API_KEY;
globalThis.fetch = async () => ({ ok: false, status: 500, json: async () => ({}), text: async () => "" });
const hq = await import("../src/features/hq.js");
const now = Date.now();
db.prepare("INSERT INTO stock_items (name, unit, cost, price, reorder_point, active, created_at) VALUES ('جبنة سوبر','عبوة',10,18,5,1,?)").run(now);
const id = db.prepare("SELECT id FROM stock_items").get().id;
db.prepare("INSERT INTO stock_moves (item_id, qty, kind, at) VALUES (?,?,?,?)").run(id, 2, "استلام", now);
let r = await hq.groupTurn("khaled", "شو وضع المخزون؟", []);
ok(r.ok && /جبنة سوبر/.test(r.text) && !r.ai, "بدون ذكاء: خالد بيحكي بند حقيقي من الجرد");
r = await hq.groupTurn("suha", "شو وضع المخزون؟", []);
ok(r.ok && r.pass, "بدون ذكاء: سهى (أرشيف) ما عندها إضافة ⇒ بتسكت");
const k1 = await hq.groupTurn("khaled", "شو وضع المخزون؟", []);
r = await hq.groupTurn("laith", "شو وضع المخزون؟", [{ name: "خالد", text: k1.text }]);
ok(r.ok && r.pass, "بدون ذكاء: ليث ما بيكرّر نفس كلام خالد");
ok(!(await hq.groupTurn("ghost", "x")).ok, "موظف مش موجود مرفوض");

// 2) مع ذكاء (مزوّد وهمي بيسجّل البرومبت)
process.env.OPENAI_API_KEY = "test-key"; process.env.AI_PROVIDER = "openai";
const prompts = []; let reply = "";
globalThis.fetch = async (url, opt) => { const b = JSON.parse(opt.body); prompts.push(JSON.stringify(b.messages || b.input || b)); return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: reply }, finish_reason: "stop" }] }), text: async () => "" }; };
reply = "خالد: عنا جبنة سوبر 2 بس، لازم نورّد.";
r = await hq.groupTurn("khaled", "شو وضع المخزون؟", []);
ok(r.ok && r.ai && r.text === "عنا جبنة سوبر 2 بس، لازم نورّد.", "مع ذكاء: الرد بيطلع نظيف بدون «خالد:» بالأول");
reply = "بكمّل على خالد: في أمر شراء لازم ينعمل.";
r = await hq.groupTurn("mona", "شو وضع المخزون؟", [{ name: "خالد", text: "عنا جبنة سوبر 2 بس" }]);
const lastPrompt = prompts[prompts.length - 1];
ok(/زملاؤك ردّوا قبلك/.test(lastPrompt) && /عنا جبنة سوبر 2 بس/.test(lastPrompt), "الموظف الثاني بيشوف رد زميله قبل ما يحكي");
ok(/جبنة سوبر/.test(lastPrompt), "البرومبت فيه البيانات الحقيقية للقسم");
reply = "PASS";
r = await hq.groupTurn("suha", "شو وضع المخزون؟", []);
ok(r.ok && r.pass, "«PASS» من الذكاء ⇒ الموظف بيسكت ما بيحكي إشي");
ok(/ممنوع اختراع أرقام/.test(prompts[0]), "قاعدة منع اختراع الأرقام موجودة بالبرومبت");
wipe();
console.log(`\n${fail ? "🔴" : "🟢"} نجح ${pass} / فشل ${fail}`);
process.exit(fail ? 1 : 0);
