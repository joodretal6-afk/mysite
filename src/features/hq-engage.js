// ═══════════════════════════════════════════════════════════
// 🎯 طبقة الحماس بالمقر: مهام يومية، نقاط وخبرة ومستويات، سلسلة أيام،
// أوسمة، وفعاليات حيّة — كلها من بيانات حقيقية بالقاعدة.
//
// 🔴 ممنوع اختراع أرقام: كل مهمة وكل فعالية مبنية على صفوف حقيقية
//    (طلبات، حركات مخزون، مشتريات، اجتماعات، تدخلات بشرية، بوالص).
//    لو ما في بيانات ⇒ ما في فعالية.
// مركّب داخل راوتر المقر على /admin/f-api/hq/engage
// ═══════════════════════════════════════════════════════════
import { Router } from "express";
import express from "express";
import { db } from "../db/database.js";

const DAY = 86400000, TZ = 3 * 3600000;   // توقيت الأردن
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const safe = (fn, fb = null) => { try { return fn(); } catch (e) { if (process.env.HQ_DEBUG) console.error("ENGAGE SQL:", e && e.message); return fb; } };
const all = (sql, ...p) => safe(() => db.prepare(sql).all(...p), []);
const one = (sql, ...p) => safe(() => db.prepare(sql).get(...p), null);
const run = (sql, ...p) => safe(() => db.prepare(sql).run(...p), null);
const cnt = (sql, ...p) => { const r = one(sql, ...p); return r ? Number(r.c) || 0 : 0; };

export const dayKey = (ts = Date.now()) => new Date(Number(ts) + TZ).toISOString().slice(0, 10);
export const dayStart = (ts = Date.now()) => Date.parse(dayKey(ts) + "T00:00:00Z") - TZ;
const prevDay = (k) => new Date(Date.parse(k + "T00:00:00Z") - DAY).toISOString().slice(0, 10);

try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS hq_missions (day TEXT NOT NULL, key TEXT NOT NULL, title TEXT NOT NULL, target INTEGER NOT NULL DEFAULT 1,
      progress INTEGER NOT NULL DEFAULT 0, xp INTEGER NOT NULL DEFAULT 20, manual INTEGER NOT NULL DEFAULT 0, meta TEXT DEFAULT '{}',
      done_at INTEGER, created_at INTEGER, PRIMARY KEY (day, key));
    CREATE TABLE IF NOT EXISTS hq_xp (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, amount INTEGER NOT NULL, reason TEXT, ref TEXT UNIQUE);
    CREATE TABLE IF NOT EXISTS hq_days (day TEXT PRIMARY KEY, first_at INTEGER);
    CREATE TABLE IF NOT EXISTS hq_badges (key TEXT PRIMARY KEY, at INTEGER);
    CREATE TABLE IF NOT EXISTS hq_engage_events (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, kind TEXT NOT NULL,
      text TEXT NOT NULL, amount REAL, ref TEXT UNIQUE);
    CREATE TABLE IF NOT EXISTS hq_order_seen (order_id INTEGER PRIMARY KEY, status TEXT);
    CREATE TABLE IF NOT EXISTS hq_engage_kv (k TEXT PRIMARY KEY, v TEXT);
  `);
} catch (e) { console.error("hq_engage:", e && e.message); }

const kvGet = (k, fb = null) => { const r = one(`SELECT v FROM hq_engage_kv WHERE k=?`, k); return r ? r.v : fb; };
const kvSet = (k, v) => run(`INSERT INTO hq_engage_kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`, k, String(v));

// ═══ المستويات والألقاب ═══
export const TITLES = ["مدير متدرّب", "مدير مبتدئ", "مدير طموح", "مدير شاطر", "مدير خبير", "مدير تنفيذي", "نائب الرئيس", "رئيس الشركة", "ملك السوق", "إمبراطور الأجبان"];
export const levelStart = (L) => 50 * L * (L - 1);            // 1:0 · 2:100 · 3:300 · 4:600 · 5:1000 …
export function levelInfo(xp) {
  xp = Math.max(0, Number(xp) || 0); let L = 1;
  while (L < TITLES.length && xp >= levelStart(L + 1)) L++;
  const from = levelStart(L), to = L < TITLES.length ? levelStart(L + 1) : null;
  return { level: L, title: TITLES[L - 1], xp, from, to, pct: to ? Math.round((xp - from) / (to - from) * 100) : 100 };
}
export const totalXP = () => cnt(`SELECT COALESCE(SUM(amount),0) c FROM hq_xp`);

function pushEvent(kind, text, amount = null, ref = null, now = Date.now()) {
  const r = run(`INSERT OR IGNORE INTO hq_engage_events (at, kind, text, amount, ref) VALUES (?,?,?,?,?)`, now, kind, text, amount, ref);
  return !!(r && r.changes);
}
// منح نقاط (مرة وحدة لكل مرجع) + فعالية لو صعد مستوى
export function award(ref, amount, reason, now = Date.now()) {
  const before = levelInfo(totalXP()).level;
  const r = run(`INSERT OR IGNORE INTO hq_xp (at, amount, reason, ref) VALUES (?,?,?,?)`, now, amount, reason, ref);
  if (!r || !r.changes) return false;
  const after = levelInfo(totalXP());
  if (after.level > before) pushEvent("level", `⭐ مستوى ${after.level}: صرت «${after.title}»`, null, "lvl:" + after.level, now);
  return true;
}

// ═══ السلسلة (أيام دخول متتالية) ═══
export function checkIn(now = Date.now()) {
  const k = dayKey(now);
  run(`INSERT OR IGNORE INTO hq_days (day, first_at) VALUES (?, ?)`, k, now);
  award("login:" + k, 10, "دخول المقر", now);
  return streakInfo(now);
}
export function streakInfo(now = Date.now()) {
  const days = new Set(all(`SELECT day FROM hq_days`).map(r => r.day));
  let k = dayKey(now); if (!days.has(k)) k = prevDay(k);   // اليوم لسا ما دخل ⇒ السلسلة بتعدّ لمبارح
  let cur = 0; while (days.has(k)) { cur++; k = prevDay(k); }
  let best = 0, run_ = 0, last = null;
  for (const d of [...days].sort()) { run_ = last && prevDay(d) === last ? run_ + 1 : 1; best = Math.max(best, run_); last = d; }
  return { current: cur, best };
}

// ═══ المهام اليومية (من البيانات الحقيقية) ═══
const ids = (rows, f = "id") => rows.map(r => r[f]);
const inList = (arr) => arr.map(() => "?").join(",") || "NULL";

export function generateMissions(now = Date.now()) {
  const day = dayKey(now);
  if (cnt(`SELECT COUNT(*) c FROM hq_missions WHERE day=?`, day)) return missionsFor(day);
  const out = [];
  const add = (key, title, target, xp, meta = {}, manual = 0) => out.push({ key, title, target: Math.max(1, target), xp, meta, manual });
  const inc = all(`SELECT id FROM orders WHERE status='ناقص' AND created_at >= ? ORDER BY id DESC LIMIT 50`, now - 7 * DAY);
  if (inc.length) add("incomplete", `راجع الطلبات الناقصة (${inc.length})`, inc.length, 40, { ids: ids(inc) });
  const fresh = all(`SELECT id FROM orders WHERE status='جديد' AND created_at >= ? ORDER BY id DESC LIMIT 50`, now - 7 * DAY);
  if (fresh.length) add("confirm", `أكّد الطلبات الجديدة (${fresh.length})`, fresh.length, 30, { ids: ids(fresh) });
  const h = all(`SELECT session_key FROM handoffs WHERE status='open' LIMIT 50`);
  if (h.length) add("handoffs", `رد على التدخلات البشرية المفتوحة (${h.length})`, h.length, 30, { keys: ids(h, "session_key") });
  const vip = one(`SELECT phone, COUNT(*) n, MAX(created_at) last, COALESCE(SUM(total),0) s FROM orders
                   WHERE phone<>'' AND status NOT IN ('ملغي','ناقص') GROUP BY phone
                   HAVING MAX(created_at) < ? ORDER BY n DESC, s DESC LIMIT 1`, now - 30 * DAY);
  if (vip && vip.n >= 2) add("vip", `اتصل بأفضل زبون ما طلب من 30 يوم (${vip.phone})`, 1, 25, { phone: vip.phone, orders: vip.n }, 1);
  add("meeting", "اعمل اجتماع الصبح", 1, 20);
  add("purchases", "سجّل مشتريات اليوم", 1, 20);
  if (out.length < 5) add("focus", "خلّص جلسة شغل كاملة", 1, 20);
  const ins = db.prepare(`INSERT OR IGNORE INTO hq_missions (day, key, title, target, xp, manual, meta, created_at) VALUES (?,?,?,?,?,?,?,?)`);
  for (const m of out.slice(0, 5)) safe(() => ins.run(day, m.key, m.title, m.target, m.xp, m.manual, JSON.stringify(m.meta), now));
  return missionsFor(day);
}
export function missionsFor(day) {
  return all(`SELECT * FROM hq_missions WHERE day=? ORDER BY rowid`, day).map(m => ({ ...m, meta: safe(() => JSON.parse(m.meta || "{}"), {}) }));
}

// حساب التقدّم من حالة القاعدة الحالية
function measure(m, now) {
  const t0 = dayStart(now), meta = m.meta || {};
  switch (m.key) {
    case "incomplete": return cnt(`SELECT COUNT(*) c FROM orders WHERE id IN (${inList(meta.ids || [])}) AND status<>'ناقص'`, ...(meta.ids || []));
    case "confirm": return cnt(`SELECT COUNT(*) c FROM orders WHERE id IN (${inList(meta.ids || [])}) AND status NOT IN ('جديد','ناقص')`, ...(meta.ids || []));
    case "handoffs": return cnt(`SELECT COUNT(*) c FROM handoffs WHERE session_key IN (${inList(meta.keys || [])}) AND status<>'open'`, ...(meta.keys || []));
    case "meeting": return cnt(`SELECT COUNT(*) c FROM hq_meetings WHERE created_at >= ?`, t0);
    case "purchases": return cnt(`SELECT COUNT(*) c FROM stock_moves WHERE qty > 0 AND at >= ?`, t0) + cnt(`SELECT COUNT(*) c FROM procure_orders WHERE received_at >= ?`, t0);
    case "vip": return cnt(`SELECT COUNT(*) c FROM orders WHERE phone=? AND created_at >= ?`, meta.phone || "", t0) ? 1 : m.progress;
    default: return m.progress;   // يدوي (جلسة شغل / اتصال)
  }
}
export function updateMissions(now = Date.now()) {
  const day = dayKey(now), list = generateMissions(now);
  for (const m of list) {
    if (m.done_at) continue;
    const p = Math.min(m.target, Math.max(m.progress, measure(m, now)));
    if (p !== m.progress) { run(`UPDATE hq_missions SET progress=? WHERE day=? AND key=?`, p, day, m.key); m.progress = p; }
    if (p >= m.target) completeMission(m, now);
  }
  const fresh = missionsFor(day);
  if (fresh.length && fresh.every(m => m.done_at) && award("mall:" + day, 50, "خلّصت كل مهام اليوم", now)) {
    pushEvent("mission", "🏁 خلّصت كل مهام اليوم! +50", null, "mall:" + day, now);
    grantBadge("full_day", now);
  }
  return fresh;
}
function completeMission(m, now) {
  const day = dayKey(now);
  const r = run(`UPDATE hq_missions SET progress=target, done_at=? WHERE day=? AND key=? AND done_at IS NULL`, now, day, m.key);
  if (!r || !r.changes) return false;
  m.done_at = now;
  award(`m:${day}:${m.key}`, m.xp, "مهمة: " + m.title, now);
  pushEvent("mission", `✅ ${m.title} +${m.xp}`, null, `m:${day}:${m.key}`, now);
  return true;
}
// إنجاز يدوي (اتصال، جلسة شغل) — بس للمهام اليدوية
export function markMission(key, now = Date.now()) {
  const day = dayKey(now); generateMissions(now);
  const m = missionsFor(day).find(x => x.key === key);
  if (!m) return { ok: false, error: "مهمة مش موجودة اليوم" };
  if (!m.manual && key !== "focus") return { ok: false, error: "هاي المهمة بتنحسب تلقائياً من البيانات" };
  completeMission(m, now); return { ok: true };
}
export function focusDone(now = Date.now()) {
  const n = cnt(`SELECT COUNT(*) c FROM hq_xp WHERE ref LIKE ?`, `focus:${dayKey(now)}:%`);
  if (n >= 12) return { ok: false };   // سقف معقول باليوم
  award(`focus:${dayKey(now)}:${n + 1}`, 15, "جلسة شغل", now);
  markMission("focus", now); return { ok: true };
}

// ═══ الأوسمة ═══
export const BADGES = {
  orders100: { icon: "💯", name: "أول 100 طلب" },
  orders1000: { icon: "🏭", name: "1000 طلب" },
  streak7: { icon: "🔥", name: "7 أيام ورا بعض" },
  streak30: { icon: "🌋", name: "شهر كامل بلا انقطاع" },
  record_day: { icon: "📈", name: "يوم مبيعات قياسي" },
  zero_incomplete: { icon: "🧹", name: "يوم بلا طلبات ناقصة" },
  full_day: { icon: "🏁", name: "خلّصت كل مهام يوم" },
  first_meeting: { icon: "🤝", name: "أول اجتماع" },
  level5: { icon: "🎖️", name: "وصلت مستوى 5" }
};
function grantBadge(key, now) {
  const r = run(`INSERT OR IGNORE INTO hq_badges (key, at) VALUES (?, ?)`, key, now);
  if (!r || !r.changes) return false;
  const b = BADGES[key]; pushEvent("badge", `${b.icon} وسام جديد: ${b.name}`, null, "badge:" + key, now);
  award("badge:" + key, 25, "وسام: " + b.name, now);
  return true;
}
const salesByDay = (now) => {
  const t0 = dayStart(now);
  const today = one(`SELECT COUNT(*) c, COALESCE(SUM(total),0) s FROM orders WHERE status<>'ملغي' AND created_at >= ?`, t0) || { c: 0, s: 0 };
  const yday = one(`SELECT COUNT(*) c, COALESCE(SUM(total),0) s FROM orders WHERE status<>'ملغي' AND created_at >= ? AND created_at < ?`, t0 - DAY, t0) || { c: 0, s: 0 };
  const best = one(`SELECT MAX(s) s FROM (SELECT COALESCE(SUM(total),0) s FROM orders WHERE status<>'ملغي' AND created_at < ?
                    GROUP BY CAST((created_at + ${TZ}) / ${DAY} AS INTEGER))`, t0);
  return { today: { c: Number(today.c), s: r2(today.s) }, yday: { c: Number(yday.c), s: r2(yday.s) }, best: best && best.s != null ? r2(best.s) : null };
};
export function checkBadges(now = Date.now()) {
  const orders = cnt(`SELECT COUNT(*) c FROM orders WHERE status<>'ملغي'`);
  if (orders >= 100) grantBadge("orders100", now);
  if (orders >= 1000) grantBadge("orders1000", now);
  const st = streakInfo(now);
  if (st.best >= 7) grantBadge("streak7", now);
  if (st.best >= 30) grantBadge("streak30", now);
  const s = salesByDay(now);
  if (s.best != null && s.best > 0 && s.today.s > s.best) grantBadge("record_day", now);
  if (s.today.c > 0 && !cnt(`SELECT COUNT(*) c FROM orders WHERE status='ناقص' AND created_at >= ?`, now - 7 * DAY)) grantBadge("zero_incomplete", now);
  if (cnt(`SELECT COUNT(*) c FROM hq_meetings`)) grantBadge("first_meeting", now);
  if (levelInfo(totalXP()).level >= 5) grantBadge("level5", now);
}

// ═══ نقاط على أفعال حقيقية + الفعاليات الحيّة ═══
export function scan(now = Date.now()) {
  const t0 = dayStart(now);
  // 1) تغيّر حالة الطلبات (أول مرة بنشوف الطلب ⇒ بس بنسجّله)
  const rows = all(`SELECT o.id, o.status, s.status seen FROM orders o LEFT JOIN hq_order_seen s ON s.order_id=o.id WHERE o.created_at >= ?`, now - 30 * DAY);
  const up = db.prepare(`INSERT INTO hq_order_seen (order_id, status) VALUES (?, ?) ON CONFLICT(order_id) DO UPDATE SET status=excluded.status`);
  for (const r of rows) {
    if (r.seen === r.status) continue;
    if (r.seen != null && r.status !== "ملغي") award(`o:${r.id}:${r.status}`, 5, `طلب #${r.id} ⇐ ${r.status}`, now);
    safe(() => up.run(r.id, r.status));
  }
  // 2) مشتريات/استلام مخزون واجتماعات اليوم
  for (const m of all(`SELECT id FROM stock_moves WHERE qty > 0 AND at >= ?`, t0)) award("sm:" + m.id, 10, "استلام مخزون", now);
  for (const p of all(`SELECT id FROM procure_orders WHERE received_at >= ?`, t0)) award("po:" + p.id, 15, "استلام أمر شراء", now);
  for (const m of all(`SELECT id FROM hq_meetings WHERE created_at >= ?`, t0)) award("mt:" + m.id, 15, "اجتماع", now);

  // 3) فعاليات: طلبات جديدة
  const maxId = cnt(`SELECT COALESCE(MAX(id),0) c FROM orders`);
  const lastId = kvGet("last_order_id");
  if (lastId == null) kvSet("last_order_id", maxId);          // أول تشغيل: ما بنحتفل بالقديم
  else if (maxId > Number(lastId)) {
    const fresh = all(`SELECT id, page_name, total, status FROM orders WHERE id > ? AND status NOT IN ('ملغي') AND created_at >= ? ORDER BY id`, Number(lastId), now - 30 * 60000);   // بس الطازة (مش استيراد قديم)
    const avg = one(`SELECT AVG(total) a FROM orders WHERE status NOT IN ('ملغي','ناقص') AND created_at >= ? AND id <= ?`, now - 30 * DAY, Number(lastId));
    const big = Math.max(50, r2((avg && avg.a ? avg.a : 0) * 2));
    for (const o of fresh.filter(o => Number(o.total) >= big).slice(0, 3))
      pushEvent("big_order", `💰 طلبية كبيرة #${o.id}: ${r2(o.total)}د — ${o.page_name || ""}`.trim(), r2(o.total), "big:" + o.id, now);
    const normal = fresh.filter(o => Number(o.total) < big);
    if (normal.length === 1) pushEvent("order", `🎉 طلب جديد #${normal[0].id}: ${r2(normal[0].total)}د`, r2(normal[0].total), "ord:" + normal[0].id, now);
    else if (normal.length > 1) { const s = r2(normal.reduce((a, o) => a + Number(o.total || 0), 0));
      pushEvent("order", `🎉 ${normal.length} طلبات جديدة: ${s}د`, s, "ords:" + normal[normal.length - 1].id, now); }
    kvSet("last_order_id", maxId);
  }
  // 4) محطات مبيعات اليوم
  const s = salesByDay(now), dk = dayKey(now);
  if (s.yday.s > 0 && s.today.s > s.yday.s) pushEvent("milestone", `🚀 تعدّينا مبيعات مبارح: ${s.today.s}د مقابل ${s.yday.s}د`, s.today.s, "ms:yday:" + dk, now);
  const steps = [100, 250, 500, 1000, 2500, 5000, 10000].filter(x => s.today.s >= x);
  if (steps.length) { const m = steps[steps.length - 1]; pushEvent("milestone", `🏅 مبيعات اليوم عدّت ${m}د`, s.today.s, `ms:${dk}:${m}`, now); }
  // 5) مخزون قرب يخلص (مرة باليوم لكل صنف)
  const items = all(`SELECT i.id, i.name, i.reorder_point rp, COALESCE(SUM(m.qty),0) q FROM stock_items i LEFT JOIN stock_moves m ON m.item_id=i.id
                     WHERE i.active=1 GROUP BY i.id`);
  for (const i of items.filter(i => (Number(i.q) <= 0 && cnt(`SELECT COUNT(*) c FROM stock_moves WHERE item_id=?`, i.id)) || (i.rp > 0 && Number(i.q) <= i.rp)).slice(0, 3))
    pushEvent("stock", Number(i.q) <= 0 ? `📦 ${i.name} خلص من المخزون` : `📦 ${i.name} قرب يخلص (${r2(i.q)})`, r2(i.q), `low:${i.id}:${dk}`, now);
  // 6) دفعة تسليم من شركة التوصيل
  const lastWb = kvGet("last_delivered_at");
  if (lastWb == null) kvSet("last_delivered_at", now);
  else {
    const d = one(`SELECT COUNT(*) c, COALESCE(SUM(cod_amount),0) s, MAX(closed_at) mx FROM delivery_waybills WHERE status='تم التسليم' AND closed_at > ?`, Number(lastWb));
    if (d && d.c > 0) {
      pushEvent("delivery", `🚚 انسلّمت ${d.c} طلبية (${r2(d.s)}د تحصيل)`, r2(d.s), "dl:" + d.mx, now);
      award("dl:" + d.mx, 5 * Math.min(10, d.c), "تسليم طلبيات", now);
      kvSet("last_delivered_at", d.mx);
    }
  }
}

let lastTick = 0;
export function tick(now = Date.now(), force = false) {
  if (!force && now - lastTick < 15000) return;   // ما بنعيد الحساب أكثر من مرة كل 15ث
  lastTick = now;
  safe(() => scan(now)); safe(() => updateMissions(now)); safe(() => checkBadges(now));
}

export function todayNumbers(now = Date.now()) {
  const s = salesByDay(now);
  return { orders: s.today.c, sales: s.today.s, ydaySales: s.yday.s,
    incomplete: cnt(`SELECT COUNT(*) c FROM orders WHERE status='ناقص' AND created_at >= ?`, now - 7 * DAY),
    handoffs: cnt(`SELECT COUNT(*) c FROM handoffs WHERE status='open'`) };
}
export function state(since = 0, now = Date.now()) {
  const lv = levelInfo(totalXP());
  const events = all(`SELECT id, at, kind, text, amount FROM hq_engage_events WHERE id > ? ORDER BY id DESC LIMIT 8`, Number(since) || 0).reverse();
  const lastEvent = cnt(`SELECT COALESCE(MAX(id),0) c FROM hq_engage_events`);
  return { ok: true, day: dayKey(now), ...lv, streak: streakInfo(now),
    missions: missionsFor(dayKey(now)).map(m => ({ key: m.key, title: m.title, target: m.target, progress: m.progress, xp: m.xp, manual: !!m.manual, done: !!m.done_at })),
    badges: Object.entries(BADGES).map(([k, b]) => { const g = one(`SELECT at FROM hq_badges WHERE key=?`, k); return { key: k, ...b, at: g ? g.at : null }; }),
    events, lastEvent };
}
export function briefing(now = Date.now()) {
  const n = todayNumbers(now), ms = missionsFor(dayKey(now)).filter(m => !m.done_at);
  const parts = [`اليوم ${n.orders} طلب بـ${n.sales}د`];
  if (n.incomplete) parts.push(`${n.incomplete} ناقص`);
  if (n.handoffs) parts.push(`${n.handoffs} زبون بيستنى`);
  return { numbers: n, text: `صباح الخير! ${parts.join("، ")}. عندك ${ms.length} مهام اليوم${ms[0] ? `، أولها: ${ms[0].title}` : ""}.` };
}

export const router = Router();
router.use(express.json({ limit: "20kb" }));
router.get("/state", (req, res) => { tick(); res.json(state(req.query.since)); });
router.post("/enter", (req, res) => { const now = Date.now(); checkIn(now); tick(now, true);
  const st = state(1e15, now); res.json({ ...st, briefing: briefing(now), lastEvent: st.lastEvent }); });
router.post("/mission/:key/done", (req, res) => { const r = markMission(String(req.params.key)); tick(Date.now(), true); res.status(r.ok ? 200 : 400).json(r); });
router.post("/focus", (req, res) => { const r = focusDone(); tick(Date.now(), true); res.json(r); });
router.post("/action", (req, res) => {   // عملية مؤكّدة نُفّذت من المقر
  const ref = String(req.body?.ref || "").slice(0, 80); if (!ref) return res.status(400).json({ ok: false });
  res.json({ ok: award("act:" + ref, 10, "عملية مؤكّدة من المقر") });
});
