// ═══════════════════════════════════════════════════════════
// 🧪 متابعة الطلبات الناقصة: بس داخل نافذة 24 ساعة، بس بأمر المالك
//  - الخطة: طلبات «ناقص» اليوم، مجمّعة لكل زبون، اللي برّا النافذة ما بينبعتلهم
//  - بدون تأكيد ولا رسالة؛ مع التأكيد: إرسال مسجّل ومحدود السرعة
//  - رد الزبون (عبر handleEvent الحقيقي) بينحفظ وبيتصنّف (ذكاء وهمي)
//  - رد المالك / رد البوت بالتعليمات / أكمل / تجاهل — وولا إرسال برّا النافذة
// ═══════════════════════════════════════════════════════════
if (!process.env.DB_PATH || /platform\.db/.test(process.env.DB_PATH))
  process.env.DB_PATH = "./data/smoke-followups.db";
if (/platform\.db/.test(process.env.DB_PATH)) { console.error("🔴 رفض: قاعدة الإنتاج"); process.exit(1); }
process.env.OPENAI_API_KEY = "sk-test-dummy";   // وهمي — الشبكة معترضة
import fs from "node:fs";
const wipe = () => ["", "-wal", "-shm"].forEach(x => { try { fs.rmSync(process.env.DB_PATH + x); } catch {} });
wipe();
let fail = 0, pass = 0;
const ok = (c, m) => { if (c) { pass++; console.log("✅ " + m); } else { fail++; console.log("❌ " + m); } };

const graph = [], prompts = [];
globalThis.fetch = async (url, opts = {}) => {
  const u = String(url);
  if (/graph\.facebook\.com/.test(u)) { try { const b = JSON.parse(opts.body); if (b.message) graph.push(b); } catch {} return { ok: true, status: 200, text: async () => "{}", json: async () => ({}) }; }
  if (/chat\/completions/.test(u)) {
    let b = {}; try { b = JSON.parse(opts.body); } catch {}
    const p = (b.messages || []).map(m => m.content).join("\n"); prompts.push(p);
    const content = /صنّف المشكلة/.test(p) ? '{"summary":"ما عرف يوصف العنوان","category":"address"}'
      : /تعليمات المدير لهالرد/.test(p) ? "أبشر 🌹 التوصيل اليوم ببلاش، بس ابعتلنا العنوان"
      : (b.response_format ? '{"is_order":false,"items":[]}' : "أهلين، ابعتلنا العنوان بالتفصيل 🌹");
    return { ok: true, status: 200, text: async () => "{}", json: async () => ({ choices: [{ message: { content }, finish_reason: "stop" }] }) };
  }
  return { ok: false, status: 404, text: async () => "", json: async () => ({}) };
};

const { db, saveOrder, logMessage, SESSIONS_KV } = await import("../src/db/database.js");
await new Promise(r => setTimeout(r, 800));
const { PAGES } = await import("../src/bot/brain.js");
const F = await import("../src/bot/followups.js");
const GAZA = Object.keys(PAGES).find(k => PAGES[k].name === "أجبان غزة");
const now = Date.now(), HR = 3600000;
const order = (sender, extra = {}) => saveOrder({ page_id: GAZA, page_name: "أجبان غزة", sender_id: sender, session_key: GAZA + "_" + sender,
  order_string: "شخل (1 عبوة)", total: 16, area: "", phone: "0790000000", status: "ناقص", messenger_url: "", created_at: now - 60000, ...extra });
const inMsg = (sender, at) => logMessage({ page_id: GAZA, page_name: "أجبان غزة", sender_id: sender, direction: "in", body: "بدي شخل", created_at: at });

const oA = order("inA"); order("inA", { created_at: now - 120000 }); inMsg("inA", now - 2 * HR);     // داخل النافذة (طلبين ⇒ رسالة وحدة)
const oB = order("outB"); inMsg("outB", now - 30 * HR);                                               // برّا 24 ساعة
order("noMsg");                                                                                       // ولا رسالة واردة
const oW = order("962790000001", { messenger_url: "https://wa.me/962790000001", page_name: "أجبان غزة (واتساب)" });
F.captureInbound({ page_id: GAZA, sender_id: "962790000001", text: "مرحبا", at: now - HR });           // واتساب داخل النافذة
order("old", { created_at: now - 3 * 86400000 }); inMsg("old", now - HR);                            // مش اليوم
order("newC", { status: "جديد" }); inMsg("newC", now - HR);                                           // مش ناقص

// ═══ 1) الخطة ═══
const plan = F.planCampaign({});
ok(plan.eligible.length === 2 && plan.eligible.map(e => e.sender_id).sort().join() === "962790000001,inA", `الخطة: 2 داخل النافذة (${plan.eligible.map(e => e.sender_id)})`);
ok(plan.skipped.length === 2 && plan.skipped.every(s => s.reason === "برّا 24 ساعة — ما انبعتلهم"), "2 برّا 24 ساعة — ما انبعتلهم");
ok(/2 زبون رح ينبعتلهم، 2 برّا 24 ساعة/.test(plan.summary), "ملخص التأكيد: " + plan.summary);
const msg = plan.eligible.find(e => e.sender_id === "inA").message;
ok(/أجبان غزة/.test(msg) && !/دينار|\d+\s*د\b/.test(msg), "الرسالة باسم الصفحة وبدون أي سعر");

// ═══ 2) بدون تأكيد ⇒ ولا إرسال ═══
const dry = await F.runCampaign({});
ok(dry.confirm_required && graph.length === 0, "بدون تأكيد المالك: ولا رسالة انبعتت");

// ═══ 3) مع التأكيد ⇒ إرسال محدود السرعة ومسجّل ═══
const waSent = [];
F.setTransport({ whatsapp: async (p, to, text) => { waSent.push({ to, text }); return { ok: true }; } });
F.setRateMs(300);
const t0 = Date.now();
const run = await F.runCampaign({ confirm: true, actor: "test" });
await run.done;
ok(Date.now() - t0 >= 300, `السرعة محدودة (${Date.now() - t0}ms لرسالتين)`);
ok(graph.length === 1 && graph[0].recipient.id === "inA" && graph[0].messaging_type === "RESPONSE", "ماسنجر: رسالة وحدة لـ inA بنوع RESPONSE");
ok(waSent.length === 1 && waSent[0].to === "962790000001", "واتساب: رسالة وحدة داخل النافذة");
ok(!graph.some(g => ["outB", "noMsg", "old", "newC"].includes(g.recipient.id)), "ولا رسالة لحدا برّا النافذة أو مش ناقص");
const rows = db.prepare("SELECT * FROM order_followups").all();
ok(rows.length === 2 && rows.every(r => r.status === "sent" && r.sent_at && r.order_id), "كل إرسال مسجّل بـ order_followups");
ok(db.prepare("SELECT COUNT(*) c FROM followup_sends WHERE ok=1 AND kind='campaign'").get().c === 2, "followup_sends: سجلين ناجحين");
const again = F.planCampaign({});
ok(again.eligible.length === 0 && again.already.length === 2, "ما بنبعت لنفس الطلب مرتين");

// ═══ 4) رد الزبون عبر المعالج الحقيقي ═══
const { handleEvent } = await import("../src/bot/handler.js");
graph.length = 0;
await handleEvent({ sender: { id: "inA" }, recipient: { id: GAZA }, message: { mid: "fu1", text: "ما عرفت اكتب العنوان، انا بالزرقاء" } },
  { SESSIONS_KV }, { waitUntil: (p) => Promise.resolve(p).catch(() => {}) });
await new Promise(r => setTimeout(r, 300));
const fA = db.prepare("SELECT * FROM order_followups WHERE sender_id='inA'").get();
ok(fA.status === "replied" && fA.needs_review === 1 && /الزرقاء/.test(fA.customer_reply), "رد الزبون انحفظ وصار بانتظار مراجعة المالك");
ok(fA.category === "address" && fA.problem_summary === "ما عرف يوصف العنوان", "الذكاء صنّف المشكلة: " + fA.problem_summary + " / " + fA.category);
ok(graph.some(g => g.recipient.id === "inA"), "البوت كمّل رده الطبيعي على الزبون");
const list = F.listFollowups();
ok(list[0].id === fA.id && list[0].needs_review && list[0].category_label === "العنوان" && list[0].last_message, "قائمة المالك: المراجعة أولاً مع الفئة وآخر رسالة");

// ═══ 5) أوامر المالك ═══
graph.length = 0;
const or = await F.ownerReply(fA.id, "بنوصلك اليوم العصر");
ok(or.ok && graph.length === 1 && graph[0].message.text === "بنوصلك اليوم العصر" && graph[0].messaging_type === "RESPONSE", "رد المالك انبعت عبر API الصفحة");
graph.length = 0;
const br = await F.botReply(fA.id, "قله التوصيل ببلاش اليوم");
const brPrompt = prompts.filter(p => /تعليمات المدير لهالرد/.test(p)).pop() || "";
ok(br.ok && graph.length === 1 && /ببلاش/.test(graph[0].message.text), "خلّي البوت يرد: كتب حسب التعليمات وانبعت");
ok(/شخل: 16 دينار/.test(brPrompt) && /ممنوع تذكر أي سعر/.test(brPrompt), "برومبت رد البوت فيه الأسعار الرسمية بس ومنع اختراع أسعار");
const pv = await F.botReply(fA.id, "قله التوصيل ببلاش", { dry: true });
ok(pv.ok && pv.preview && graph.length === 1, "معاينة رد البوت بدون إرسال");
ok(db.prepare("SELECT COUNT(*) c FROM followup_sends WHERE kind IN ('owner_reply','bot_reply') AND ok=1").get().c === 2, "كل ردود المالك/البوت مسجّلة");

// ═══ 6) ممنوع الإرسال برّا النافذة ═══
const fid = Number(db.prepare("INSERT INTO order_followups (order_id,page_id,sender_id,channel,status,sent_at,created_at) VALUES (?,?,?,?,?,?,?)")
  .run(oB, GAZA, "outB", "messenger", "replied", now - 20 * HR, now).lastInsertRowid);
graph.length = 0;
const bad1 = await F.ownerReply(fid, "مرحبا");
const bad2 = await F.botReply(fid, "قله ببلاش");
ok(!bad1.ok && bad1.outside && !bad2.ok && graph.length === 0, "برّا 24 ساعة: رد المالك ورد البوت مرفوضين وولا رسالة");
ok(!F.inWindow(GAZA, "inA", Date.now() + 25 * HR).ok, "النافذة بتنسكّر بعد 24 ساعة من آخر رسالة واردة");

// ═══ 7) أكمل / تجاهل ═══
ok(F.completeOrder(fA.id).ok && db.prepare("SELECT status FROM orders WHERE id=?").get(oA).status === "جديد", "أكمل الطلب ⇒ الطلب صار «جديد»");
const fW = db.prepare("SELECT id FROM order_followups WHERE sender_id='962790000001'").get();
ok(F.ignoreFollowup(fW.id).ok && db.prepare("SELECT status FROM order_followups WHERE id=?").get(fW.id).status === "ignored", "تجاهل");

// ═══ 8) المقر: هدى/عمر — بطاقة تأكيد وأدوات صوت ═══
const hq = await import("../src/features/hq.js");
const BL = await import("../src/features/hq-botlab.js");
const huda = hq.EMPLOYEES.find(e => e.id === "huda"), omar = hq.EMPLOYEES.find(e => e.id === "omar");
order("inZ"); inMsg("inZ", now - HR);
graph.length = 0;
const v = hq.validateAction(huda, { action: "followup_campaign", params: {} });
ok(v.ok && /1 زبون رح ينبعتلهم/.test(v.action.summary) && v.action.path === "/admin/f-api/hq/followups/campaign/send" && graph.length === 0, "هدى: بطاقة تأكيد فيها الخطة — بدون إرسال: " + (v.action && v.action.summary));
const tl = hq.realtimeTools(omar).map(t => t.name);
ok(["followup_campaign", "followup_list", "followup_reply"].every(n => tl.includes(n)), "أدوات صوت عمر: " + tl.join("، "));
const vc = await BL.voiceTool(huda, "followup_campaign", {});
ok(vc.confirm_required && vc.eligible === 1 && graph.length === 0, "الصوت بدون confirm ⇒ خطة بس، ولا إرسال");
const vr = hq.validateAction(huda, { action: "followup_reply", params: { followup_id: fid, text: "مرحبا" } });
ok(!vr.ok && /24/.test(vr.error), "بطاقة رد على زبون برّا النافذة مرفوضة من الأساس");
const trainer = hq.EMPLOYEES.find(e => e.id === "trainer");
ok(!(await BL.voiceTool(trainer, "followup_campaign", { confirm: true })).ok, "المدرّب ما بيقدر يطلق حملة");

wipe();
console.log(`\n${fail ? "🔴" : "🟢"} نجح ${pass} / فشل ${fail}`);
process.exit(fail ? 1 : 0);
