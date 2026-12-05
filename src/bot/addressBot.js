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
import { db, getChatMessages, updateOrder, busEmit, isBotPaused } from "../db/database.js";
import { parseAddress } from "./address.js";
import { CONFIG } from "../config.js";

try { db.exec(`CREATE TABLE IF NOT EXISTS address_nudges (order_id INTEGER PRIMARY KEY, page_id TEXT, sender_id TEXT, at INTEGER)`); } catch (e) { console.error("address_nudges:", e && e.message); }

const NUDGE_DELAY = 4 * 60 * 1000;      // بعد 4 دقايق من حفظ الرقم
const WINDOW_24H = 24 * 3600 * 1000;    // نافذة ميتا/واتساب المسموحة للرد الحر
const NUDGE_TEXT = "مرحبا 🌹 ضلّ إشي واحد بس عشان يوصلك طلبك: وين عنوانك بالضبط؟ اكتبلي المنطقة وأقرب معلم (شارع/عمارة).";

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

// آخر وقت راسل فيه الزبون (لنتأكد إننا داخل نافذة 24 ساعة)
function lastInboundAt(pageId, senderId) {
  const r = db.prepare("SELECT MAX(created_at) m FROM messages WHERE page_id=? AND sender_id=? AND direction='in'").get(String(pageId), String(senderId));
  return Number(r?.m) || 0;
}

/** تذكير الزبون بالعنوان بعد 4 دقايق من الرقم — مرة وحدة، وبس داخل نافذة 24 ساعة */
export async function nudgeIncomplete({ days = 1 } = {}) {
  if (CONFIG.GLOBAL_PAUSE) return { sent: 0, reason: "البوت موقوف" };
  const now = Date.now();
  const rows = db.prepare(`
    SELECT o.id, o.page_id, o.sender_id, o.area, o.phone, o.status, o.created_at, o.messenger_url
    FROM orders o
    WHERE o.status='ناقص' AND o.created_at>=? AND o.created_at<=?
      AND o.id NOT IN (SELECT order_id FROM address_nudges)
  `).all(now - days * 86400000, now - NUDGE_DELAY);
  let sent = 0;
  for (const o of rows) {
    try {
      if (String(o.phone || "").replace(/\D/g, "").length < 7) continue;
      // لو صار عنده عنوان كافٍ تجاهل (البوت بيكمّله مش بيراسل)
      const c = parseAddress(o.area || "").components || {};
      if (c.area && (c.landmark || c.street || c.building || c.district)) continue;
      if (isBotPaused(String(o.page_id), String(o.sender_id))) continue;   // المالك ماسك المحادثة
      if (now - lastInboundAt(o.page_id, o.sender_id) > WINDOW_24H) continue; // برّا النافذة — ممنوع استباقي
      const isWa = /wa\.me|whatsapp/i.test(String(o.messenger_url || ""));
      if (isWa) {
        const { sendWhatsApp } = await import("./whatsapp.js");
        await sendWhatsApp(String(o.sender_id), NUDGE_TEXT);
      } else {
        const { PAGES } = await import("./brain.js");
        const tok = PAGES[String(o.page_id)]?.PAGE_TOKEN;
        if (!tok) continue;
        const { graphSend } = await import("./messenger.js");
        await graphSend(tok, { recipient: { id: String(o.sender_id) }, messaging_type: "RESPONSE", message: { text: NUDGE_TEXT } });
      }
      db.prepare("INSERT OR IGNORE INTO address_nudges (order_id, page_id, sender_id, at) VALUES (?,?,?,?)").run(o.id, String(o.page_id), String(o.sender_id), now);
      sent++;
      console.log(`🧭 البوت الثاني سأل الزبون عن العنوان — طلب #${o.id}`);
    } catch (e) { console.error("addressBot nudge #" + o.id + ":", e && e.message); }
  }
  return { sent, scanned: rows.length };
}

// جولة دورية كل دقيقتين: تكملة تلقائية + تذكير الزبون بعد 4 دقايق (بتنطفي بـ ADDRESS_BOT_DISABLE=1)
if (!process.env.ADDRESS_BOT_DISABLE) {
  const t = setInterval(async () => {
    try { completeAddressesTick(); } catch (e) { console.error("addressBot complete:", e && e.message); }
    try { await nudgeIncomplete(); } catch (e) { console.error("addressBot nudge:", e && e.message); }
  }, 2 * 60 * 1000);
  if (t.unref) t.unref();
}
