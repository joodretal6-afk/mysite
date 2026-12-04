// ═══════════════════════════════════════════════════════════
// 🧭 قاعة الاجتماعات بلس — 10 أدوات ذكية لهادي (تقارير/محاضر/KPI)
// كل الأرقام من جداول حقيقية. إذا البيانات ناقصة بنقول "ناقص" وما بنخترع.
// ما في إرسال تلقائي لأي زبون — كل شي مسودات للمالك.
// ═══════════════════════════════════════════════════════════
import { Router } from "express";
import { db } from "../db/database.js";

export const slug = "meetings-plus";
export const title = "قاعة الاجتماعات بلس";
export const icon = "🧭";

const DAY = 86400000;
const CANCEL = "ملغي", DONE = "تم التسليم";
const OPEN_ST = ["جديد", "ناقص", "تم التواصل"];

try {
  db.exec(`CREATE TABLE IF NOT EXISTS mplus_decisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    decision TEXT NOT NULL, owner TEXT DEFAULT '', due_at INTEGER,
    metric TEXT DEFAULT '', baseline REAL, status TEXT DEFAULT 'مفتوح',
    result_note TEXT DEFAULT '', created_at INTEGER NOT NULL, closed_at INTEGER
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS mplus_pulse (
    day TEXT PRIMARY KEY, events INTEGER DEFAULT 0, updated_at INTEGER
  )`);
} catch (e) { console.error("meetings-plus:", e && e.message); }

function hasTable(t) {
  try { return !!db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name=?`).get(t); } catch { return false; }
}
function all(sql, ...a) { try { return db.prepare(sql).all(...a); } catch { return []; } }
function one(sql, ...a) { try { return db.prepare(sql).get(...a); } catch { return undefined; } }
const r1 = (x) => Math.round((Number(x) || 0) * 10) / 10;
const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
const startOfDay = (ms) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };

// ── 1) كاشف الشذوذ اليومي: اليوم مقابل نفس اليوم بآخر 4 أسابيع ──
export function anomalies(now = Date.now()) {
  const t0 = startOfDay(now), elapsed = now - t0;
  const win = (a, b) => one(`SELECT COUNT(*) n, COALESCE(SUM(CASE WHEN status!=? THEN total END),0) rev,
      SUM(CASE WHEN status=? THEN 1 ELSE 0 END) canc FROM orders WHERE created_at>=? AND created_at<?`, CANCEL, CANCEL, a, b) || { n: 0, rev: 0, canc: 0 };
  const today = win(t0, now);
  const past = [1, 2, 3, 4].map((w) => win(t0 - w * 7 * DAY, t0 - w * 7 * DAY + elapsed));
  const base = past.filter((p) => p.n > 0);
  if (!base.length) return { ok: true, missing: "ما في طلبات بنفس اليوم بالأسابيع الماضية للمقارنة", today, items: [] };
  const avg = (k) => base.reduce((s, p) => s + (p[k] || 0), 0) / base.length;
  const items = [];
  const cmp = (label, k, cur, inverse) => {
    const a = avg(k); if (a <= 0 && !cur) return;
    const diff = a ? ((cur - a) / a) * 100 : 100;
    const bad = inverse ? diff > 30 : diff < -30;
    items.push({ metric: label, today: r1(cur), usual: r1(a), diff_pct: r1(diff), flag: bad ? "bad" : Math.abs(diff) > 30 ? "good" : "normal" });
  };
  cmp("عدد الطلبات لهلأ", "n", today.n);
  cmp("المبيعات لهلأ (د.أ)", "rev", today.rev);
  cmp("الإلغاءات لهلأ", "canc", today.canc || 0, true);
  const pages = all(`SELECT COALESCE(page_name,page_id,'?') p, COUNT(*) n FROM orders WHERE created_at>=? AND created_at<? GROUP BY p`, t0, now);
  const pagesPast = all(`SELECT COALESCE(page_name,page_id,'?') p, COUNT(*)*1.0/4 n FROM orders WHERE (` +
    [1, 2, 3, 4].map(() => `(created_at>=? AND created_at<?)`).join(" OR ") + `) GROUP BY p`,
    ...[1, 2, 3, 4].flatMap((w) => [t0 - w * 7 * DAY, t0 - w * 7 * DAY + elapsed]));
  const silent = pagesPast.filter((pp) => pp.n >= 2 && !pages.find((x) => x.p === pp.p)).map((pp) => ({ page: pp.p, usual: r1(pp.n) }));
  return { ok: true, weeks_compared: base.length, items, silent_pages: silent };
}

// ── 2) توقّع نهاية الشهر مقابل الأهداف ──
export function forecast(now = Date.now()) {
  const d = new Date(now), m0 = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  const m1 = new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime();
  const sofar = one(`SELECT COUNT(*) n, COALESCE(SUM(total),0) rev FROM orders WHERE status!=? AND created_at>=? AND created_at<?`, CANCEL, m0, now) || { n: 0, rev: 0 };
  const last14 = one(`SELECT COUNT(*) n, COALESCE(SUM(total),0) rev FROM orders WHERE status!=? AND created_at>=?`, CANCEL, now - 14 * DAY) || { n: 0, rev: 0 };
  const daysLeft = Math.max(0, (m1 - now) / DAY);
  const pace = { n: last14.n / 14, rev: last14.rev / 14 };
  const proj = { orders: Math.round(sofar.n + pace.n * daysLeft), revenue: Math.round(sofar.rev + pace.rev * daysLeft) };
  const goals = hasTable("goals") ? all(`SELECT id,title,target,metric,from_at,to_at FROM goals WHERE status='نشط'`) : [];
  const g = goals.map((x) => {
    const done = one(`SELECT COUNT(*) n, COALESCE(SUM(total),0) rev FROM orders WHERE status!=? AND created_at>=? AND created_at<?`, CANCEL, x.from_at || m0, Math.min(now, x.to_at || now)) || { n: 0, rev: 0 };
    const left = Math.max(0, ((x.to_at || m1) - now) / DAY);
    const cur = x.metric === "orders" ? done.n : done.rev;
    const p = cur + (x.metric === "orders" ? pace.n : pace.rev) * left;
    const need = left > 0 ? Math.max(0, (x.target - cur) / left) : 0;
    return { title: x.title, target: x.target, metric: x.metric, current: r1(cur), projected: r1(p), hit: p >= x.target, needed_per_day: r1(need) };
  });
  return { ok: true, so_far: { orders: sofar.n, revenue: r1(sofar.rev) }, pace_per_day: { orders: r1(pace.n), revenue: r1(pace.rev) }, days_left: r1(daysLeft), projection: proj, goals: g, missing: goals.length ? null : "ما في أهداف نشطة بجدول الأهداف — حطّ هدف عشان نقارن" };
}

// ── 3) طلبات عالقة (SLA): مفتوحة أكثر من 24 ساعة، مرتّبة حسب الأولوية ──
export function stuck(now = Date.now(), hours = 24) {
  const rows = all(`SELECT id, COALESCE(page_name,page_id) page, status, total, area, created_at FROM orders
    WHERE status IN (${OPEN_ST.map(() => "?").join(",")}) AND created_at < ? ORDER BY created_at ASC LIMIT 200`, ...OPEN_ST, now - hours * 3600000);
  const items = rows.map((o) => {
    const age = (now - o.created_at) / 3600000;
    const score = Math.round(Math.min(age, 168) / 1.68 * 0.6 + Math.min(Number(o.total) || 0, 100) * 0.4);
    return { id: o.id, page: o.page, status: o.status, total: o.total, area: o.area || "ناقص", age_h: Math.round(age), score };
  }).sort((a, b) => b.score - a.score);
  return { ok: true, count: items.length, value_at_risk: r1(items.reduce((s, x) => s + (Number(x.total) || 0), 0)), items: items.slice(0, 50) };
}

// ── 4) تسريب المحادثات: زبائن حكوا آخر 7 أيام وما طلبوا (عدد لكل صفحة، بدون أرقام) ──
export function chatLeak(now = Date.now(), days = 7) {
  const since = now - days * DAY;
  const rows = all(`SELECT COALESCE(m.page_name,m.page_id,'?') page, COUNT(DISTINCT m.sender_id) talkers,
      COUNT(DISTINCT CASE WHEN EXISTS (SELECT 1 FROM orders o WHERE o.sender_id=m.sender_id AND o.created_at>=?) THEN m.sender_id END) buyers
    FROM messages m WHERE m.direction='in' AND m.created_at>=? GROUP BY page ORDER BY talkers DESC`, since - DAY, since);
  if (!rows.length) return { ok: true, missing: "ما في رسائل واردة مسجّلة بهالفترة", items: [] };
  const items = rows.map((r) => ({ page: r.page, talkers: r.talkers, buyers: r.buyers, lost: r.talkers - r.buyers, conv_pct: r1(r.talkers ? r.buyers * 100 / r.talkers : 0) }));
  const tot = items.reduce((s, x) => ({ t: s.t + x.talkers, b: s.b + x.buyers }), { t: 0, b: 0 });
  const aov = one(`SELECT AVG(total) a FROM orders WHERE status!=? AND created_at>=?`, CANCEL, now - 30 * DAY)?.a || 0;
  return { ok: true, days, items, total_lost: tot.t - tot.b, conv_pct: r1(tot.t ? tot.b * 100 / tot.t : 0), lost_value_est: aov ? r1((tot.t - tot.b) * aov * 0.1) : null, note: "القيمة الضايعة = 10% من اللي ما طلبوا × متوسط الطلب (تقدير متحفّظ)" };
}

// ── 5) خريطة ساعات الذروة × أيام الأسبوع + أفضل وقت للإعلان والمناوبة ──
export function heatmap(now = Date.now(), days = 56) {
  const rows = all(`SELECT created_at FROM orders WHERE created_at>=?`, now - days * DAY);
  const grid = Array.from({ length: 7 }, () => Array(24).fill(0));
  for (const r of rows) { const d = new Date(r.created_at); grid[d.getDay()][d.getHours()]++; }
  const cells = []; grid.forEach((row, dw) => row.forEach((n, h) => cells.push({ dw, h, n })));
  cells.sort((a, b) => b.n - a.n);
  const msg = all(`SELECT created_at FROM messages WHERE direction='in' AND created_at>=?`, now - days * DAY);
  const mh = Array(24).fill(0); for (const m of msg) mh[new Date(m.created_at).getHours()]++;
  const oh = Array(24).fill(0); grid.forEach((row) => row.forEach((n, h) => { oh[h] += n; }));
  const gaps = mh.map((m, h) => ({ h, msgs: m, orders: oh[h], conv: m ? r1(oh[h] * 100 / m) : null })).filter((x) => x.msgs >= 5).sort((a, b) => (a.conv ?? 0) - (b.conv ?? 0)).slice(0, 3);
  return { ok: true, total: rows.length, grid, top: cells.slice(0, 5).filter((c) => c.n > 0), weak_hours: gaps, missing: rows.length ? null : "ما في طلبات بآخر 8 أسابيع" };
}

// ── 6) Cohort: الزبائن الجدد كل شهر وكم رجعوا بعد شهر/شهرين/3 ──
export function cohorts(now = Date.now()) {
  const rows = all(`SELECT phone, created_at FROM orders WHERE phone IS NOT NULL AND phone!='' AND status!=? ORDER BY created_at`, CANCEL);
  if (!rows.length) return { ok: true, missing: "الطلبات ما فيها أرقام هواتف لربط الزبون", items: [] };
  const first = new Map(), seen = new Map();
  const mk = (ms) => { const d = new Date(ms); return d.getFullYear() * 12 + d.getMonth(); };
  for (const r of rows) { const m = mk(r.created_at); if (!first.has(r.phone)) first.set(r.phone, m); const s = seen.get(r.phone) || new Set(); s.add(m); seen.set(r.phone, s); }
  const nowM = mk(now), by = new Map();
  for (const [p, m] of first) { if (nowM - m > 6) continue; const c = by.get(m) || { size: 0, back: [0, 0, 0] }; c.size++; const s = seen.get(p); [1, 2, 3].forEach((k, i) => { if (s.has(m + k)) c.back[i]++; }); by.set(m, c); }
  const items = [...by.entries()].sort((a, b) => a[0] - b[0]).map(([m, c]) => ({ month: `${Math.floor(m / 12)}-${String(m % 12 + 1).padStart(2, "0")}`, new_customers: c.size,
    m1: nowM - m >= 1 ? r1(c.back[0] * 100 / c.size) : null, m2: nowM - m >= 2 ? r1(c.back[1] * 100 / c.size) : null, m3: nowM - m >= 3 ? r1(c.back[2] * 100 / c.size) : null }));
  return { ok: true, items };
}

// ── 7) آلة "ماذا لو" مبنية على خط الأساس الحقيقي لآخر 30 يوم ──
export function whatIf(now = Date.now(), { cancel_cut = 0, aov_up = 0, orders_up = 0 } = {}) {
  const b = one(`SELECT COUNT(*) n, SUM(CASE WHEN status=? THEN 1 ELSE 0 END) c, COALESCE(SUM(CASE WHEN status!=? THEN total END),0) rev,
    AVG(CASE WHEN status!=? THEN total END) aov FROM orders WHERE created_at>=?`, CANCEL, CANCEL, CANCEL, now - 30 * DAY) || {};
  if (!b.n) return { ok: true, missing: "ما في طلبات آخر 30 يوم لبناء خط الأساس" };
  const cr = (b.c || 0) / b.n, aov = b.aov || 0;
  const n2 = b.n * (1 + orders_up / 100), cr2 = Math.max(0, cr * (1 - cancel_cut / 100)), aov2 = aov * (1 + aov_up / 100);
  const rev2 = n2 * (1 - cr2) * aov2;
  return { ok: true, baseline: { orders: b.n, cancel_pct: r1(cr * 100), aov: r1(aov), revenue: r1(b.rev) }, scenario: { orders: Math.round(n2), cancel_pct: r1(cr2 * 100), aov: r1(aov2), revenue: r1(rev2) }, delta_month: r1(rev2 - b.rev), delta_year: r1((rev2 - b.rev) * 12) };
}

// ── 8) سجل القرارات + متابعة أثرها (قرار → مسؤول → موعد → قياس قبل/بعد) ──
const METRICS = {
  orders_7d: (t) => one(`SELECT COUNT(*) v FROM orders WHERE status!=? AND created_at>=? AND created_at<?`, CANCEL, t - 7 * DAY, t)?.v || 0,
  revenue_7d: (t) => r1(one(`SELECT COALESCE(SUM(total),0) v FROM orders WHERE status!=? AND created_at>=? AND created_at<?`, CANCEL, t - 7 * DAY, t)?.v),
  cancel_pct_7d: (t) => { const x = one(`SELECT COUNT(*) n, SUM(CASE WHEN status=? THEN 1 ELSE 0 END) c FROM orders WHERE created_at>=? AND created_at<?`, CANCEL, t - 7 * DAY, t) || {}; return x.n ? r1(x.c * 100 / x.n) : 0; },
};
export function addDecision({ decision, owner = "", due_days = 7, metric = "" }, now = Date.now()) {
  if (!decision || !String(decision).trim()) throw new Error("نص القرار مطلوب");
  const base = METRICS[metric] ? METRICS[metric](now) : null;
  const info = db.prepare(`INSERT INTO mplus_decisions (decision,owner,due_at,metric,baseline,created_at) VALUES (?,?,?,?,?,?)`)
    .run(String(decision).slice(0, 500), String(owner).slice(0, 60), now + Number(due_days || 7) * DAY, METRICS[metric] ? metric : "", base, now);
  return { id: Number(info.lastInsertRowid) };
}
export function closeDecision(id, note = "", now = Date.now()) {
  return db.prepare(`UPDATE mplus_decisions SET status='منفّذ', result_note=?, closed_at=? WHERE id=?`).run(String(note).slice(0, 500), now, Number(id)).changes;
}
export function decisions(now = Date.now()) {
  const rows = all(`SELECT * FROM mplus_decisions ORDER BY status='منفّذ', due_at LIMIT 100`);
  const items = rows.map((d) => ({ ...d, overdue: d.status !== "منفّذ" && d.due_at < now, current: d.metric && METRICS[d.metric] ? METRICS[d.metric](now) : null }));
  return { ok: true, metrics: Object.keys(METRICS), open: items.filter((x) => x.status !== "منفّذ").length, overdue: items.filter((x) => x.overdue).length, items };
}

// ── 9) فحص ثقة البيانات: شو الناقص اللي بيخرب التقارير ──
export function dataHealth(now = Date.now()) {
  const checks = [];
  const add = (label, bad, total, fix) => checks.push({ label, bad, total, pct: total ? r1(bad * 100 / total) : 0, fix, level: !total ? "missing" : bad / total > 0.2 ? "bad" : bad ? "warn" : "ok" });
  const o = one(`SELECT COUNT(*) n, SUM(CASE WHEN total IS NULL OR total<=0 THEN 1 ELSE 0 END) nt, SUM(CASE WHEN area IS NULL OR area='' THEN 1 ELSE 0 END) na,
    SUM(CASE WHEN phone IS NULL OR phone='' THEN 1 ELSE 0 END) np FROM orders WHERE created_at>=?`, now - 30 * DAY) || {};
  add("طلبات بدون مبلغ", o.nt || 0, o.n || 0, "راجع الطلبات وحطّ المبلغ — بتخرب المبيعات ومتوسط الطلب");
  add("طلبات بدون منطقة", o.na || 0, o.n || 0, "المنطقة لازمة لتقارير المحافظات والتوصيل");
  add("طلبات بدون هاتف", o.np || 0, o.n || 0, "بدون هاتف ما بنقدر نحسب الزبائن الراجعين");
  const costs = one(`SELECT COUNT(*) n FROM product_costs WHERE cost>0`)?.n || 0;
  checks.push({ label: "تكاليف الأصناف", bad: costs ? 0 : 1, total: 1, pct: 0, fix: costs ? `${costs} صنف إله تكلفة` : "ما في ولا تكلفة — الربح الحقيقي مش محسوب", level: costs ? "ok" : "bad" });
  const stale = [["orders", "الطلبات"], ["messages", "الرسائل"], ["delivery_waybills", "بوالص التوصيل"], ["finance_expenses", "المصاريف"]].map(([t, l]) => {
    if (!hasTable(t)) return { table: l, last: null, days: null, level: "missing" };
    const last = one(`SELECT MAX(created_at) m FROM ${t}`)?.m;
    const d = last ? (now - last) / DAY : null;
    return { table: l, last, days: d == null ? null : r1(d), level: d == null ? "missing" : d > 7 ? "bad" : d > 2 ? "warn" : "ok" };
  });
  const score = Math.round(100 - checks.filter((c) => c.level !== "ok").length * 12 - stale.filter((s) => s.level !== "ok").length * 8);
  return { ok: true, score: Math.max(0, score), checks, freshness: stale };
}

// ── 10) جدول أعمال الاجتماع + مسودة محضر جاهزة (تجميع من كل ما سبق) ──
export function agenda(now = Date.now()) {
  const a = anomalies(now), f = forecast(now), s = stuck(now), c = chatLeak(now), d = decisions(now), h = dataHealth(now);
  const items = [];
  for (const x of a.items || []) if (x.flag === "bad") items.push({ prio: 1, topic: `${x.metric}: ${x.today} مقابل المعتاد ${x.usual} (${x.diff_pct}%)` });
  for (const p of a.silent_pages || []) items.push({ prio: 1, topic: `صفحة ${p.page} ساكتة اليوم (معدلها ${p.usual} طلب)` });
  if (s.count) items.push({ prio: 1, topic: `${s.count} طلب عالق أكثر من 24 ساعة بقيمة ${s.value_at_risk} د.أ` });
  for (const g of f.goals || []) if (!g.hit) items.push({ prio: 2, topic: `هدف "${g.title}" متوقع ${g.projected} من ${g.target} — بدنا ${g.needed_per_day} باليوم` });
  if (c.total_lost) items.push({ prio: 2, topic: `${c.total_lost} زبون حكى وما طلب آخر 7 أيام (تحويل ${c.conv_pct}%)` });
  if (d.overdue) items.push({ prio: 2, topic: `${d.overdue} قرار متأخر عن موعده` });
  for (const k of h.checks.filter((x) => x.level === "bad")) items.push({ prio: 3, topic: `بيانات: ${k.label} — ${k.fix}` });
  items.sort((x, y) => x.prio - y.prio);
  const date = dayKey(now);
  const memo = [`📋 محضر اجتماع ${date}`, `الوضع: ${f.so_far.orders} طلب هالشهر بمبيعات ${f.so_far.revenue} د.أ، المتوقع آخر الشهر ${f.projection.revenue} د.أ.`, "",
    "بنود النقاش:", ...items.map((x, i) => `${i + 1}. ${x.topic}`), "", "القرارات:", "- …", "المسؤول / الموعد:", "- …"].join("\n");
  return { ok: true, items, memo };
}

// ── اشتراك اختياري بالناقل (عدّاد نبض يومي) — idempotent ──
let _started = false;
export async function start() {
  if (_started) return; _started = true;
  try {
    const bus = await import("./bus.js");
    bus.on("*", () => { try { db.prepare(`INSERT INTO mplus_pulse (day,events,updated_at) VALUES (?,1,?) ON CONFLICT(day) DO UPDATE SET events=events+1, updated_at=excluded.updated_at`).run(dayKey(Date.now()), Date.now()); } catch {} });
  } catch (e) { console.error("meetings-plus start:", e && e.message); }
}

export const router = Router();
const wrap = (fn) => (req, res) => { try { res.json(fn(req)); } catch (e) { res.status(400).json({ ok: false, error: e.message }); } };
router.get("/anomalies", wrap(() => anomalies()));
router.get("/forecast", wrap(() => forecast()));
router.get("/stuck", wrap((q) => stuck(Date.now(), Math.max(1, Number(q.query.hours) || 24))));
router.get("/chat-leak", wrap(() => chatLeak()));
router.get("/heatmap", wrap(() => heatmap()));
router.get("/cohorts", wrap(() => cohorts()));
router.get("/what-if", wrap((q) => whatIf(Date.now(), { cancel_cut: Number(q.query.cancel_cut) || 0, aov_up: Number(q.query.aov_up) || 0, orders_up: Number(q.query.orders_up) || 0 })));
router.get("/decisions", wrap(() => decisions()));
router.post("/decisions", wrap((q) => ({ ok: true, ...addDecision(q.body || {}) })));
router.post("/decisions/:id/close", wrap((q) => ({ ok: true, changed: closeDecision(q.params.id, q.body?.note) })));
router.get("/data-health", wrap(() => dataHealth()));
router.get("/agenda", wrap(() => agenda()));

export default { slug, title, icon, router, start };
