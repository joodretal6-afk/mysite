// 🧪 دفتر المدير: تسجيل من أي موظف + توقيت الأردن + التذكيرات + التراجع + الفلاتر + الصلاحيات الشاملة
process.env.DB_PATH = "./data/smoke-hq-nb.db";
if (/platform\.db/.test(process.env.DB_PATH)) { console.error("🔴 رفض: قاعدة الإنتاج"); process.exit(1); }
import fs from "node:fs";
const wipe = () => ["", "-wal", "-shm"].forEach(x => { try { fs.rmSync(process.env.DB_PATH + x); } catch {} });
wipe();
let fail = 0, pass = 0;
const ok = (c, m) => { if (c) { pass++; console.log("✅ " + m); } else { fail++; console.log("❌ " + m); } };
process.env.OPENAI_API_KEY = "test-key";

const { db } = await import("../src/db/database.js");
await new Promise(r => setTimeout(r, 500));
await import("../src/features/stock.js"); await import("../src/features/procure.js");
const realFetch = globalThis.fetch;
const aiCalls = []; let aiReply = "تمام.";
globalThis.fetch = async (url, opts) => {
  const body = JSON.parse((opts && opts.body) || "{}"); aiCalls.push({ url: String(url), body });
  if (/realtime\/client_secrets$/.test(url)) return { ok: true, status: 200, json: async () => ({ value: "ek_test" }) };
  return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: aiReply } }] }) };
};
await import("../src/admin/routes.js");
const N = await import("../src/features/hq-notes.js");
const hq = await import("../src/features/hq.js");
const R = await import("../src/features/hq-routes.js");
const express = (await import("express")).default;
const app = express(); app.use("/admin/f-api/hq", hq.router);
const srv = await new Promise(r => { const s = app.listen(0, () => r(s)); });
const base = `http://127.0.0.1:${srv.address().port}/admin/f-api/hq`;
const call = async (m, p, b) => { const r = await realFetch(base + p, { method: m, headers: { "Content-Type": "application/json" }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, ...(await r.json()) }; };

// ═══ ⏱️ توقيت الأردن (حتمي) ═══
// «الآن» = الثلاثاء 2026-12-01 14:00 بتوقيت عمّان = 11:00Z
const NOW = Date.parse("2026-12-01T11:00:00Z");
const J = (iso) => Date.parse(iso + ":00+03:00");
ok(N.parseWhen("2026-12-02T10:00", NOW) === J("2026-12-02T10:00"), "ISO بلا منطقة ⇒ توقيت عمّان");
ok(N.parseWhen("2026-12-02T10:00:00+03:00", NOW) === J("2026-12-02T10:00"), "ISO مع +03:00");
ok(N.parseWhen("2026-12-02T07:00:00Z", NOW) === J("2026-12-02T10:00"), "ISO مع Z");
ok(N.parseWhen("2026-12-02", NOW) === J("2026-12-02T09:00"), "تاريخ بس ⇒ 9 الصبح");
ok(N.parseWhen("2026-02-31T10:00", NOW) === null && N.parseWhen("2026-13-01", NOW) === null && N.parseWhen("بلا بلا", NOW) === null, "تواريخ غلط ⇒ null");
ok(N.parseWhen("بكرا الساعة 10", NOW) === J("2026-12-02T10:00"), "«بكرا الساعة 10» ⇒ الأربعاء 10:00");
ok(N.parseWhen("بكرا الساعة ١٠ ونص", NOW) === J("2026-12-02T10:30"), "أرقام عربية + «ونص»");
ok(N.parseWhen("الخميس", NOW) === J("2026-12-03T09:00"), "«الخميس» ⇒ أقرب خميس 9:00");
ok(N.parseWhen("الثلاثاء الساعة 10", NOW) === J("2026-12-08T10:00"), "«الثلاثاء 10» واليوم ثلاثاء والساعة فاتت ⇒ الأسبوع الجاي");
ok(N.parseWhen("بعد ساعتين", NOW) === NOW + 2 * 3600000, "«بعد ساعتين»");
ok(N.parseWhen("بعد 3 أيام", NOW) === NOW + 3 * 86400000, "«بعد 3 أيام»");
ok(N.parseWhen("الساعة 5", NOW) === J("2026-12-01T17:00"), "«الساعة 5» ⇒ 5 العصر اليوم");
ok(N.parseWhen("الساعة 9 الصبح", NOW) === J("2026-12-02T09:00"), "«9 الصبح» وفاتت ⇒ بكرا");
ok(N.parseWhen("بعد بكرا 8 المسا", NOW) === J("2026-12-03T20:00"), "«بعد بكرا 8 المسا»");
ok(N.parseAmount("٣٠٠ دينار") === 300 && N.parseAmount("1.5 الف") === 1500 && N.parseAmount("2.25") === 2.25, "المبالغ بالدينار");
ok(N.normPhone("+962 79 123 4567") === "0791234567" && N.normPhone("٠٧٨١٢٣٤٥٦٧") === "0781234567" && N.normPhone("abc") === null, "أرقام الهواتف");

// ═══ 📒 إنشاء من بارامترات زي اللي بيطلعها النموذج ═══
const c1 = N.createNote({ kind: "appointment", title: "موعد مع أبو أحمد المورد", person: "أبو أحمد", phone: "0791234567", due_at: "2026-12-02T10:00", amount: "250 دينار", priority: "عالية" }, { employee: "khaled", now: NOW });
ok(c1.ok && c1.note.kind === "appointment" && c1.note.amount === 250 && c1.note.priority === "high" && c1.note.created_by === "khaled", "إنشاء موعد بكل الحقول المطبّعة");
ok(c1.note.due_at === J("2026-12-02T10:00") && c1.note.remind_at === J("2026-12-02T09:30"), "الموعد بيتذكّر قبل نص ساعة تلقائياً");
ok(!N.createNote({ kind: "task", title: "" }).ok, "بدون عنوان ⇒ مرفوض");
ok(!N.createNote({ kind: "zzz", title: "x" }).ok, "نوع غلط ⇒ مرفوض");
ok(!N.createNote({ title: "x", due_at: "2026-02-31T10:00" }).ok, "تاريخ غلط ⇒ مرفوض برسالة واضحة");
ok(!N.createNote({ title: "x", phone: "12" }).ok, "رقم غلط ⇒ مرفوض");
ok(N.createNote({ kind: "مهمة", title: "اتصل بالمحاسب" }).note.kind === "task", "النوع بالعربي («مهمة») بينفهم");

// ═══ ⏰ التذكير: رسالة واحدة من ليلى ═══
const rem = N.createNote({ kind: "reminder", title: "ادفع فاتورة الكهربا", due_at: new Date(Date.now() + 3600000).toISOString() });
ok(rem.ok && rem.note.remind_at === rem.note.due_at, "التذكير وقته = موعده");
const layMsgs = () => db.prepare("SELECT * FROM hq_chat WHERE thread='layla' AND sender='layla' AND text LIKE '⏰%'").all();
ok(!N.dispatchReminders(Date.now()).some(x => x.id === rem.note.id), "قبل الوقت ما في تذكير");   // (مواعيد الاختبار الثابتة ممكن تكون فاتت حسب تاريخ اليوم)
const s1 = N.dispatchReminders(Date.now() + 2 * 3600000);
ok(s1.length >= 1 && s1.some(x => x.id === rem.note.id) && layMsgs().some(m => /الكهربا/.test(m.text)), "وقت التذكير ⇒ رسالة من ليلى بالتلفون");
const s2 = N.dispatchReminders(Date.now() + 3 * 3600000);
ok(!s2.some(x => x.id === rem.note.id) && layMsgs().filter(m => /الكهربا/.test(m.text)).length === 1, "التذكير بينبعت مرة وحدة بس");
ok(db.prepare("SELECT seen FROM hq_chat WHERE text LIKE '⏰%الكهربا%'").get().seen === 0, "الرسالة غير مقروءة ⇒ المتصفح بيعمل جرس + توست");
const pulse = await call("GET", "/notes/pulse?since=0");
ok(pulse.ok && pulse.stats && typeof pulse.stats.overdue === "number", "نبض الدفتر للمتصفح");

// ☀️ ملخص الصبح
const today = N.createNote({ kind: "task", title: "زيارة مستودع الزرقاء", due_at: new Date(N.jDayStart() + 15 * 3600000).toISOString() });
const dg = N.morningDigest(N.jDayStart() + 8.5 * 3600000);   // (ممكن النبض فوق يكون بعته إذا الساعة الحقيقية بعد 8)
ok((dg.sent || dg.why === "already") && /برنامجك اليوم/.test(db.prepare("SELECT text FROM hq_chat WHERE sig=?").get("note-digest|" + N.jDay()).text), "ملخص الصبح من ليلى");
ok(!N.morningDigest(N.jDayStart() + 9 * 3600000).sent, "ملخص الصبح مرة وحدة باليوم");
ok(!N.morningDigest(N.jDayStart() + 6 * 3600000 + 86400000).sent, "قبل الساعة 8 ما في ملخص");

// ═══ ✔️ إنجاز + ↩️ تراجع ═══
const done = N.applyNote({ op: "complete", match: "مستودع الزرقاء" });
ok(done.ok && done.note.status === "done" && done.note.done_at, "إنجاز بالمطابقة النصية");
ok(N.undoNoteLog(done.log_id).ok && db.prepare("SELECT status FROM hq_notes WHERE id=?").get(today.note.id).status === "open", "تراجع عن الإنجاز ⇒ رجعت مفتوحة");
ok(N.undoNoteLog(done.log_id).already, "التراجع مرة وحدة بس");
const cr = N.createNote({ title: "فكرة: كرتونة هدايا للعيد", kind: "idea" });
ok(N.undoNoteLog(cr.log_id).ok && !db.prepare("SELECT id FROM hq_notes WHERE id=?").get(cr.note.id), "تراجع عن الإنشاء ⇒ انشالت");
const up = N.applyNote({ op: "update", id: c1.note.id, due_at: "2026-12-03T11:00" });
ok(up.ok && up.note.due_at === J("2026-12-03T11:00") && up.note.remind_at === J("2026-12-03T10:30"), "تعديل الموعد بيحرّك التذكير");
const del = N.applyNote({ op: "delete", id: c1.note.id });
ok(del.ok && !db.prepare("SELECT id FROM hq_notes WHERE id=?").get(c1.note.id), "حذف");
ok(N.undoNoteLog(del.log_id).ok && db.prepare("SELECT title FROM hq_notes WHERE id=?").get(c1.note.id).title === "موعد مع أبو أحمد المورد", "تراجع عن الحذف ⇒ رجعت كاملة");

// ═══ 📋 الفلاتر ═══
N.createNote({ kind: "debt", title: "دين على سامر", amount: 40, due_at: new Date(Date.now() - 86400000 * 2).toISOString() });
N.createNote({ kind: "expense", title: "بنزين", amount: 15 });
ok(N.listNotes({ kind: "debt" }).every(r => r.kind === "debt") && N.listNotes({ kind: "debt" }).length === 1, "فلتر النوع");
ok(N.listNotes({ when: "overdue" }).some(r => /سامر/.test(r.title)), "فلتر المتأخر");
ok(N.listNotes({ when: "today" }).some(r => /الزرقاء/.test(r.title)), "فلتر اليوم");
ok(N.listNotes({ q: "بنزين" }).length === 1, "البحث");
ok(N.listNotes({ status: "done" }).length === 0 && N.listNotes({ status: "all" }).length >= 5, "فلتر الحالة");
ok(N.notesStats().overdue >= 1, "عدّاد المتأخر");
let L = await call("GET", "/notes?when=overdue");
ok(L.ok && L.rows.length >= 1 && L.stats.overdue >= 1, "GET /notes بفلتر");
const st = await call("POST", `/notes/${today.note.id}/status`, { status: "done" });
ok(st.ok && st.log_id, "إنجاز من الواجهة");
ok((await call("POST", `/notes/undo/${st.log_id}`)).ok, "تراجع من الواجهة");
ok((await call("PATCH", `/notes/${today.note.id}`, { title: "زيارة مستودع الزرقاء + جرد" })).ok, "تعديل من الواجهة");
ok((await call("POST", "/notes/apply", { op: "create", title: "x", due_at: "زفت" })).status === 400, "مدخل غلط من الواجهة ⇒ 400");

// ═══ 🌐 أي موظف: note + stock_purchase + admin_api ═══
for (const e of hq.EMPLOYEES) if (!["note", "stock_purchase", "admin_api"].every(a => e.actions.includes(a))) ok(false, `${e.name} ناقصه صلاحيات شاملة`);
ok(true, `كل الموظفين (${hq.EMPLOYEES.length}) عندهم note/stock_purchase/admin_api`);
aiReply = 'تمام، سجّلتها.\nACTION: {"action":"note","params":{"op":"create","kind":"reminder","title":"اتصل بالبنك","due_at":"2026-12-25T10:00"}}';
let a = await hq.employeeAnswer("khaled", "ذكرني بكرا الساعة 10 اتصل بالبنك");
ok(a.executed && a.executed.name === "note" && a.executed.log_id && !a.action, "خالد (برّا اختصاصه) سجّل بالدفتر مباشرة");
ok(db.prepare("SELECT created_by FROM hq_notes WHERE id=?").get(a.executed.note_id).created_by === "khaled", "مسجّل باسم خالد");
const pr = JSON.stringify((aiCalls.filter(c => /chat\/completions/.test(c.url)).pop() || {}).body || {});
ok(/دفتر المدير/.test(pr) && /بتوقيت عمّان/.test(pr) && /ممنوع ترفض/.test(pr), "برومبت خالد فيه الدفتر والوقت والإدارة الكاملة");
ok(!/مسارات التعديل المتاحة/.test(pr), "سؤال مش تعديل ⇒ بلا كتالوج المسارات (توفير)");
aiReply = "تمام.";
await hq.employeeAnswer("omar", "عدّل سعر الشخل");
const pr2 = JSON.stringify((aiCalls.filter(c => /chat\/completions/.test(c.url)).pop() || {}).body || {});
ok(/مسارات التعديل المتاحة/.test(pr2), "طلب تعديل ⇒ الكتالوج بينضاف");
await hq.employeeAnswer("layla", "صباح الخير");
ok(/مسارات التعديل المتاحة/.test(JSON.stringify((aiCalls.filter(c => /chat\/completions/.test(c.url)).pop() || {}).body || {})), "ليلى دايماً معها الكتالوج");

aiReply = 'ماشي.\nACTION: {"action":"stock_purchase","params":{"item":"لبنة","qty":10,"unit_cost":2,"supplier":"مزرعة"}}';
a = await hq.employeeAnswer("omar", "اشتريت 10 لبنة ب2 من مزرعة");
ok(a.executed && a.executed.order_id && !a.action, "عمر سجّل شراء مباشرة (مع تراجع)");
ok(hq.validateAction(hq.EMPLOYEES.find(e => e.id === "omar"), { action: "admin_api", params: { method: "POST", path: "/admin/api/coupons", body: { code: "Z", value: 5 }, why: "x" } }).ok, "عمر: admin_api ببطاقة");
const khaled = hq.EMPLOYEES.find(e => e.id === "khaled");
for (const [m, p] of [["POST", "/admin/api/team"], ["POST", "/admin/api/ai/save"], ["POST", "/admin/f-api/system/backup"], ["POST", "/admin/f-api/hq/notes"], ["POST", "/admin/api/users/1/password"]])
  ok(!hq.validateAction(khaled, { action: "admin_api", params: { method: m, path: p, body: {}, why: "x" } }).ok, `الحظر مطبّق على خالد: ${p}`);
aiReply = 'بعدّلها.\nACTION: {"action":"admin_api","params":{"method":"POST","path":"/admin/api/coupons","body":{"code":"K1","type":"percent","value":5},"why":"طلب المدير"}}';
a = await hq.employeeAnswer("khaled", "اعمل كوبون K1 خصم 5%");
ok(a.action && a.action.name === "admin_api" && !a.executed, "admin_api من خالد ⇒ بطاقة تأكيد (مش تنفيذ مباشر)");

// 🎤 الصوت المباشر: save_note لأي موظف
const ses = await call("POST", "/realtime/session", { employee: "omar" });
const sess = (aiCalls.filter(c => /client_secrets/.test(c.url)).pop() || {}).body?.session || {};
ok(ses.ok && sess.tools.some(t => t.name === "save_note") && sess.tools.some(t => t.name === "record_purchase") && /save_note/.test(sess.instructions), "جلسة عمر الصوتية فيها save_note و record_purchase");
let vn = await call("POST", "/voice-note", { employee: "omar", args: JSON.stringify({ op: "create", kind: "contact", title: "رقم أبو سليم", phone: "0799999999" }) });
ok(vn.ok && vn.log_id && vn.note_id && /أبو سليم/.test(vn.summary), "save_note بالصوت انسجّل فوراً");
ok((await call("POST", `/notes/undo/${vn.log_id}`)).ok && !db.prepare("SELECT id FROM hq_notes WHERE id=?").get(vn.note_id), "تراجع عن ملاحظة الصوت");
ok((await call("POST", "/voice-note", { employee: "nobody", args: "{}" })).status === 404, "موظف مش موجود ⇒ 404");
ok((await call("POST", "/voice-note", { employee: "omar", args: "{bad" })).status === 400, "JSON خربان ⇒ 400");
// خانة «اكتب أي إشي…» (ليلى)
aiReply = 'سجّلتها.\nACTION: {"action":"note","params":{"op":"create","kind":"task","title":"جيب كراتين"}}';
const q = await call("POST", "/notes/quick", { text: "جيب كراتين" });
ok(q.ok && q.executed && q.executed.name === "note" && q.executed.log_id, "الإدخال السريع بيروح لليلى وبينسجّل");
// فارس: كلام تسجيل ما بيتحوّل لتصدير
aiReply = 'تمام.\nACTION: {"action":"note","params":{"op":"create","title":"سجل: اجتماع مع المحاسب"}}';
a = await hq.employeeAnswer("fares", "سجّل عندك اجتماع مع المحاسب");
ok(a.executed && a.executed.name === "note", "فارس كمان بيسجّل بالدفتر");
ok(R.blockedReason("/admin/f-api/hq/notes"), "مسارات المقر نفسها محظورة على admin_api");

srv.close(); wipe();
console.log(`\n${fail ? "🔴" : "🟢"} نجح ${pass} / فشل ${fail}`);
process.exit(fail ? 1 : 0);
