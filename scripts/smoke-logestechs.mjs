// 🚚 LogesTechs connector
process.env.LOGESTECHS_KEYS = "618622274665182:psk_woocommerce_a, ريفان:KEY_R";
process.env.LOGESTECHS_WEBHOOK_PASSWORD = "pw123";
process.env.COURIER_SYNC_DISABLE = "1";
const L = await import("../src/features/logestechs.js");
const C = await import("../src/features/courier.js");
const { db } = await import("../src/db/database.js");
let fail = 0; const ok = (c, m) => { console.log((c ? "✅ " : "❌ ") + m); if (!c) fail++; };

ok(L.isLinked("ريفان") && L.keyFor("618622274665182") === "psk_woocommerce_a", "قراءة المفاتيح لكل حساب");
ok(L.arStatus("DELIVERED") === "تم التسليم" && L.courierStatus("Out For Delivery") === "in_transit", "خرائط الحالات");
ok(L.courierStatus("WEIRD") === null, "حالة غير معروفة ⇒ null");

// استدعاء API
let seen = null; L._setFetch(async (u, o) => { seen = { u, h: o.headers, m: o.method, b: o.body }; return { ok: true, status: 200, json: async () => ({ barcode: "BC100" }) }; });
await L.status("ريفان", { barcode: "BC1" });
ok(seen.h["X-API-Key"] === "KEY_R" && /packages\/status\?barcode=BC1/.test(seen.u), "status: مفتاح الحساب + باركود");

// طلب حقيقي بجدول الطلبات لنختبر المطابقة
db.prepare("INSERT INTO orders (page_id,page_name,sender_id,order_string,total,status,phone,created_at) VALUES (?,?,?,?,?,?,?,?)")
  .run("618622274665182", "ريفان", "s1", "شخل (1)", 17, "جديد", "0791112233", Date.now());

// webhook: تحديث حالة ⇒ ينضاف للجرد ويربط الطلب
const r = await L.handleWebhook({ barcode: "BCX1", status: "DELIVERED", receiverPhone: "0791112233", cod: 17, time: new Date().toISOString() });
const parcel = db.prepare("SELECT * FROM courier_parcels WHERE ref='BCX1'").get();
ok(r.ok && parcel && parcel.status === "delivered", "webhook: الطرد انضاف للجرد بحالة delivered");
ok(parcel.order_id != null, "webhook: الطرد انربط بالطلب بالرقم");
const o = db.prepare("SELECT status FROM orders WHERE id=?").get(parcel.order_id);
ok(o.status === "تم التسليم", "webhook: حالة الطلب انحدّثت لتم التسليم");

// التحقق من كلمة السر
ok(L.verifyWebhook({ "x-api-key": "pw123" }) && !L.verifyWebhook({ "x-api-key": "x" }), "تحقق كلمة سر الـ webhook");

// createShipment ⇒ يضيف للجرد فوراً
L._setFetch(async () => ({ ok: true, status: 200, json: async () => ({ barcode: "NEW9" }) }));
await L.createShipment("ريفان", { receiverName: "ز", receiverPhone: "0799998877", addressLine1: "عمان", city: "Amman", cod: 20, page_id: "618622274665182", page_name: "ريفان" });
ok(db.prepare("SELECT 1 FROM courier_parcels WHERE ref='NEW9'").get(), "createShipment: الطرد الجديد ظهر بالجرد فوراً");

console.log(fail ? "🔴 فشل " + fail : "🟢 تمام"); process.exit(fail ? 1 : 0);
