// ═══════════════════════════════════════════════════════════
// 🧪 اختبار ربط شركة التوصيل — بسيرفر شركة وهمي
// يغطي: تشفير كلمة السر، عدم إرجاعها للمتصفح، المطابقة بالهاتف،
// الحالة للأمام فقط، خصم المخزون مرة وحدة، إرجاع المرتجع، وتسجيل الأخطاء.
// ═══════════════════════════════════════════════════════════
if (!process.env.DB_PATH || /platform\.db/.test(process.env.DB_PATH))
  process.env.DB_PATH = "./data/smoke-courier.db";
if (/platform\.db/.test(process.env.DB_PATH)) { console.error("🔴 رفض: قاعدة الإنتاج"); process.exit(1); }
process.env.COURIER_SYNC_DISABLE = "1";
import fs from "node:fs";
import http from "node:http";
fs.mkdirSync("./data", { recursive: true });
const wipe = () => ["", "-wal", "-shm"].forEach(x => { try { fs.rmSync(process.env.DB_PATH + x); } catch {} });
wipe();

let fail = 0, pass = 0;
const ok = (c, m) => { if (c) { pass++; console.log("✅ " + m); } else { console.log("❌ " + m); fail++; } };

const PASSWORD = "S3cret-Pass!";
let PARCELS = [];
const srv = http.createServer((req, res) => {
  let body = "";
  req.on("data", d => body += d);
  req.on("end", () => {
    const send = (code, obj) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj)); };
    if (req.method === "POST" && req.url === "/api/login") {
      let j = {}; try { j = JSON.parse(body); } catch {}
      if (j.username === "aka111" && j.password === PASSWORD) return send(200, { data: { token: "tok-123" } });
      return send(401, { error: "bad creds" });
    }
    if (req.url.startsWith("/api/parcels")) {
      if (req.headers.authorization !== "Bearer tok-123") return send(401, { error: "no auth" });
      return send(200, { data: { items: PARCELS } });
    }
    send(404, {});
  });
});
await new Promise(r => srv.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${srv.address().port}`;

const { db } = await import("../src/db/database.js");
const stock = await import("../src/features/stock.js");
const C = await import("../src/features/courier.js");

// التطبيع
ok(C.normPhone("+962 79 123 4567") === "0791234567", "تطبيع +962");
ok(C.normPhone("00962791234567") === "0791234567", "تطبيع 00962");
ok(C.normPhone("٠٧٩١٢٣٤٥٦٧") === "0791234567", "تطبيع الأرقام العربية");

// بيانات
const now = Date.now();
const ins = db.prepare("INSERT INTO orders (page_id,page_name,phone,total,status,order_string,created_at) VALUES (?,?,?,?,?,?,?)");
const o1 = Number(ins.run("p1", "أجبان عكا", "0791234567", 12, "جديد", "جبنة", now - 3 * 86400000).lastInsertRowid);
const o1old = Number(ins.run("p1", "أجبان عكا", "0791234567", 30, "تم التسليم", "قديم", now - 90 * 86400000).lastInsertRowid);
const o2 = Number(ins.run("p1", "أجبان عكا", "0781112222", 20, "تم التواصل", "عكاوي (2) + لبنة (٣) + حلوم (1)", now - 2 * 86400000).lastInsertRowid);
const o3 = Number(ins.run("p1", "أجبان عكا", "0775556666", 15, "تم التسليم", "حلوم", now - 86400000).lastInsertRowid);
db.prepare(`INSERT INTO stock_items (name,unit,barcode,cost,price,reorder_point,shelf_life,active,created_at) VALUES ('جبنة عكاوي','كيلو','',3,6,0,0,1,?)`).run(now);
const item = Number(db.prepare("SELECT id FROM stock_items WHERE name='جبنة عكاوي'").get().id);
stock.addMove({ item_id: item, qty: 100, kind: "استلام" });
db.prepare(`INSERT INTO stock_items (name,unit,barcode,cost,price,reorder_point,shelf_life,active,created_at) VALUES ('لبنة بلدية','علبة','',1,2,0,0,1,?)`).run(now);
const labneh = Number(db.prepare("SELECT id FROM stock_items WHERE name='لبنة بلدية'").get().id);
stock.addMove({ item_id: labneh, qty: 50, kind: "استلام" });
const qtyL = () => db.prepare("SELECT SUM(qty) s FROM stock_moves WHERE item_id=?").get(labneh).s;
// تحليل نص الطلب
const parsed = C.parseOrderItems("شخل (2) + سوبر (1)");
ok(parsed.length === 2 && parsed[0].label === "شخل" && parsed[0].qty === 2 && parsed[1].qty === 1, "تحليل «شخل (2) + سوبر (1)»");
ok(C.matchStockItem("عكاوي", [{ id: 1, name: "جبنة عكاوي" }, { id: 2, name: "جبنة نابلسية" }])?.id === 1, "مطابقة اسم المنتج بصنف المخزون");
ok(C.matchStockItem("جبنة", [{ id: 1, name: "جبنة عكاوي" }, { id: 2, name: "جبنة نابلسية" }]) === null, "اسم غامض ⇒ بلا مطابقة (ما بنخمّن)");
const qtyOf = () => db.prepare("SELECT SUM(qty) s FROM stock_moves WHERE item_id=?").get(item).s;

// الحساب + التشفير
const id = C.saveAccount({ page_id: "p1", page_name: "أجبان عكا", base_url: base, username: "aka111", password: PASSWORD,
  stock_item_id: item, pieces_per_parcel: 2, config: { login_path: "/api/login", token_field: "data.token", list_path: "/api/parcels?since={since}", items_path: "data.items",
    fields: { ref: "code", phone: "receiver.phone", cod_amount: "cod", status_raw: "state", updated_at: "updated" } } });
const raw = db.prepare("SELECT password_enc FROM courier_accounts WHERE id=?").get(id).password_enc;
ok(raw && !raw.includes(PASSWORD) && raw.startsWith("v1:"), "كلمة السر مخزّنة مشفّرة مش نص صريح");
const dump = fs.readFileSync(process.env.DB_PATH).toString("latin1") + (fs.existsSync(process.env.DB_PATH + "-wal") ? fs.readFileSync(process.env.DB_PATH + "-wal").toString("latin1") : "");
ok(!dump.includes(PASSWORD), "كلمة السر مش موجودة نصاً بملف القاعدة");
ok(C.decrypt(raw) === PASSWORD, "فك التشفير بيرجع الأصل");
// تعديل بدون كلمة سر → بتضل القديمة
C.saveAccount({ id, page_id: "p1", page_name: "أجبان عكا", base_url: base, username: "aka111", password: "",
  stock_item_id: item, pieces_per_parcel: 2, config: JSON.parse(db.prepare("SELECT config FROM courier_accounts WHERE id=?").get(id).config) });
ok(C.decrypt(db.prepare("SELECT password_enc FROM courier_accounts WHERE id=?").get(id).password_enc) === PASSWORD, "تعديل بدون كلمة سر بيحافظ عليها");

// مسار API: ما بيرجع كلمة السر
const express = (await import("express")).default;
const app = express(); app.use("/c", C.router);
const api = await new Promise(r => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
const apiBase = `http://127.0.0.1:${api.address().port}/c`;
const accJson = await (await fetch(apiBase + "/accounts")).text();
ok(!accJson.includes(PASSWORD) && !accJson.includes(raw) && accJson.includes("••• محفوظة"), "API الحسابات ما بيرجع كلمة السر");
const test = await (await fetch(apiBase + "/test/" + id, { method: "POST" })).json();
ok(test.ok && test.login && test.list, "اختبار الاتصال نجح");

// مزامنة 1
const P = (code, phone, cod, state) => ({ code, receiver: { phone }, cod, state, updated: new Date().toISOString() });
PARCELS = [P("DZ-1", "+962791234567", 12, "قيد التوصيل"), P("DZ-2", "00962781112222", 20, "تم التوصيل"), P("DZ-3", "0775556666", 15, "قيد المراجعة")];
const before = qtyOf();
let r = await C.syncAccount(id);
ok(r.ok && r.fetched === 3 && r.new_parcels === 3, "مزامنة: 3 طرود جديدة");
ok(r.matched === 3, "الطرود انربطت بالطلبات");
ok(db.prepare("SELECT order_id FROM courier_parcels WHERE ref='DZ-1'").get().order_id === o1, "المطابقة اختارت الطلب الأقرب بالتاريخ/المبلغ مش القديم");
ok(db.prepare("SELECT status FROM orders WHERE id=?").get(o1).status === "تم الشحن", "قيد التوصيل → تم الشحن");
ok(db.prepare("SELECT status FROM orders WHERE id=?").get(o2).status === "تم التسليم", "تم التوصيل → تم التسليم");
ok(db.prepare("SELECT status FROM orders WHERE id=?").get(o3).status === "تم التسليم", "الحالة ما رجعت لورا (تم التسليم ضل)");
ok(r.deducted === 1 && qtyOf() === before - 2, "خصم عكاوي حسب الطلب (2) مش صنف ثابت");
ok(qtyL() === 47, "خصم لبنة (3) من نفس الطلب");
const unm = db.prepare("SELECT * FROM courier_stock_unmatched WHERE ref='DZ-2'").all();
ok(unm.length === 1 && unm[0].label === "حلوم" && unm[0].qty === 1, "حلوم بلا صنف مخزون ⇒ مسجّل غير مطابق وما انخصم بداله إشي");
const unmApi = await (await fetch(apiBase + "/unmatched")).json();
ok(unmApi.ok && unmApi.rows.some(x => x.label === "حلوم"), "GET /unmatched بيعرض غير المطابق");
ok(db.prepare("SELECT COUNT(*) c FROM courier_parcels WHERE order_id=?").get(o1old).c === 0, "الطلب القديم بنفس الرقم ما انربط");

// مزامنة 2: نفس البيانات → بلا خصم مكرر
r = await C.syncAccount(id);
ok(r.ok && r.deducted === 0 && qtyOf() === before - 2 && qtyL() === 47, "مزامنة مكررة ما خصمت مرتين");
// استدعاء مزامنة عبر المسار
const viaRoute = await (await fetch(apiBase + "/sync/" + id, { method: "POST" })).json();
ok(viaRoute.ok && viaRoute.deducted === 0, "POST /sync/:id شغّال وما خصم مرتين");

// للأمام فقط على مستوى الطرد
PARCELS = [P("DZ-1", "0791234567", 12, "قيد المراجعة"), P("DZ-2", "0781112222", 20, "طرود مرجعة"), P("DZ-3", "0775556666", 15, "مؤجل")];
r = await C.syncAccount(id);
ok(db.prepare("SELECT status FROM courier_parcels WHERE ref='DZ-1'").get().status === "in_transit", "حالة الطرد ما رجعت من قيد التوصيل لقيد المراجعة");
ok(db.prepare("SELECT status FROM orders WHERE id=?").get(o1).status === "تم الشحن", "حالة الطلب ما رجعت لورا");
ok(r.restocked === 1 && qtyOf() === before && qtyL() === 50, "الطرد المرجع رجّع كل أصناف الطلب");
r = await C.syncAccount(id);
ok(r.restocked === 0 && qtyOf() === before && qtyL() === 50, "الإرجاع ما تكرر");
ok(db.prepare("SELECT COUNT(*) c FROM courier_stock_applied").get().c === 2, "سجل الطرود المطبّقة: خصم + إرجاع");

// حالة غير معروفة بتنسجّل
PARCELS = [P("DZ-9", "0790000000", 5, "حالة غريبة")];
r = await C.syncAccount(id);
ok(r.ok && /حالة غريبة/.test(r.error), "حالة غير معروفة بتنذكر بالسجل");

// بيانات دخول خاطئة
C.saveAccount({ id, page_id: "p1", base_url: base, username: "aka111", password: "wrong", stock_item_id: item,
  config: JSON.parse(db.prepare("SELECT config FROM courier_accounts WHERE id=?").get(id).config) });
r = await C.syncAccount(id);
const log = db.prepare("SELECT * FROM courier_sync_log ORDER BY id DESC LIMIT 1").get();
ok(!r.ok && log.ok === 0 && /مرفوضة/.test(log.error), "بيانات خاطئة → خطأ مسجّل بالسجل");
ok(!JSON.stringify(log).includes("wrong") && !JSON.stringify(log).includes(PASSWORD), "السجل ما فيه كلمة السر");
const acc = db.prepare("SELECT last_status,last_error FROM courier_accounts WHERE id=?").get(id);
ok(acc.last_status === "فشلت" && acc.last_error, "آخر حالة للحساب = فشلت");
ok(db.prepare("SELECT COUNT(*) c FROM courier_sync_log").get().c >= 7, "كل مزامنة انسجلت");

// الوحدة ما كسرت delivery
const dlv = await import("../src/features/delivery.js");
ok(dlv.slug === "delivery" && C.slug === "courier", "وحدة delivery سليمة والوحدة الجديدة منفصلة");

api.close(); srv.close();
console.log(`\n${pass} نجح، ${fail} فشل`);
wipe();
process.exit(fail ? 1 : 0);
