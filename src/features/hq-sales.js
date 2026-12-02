// 🛍️ طابق المبيعات: كل صفحة = متجر، والزبائن اللي بيراسلوا هلأ بيظهروا كأشخاص داخلين على متجرها.
// المدير بيوقف جنب الزبون وبيفتح المحادثة الحقيقية وبيرد عليه مباشرة (بنفس حارس نافذة الـ24 ساعة).
import { Router } from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { db, logMessage, flagHandoff, resolveHandoff, isBotPaused } from "../db/database.js";
import { pageList, effectivePrices } from "../bot/botTraining.js";
import { PAGES } from "../bot/brain.js";
import { CONFIG } from "../config.js";
import { detectNeedsHuman } from "../bot/handler.js";
import { sendText, openReplyWindow, closeReplyWindow } from "../bot/messenger.js";

export const router = Router();
const uiPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../public/hq-sales.js");
const TZ = 3 * 3600000, DAY = 86400000, WINDOW = 24 * 3600000;
const dayStart = (ms = Date.now()) => Math.floor((ms + TZ) / DAY) * DAY - TZ;
const disabled = () => new Set(CONFIG?.DISABLED_PAGES || []);

// نوع المتجر من اسم الصفحة (بيحدد شكله من جوّا)
export function storeKind(name, cfg = null) {
  const n = String(name || "") + " " + Object.keys(cfg?.PRICES || {}).join(" ") + " " + String(cfg?.INFO || "").slice(0, 200);
  if (/غسيل|كلور|فلاش|منظف|معطر/.test(n)) return "detergent";
  if (/جبن|اجبان|أجبان|البان|ألبان|لبن|لبنة|حليب/.test(n)) return "cheese";
  if (/زيت|زيتون/.test(n)) return "oil";
  if (/عسل/.test(n)) return "honey";
  if (/قهوة|بن\b|محامص|مكسرات/.test(n)) return "roastery";
  if (/لحم|لحوم|دجاج|ملحمة/.test(n)) return "meat";
  return "general";
}

export function stores() {
  const off = disabled(), from = dayStart();
  const vis = new Map(db.prepare(`SELECT page_id, COUNT(DISTINCT sender_id) n FROM messages WHERE direction='in' AND created_at >= ? GROUP BY page_id`).all(from).map(r => [String(r.page_id), r.n]));
  const stats = new Map(db.prepare(`SELECT page_id, COUNT(*) c, COALESCE(SUM(total),0) s FROM orders WHERE created_at >= ? GROUP BY page_id`).all(from).map(r => [String(r.page_id), r]));
  return pageList().filter(p => !off.has(p.id)).map(p => {
    const st = stats.get(p.id) || { c: 0, s: 0 };
    return { id: p.id, name: p.name, kind: storeKind(p.name, PAGES[p.id]), prices: effectivePrices(p.id), offers: PAGES[p.id]?.OFFERS || {}, unit: PAGES[p.id]?.DEFAULT_UNIT || "", today: { orders: st.c, sales: Math.round(st.s * 100) / 100, visitors: vis.get(p.id) || 0 } };
  });
}

const short = (s, n = 70) => { s = String(s || "").replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n) + "…" : s; };

// الزباين النشطين: كل اللي بعت رسالة خلال آخر `minutes` دقيقة
export function liveCustomers(minutes = 60, now = Date.now()) {
  const since = now - minutes * 60000, valid = new Set(stores().map(s => s.id));
  const rows = db.prepare(`SELECT page_id, sender_id, MAX(created_at) last_at, COUNT(*) n FROM messages
     WHERE direction='in' AND created_at >= ? GROUP BY page_id, sender_id ORDER BY last_at DESC LIMIT 80`).all(since);
  const today = dayStart(now);
  return rows.filter(r => valid.has(String(r.page_id))).map(r => {
    const last = db.prepare(`SELECT body FROM messages WHERE page_id=? AND sender_id=? AND direction='in' ORDER BY created_at DESC LIMIT 1`).get(r.page_id, r.sender_id);
    const ord = db.prepare(`SELECT id, total, area, status FROM orders WHERE page_id=? AND sender_id=? AND created_at >= ? ORDER BY created_at DESC LIMIT 1`).get(r.page_id, r.sender_id, today);
    const sid = String(r.sender_id);
    // 😠 غاضب: البوت علّمه كغاضب (تدخّل مفتوح) أو آخر رسائله فيها غضب/شكوى
    const ho = db.prepare(`SELECT reason FROM handoffs WHERE session_key=? AND status='open'`).get(`${r.page_id}_${sid}`);
    const recent = db.prepare(`SELECT body FROM messages WHERE page_id=? AND sender_id=? AND direction='in' AND created_at >= ? ORDER BY created_at DESC LIMIT 5`).all(r.page_id, sid, since);
    const angry = /غاضب|شكوى|استياء/.test(ho?.reason || "") || recent.some(m => /غاضب/.test(detectNeedsHuman(m.body)?.reason || ""));
    return { angry, key: `${r.page_id}_${sid}`, page_id: String(r.page_id), sender_id: sid, name: "زبون " + sid.slice(-4), last_at: Number(r.last_at), msgs: r.n,
      last: short(last && last.body), ordered: ord ? { id: ord.id, total: ord.total, area: ord.area, status: ord.status } : null, paused: isBotPaused(r.page_id, sid) };
  });
}

export function chatHistory(pageId, senderId, limit = 40) {
  const rows = db.prepare(`SELECT direction, body, created_at FROM messages WHERE page_id=? AND sender_id=? ORDER BY created_at DESC LIMIT ?`).all(String(pageId), String(senderId), limit).reverse();
  const lastIn = db.prepare(`SELECT MAX(created_at) at FROM messages WHERE page_id=? AND sender_id=? AND direction='in'`).get(String(pageId), String(senderId));
  const at = Number(lastIn && lastIn.at) || 0;
  return { messages: rows.map(r => ({ dir: r.direction, text: r.body, at: Number(r.created_at) })), can_reply: !!at && Date.now() - at <= WINDOW, last_in: at, paused: isBotPaused(pageId, senderId) };
}

export async function replyToCustomer({ page_id, sender_id, text, pause = false }, send = sendText) {
  text = String(text || "").trim(); page_id = String(page_id || ""); sender_id = String(sender_id || "");
  if (!text) return { ok: false, error: "اكتب الرسالة" };
  const page = PAGES[page_id];
  if (!page || !sender_id) return { ok: false, error: "صفحة/زبون غير معروف" };
  const h = chatHistory(page_id, sender_id, 1);
  if (!h.can_reply) return { ok: false, outsideWindow: true, error: h.last_in ? `خارج نافذة الـ24 ساعة — سياسة ميتا بتمنع الرد.` : "ما في رسالة واردة من هالزبون." };
  if (!page.PAGE_TOKEN) return { ok: false, error: "ما في توكن للصفحة" };
  openReplyWindow();
  try { await send(page.PAGE_TOKEN, sender_id, text); } catch (e) { return { ok: false, error: (e && e.message) || "فشل الإرسال" }; } finally { closeReplyWindow(); }
  logMessage({ page_id, page_name: page.name, sender_id, direction: "out", body: "👤 " + text, created_at: Date.now() });
  if (pause) flagHandoff({ page_id, page_name: page.name, sender_id, reason: "المدير ردّ من طابق المبيعات", snippet: text, pause: 1 });
  return { ok: true };
}

export function setBotForCustomer({ page_id, sender_id, paused }) {
  const page = PAGES[String(page_id)]; if (!page) return { ok: false, error: "صفحة غير معروفة" };
  if (paused) flagHandoff({ page_id, page_name: page.name, sender_id, reason: "المدير مسك المحادثة من طابق المبيعات", snippet: "", pause: 1 });
  else resolveHandoff(`${page_id}_${sender_id}`);
  return { ok: true, paused: !!paused };
}

router.get("/sales/ui.js", (req, res) => { res.type("application/javascript"); res.sendFile(uiPath); });
router.get("/sales/stores", (req, res) => { try { res.json({ ok: true, stores: stores() }); } catch (e) { res.status(500).json({ ok: false, error: e.message }); } });
router.get("/sales/live", (req, res) => { try { res.json({ ok: true, customers: liveCustomers(Math.min(240, Math.max(5, Number(req.query.minutes) || 60))) }); } catch (e) { res.status(500).json({ ok: false, error: e.message }); } });
router.get("/sales/chat/:page/:sender", (req, res) => { try { res.json({ ok: true, ...chatHistory(req.params.page, req.params.sender) }); } catch (e) { res.status(500).json({ ok: false, error: e.message }); } });
router.post("/sales/chat/:page/:sender/reply", async (req, res) => { const r = await replyToCustomer({ page_id: req.params.page, sender_id: req.params.sender, text: req.body?.text, pause: !!req.body?.pause }); res.status(r.ok ? 200 : r.outsideWindow ? 409 : 400).json(r); });
router.post("/sales/chat/:page/:sender/bot", (req, res) => { const r = setBotForCustomer({ page_id: req.params.page, sender_id: req.params.sender, paused: !!req.body?.paused }); res.status(r.ok ? 200 : 400).json(r); });
