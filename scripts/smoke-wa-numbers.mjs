// 📲 أكثر من رقم واتساب: كل رقم مربوط بصفحة
process.env.WHATSAPP_TOKEN = "T"; process.env.WHATSAPP_NUMBERS = "111:222, 333:444\n555";
const W = await import("../src/bot/whatsapp.js");
let fail = 0; const ok = (c, m) => { console.log((c ? "✅ " : "❌ ") + m); if (!c) fail++; };
const n = W.waNumbers();
ok(n["111"] === "222" && n["333"] === "444" && n["555"] === "", "قراءة الأرقام والصفحات من WHATSAPP_NUMBERS");
ok(W.whatsappEnabled(), "الواتساب مفعّل بمفتاح واحد لكل الأرقام");
let sent = null; globalThis.fetch = async (u) => { sent = u; return { ok: true, text: async () => "" }; };
await W.sendWhatsApp("962790000000", "hi", "333"); ok(/\/333\/messages$/.test(sent), "الرد بيطلع من نفس الرقم اللي استقبل");
await W.handleWhatsAppMessage({ from: "9627", text: { body: "x" } }, "", { get: async () => null, put: async () => {} }, "999"); ok(true, "رقم مش مربوط ⇒ تجاهل بدون خطأ");
console.log(fail ? "🔴 فشل" : "🟢 تمام"); process.exit(fail ? 1 : 0);
