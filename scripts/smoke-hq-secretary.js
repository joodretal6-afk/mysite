// 🧪 السكرتيرة ليلى: خريطة API الإدارة + admin_api + الحظر + القراءة الداخلية
process.env.DB_PATH = "./data/smoke-hq-sec.db";
if (/platform\.db/.test(process.env.DB_PATH)) { console.error("🔴 رفض: قاعدة الإنتاج"); process.exit(1); }
import fs from "node:fs";
const wipe = () => ["", "-wal", "-shm"].forEach(x => { try { fs.rmSync(process.env.DB_PATH + x); } catch {} });
wipe();
let fail = 0, pass = 0;
const ok = (c, m) => { if (c) { pass++; console.log("✅ " + m); } else { fail++; console.log("❌ " + m); } };

// ذكاء/شبكة غير مربوطين
const fetchCalls = [];
globalThis.fetch = async (url, init) => { fetchCalls.push({ url: String(url), init }); return { ok: false, status: 500, text: async () => "", json: async () => ({}) }; };

const { db, saveOrder } = await import("../src/db/database.js");
const { adminRouter } = await import("../src/admin/routes.js");
const R = await import("../src/features/hq-routes.js");
const hq = await import("../src/features/hq.js");
const { requireAuth } = await import("../src/admin/auth.js");

// ═══ الكتالوج ═══
const cat = R.getCatalog();
ok(cat.length > 50, `الكتالوج مش فاضي (${cat.length} مسار)`);
const has = (m, p) => cat.some(r => r.method === m && r.path === p);
ok(has("POST", "/admin/api/orders/:id/status"), "فيه POST /admin/api/orders/:id/status");
ok(has("POST", "/admin/api/coupons"), "فيه POST /admin/api/coupons");
ok(has("POST", "/admin/f-api/team/tasks"), "فيه مسار وحدة ميزات: POST /admin/f-api/team/tasks");
ok(has("GET", "/admin/f-api/hq/routes"), "فيه GET /admin/f-api/hq/routes (للفحص)");
ok(cat.every(r => r.desc && r.desc.length > 1), "كل مسار إله وصف");
ok(!!R.matchRoute("POST", "/admin/api/orders/12/status"), "مطابقة :params شغّالة");
const txt = R.writableCatalogText();
ok(txt.length > 100 && txt.length < 5200 && !/\/login|team\/:username|ai\/save|backup/.test(txt), "كتالوج البرومبت مضغوط وبلا مسارات محظورة");

// ═══ admin_api ═══
const layla = hq.EMPLOYEES.find(e => e.id === "layla");
const omar = hq.EMPLOYEES.find(e => e.id === "omar");
const now = Date.now();
saveOrder({ page_id: "p1", page_name: "أجبان", sender_id: "s1", session_key: "p1_s1", order_string: "شخل (2)", total: 30,
  area: "عمان", phone: "0791234567", status: "جديد", messenger_url: "", created_at: now });
const oid = db.prepare("SELECT id FROM orders LIMIT 1").get().id;
const A = (params, emp = layla) => hq.validateAction(emp, { action: "admin_api", params });

let v = A({ method: "POST", path: `/admin/api/orders/${oid}/status`, body: { status: "تم الشحن" }, why: "طلب المدير" });
ok(v.ok && v.action.method === "POST" && v.action.path === `/admin/api/orders/${oid}/status` && v.action.body.status === "تم الشحن", "admin_api: تغيير حالة طلب مقبول");
ok(v.ok && /«جديد» ← «تم الشحن»/.test(v.action.summary) && /شخل/.test(v.action.summary), "الملخص بيشرح التغيير بالعربي: " + (v.action && v.action.summary));
v = A({ method: "POST", path: "/admin/api/coupons", body: { code: "EID10", type: "percent", value: 10 }, why: "عرض العيد" });
ok(v.ok && /إنشاء كوبون «EID10»: خصم 10%/.test(v.action.summary), "admin_api: إنشاء كوبون مقبول بملخص واضح");

for (const [m, p, label] of [
  ["POST", "/admin/api/team", "إضافة مستخدم"], ["POST", "/admin/api/team/ahmad/role", "صلاحيات مستخدم"],
  ["DELETE", "/admin/api/team/ahmad", "حذف مستخدم"], ["POST", "/admin/api/page-tokens", "توكنات الصفحات"],
  ["POST", "/admin/api/ai/save", "مفتاح الذكاء"], ["POST", "/admin/login", "الدخول"], ["POST", "/admin/api/login", "الدخول (api)"],
  ["POST", "/admin/f-api/system/backup", "نسخ احتياطي"], ["POST", "/admin/f-api/system/import", "استيراد"],
  ["POST", "/admin/f-api/hq/realtime/session", "realtime"], ["POST", "/admin/f-api/whatsapp/accounts", "حسابات واتساب"],
  ["POST", "/admin/api/users/1/password", "كلمة سر"]]) {
  const r = A({ method: m, path: p, body: {}, why: "x" });
  ok(!r.ok, `محظور: ${label} (${r.error})`);
}
ok(!A({ method: "POST", path: "/admin/api/nothing/here", why: "x" }).ok, "مسار غير معروف مرفوض");
ok(!A({ method: "POST", path: "/etc/passwd", why: "x" }).ok, "مسار خارج /admin/api مرفوض");
ok(!A({ method: "POST", path: "/admin/api/../login", why: "x" }).ok, "مسار فيه .. مرفوض");
ok(!A({ method: "POST", path: "/admin/api/coupons", why: "" }).ok, "بدون سبب مرفوض");
ok(A({ method: "POST", path: "/admin/api/coupons", body: { code: "X", value: 5 }, why: "x" }, omar).ok, "عمر (وكل موظف) صار عنده admin_api ببطاقة تأكيد");
ok(!A({ method: "POST", path: "/admin/api/team", body: {}, why: "x" }, omar).ok, "والحظر نفسه مطبّق على عمر");
ok(!hq.validateAction({ ...omar, actions: [] }, { action: "admin_api", params: { method: "POST", path: "/admin/api/coupons", why: "x" } }).ok, "موظف بلا الصلاحية ⇒ مرفوض");

// ═══ القراءة الداخلية ═══
const mk = (headers, addr, method = "GET") => ({ headers, method, socket: { remoteAddress: addr }, cookies: {}, path: "/api/x", originalUrl: "/admin/api/x" });
const run = (req) => { let passed = false, code = null; const res = { status(c) { code = c; return this; }, json() { return this; }, redirect() { code = 302; } }; requireAuth(req, res, () => { passed = true; }); return { passed, code }; };
ok(run(mk({}, "127.0.0.1")).code === 401, "بدون سرّ من 127.0.0.1 ⇒ 401");
ok(run(mk({ [R.INTERNAL_HEADER]: "a".repeat(64) }, "127.0.0.1")).code === 401, "سرّ غلط ⇒ 401");
// منلقط السرّ الحقيقي من الطلب اللي بيبعته المساعد (fetch مستبدل)
fetchCalls.length = 0;
const g = await R.internalGet("/admin/api/coupons");
const sent = fetchCalls[0];
ok(sent && /^http:\/\/127\.0\.0\.1:\d+\/admin\/api\/coupons$/.test(sent.url), "المساعد بيقرأ عبر 127.0.0.1 فقط");
const secret = sent && sent.init.headers[R.INTERNAL_HEADER];
ok(run(mk({ [R.INTERNAL_HEADER]: secret }, "127.0.0.1")).passed, "السرّ الصحيح من 127.0.0.1 ⇒ مقبول");
ok(run(mk({ [R.INTERNAL_HEADER]: secret }, "10.0.0.5")).code === 401, "السرّ الصحيح من جهاز خارجي ⇒ 401");
ok(run(mk({ [R.INTERNAL_HEADER]: secret }, "127.0.0.1", "POST")).code === 401, "السرّ الصحيح بس POST ⇒ 401 (قراءة فقط)");
ok(!(await R.internalGet("/admin/api/page-tokens")).ok, "المساعد بيرفض قراءة مسار محظور");
ok(!(await R.internalGet("/admin/api/zzz")).ok, "المساعد بيرفض مسار غير معروف");
ok(g && !g.ok, "فشل الشبكة بيرجع ok:false بدون انهيار");

ok(!!adminRouter, "adminRouter محمّل");

wipe();
console.log(`\n${pass} نجح، ${fail} فشل`);
process.exit(fail ? 1 : 0);
