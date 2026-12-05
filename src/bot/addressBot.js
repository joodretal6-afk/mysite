// ═══════════════════════════════════════════════════════════
// 🧭 البوت الثاني — مكمّل العناوين للطلبات الناقصة
//
// وظيفته التلقائية: يمرّ على كل طلب «ناقص» سببه العنوان (عنده رقم بس
// العنوان فاضي أو ناقص، مثلاً «عمان» لحالها)، يرجع يقرأ كل رسائل الزبون
// بالمحادثة مجمّعة، ويشوف إذا الزبون أصلاً ذكر تكملة العنوان بمكان ثاني
// بالمحادثة (الأول ممكن يكون فوّتها) — فيكمّل العنوان ويخلّي الطلب «جديد».
//
// 🔴 صفر تخمين: ما بنكتب ولا كلمة مش من كلام الزبون. التأريض (parseAddress)
//    بيعرف بس المناطق/المعالم الحقيقية، وبنكمّل فقط لو طلع عنوان «كافٍ» فأعلى
//    وفيه تفصيل أبعد من اسم المحافظة لحاله. وإلا منتركه ناقص كما هو.
//    وما بنراسل الزبون أبداً — بس قراءة وتعبئة داخلية.
// ═══════════════════════════════════════════════════════════
import { db, getChatMessages, updateOrder, busEmit } from "../db/database.js";
import { parseAddress } from "./address.js";

// مكوّن أبعد من المحافظة لازم يوجد حتى نعتبر العنوان «كامل كفاية»
function hasDetailBeyondGovernorate(c) {
  return !!(c.area || c.district || c.landmark || c.street || c.building || c.apartment || c.floor || c.gps || c.coords);
}

/** يحاول يكمّل عنوان طلب واحد من كل كلام الزبون. يرجع {completed, address} أو {completed:false, reason} */
export function tryCompleteOrder(order) {
  if (!order || !order.id) return { completed: false, reason: "لا طلب" };
  if (order.status !== "ناقص") return { completed: false, reason: "مش ناقص" };
  const phoneDigits = String(order.phone || "").replace(/\D/g, "");
  if (phoneDigits.length < 7) return { completed: false, reason: "بدون رقم" };

  // كل رسائل الزبون (in) بالمحادثة، مجمّعة
  const msgs = getChatMessages(String(order.page_id), String(order.sender_id)) || [];
  const customerText = msgs.filter(m => m.direction === "in").map(m => m.body || "").join(" . ").trim();
  if (!customerText) return { completed: false, reason: "ما في كلام للزبون" };

  const parsed = parseAddress(customerText);
  const c = parsed.components || {};
  // لازم: منطقة معروفة + تفصيل أبعد من المحافظة + مستوى كافٍ فأعلى (score>=68)
  const level = parsed.level, score = Number(parsed.score) || 0;
  const okLevel = (level === "كافٍ" || level === "مؤكّد") && score >= 68;
  const hasPlace = !!(c.area || c.gps || c.coords);
  if (!hasPlace || !hasDetailBeyondGovernorate(c) || !okLevel)
    return { completed: false, reason: `العنوان بكلام الزبون لسا ناقص (${level || "غير كافٍ"})` };

  const address = parsed.formatted;
  if (!address || address === (order.area || "")) return { completed: false, reason: "ما في جديد" };

  updateOrder(order.id, { area: address, status: "جديد" });
  try { db.prepare("UPDATE orders SET address_score=?, address_level=? WHERE id=?").run(score, level, order.id); } catch {}
  busEmit("order.status", { entity_id: String(order.id), data: { to: "جديد", from: "ناقص", by: "address-bot" }, source: "address-bot", key: "order.status|" + order.id + "|جديد" });
  console.log(`🧭 البوت الثاني كمّل عنوان الطلب #${order.id}: «${address}» (${level} ${score})`);
  return { completed: true, address, level, score };
}

/** جولة على الطلبات الناقصة الأخيرة (افتراضي آخر 14 يوم) */
export function completeAddressesTick({ days = 14, limit = 300 } = {}) {
  const since = Date.now() - days * 86400000;
  const rows = db.prepare(
    "SELECT id, page_id, sender_id, area, phone, status FROM orders WHERE status='ناقص' AND created_at>=? ORDER BY created_at DESC LIMIT ?"
  ).all(since, limit);
  const out = { scanned: rows.length, completed: 0, items: [] };
  for (const o of rows) {
    try {
      const r = tryCompleteOrder(o);
      if (r.completed) { out.completed++; out.items.push({ id: o.id, address: r.address }); }
    } catch (e) { console.error("addressBot order #" + o.id + ":", e && e.message); }
  }
  return out;
}

// جولة دورية كل 10 دقائق (بتنطفي بـ ADDRESS_BOT_DISABLE=1)
if (!process.env.ADDRESS_BOT_DISABLE) {
  const t = setInterval(() => { try { completeAddressesTick(); } catch (e) { console.error("addressBot tick:", e && e.message); } }, 10 * 60 * 1000);
  if (t.unref) t.unref();
}
