// 🚚 LogesTechs WooCommerce connector
process.env.LOGESTECHS_KEYS = "618622274665182:psk_woocommerce_a, ريفان:KEY_R";
process.env.LOGESTECHS_WEBHOOK_PASSWORD = "pw123";
process.env.COURIER_SYNC_DISABLE = "1";
process.env.PUBLIC_BASE_URL = "https://ajban-bot.onrender.com";
const L = await import("../src/features/logestechs.js");
const C = await import("../src/features/courier.js");
const { db } = await import("../src/db/database.js");
let fail = 0; const ok = (c, m) => { console.log((c ? "✅ " : "❌ ") + m); if (!c) fail++; };

ok(L.isLinked("ريفان") && L.keyFor("618622274665182") === "psk_woocommerce_a", "قراءة المفاتيح");
ok(L.webhookUrl() === "https://ajban-bot.onrender.com/logestechs/webhook?key=pw123", "رابط Webhook فيه السرّ");
ok(L.courierStatus("DELIVERED") === "delivered" && L.courierStatus("Out For Delivery") === "in_transit", "خريطة الحالات");

// company + ship/request على العناوين الصح
let calls = []; L._setFetch(async (u, o) => { calls.push({ u, m: o.method, b: o.b = o.body }); 
  if (u.includes("/company")) return { ok: true, status: 200, json: async () => ({ data: { company: { companyId: 496, name: "ريفان" } } }) };
  return { ok: true, status: 200, json: async () => ({ barcode: "RB1" }) }; });
const ci = await L.companyInfo("ريفان"); ok(ci.companyId === "496", "company: بيجيب companyId");
db.prepare("INSERT INTO orders (page_id,page_name,sender_id,order_string,total,status,phone,created_at) VALUES (?,?,?,?,?,?,?,?)")
  .run("618622274665182", "ريفان", "s1", "شخل (1)", 17, "جديد", "0791112233", Date.now());
await L.createShipment("618622274665182", { receiverName: "ز", receiverPhone: "0791112233", city: "عمان", cod: 17, page_id: "618622274665182", page_name: "ريفان" });
const shipCall = calls.find(c => c.u.includes("ship/request"));
const sent = JSON.parse(shipCall.b);
ok(/secure\/ecommerce\/woocommerce\/ship\/request/.test(shipCall.u) && shipCall.m === "POST", "ship/request على المسار الصح");
ok(sent.pkg.cod === 17 && sent.pkg.webhookUrl.includes("key=pw123") && sent.destinationAddress.village === "عمان", "جسم الشحنة فيه cod + webhookUrl + مدينة");
ok(db.prepare("SELECT 1 FROM courier_parcels WHERE ref='RB1'").get(), "الشحنة الجديدة ظهرت بالجرد");

// webhook: verify by query key + pkgBarcode
ok(L.verifyWebhook({ query: { key: "pw123" } }) && !L.verifyWebhook({ query: { key: "x" }, headers: {} }), "تحقق السرّ من الرابط");
const r = await L.handleWebhook({ pkgBarcode: "RB1", newStatus: "DELIVERED", receiverPhone: "0791112233" });
const p = db.prepare("SELECT * FROM courier_parcels WHERE ref='RB1'").get();
ok(r.ok && p.status === "delivered", "webhook: حدّث حالة الطرد لـ delivered");
const o = db.prepare("SELECT status FROM orders WHERE id=?").get(p.order_id);
ok(o.status === "تم التسليم", "webhook: حدّث حالة الطلب");

console.log(fail ? "🔴 فشل " + fail : "🟢 تمام"); process.exit(fail ? 1 : 0);
