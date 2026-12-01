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
// 3) الصوت من السيرفر
const calls = [];
globalThis.fetch = async (url, opt) => { calls.push({ url: String(url), body: opt.body }); const b = typeof opt.body === "string" ? JSON.parse(opt.body) : {};
  if (/audio\/speech/.test(url) && b.model === "gpt-4o-mini-tts") return { ok: false, status: 404, json: async () => ({ error: { message: "no model" } }) };
  if (/audio\/speech/.test(url)) return { ok: true, status: 200, arrayBuffer: async () => new Uint8Array(1000).buffer };
  if (/audio\/transcriptions/.test(url)) return { ok: true, status: 200, json: async () => ({ text: "شو وضع المخزون" }) };
  return { ok: false, status: 500, json: async () => ({}) }; };
const khaledE = hq.EMPLOYEES.find(e => e.id === "khaled"), nourE = hq.EMPLOYEES.find(e => e.id === "nour");
let a1 = await hq.synthesize(khaledE, "مرحبا");
ok(a1.ok && a1.audio.length === 1000 && a1.model === "tts-1", "توليد الصوت: لو الموديل الجديد مش متاح بيرجع للقديم وبيطلع صوت");
const v1 = JSON.parse(calls.filter(c => /speech/.test(c.url)).pop().body).voice;
await hq.synthesize(khaledE, "مرة ثانية");
const v2 = JSON.parse(calls.filter(c => /speech/.test(c.url)).pop().body).voice;
ok(v1 === v2, `خالد إله نفس الصوت كل مرة (${v1})`);
ok(["nova", "shimmer"].includes(hq.voiceOf(nourE, { m: ["onyx"], f: ["nova", "shimmer"] })), "نور (موظفة) بصوت نسائي");
const n0 = calls.length; await hq.synthesize(khaledE, "مرحبا");
ok(calls.length === n0, "نفس الجملة ما بتنطلب مرتين (مخزّنة)");
delete process.env.OPENAI_API_KEY;
const a3 = await hq.synthesize(khaledE, "بدون مفتاح");
ok(!a3.ok && a3.status === 503 && /مش مربوط/.test(a3.error), "بدون ذكاء مربوط ⇒ رسالة واضحة (والواجهة بترجع لصوت المتصفح)");

// 4) الحكي بالصوت: الموظف إنسان بيجاوب على أي سؤال من منظور وظيفته
process.env.OPENAI_API_KEY = "test-key";
const pr2 = []; globalThis.fetch = async (url, opt) => { pr2.push(opt.body); return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "والله رأيي نركّز على التوريد." }, finish_reason: "stop" }] }) }; };
const va = await hq.employeeAnswer("khaled", "شو رأيك نوسّع المستودع؟", [], "voice");
ok(va.ok && va.answer === "والله رأيي نركّز على التوريد.", "سؤال رأي عام بالصوت ⇒ بيجاوب كإنسان");
ok(/أنت إنسان حقيقي/.test(pr2[0]) && /وجهاً لوجه/.test(pr2[0]), "برومبت الصوت: إنسان + أسلوب حكي قصير");
ok(/ممنوع اختراعه/.test(pr2[0]), "حتى بالصوت: أرقام الشركة من النظام فقط");
await hq.employeeAnswer("khaled", "كم عنا؟", [], "text");
ok(!/وجهاً لوجه/.test(pr2[1]) && /جملة أو جملتين/.test(pr2[1]), "الكتابة بتضل بأسلوب الكتابة (ومختصرة)");

// 5) خامات الذكاء الاصطناعي
process.env.OPENAI_API_KEY = "test-key";
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const imgCalls = [];
globalThis.fetch = async (url, opt) => { imgCalls.push({ url: String(url), body: JSON.parse(opt.body) }); return { ok: true, status: 200, json: async () => ({ data: [{ b64_json: png.toString("base64") }] }) }; };
ok(hq.texturesList().every(t => !t.ready), "بالبداية ولا خامة متولّدة");
ok(Object.keys(hq.TEXTURES).length >= 12 && hq.TEXTURES.leather && hq.TEXTURES.floor_wood, `في ${Object.keys(hq.TEXTURES).length} خامة معرّفة (منها جلد الكراسي وأرضية الخشب)`);
const gr = await hq.generateTexture("leather");
ok(gr.model === "gpt-image-1" && imgCalls[0].url.endsWith("/images/generations"), "توليد خامة الجلد بـ gpt-image-1 عبر نفس مفتاح الموقع");
ok(/Seamless tileable/.test(imgCalls[0].body.prompt) && /leather/.test(imgCalls[0].body.prompt), "البرومبت بيطلب خامة متكررة بدون حواف (seamless) للجلد");
const li = hq.texturesList().find(t => t.key === "leather");
ok(li.ready && /\/texture\/leather\.png\?v=/.test(li.url), "الخامة انحفظت على القرص وصار إلها رابط");
delete process.env.OPENAI_API_KEY;
let e503 = null; try { await hq.generateTexture("marble"); } catch (e) { e503 = e.message; }
ok(e503 && /مش مربوط/.test(e503), "بدون مفتاح ⇒ رسالة واضحة، وما بينحفظ إشي");
fs.rmSync("./data/hq-textures", { recursive: true, force: true });

// 6) حساب بيرفض gpt-image-1 وبيرجّع رابط بدل b64 ⇒ لازم ينجح بموديل ثاني، وبدون response_format
process.env.OPENAI_API_KEY = "test-key";
const seen = [];
globalThis.fetch = async (url, opt) => {
  if (/img\.example/.test(String(url))) return { ok: true, status: 200, arrayBuffer: async () => new Uint8Array(2000).buffer };
  const b = JSON.parse(opt.body); seen.push(b);
  if (b.response_format) return { ok: false, status: 400, json: async () => ({ error: { message: "Unknown parameter: 'response_format'." } }) };
  if (b.model === "gpt-image-1") return { ok: false, status: 403, json: async () => ({ error: { message: "Your organization must be verified to use gpt-image-1" } }) };
  return { ok: true, status: 200, json: async () => ({ data: [{ url: "https://img.example/x.png" }] }) };
};
const fx = await hq.generateTexture("marble");
ok(fx.model === "gpt-image-1-mini" && seen.every(b => !b.response_format), "رفض gpt-image-1 ⇒ نجح بموديل ثاني، وبدون response_format نهائياً");
ok(hq.texturesList().find(t => t.key === "marble").ready, "الصورة اللي رجعت كرابط انحفظت");
globalThis.fetch = async () => ({ ok: false, status: 400, json: async () => ({ error: { message: "billing hard limit reached" } }) });
let allErr = ""; try { await hq.generateTexture("wall"); } catch (e) { allErr = e.message; }
ok(/gpt-image-1: billing/.test(allErr) && /dall-e-3: billing/.test(allErr), "لو كله فشل ⇒ سبب فشل كل موديل بيبيّن");
fs.rmSync("./data/hq-textures", { recursive: true, force: true });

wipe();
console.log(`\n${fail ? "🔴" : "🟢"} نجح ${pass} / فشل ${fail}`);
process.exit(fail ? 1 : 0);
