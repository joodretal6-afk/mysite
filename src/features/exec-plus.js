// ═══════════════════════════════════════════════════════════
// 🧭 مكتب المدير+ (exec-plus) — 10 أدوات إضافية للسكرتارية والمستشارين
// كل الأرقام من جداول حقيقية. إذا البيانات ناقصة بنقول "ناقصة" وما بنخترع.
// ما في أي إرسال تلقائي للزباين — مسودات بس، والمدير بيبعت.
// ═══════════════════════════════════════════════════════════
import { Router } from "express";
import { db } from "../db/database.js";
import { inboxUrl } from "../brain/links.js";

export const slug = "exec-plus";
export const title = "مكتب المدير+";
export const icon = "🧭";
export const router = Router();

const H = 3600000, D = 86400000, TZ = 3 * H; // الأردن UTC+3
const CANCEL = "ملغي";
const r2 = (x) => Math.round((Number(x) || 0) * 100) / 100;
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);

function hasTable(t) {
  try { return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t); } catch { return false; }
}
function cols(t) { try { return db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name); } catch { return []; } }
const localDay = (ts) => new Date(ts + TZ).toISOString().slice(0, 10);
const localHour = (ts) => new Date(ts + TZ).getUTCHours();
const localDow = (ts) => new Date(ts + TZ).getUTCDay();
const dayStart = (ts) => { const d = new Date(ts + TZ); d.setUTCHours(0, 0, 0, 0); return d.getTime() - TZ; };

let _init = false;
export function init() {
  if (_init) return; _init = true;
  db.exec(`CREATE TABLE IF NOT EXISTS exec_decisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, why TEXT DEFAULT '',
    expect TEXT DEFAULT '', metric TEXT DEFAULT 'revenue', page_id TEXT DEFAULT '',
    decided_at INTEGER NOT NULL, review_days INTEGER DEFAULT 14,
    verdict TEXT DEFAULT '', created_at INTEGER NOT NULL)`);
  db.exec(`CREATE TABLE IF NOT EXISTS exec_promises (
    id INTEGER PRIMARY KEY AUTOINCREMENT, what TEXT NOT NULL, who TEXT DEFAULT '',
    to_whom TEXT DEFAULT '', due_at INTEGER NOT NULL, status TEXT DEFAULT 'open',
    done_at INTEGER, created_at INTEGER NOT NULL)`);
}
init();

function windowStats(from, to, pageId = "") {
  const q = `SELECT COUNT(*) n, COALESCE(SUM(CASE WHEN status<>? THEN total END),0) rev,
     SUM(CASE WHEN status=? THEN 1 ELSE 0 END) canc FROM orders WHERE created_at>=? AND created_at<? ${pageId ? "AND page_id=?" : ""}`;
  const a = [CANCEL, CANCEL, from, to]; if (pageId) a.push(pageId);
  const r = db.prepare(q).get(...a);
  return { orders: r.n || 0, revenue: r2(r.rev), cancelled: r.canc || 0, cancel_rate: pct(r.canc || 0, r.n || 0) };
}

// 1) 💸 أموال عالقة: طلبات جديدة/ناقصة ما تحركت — قيمة على الطاولة الآن
export function stuckMoney(now = Date.now(), hours = 12) {
  const rows = db.prepare(`SELECT id, page_name, status, total, area, created_at, messenger_url FROM orders
    WHERE status IN ('جديد','ناقص','بحاجة متابعة') AND created_at < ? AND created_at > ? ORDER BY total DESC LIMIT 200`)
    .all(now - hours * H, now - 30 * D);
  const items = rows.map((o) => ({ ...o, age_h: Math.round((now - o.created_at) / H), urgency: r2((o.total || 0) * Math.min(3, (now - o.created_at) / (24 * H))) }))
    .sort((a, b) => b.urgency - a.urgency);
  const byStatus = {};
  for (const o of items) { byStatus[o.status] = byStatus[o.status] || { n: 0, value: 0 }; byStatus[o.status].n++; byStatus[o.status].value = r2(byStatus[o.status].value + (o.total || 0)); }
  return { hours, total_value: r2(items.reduce((s, o) => s + (o.total || 0), 0)), count: items.length, by_status: byStatus, items: items.slice(0, 50) };
}

// 2) 📓 سجل القرارات + مراجعة قبل/بعد تلقائية
export function addDecision({ title, why = "", expect = "", metric = "revenue", page_id = "", decided_at, review_days = 14 }, now = Date.now()) {
  if (!title || !String(title).trim()) throw new Error("عنوان القرار مطلوب");
  const r = db.prepare(`INSERT INTO exec_decisions (title,why,expect,metric,page_id,decided_at,review_days,created_at) VALUES (?,?,?,?,?,?,?,?)`)
    .run(String(title).slice(0, 300), why, expect, metric, page_id || "", Number(decided_at) || now, Math.max(1, Math.min(90, Number(review_days) || 14)), now);
  return { id: r.lastInsertRowid };
}
export function setVerdict(id, verdict) { db.prepare("UPDATE exec_decisions SET verdict=? WHERE id=?").run(String(verdict || "").slice(0, 500), id); return { ok: true }; }
export function decisionsReview(now = Date.now()) {
  return db.prepare("SELECT * FROM exec_decisions ORDER BY decided_at DESC LIMIT 100").all().map((d) => {
    const w = d.review_days * D, t = d.decided_at;
    const before = windowStats(t - w, t, d.page_id);
    const elapsed = Math.min(now, t + w) - t;
    const after = elapsed > 0 ? windowStats(t, t + elapsed, d.page_id) : null;
    const scale = elapsed > 0 ? w / elapsed : 0;
    const due = now >= t + w;
    let delta = null;
    if (after && elapsed >= D) {
      const b = d.metric === "orders" ? before.orders : d.metric === "cancel_rate" ? before.cancel_rate : before.revenue;
      const a = d.metric === "orders" ? after.orders * scale : d.metric === "cancel_rate" ? after.cancel_rate : after.revenue * scale;
      delta = b ? r2(((a - b) / b) * 100) : null;
    }
    return { ...d, before, after, elapsed_days: r2(elapsed / D), review_due: due && !d.verdict, delta_pct: delta,
      note: before.orders === 0 ? "ما في طلبات قبل القرار للمقارنة — البيانات ناقصة" : elapsed < D ? "بدري: لازم يمر يوم على الأقل" : "" };
  });
}

// 3) ⏱️ متتبّع الوعود (SLA): وعدت مورد/موظف/شريك بإشي؟
export function addPromise({ what, who = "", to_whom = "", due_at }, now = Date.now()) {
  if (!what) throw new Error("الوعد مطلوب");
  const due = Number(due_at) || (due_at ? Date.parse(due_at) : now + D);
  const r = db.prepare("INSERT INTO exec_promises (what,who,to_whom,due_at,created_at) VALUES (?,?,?,?,?)").run(String(what).slice(0, 300), who, to_whom, due, now);
  return { id: r.lastInsertRowid };
}
export function closePromise(id, now = Date.now()) { db.prepare("UPDATE exec_promises SET status='done', done_at=? WHERE id=?").run(now, id); return { ok: true }; }
export function promisesBoard(now = Date.now()) {
  const all = db.prepare("SELECT * FROM exec_promises ORDER BY due_at ASC LIMIT 300").all();
  const open = all.filter((p) => p.status === "open").map((p) => ({ ...p, left_h: Math.round((p.due_at - now) / H), state: p.due_at < now ? "متأخر" : p.due_at - now < 24 * H ? "اليوم" : "قادم" }));
  const done = all.filter((p) => p.status === "done");
  const onTime = done.filter((p) => p.done_at <= p.due_at).length;
  // مهام الفريق المتأخرة (إذا الجدول موجود)
  let team = null;
  if (hasTable("team_tasks")) {
    const today = localDay(now);
    team = db.prepare(`SELECT id,title,assignee,priority,due_day,status FROM team_tasks WHERE due_day<>'' AND due_day<? AND status NOT IN ('منجزة','مكتملة','done') ORDER BY due_day LIMIT 30`).all(today);
  }
  return { open, overdue: open.filter((p) => p.state === "متأخر").length, done: done.length, on_time_rate: pct(onTime, done.length), team_overdue: team, team_missing: team === null };
}

// 4) 🚨 كاشف الشذوذ: اليوم لحد هالساعة مقابل نفس اليوم بآخر 4 أسابيع
export function anomalies(now = Date.now()) {
  const start = dayStart(now), upto = now - start;
  const pages = db.prepare("SELECT DISTINCT page_id, page_name FROM orders WHERE created_at > ? AND page_id IS NOT NULL").all(now - 35 * D);
  const out = [];
  const check = (pid, name) => {
    const today = windowStats(start, now, pid);
    const hist = [1, 2, 3, 4].map((w) => windowStats(start - w * 7 * D, start - w * 7 * D + upto, pid));
    const vals = hist.map((h) => h.orders), mean = vals.reduce((a, b) => a + b, 0) / 4;
    const sd = Math.sqrt(vals.reduce((s, v) => s + (v - mean) ** 2, 0) / 4) || Math.max(1, mean * 0.25);
    const z = r2((today.orders - mean) / sd);
    return { page_id: pid || "ALL", page_name: name || "كل الصفحات", today: today.orders, avg: r2(mean), z,
      flag: mean < 2 && today.orders < 2 ? "بيانات قليلة" : z <= -2 ? "هبوط غير طبيعي" : z >= 2 ? "ارتفاع غير طبيعي" : "طبيعي",
      cancel_today: today.cancel_rate };
  };
  out.push(check("", ""));
  for (const p of pages) out.push(check(p.page_id, p.page_name));
  // صمت الرسائل: صفحة كان فيها رسائل واردة وفجأة صفر آخر 6 ساعات
  const silent = db.prepare(`SELECT page_id, MAX(page_name) page_name, MAX(created_at) last_in, COUNT(*) n FROM messages WHERE direction='in' AND created_at > ? GROUP BY page_id`)
    .all(now - 7 * D).filter((p) => p.n >= 20 && now - p.last_in > 6 * H).map((p) => ({ ...p, silent_h: Math.round((now - p.last_in) / H) }));
  return { hour_local: localHour(now), items: out, silent_pages: silent };
}

// 5) 🔮 توقع آخر الشهر + الوتيرة المطلوبة للهدف
export function monthForecast(now = Date.now()) {
  const d = new Date(now + TZ), y = d.getUTCFullYear(), m = d.getUTCMonth();
  const mStart = Date.UTC(y, m, 1) - TZ, mEnd = Date.UTC(y, m + 1, 1) - TZ;
  const soFar = windowStats(mStart, now);
  // معامل أيام الأسبوع من آخر 8 أسابيع
  const rows = db.prepare(`SELECT created_at, total FROM orders WHERE status<>? AND created_at>=? AND created_at<?`).all(CANCEL, now - 56 * D, dayStart(now));
  const dow = Array(7).fill(0); for (const r of rows) dow[localDow(r.created_at)] += r.total || 0;
  const avgDay = rows.length ? dow.reduce((a, b) => a + b, 0) / 56 : 0;
  let remaining = 0, daysLeft = 0;
  for (let t = dayStart(now) + D; t < mEnd; t += D) { remaining += dow[localDow(t)] / 8; daysLeft++; }
  const todayExp = dow[localDow(now)] / 8; const todaySoFar = windowStats(dayStart(now), now).revenue;
  remaining += Math.max(0, todayExp - todaySoFar);
  const forecast = r2(soFar.revenue + remaining);
  let goal = null;
  try {
    const g = db.prepare(`SELECT * FROM goals WHERE status='نشط' AND metric='revenue' AND to_at>=? ORDER BY to_at LIMIT 1`).get(now);
    if (g) {
      const got = windowStats(g.from_at, now).revenue, leftDays = Math.max(1, Math.ceil((g.to_at - now) / D));
      goal = { title: g.title, target: g.target, achieved: got, gap: r2(g.target - got), need_per_day: r2(Math.max(0, g.target - got) / leftDays), current_per_day: r2(avgDay), on_track: avgDay * leftDays + got >= g.target };
    }
  } catch {}
  return { month: `${y}-${String(m + 1).padStart(2, "0")}`, so_far: soFar, forecast, days_left: daysLeft, avg_day_8w: r2(avgDay), history_missing: rows.length < 10, goal, goal_missing: !goal };
}

// 6) 💬 محادثات بلا رد (SLA الرد): زبون كتب وما حدا رد عليه
export function unanswered(now = Date.now(), slaMin = 15) {
  const rows = db.prepare(`SELECT page_id, MAX(page_name) page_name, sender_id,
      MAX(CASE WHEN direction='in' THEN created_at END) last_in, MAX(CASE WHEN direction='out' THEN created_at END) last_out
    FROM messages WHERE created_at > ? GROUP BY page_id, sender_id`).all(now - 48 * H);
  const items = rows.filter((r) => r.last_in && (!r.last_out || r.last_out < r.last_in) && now - r.last_in > slaMin * 60000)
    .map((r) => ({ page_id: r.page_id, page_name: r.page_name, sender_id: r.sender_id, wait_min: Math.round((now - r.last_in) / 60000) }))
    .sort((a, b) => a.wait_min - b.wait_min);
  // هل عنده طلب سابق؟ (زبون قديم = أولوية)
  const prev = db.prepare("SELECT COUNT(*) n, COALESCE(SUM(total),0) s FROM orders WHERE sender_id=? AND status<>?");
  for (const it of items) { const p = prev.get(it.sender_id, CANCEL); it.past_orders = p.n; it.past_value = r2(p.s); it.priority = (p.n ? 2 : 1) * (it.wait_min < 180 ? 2 : 1); it.url = inboxUrl(it.page_id, it.sender_id); }
  items.sort((a, b) => b.priority - a.priority || a.wait_min - b.wait_min);
  return { sla_min: slaMin, count: items.length, items: items.slice(0, 60) };
}

// 7) 🕳️ كاشف تسريب الإلغاء: وين بنخسر (منطقة/صفحة/سبب)
export function cancelLeaks(now = Date.now(), days = 30) {
  const from = now - days * D;
  const by = (col) => db.prepare(`SELECT COALESCE(NULLIF(${col},''),'غير محدد') k, COUNT(*) n, SUM(CASE WHEN status=? THEN 1 ELSE 0 END) c,
      COALESCE(SUM(CASE WHEN status=? THEN total END),0) lost FROM orders WHERE created_at>=? GROUP BY k HAVING n>=3 ORDER BY lost DESC LIMIT 15`)
    .all(CANCEL, CANCEL, from).map((r) => ({ key: r.k, orders: r.n, cancelled: r.c, rate: pct(r.c, r.n), lost: r2(r.lost) }));
  const all = windowStats(from, now);
  const reasons = cols("orders").includes("cancel_reason") ? by("cancel_reason").filter((r) => r.cancelled) : null;
  let returns = null;
  if (hasTable("delivery_waybills")) {
    returns = db.prepare(`SELECT area k, COUNT(*) n, SUM(CASE WHEN status IN ('مرتجع','رفض عند الاستلام','ضايع') THEN 1 ELSE 0 END) r, COALESCE(SUM(fee),0) fee
      FROM delivery_waybills WHERE shipped_at>=? GROUP BY area HAVING n>=3 ORDER BY r DESC LIMIT 10`).all(from)
      .map((x) => ({ area: x.k, shipped: x.n, returned: x.r, rate: pct(x.r, x.n) }));
  }
  const areas = by("area").map((a) => ({ ...a, vs_avg: all.cancel_rate != null && a.rate != null ? r2(a.rate - all.cancel_rate) : null }));
  return { days, overall: all, by_area: areas, by_page: by("page_name"), by_reason: reasons, reason_missing: !reasons || !reasons.length, courier_returns: returns };
}

// 8) 🧱 مخاطر التركّز: لو انسكّرت صفحة/وقف صنف — قديش بنخسر
export function concentration(now = Date.now(), days = 60) {
  const from = now - days * D;
  const rows = db.prepare("SELECT page_name, area, order_string, total FROM orders WHERE created_at>=? AND status<>?").all(from, CANCEL);
  const tot = rows.reduce((s, r) => s + (r.total || 0), 0);
  const agg = (key) => {
    const m = new Map(); for (const r of rows) { const k = key(r) || "غير محدد"; m.set(k, (m.get(k) || 0) + (r.total || 0)); }
    const list = [...m].map(([k, v]) => ({ key: k, revenue: r2(v), share: pct(v, tot) })).sort((a, b) => b.revenue - a.revenue);
    const hhi = Math.round(list.reduce((s, x) => s + ((x.share || 0) ** 2), 0));
    return { hhi, risk: hhi > 5000 ? "خطر عالي" : hhi > 2500 ? "متوسط" : "موزّع", top: list.slice(0, 8) };
  };
  const firstItem = (s) => String(s || "").split(/[,،+\n]/)[0].replace(/[\d.×x*]+/g, "").trim().slice(0, 40);
  return { days, total: r2(tot), orders: rows.length, pages: agg((r) => r.page_name), areas: agg((r) => r.area), products: agg((r) => firstItem(r.order_string)),
    note: "HHI فوق 2500 يعني الشركة معتمدة على عدد قليل — صفحة وحدة لو انحظرت بتوقع المبيعات" };
}

// 9) 🧮 حاسبة "ماذا لو" مبنية على أرقام آخر 30 يوم
export function whatIfBase(now = Date.now()) {
  const from = now - 30 * D, w = windowStats(from, now);
  const delivered = db.prepare("SELECT COUNT(*) n FROM orders WHERE created_at>=? AND status='تم التسليم'").get(from).n;
  let ads = null, fixed = null;
  if (hasTable("finance_expenses")) {
    const e = db.prepare(`SELECT COALESCE(SUM(CASE WHEN category LIKE '%علان%' THEN amount END),0) ads, COALESCE(SUM(CASE WHEN category NOT LIKE '%علان%' THEN amount END),0) other, COUNT(*) n FROM finance_expenses WHERE spent_at>=?`).get(from);
    if (e.n) { ads = r2(e.ads); fixed = r2(e.other); }
  }
  return { orders: w.orders, revenue: w.revenue, aov: w.orders - w.cancelled ? r2(w.revenue / (w.orders - w.cancelled)) : 0, cancel_rate: w.cancel_rate,
    delivered, ads_spend: ads, other_expenses: fixed, expenses_missing: ads === null, margin_missing: true /* هامش الربح يدخله المدير */ };
}
export function whatIf(base, { price_pct = 0, cancel_pp = 0, orders_pct = 0, margin_pct = 35, ads_pct = 0 } = {}) {
  const ok = (x) => Number(x) || 0;
  const gross = base.orders, cr = (base.cancel_rate || 0) / 100;
  const calc = (p, c, o, a) => {
    const n = gross * (1 + o / 100), kept = n * (1 - Math.max(0, Math.min(1, cr + c / 100)));
    const aov = base.aov * (1 + p / 100), rev = kept * aov;
    const unitCost = base.aov * (1 - ok(margin_pct) / 100);
    const profit = rev - kept * unitCost - (base.ads_spend || 0) * (1 + a / 100) - (base.other_expenses || 0);
    return { orders_kept: Math.round(kept), revenue: r2(rev), profit: r2(profit) };
  };
  const now = calc(0, 0, 0, 0), next = calc(ok(price_pct), ok(cancel_pp), ok(orders_pct), ok(ads_pct));
  return { now, next, delta_profit: r2(next.profit - now.profit), delta_revenue: r2(next.revenue - now.revenue), assumed_margin_pct: ok(margin_pct) };
}

// 10) 📝 مسودة إيجاز أسبوعي + أسئلة جاهزة للفريق (نص للنسخ — بدون إرسال)
export function weeklyBrief(now = Date.now()) {
  const cur = windowStats(now - 7 * D, now), prev = windowStats(now - 14 * D, now - 7 * D);
  const ch = (a, b) => (b ? `${a >= b ? "+" : ""}${r2(((a - b) / b) * 100)}%` : "بدون مقارنة");
  const stuck = stuckMoney(now), un = unanswered(now), leaks = cancelLeaks(now, 14), fc = monthForecast(now), pr = promisesBoard(now);
  const hand = hasTable("handoffs") ? db.prepare("SELECT COUNT(*) n FROM handoffs WHERE status='open'").get().n : null;
  const worstArea = leaks.by_area.filter((a) => a.vs_avg > 5)[0];
  const lines = [
    `📊 إيجاز الأسبوع (${localDay(now - 7 * D)} → ${localDay(now)})`,
    `• الطلبات: ${cur.orders} (${ch(cur.orders, prev.orders)}) — المبيعات: ${cur.revenue} د.أ (${ch(cur.revenue, prev.revenue)})`,
    `• نسبة الإلغاء: ${cur.cancel_rate ?? "—"}% (الأسبوع الماضي ${prev.cancel_rate ?? "—"}%)`,
    `• توقع الشهر: ${fc.forecast} د.أ${fc.goal ? ` — الهدف ${fc.goal.target} والمطلوب ${fc.goal.need_per_day} د.أ/يوم` : " — ما في هدف شهري مسجّل"}`,
    `• أموال عالقة بطلبات ما تحركت: ${stuck.total_value} د.أ (${stuck.count} طلب)`,
    `• محادثات بلا رد الآن: ${un.count}${hand != null ? ` — تحويلات مفتوحة: ${hand}` : ""}`,
    `• وعود متأخرة: ${pr.overdue}`,
  ];
  const questions = [];
  if (stuck.count) questions.push(`للمبيعات: مين ماسك الـ${stuck.count} طلب العالقين؟ وليش ما تأكدوا؟`);
  if (worstArea) questions.push(`للتوصيل: ليش الإلغاء بـ«${worstArea.key}» أعلى من المعدل بـ${worstArea.vs_avg} نقطة؟`);
  if (un.count) questions.push(`لخدمة العملاء: في ${un.count} زبون ما انرد عليهم — شو الخطة لتغطية الوقت هاد؟`);
  if (cur.revenue < prev.revenue) questions.push(`للتسويق: المبيعات نزلت ${ch(cur.revenue, prev.revenue)} — شو تغيّر بالإعلانات؟`);
  if (fc.goal && !fc.goal.on_track) questions.push(`للكل: الهدف مش ماشي — بدنا ${fc.goal.need_per_day} د.أ يومياً، مين عنده فكرة سريعة؟`);
  if (!questions.length) questions.push("الأمور ماشية — اسأل الفريق: شو أكبر عائق بتواجهوه هالأسبوع؟");
  return { text: lines.join("\n"), questions, cur, prev };
}

// ── API ──
const wrap = (fn) => (req, res) => { try { res.json({ ok: true, ...fn(req) }); } catch (e) { res.status(400).json({ ok: false, error: e.message }); } };
router.get("/stuck", wrap((q) => stuckMoney(Date.now(), Math.max(1, Number(q.query.hours) || 12))));
router.get("/decisions", wrap(() => ({ items: decisionsReview() })));
router.post("/decisions", wrap((q) => addDecision(q.body || {})));
router.post("/decisions/:id/verdict", wrap((q) => setVerdict(Number(q.params.id), q.body?.verdict)));
router.get("/promises", wrap(() => promisesBoard()));
router.post("/promises", wrap((q) => addPromise(q.body || {})));
router.post("/promises/:id/done", wrap((q) => closePromise(Number(q.params.id))));
router.get("/anomalies", wrap(() => anomalies()));
router.get("/forecast", wrap(() => monthForecast()));
router.get("/unanswered", wrap((q) => unanswered(Date.now(), Math.max(1, Number(q.query.sla) || 15))));
router.get("/leaks", wrap((q) => cancelLeaks(Date.now(), Math.min(180, Math.max(7, Number(q.query.days) || 30)))));
router.get("/concentration", wrap(() => concentration()));
router.get("/whatif", wrap((q) => { const base = whatIfBase(); return { base, result: whatIf(base, q.query) }; }));
router.get("/brief", wrap(() => weeklyBrief()));

// اشتراك اختياري بالناقل: أي قرار من مكان ثاني بنعلّم عليه — idempotent
let _started = false;
export async function start() {
  if (_started) return; _started = true;
  try {
    const bus = await import("./bus.js");
    bus.on("order.status", () => {}); // جاهز للتوسعة؛ ما في إرسال تلقائي
  } catch {}
}
