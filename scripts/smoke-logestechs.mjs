// 🚚 LogesTechs connector
process.env.LOGESTECHS_KEYS = "أجبان عكا:KEY_A, ريفان:KEY_R";
process.env.LOGESTECHS_WEBHOOK_PASSWORD = "pw123";
const L = await import("../src/features/logestechs.js");
let fail = 0; const ok = (c, m) => { console.log((c ? "✅ " : "❌ ") + m); if (!c) fail++; };

ok(L.isLinked("أجبان عكا") && L.keyFor("ريفان") === "KEY_R", "قراءة المفاتيح لكل حساب من LOGESTECHS_KEYS");
ok(!L.isLinked("مش موجود"), "حساب بدون مفتاح = مش مربوط");
ok(L.arStatus("DELIVERED") === "تم التسليم" && L.arStatus("returned") === "مرتجع" && L.arStatus("Out For Delivery") === "بالطريق", "خريطة حالات LogesTechs للعربي");
ok(L.arStatus("WEIRD") === null, "حالة غير معروفة ⇒ null (ما منكسر)");

// استدعاء API بمفتاح الحساب الصح
let seen = null; L._setFetch(async (u, o) => { seen = { u, h: o.headers, m: o.method, b: o.body }; return { ok: true, status: 200, json: async () => ({ status: "DELIVERED" }) }; });
await L.status("ريفان", { barcode: "BC1" });
ok(seen.h["X-API-Key"] === "KEY_R" && /packages\/status\?barcode=BC1/.test(seen.u), "status: بيستعمل مفتاح الحساب + باركود");
const cs = await L.createShipment("أجبان عكا", { receiverName: "زبون", receiverPhone: "0790000000", addressLine1: "عمان", city: "Amman", cod: 17 });
const body = JSON.parse(seen.b);
ok(seen.m === "POST" && seen.h["X-API-Key"] === "KEY_A" && body.cod === 17 && body.receiverName === "زبون" && body.destinationAddress.city === "Amman", "createShipment: بيبني الجسم الصح بمفتاح الحساب");
try { await L.createShipment("أجبان عكا", { receiverName: "x" }); ok(false, "رفض ناقص"); } catch { ok(true, "createShipment بيرفض لو ناقص بيانات"); }

// webhook: تحقق كلمة السر
ok(L.verifyWebhook({ "x-api-key": "pw123" }) && !L.verifyWebhook({ "x-api-key": "غلط" }), "التحقق من كلمة سر الـ webhook");

// webhook: مطابقة بوليصة وتحديث حالتها
// نحاكي جدول بوالصنا وستاتس setter
const r0 = L.handleWebhook({ barcode: "NOPE", status: "DELIVERED" }, {});
ok(r0.matched === false, "webhook: باركود مش عنا ⇒ matched:false بدون كسر");

console.log(fail ? "🔴 فشل " + fail : "🟢 تمام"); process.exit(fail ? 1 : 0);
