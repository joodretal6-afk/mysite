// 🧪 الأدوار: الموظف (staff) ممنوع من العمليات المالية/الهدّامة (403)، والمالك بيمر
process.env.DB_PATH = "./data/smoke-roles.db";
if (/platform\.db/.test(process.env.DB_PATH)) { console.error("🔴 رفض: قاعدة الإنتاج"); process.exit(1); }
process.env.ADMIN_USER = "boss";
import fs from "node:fs";
const wipe = () => ["", "-wal", "-shm"].forEach(x => { try { fs.rmSync(process.env.DB_PATH + x); } catch {} });
wipe();
let fail = 0, pass = 0;
const ok = (c, m) => { if (c) { pass++; console.log("✅ " + m); } else { fail++; console.log("❌ " + m); } };

const { db, addUser, createUser } = await import("../src/db/database.js");
const { adminRouter } = await import("../src/admin/routes.js");
const { issueToken, COOKIE_NAME, isOwnerOnlyFeatureOp } = await import("../src/admin/auth.js");
const express = (await import("express")).default;
const cookieParser = (await import("cookie-parser")).default;

createUser("boss", "x");                 // مالك من ADMIN_USER (الدور الافتراضي admin)
addUser("emp", "x", "staff");            // موظف عادي
addUser("mgr", "x", "admin");            // مدير بعمود الدور

const app = express();
app.use(express.json()); app.use(cookieParser());
app.use("/admin", adminRouter);
const srv = app.listen(0); const port = srv.address().port;
const call = async (user, m, p, body) => {
  const r = await fetch(`http://127.0.0.1:${port}${p}`, { method: m,
    headers: { "Content-Type": "application/json", accept: "application/json", cookie: `${COOKIE_NAME}=${issueToken(user)}` },
    body: body ? JSON.stringify(body) : undefined });
  let j = {}; try { j = await r.json(); } catch {}
  return { status: r.status, j };
};

const acc = await call("emp", "POST", "/admin/f-api/cash/accounts", { name: "صندوق", kind: "صندوق نقدي", opening: 10 });
ok(acc.status === 200 && acc.j.id, "الموظف لسا بيقدر يضيف خزنة (الإضافة مش محظورة)");

let r = await call("emp", "DELETE", `/admin/f-api/cash/accounts/${acc.j.id}`);
ok(r.status === 403 && /[؀-ۿ]/.test(r.j.error || ""), "الموظف: حذف خزنة ⇒ 403 برسالة عربية");
ok(!!db.prepare("SELECT id FROM cash_accounts WHERE id=?").get(acc.j.id), "الخزنة ما انحذفت");
r = await call("emp", "DELETE", "/admin/f-api/procure/payments/1");
ok(r.status === 403, "الموظف: حذف دفعة مورد ⇒ 403");
r = await call("emp", "DELETE", "/admin/f-api/finance/expenses/1");
ok(r.status === 403, "الموظف: حذف مصروف ⇒ 403");
r = await call("emp", "POST", "/admin/api/team/mgr/role", { role: "staff" });
ok(r.status === 403, "الموظف: تغيير دور مستخدم ثاني ⇒ 403");
r = await call("emp", "DELETE", "/admin/api/team/boss");
ok(r.status === 403, "الموظف: حذف مستخدم ⇒ 403");
r = await call("emp", "DELETE", "/admin/api/orders/999");
ok(r.status === 403, "الموظف: حذف أوردر نهائياً ⇒ 403");

r = await call("boss", "DELETE", `/admin/f-api/cash/accounts/${acc.j.id}`);
ok(r.status === 200, "المالك (ADMIN_USER): حذف خزنة بيمر");
r = await call("mgr", "DELETE", "/admin/api/orders/999");
ok(r.status === 200, "المدير (role=admin): حذف أوردر بيمر");
db.prepare("UPDATE users SET role='staff' WHERE username='boss'").run();
r = await call("boss", "DELETE", "/admin/api/orders/998");
ok(r.status === 200, "ADMIN_USER بيضل مالك حتى لو دوره staff");

ok(!isOwnerOnlyFeatureOp("team", "DELETE", "/tasks/1"), "حذف مهمة فريق عادية مش محصور بالمالك");
ok(!isOwnerOnlyFeatureOp("cash", "GET", "/accounts"), "القراءة مش محصورة");

srv.close();
console.log(`\n${pass} ✅ / ${fail} ❌`);
wipe();
process.exit(fail ? 1 : 0);
