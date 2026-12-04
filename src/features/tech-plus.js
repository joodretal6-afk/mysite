// ═══════════════════════════════════════════════════════════
// 🧠 التقنية والذكاء الاصطناعي+ — 10 أدوات تحليل للبوت والأنظمة
// قراءة وتحليل فقط من الجداول الحقيقية (messages, orders, handoffs,
// bot_training_log, price_overrides, company_events).
// صفر إرسال للزبائن: أي رسالة هنا مسودة فقط والمالك هو اللي بيبعت.
// ═══════════════════════════════════════════════════════════
import { Router } from "express";
import { db } from "../db/database.js";

export const slug = "tech-plus";
export const title = "مختبر التقنية والذكاء";
export const icon = "🧠";

const HOUR = 3600000, DAY = 24 * HOUR;
const AMMAN = 3 * HOUR;
const DAYS_AR = ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];

function hasTable(t) {
  try { return !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(t); } catch { return false; }
}
function q(sql, ...a) { try { return db.prepare(sql).all(...a); } catch { return []; } }
const missing = (tables) => tables.filter(t => !hasTable(t));
const r1 = (x) => Math.round((Number(x) || 0) * 10) / 10;
const median = (arr) => { if (!arr.length) return null; const s = [...arr].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const mask = (id) => { const s = String(id || ""); return s.length > 4 ? "…" + s.slice(-4) : s; };

// كل رسائل نافذة زمنية مجمّعة بالمحادثة (page|sender) ومرتبة زمنياً
function threads(since) {
  const rows = q("SELECT page_id, page_name, sender_id, direction, body, created_at FROM messages WHERE created_at >= ? ORDER BY created_at ASC, id ASC", since);
  const m = new Map();
  for (const r of rows) {
    const k = r.page_id + "|" + r.sender_id;
    if (!m.has(k)) m.set(k, { page_id: r.page_id, page_name: r.page_name || r.page_id, sender_id: r.sender_id, msgs: [] });
    m.get(k).msgs.push(r);
  }
  return m;
}
function ordersBySender(since) {
  const m = new Map();
  for (const o of q("SELECT id, page_id, sender_id, total, status, created_at FROM orders WHERE created_at >= ?", since)) {
    const k = o.page_id + "|" + o.sender_id;
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(o);
  }
  return m;
}

// ── 1) مؤقّت سرعة رد البوت (SLA) ──
export function responseSla({ days = 7, slaSec = 60, now = Date.now() } = {}) {
  const miss = missing(["messages"]); if (miss.length) return { ok: true, missing: miss, pages: [], slow: [] };
  const pages = new Map(), slow = [];
  for (const t of threads(now - days * DAY).values()) {
    const ms = t.msgs;
    for (let i = 0; i < ms.length; i++) {
      if (ms[i].direction !== "in" || (i > 0 && ms[i - 1].direction === "in")) continue;
      const nxt = ms.slice(i + 1).find(x => x.direction === "out");
      if (!nxt) continue;
      const sec = (nxt.created_at - ms[i].created_at) / 1000;
      if (!pages.has(t.page_id)) pages.set(t.page_id, { page_id: t.page_id, page_name: t.page_name, lat: [] });
      pages.get(t.page_id).lat.push(sec);
      if (sec > slaSec) slow.push({ page_name: t.page_name, sender: mask(t.sender_id), seconds: Math.round(sec), at: ms[i].created_at, text: String(ms[i].body || "").slice(0, 80) });
    }
  }
  const out = [...pages.values()].map(p => ({ page_id: p.page_id, page_name: p.page_name, replies: p.lat.length,
    median_sec: r1(median(p.lat)), within_sla_pct: r1(100 * p.lat.filter(x => x <= slaSec).length / p.lat.length) }));
  slow.sort((a, b) => b.seconds - a.seconds);
  return { ok: true, sla_sec: slaSec, days, pages: out, slow: slow.slice(0, 20) };
}

// ── 2) قمع التحويل لكل صفحة: كتبوا → ردّ البوت → طلبوا ──
export function funnel({ days = 30, now = Date.now() } = {}) {
  const miss = missing(["messages", "orders"]); if (miss.length) return { ok: true, missing: miss, pages: [] };
  const since = now - days * DAY, ords = ordersBySender(since), pages = new Map();
  for (const [k, t] of threads(since)) {
    if (!pages.has(t.page_id)) pages.set(t.page_id, { page_id: t.page_id, page_name: t.page_name, chatted: 0, answered: 0, ordered: 0, delivered: 0, cancelled: 0 });
    const p = pages.get(t.page_id); p.chatted++;
    if (t.msgs.some(x => x.direction === "out")) p.answered++;
    const o = ords.get(k) || [];
    if (o.length) p.ordered++;
    if (o.some(x => x.status === "تم التسليم")) p.delivered++;
    if (o.length && o.every(x => x.status === "ملغي")) p.cancelled++;
  }
  const list = [...pages.values()].map(p => ({ ...p, conv_pct: p.chatted ? r1(100 * p.ordered / p.chatted) : 0 }));
  list.sort((a, b) => b.chatted - a.chatted);
  const best = list.filter(p => p.chatted >= 10).sort((a, b) => b.conv_pct - a.conv_pct)[0];
  return { ok: true, days, pages: list, best: best ? best.page_name : null };
}

// ── 3) صائد الطلبات الضائعة: نيّة شراء بلا طلب + مسودة متابعة ──
const INTENT = /(بدي|بدّي|اطلب|أطلب|سعر|بكم|كم ال|كم سعر|توصيل|اوصل|عنوان|احجز|كيلو|حبة|حبات)/;
export function lostIntents({ days = 7, waitHours = 24, now = Date.now() } = {}) {
  const miss = missing(["messages", "orders"]); if (miss.length) return { ok: true, missing: miss, items: [] };
  const since = now - days * DAY, ords = ordersBySender(now - 60 * DAY), items = [];
  for (const [k, t] of threads(since)) {
    const ins = t.msgs.filter(x => x.direction === "in" && INTENT.test(String(x.body || "")));
    if (!ins.length) continue;
    const last = t.msgs[t.msgs.length - 1];
    if (now - last.created_at < waitHours * HOUR) continue;
    if ((ords.get(k) || []).some(o => o.created_at >= ins[0].created_at - DAY)) continue;
    const hit = ins[ins.length - 1];
    items.push({ page_name: t.page_name, sender: mask(t.sender_id), key: k, last_at: last.created_at,
      hours_silent: Math.round((now - last.created_at) / HOUR), intent_text: String(hit.body || "").slice(0, 100), msgs: t.msgs.length,
      draft: "مرحبا 🌷 لاحظنا إنك سألت عنا قبل شوي وما كمّلنا الطلب. إذا لسا حابب نجهزلك طلبك ابعتلنا الاسم والمنطقة ورقم التلفون والدفع عند الاستلام 👌" });
  }
  items.sort((a, b) => b.msgs - a.msgs || a.hours_silent - b.hours_silent);
  return { ok: true, note: "مسودات فقط — ما في أي إرسال تلقائي", items: items.slice(0, 50), total: items.length };
}

// ── 4) كاشف لفّات البوت: نفس الرد يتكرر لنفس الزبون ──
export function botLoops({ days = 7, minRepeat = 3, now = Date.now() } = {}) {
  const miss = missing(["messages"]); if (miss.length) return { ok: true, missing: miss, items: [] };
  const items = [], phrases = new Map();
  for (const t of threads(now - days * DAY).values()) {
    const cnt = new Map();
    for (const m of t.msgs) if (m.direction === "out") { const b = String(m.body || "").trim().slice(0, 160); if (b) cnt.set(b, (cnt.get(b) || 0) + 1); }
    for (const [b, c] of cnt) if (c >= minRepeat) {
      items.push({ page_name: t.page_name, sender: mask(t.sender_id), repeats: c, reply: b });
      phrases.set(b, (phrases.get(b) || 0) + 1);
    }
  }
  items.sort((a, b) => b.repeats - a.repeats);
  const top = [...phrases].map(([reply, convs]) => ({ reply, convs })).sort((a, b) => b.convs - a.convs).slice(0, 10);
  return { ok: true, items: items.slice(0, 40), top_stuck_replies: top };
}

// ── 5) آخر رد قبل الهروب: أي ردود البوت بتخلّي الزبون يختفي ──
export function dropOffReplies({ days = 30, quietHours = 48, now = Date.now() } = {}) {
  const miss = missing(["messages", "orders"]); if (miss.length) return { ok: true, missing: miss, items: [] };
  const since = now - days * DAY, ords = ordersBySender(since), stats = new Map();
  for (const [k, t] of threads(since)) {
    const last = t.msgs[t.msgs.length - 1];
    if (last.direction !== "out" || now - last.created_at < quietHours * HOUR) continue;
    if ((ords.get(k) || []).length) continue;
    const b = String(last.body || "").trim().slice(0, 120); if (!b) continue;
    stats.set(b, (stats.get(b) || 0) + 1);
  }
  const total = [...stats.values()].reduce((a, b) => a + b, 0);
  const items = [...stats].map(([reply, n]) => ({ reply, abandoned: n, share_pct: r1(100 * n / (total || 1)) })).sort((a, b) => b.abandoned - a.abandoned).slice(0, 15);
  return { ok: true, total_abandoned: total, items, tip: "الرد الأعلى هون مرشح أول لإعادة صياغة من غرفة تعليم البوت" };
}

// ── 6) أثر التعليم: قبل/بعد كل تعديل على البوت ──
export function trainingImpact({ windowDays = 7, now = Date.now() } = {}) {
  const miss = missing(["bot_training_log", "messages", "orders"]); if (miss.length) return { ok: true, missing: miss, items: [] };
  const logs = q("SELECT id, kind, page_id, summary, created_at, undone_at FROM bot_training_log WHERE created_at >= ? ORDER BY created_at DESC LIMIT 30", now - 90 * DAY);
  const W = windowDays * DAY;
  const rate = (page, a, b) => {
    const pf = page ? " AND page_id = ?" : "", args = page ? [a, b, page] : [a, b];
    const chats = q(`SELECT COUNT(DISTINCT sender_id) c FROM messages WHERE direction='in' AND created_at >= ? AND created_at < ?${pf}`, ...args)[0]?.c || 0;
    const ords = q(`SELECT COUNT(*) c FROM orders WHERE created_at >= ? AND created_at < ?${pf}`, ...args)[0]?.c || 0;
    return { chats, orders: ords, conv_pct: chats ? r1(100 * ords / chats) : null };
  };
  const items = logs.map(l => {
    const before = rate(l.page_id, l.created_at - W, l.created_at);
    const after = rate(l.page_id, l.created_at, Math.min(now, l.created_at + W));
    const mature = now - l.created_at >= W;
    let verdict = "بدري نحكم";
    if (before.conv_pct != null && after.conv_pct != null && mature) verdict = after.conv_pct > before.conv_pct + 1 ? "تحسّن ✅" : after.conv_pct < before.conv_pct - 1 ? "تراجع ⚠️" : "بدون فرق";
    if (before.chats === 0 || after.chats === 0) verdict = "ما في محادثات كفاية";
    return { id: l.id, kind: l.kind, page_id: l.page_id, summary: l.summary, at: l.created_at, undone: !!l.undone_at, before, after, verdict };
  });
  return { ok: true, window_days: windowDays, items };
}

// ── 7) خريطة أسباب التحويل للموظف حسب الساعة ──
export function handoffHeatmap({ days = 30, now = Date.now() } = {}) {
  const miss = missing(["handoffs"]); if (miss.length) return { ok: true, missing: miss, reasons: [], hours: [] };
  const rows = q("SELECT reason, created_at, updated_at, status FROM handoffs WHERE created_at >= ?", now - days * DAY);
  const reasons = new Map(), hours = Array(24).fill(0), closeMins = [];
  for (const r of rows) {
    const reason = String(r.reason || "غير محدد").slice(0, 40);
    reasons.set(reason, (reasons.get(reason) || 0) + 1);
    hours[new Date(r.created_at + AMMAN).getUTCHours()]++;
    if (r.status === "closed" && r.updated_at > r.created_at) closeMins.push((r.updated_at - r.created_at) / 60000);
  }
  const peak = hours.indexOf(Math.max(...hours));
  return { ok: true, total: rows.length, open: rows.filter(r => r.status !== "closed").length,
    reasons: [...reasons].map(([reason, n]) => ({ reason, n })).sort((a, b) => b.n - a.n),
    hours, peak_hour: rows.length ? peak : null, median_close_min: closeMins.length ? Math.round(median(closeMins)) : null };
}

// ── 8) بطاقة جودة استخراج البوت للطلبات ──
export function extractionScore({ days = 30, now = Date.now() } = {}) {
  const miss = missing(["orders"]); if (miss.length) return { ok: true, missing: miss, pages: [] };
  const rows = q("SELECT id, page_id, page_name, phone, area, total, order_string FROM orders WHERE created_at >= ?", now - days * DAY);
  const pages = new Map();
  const phoneOk = (p) => /^(\+?962|0)?7[789]\d{7}$/.test(String(p || "").replace(/[\s-]/g, ""));
  for (const o of rows) {
    const k = o.page_id || "?";
    if (!pages.has(k)) pages.set(k, { page_id: k, page_name: o.page_name || k, orders: 0, bad_phone: 0, no_area: 0, zero_total: 0, no_items: 0, bad_ids: [] });
    const p = pages.get(k); p.orders++;
    const issues = [];
    if (!phoneOk(o.phone)) { p.bad_phone++; issues.push("رقم"); }
    if (!String(o.area || "").trim()) { p.no_area++; issues.push("منطقة"); }
    if (!(Number(o.total) > 0)) { p.zero_total++; issues.push("مبلغ"); }
    if (!String(o.order_string || "").trim()) { p.no_items++; issues.push("أصناف"); }
    if (issues.length && p.bad_ids.length < 15) p.bad_ids.push({ id: o.id, issues });
  }
  const list = [...pages.values()].map(p => {
    const bad = p.bad_phone + p.no_area + p.zero_total + p.no_items;
    return { ...p, score: p.orders ? Math.max(0, Math.round(100 - 100 * bad / (p.orders * 4))) : null };
  }).sort((a, b) => (a.score ?? 999) - (b.score ?? 999));
  return { ok: true, days, pages: list };
}

// ── 9) توقّع ضغط الرسائل لـ 24 ساعة الجاية ──
export function loadForecast({ weeks = 4, now = Date.now() } = {}) {
  const miss = missing(["messages"]); if (miss.length) return { ok: true, missing: miss, next24: [] };
  const rows = q("SELECT created_at FROM messages WHERE direction='in' AND created_at >= ?", now - weeks * 7 * DAY);
  const grid = Array.from({ length: 7 }, () => Array(24).fill(0));
  for (const r of rows) { const d = new Date(r.created_at + AMMAN); grid[d.getUTCDay()][d.getUTCHours()]++; }
  const next24 = [];
  for (let i = 1; i <= 24; i++) {
    const d = new Date(now + i * HOUR + AMMAN);
    next24.push({ day: DAYS_AR[d.getUTCDay()], hour: d.getUTCHours(), expected: r1(grid[d.getUTCDay()][d.getUTCHours()] / weeks) });
  }
  const top = [...next24].sort((a, b) => b.expected - a.expected).slice(0, 3).filter(x => x.expected > 0);
  return { ok: true, weeks, samples: rows.length, next24, staff_hours: top,
    advice: top.length ? `خلّي حدا جاهز للتحويلات الساعة ${top.map(t => t.hour + ":00").join(" و ")}` : "ما في بيانات كفاية للتوقع" };
}

// ── 10) جرس الصمت: كشف توقف غير طبيعي (رسائل/طلبات/أحداث) ──
export function silenceWatch({ now = Date.now() } = {}) {
  const checks = [
    { key: "messages_in", label: "رسائل واردة من الزبائن", table: "messages", sql: "SELECT created_at t FROM messages WHERE direction='in' AND created_at >= ? ORDER BY created_at" },
    { key: "messages_out", label: "ردود البوت", table: "messages", sql: "SELECT created_at t FROM messages WHERE direction='out' AND created_at >= ? ORDER BY created_at" },
    { key: "orders", label: "طلبات جديدة", table: "orders", sql: "SELECT created_at t FROM orders WHERE created_at >= ? ORDER BY created_at" },
    { key: "events", label: "ناقل أحداث الشركة", table: "company_events", sql: "SELECT at t FROM company_events WHERE at >= ? ORDER BY at" },
  ];
  const items = checks.map(c => {
    if (!hasTable(c.table)) return { key: c.key, label: c.label, status: "missing", text: "الجدول مش موجود" };
    const ts = q(c.sql, now - 14 * DAY).map(r => r.t);
    if (ts.length < 5) return { key: c.key, label: c.label, status: "unknown", text: "بيانات قليلة (أقل من 5 خلال 14 يوم)" };
    const gaps = []; for (let i = 1; i < ts.length; i++) gaps.push(ts[i] - ts[i - 1]);
    gaps.sort((a, b) => a - b);
    const p95 = gaps[Math.floor(gaps.length * 0.95)] || gaps[gaps.length - 1];
    const silent = now - ts[ts.length - 1];
    const status = silent > Math.max(p95 * 1.5, HOUR) ? "alarm" : silent > p95 ? "warn" : "ok";
    return { key: c.key, label: c.label, status, silent_min: Math.round(silent / 60000), normal_max_gap_min: Math.round(p95 / 60000),
      text: status === "alarm" ? "صامت أكثر من الطبيعي بكثير — افحص البوت/التوكن/الويبهوك" : status === "warn" ? "أبطأ من المعتاد" : "طبيعي" };
  });
  // إذا الزبائن بيكتبوا والبوت ساكت = عطل رد مؤكد
  const mi = items.find(i => i.key === "messages_in"), mo = items.find(i => i.key === "messages_out");
  const bot_down = mi && mo && mi.status === "ok" && mo.status === "alarm";
  return { ok: true, items, bot_down, live_bus_seen: { ...busSeen } };
}

// ── اشتراك اختياري بالناقل (idempotent) ──
const busSeen = {};
let started = false;
export async function start() {
  if (started) return; started = true;
  try {
    const bus = await import("./bus.js");
    bus.on("*", (ev) => { try { const t = ev?.type || "?"; busSeen[t] = Date.now(); } catch {} });
  } catch (e) { console.error("tech-plus start:", e.message); }
}

const num = (v, d, lo, hi) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
export const router = Router();
const wrap = (fn) => (req, res) => { try { res.json(fn(req.query || {})); } catch (e) { res.status(500).json({ ok: false, error: e.message }); } };
router.get("/sla", wrap(qy => responseSla({ days: num(qy.days, 7, 1, 90), slaSec: num(qy.sla, 60, 5, 3600) })));
router.get("/funnel", wrap(qy => funnel({ days: num(qy.days, 30, 1, 180) })));
router.get("/lost", wrap(qy => lostIntents({ days: num(qy.days, 7, 1, 30), waitHours: num(qy.wait, 24, 1, 168) })));
router.get("/loops", wrap(qy => botLoops({ days: num(qy.days, 7, 1, 60) })));
router.get("/dropoff", wrap(qy => dropOffReplies({ days: num(qy.days, 30, 1, 180) })));
router.get("/training", wrap(qy => trainingImpact({ windowDays: num(qy.window, 7, 1, 30) })));
router.get("/handoffs", wrap(qy => handoffHeatmap({ days: num(qy.days, 30, 1, 180) })));
router.get("/extraction", wrap(qy => extractionScore({ days: num(qy.days, 30, 1, 180) })));
router.get("/forecast", wrap(qy => loadForecast({ weeks: num(qy.weeks, 4, 1, 12) })));
router.get("/silence", wrap(() => silenceWatch()));
