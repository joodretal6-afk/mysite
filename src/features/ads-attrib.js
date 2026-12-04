// 🎯 ربط حقيقي بين الإعلان والطلب: لما زبون يراسل من إعلان (Click-to-Messenger) فيسبوك بيبعت رقم الإعلان (ad_id)
// بالحدث (referral). منسجله، وبعدين أي طلب من نفس الزبون خلال 7 أيام بينحسب لهالإعلان بالضبط — مش تقدير.
import { db, busEmit } from "../db/database.js";

try {
  db.exec(`CREATE TABLE IF NOT EXISTS ad_referrals (id INTEGER PRIMARY KEY AUTOINCREMENT, page_id TEXT NOT NULL, sender_id TEXT NOT NULL, ad_id TEXT NOT NULL,
             source TEXT, ref TEXT, at INTEGER NOT NULL);
           CREATE INDEX IF NOT EXISTS ad_ref_ps ON ad_referrals(page_id, sender_id, at);
           CREATE INDEX IF NOT EXISTS ad_ref_ad ON ad_referrals(ad_id, at);`);
} catch (e) { console.error("ad_referrals:", e && e.message); }

export const WINDOW_MS = 7 * 86400000;   // نفس نافذة فيسبوك (7 أيام من الضغطة)

/** بنطلع الـ referral من أي شكل بيجي فيه (رسالة، postback، messaging_referrals) */
export function referralOf(event) {
  return event?.referral || event?.message?.referral || event?.postback?.referral || null;
}
export function recordReferral(pageId, event, now = Date.now()) {
  const r = referralOf(event); if (!r) return false;
  const ad = String(r.ad_id || r.ads_context_data?.ad_id || "").trim(); if (!/^\d+$/.test(ad)) return false;
  const sender = String(event?.sender?.id || ""); if (!sender) return false;
  const at = Number(event?.timestamp) || now;
  db.prepare(`INSERT INTO ad_referrals (page_id, sender_id, ad_id, source, ref, at) VALUES (?,?,?,?,?,?)`).run(String(pageId), sender, ad, String(r.source || ""), String(r.ref || "").slice(0, 200), at);
  busEmit("ads.referral", { page_id: String(pageId), sender_id: String(sender), data: { ad_id: ad, source: String(r.source || "") }, source: "ads-attrib" });
  return true;
}

/** طلبات كل إعلان بالفترة: كل طلب بينحسب لآخر إعلان راسل منه الزبون قبل الطلب (خلال 7 أيام) — مرة وحدة بس */
export function ordersByAd(fromMs, toMs) {
  const rows = db.prepare(`
    SELECT o.id, o.total, (SELECT r.ad_id FROM ad_referrals r WHERE r.page_id = o.page_id AND r.sender_id = o.sender_id AND r.at <= o.created_at AND r.at >= o.created_at - ? ORDER BY r.at DESC LIMIT 1) AS ad_id
    FROM orders o WHERE o.created_at >= ? AND o.created_at < ? AND o.status <> 'ملغي'`).all(WINDOW_MS, fromMs, toMs);
  const m = new Map();
  for (const r of rows) { if (!r.ad_id) continue; const x = m.get(r.ad_id) || { orders: 0, revenue: 0 }; x.orders++; x.revenue += Number(r.total || 0); m.set(r.ad_id, x); }
  return m;
}
/** عدد الزباين اللي راسلوا من كل إعلان (من سجلنا) */
export function sendersByAd(fromMs, toMs) {
  return new Map(db.prepare(`SELECT ad_id, COUNT(DISTINCT page_id || '_' || sender_id) n FROM ad_referrals WHERE at >= ? AND at < ? GROUP BY ad_id`).all(fromMs, toMs).map(r => [r.ad_id, r.n]));
}
export const referralsCount = () => db.prepare(`SELECT COUNT(*) n, MIN(at) since FROM ad_referrals`).get();
