// ═══════════════════════════════════════════════════════════
// 🧑‍💼 الموارد البشرية بلس — 10 أدوات ذكية فوق بيانات الفريق الحقيقية
// بتقرأ من team_tasks / team_checklist / team_shifts / team_sop / activity_log /
// users / handoffs / messages / orders. لو جدول فاضي أو ناقص بنقول "البيانات ناقصة".
// ما في ولا رسالة بتنبعت لحدا: بس مسودّات، والمدير هو اللي بقرر.
// ═══════════════════════════════════════════════════════════
import { Router } from "express";
import express from "express";
import { db } from "../db/database.js";

export const slug = "hr-plus";
export const title = "الموارد البشرية بلس";
export const icon = "🧑‍💼";
export const router = Router();
router.use(express.json());

const TZ = 3 * 3600000, DAY = 864e5, HOUR = 36e5;
const r1 = (v) => Math.round((Number(v) || 0) * 10) / 10;
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

db.exec(`CREATE TABLE IF NOT EXISTS hr_plus_acks (
  id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, ref TEXT NOT NULL, note TEXT DEFAULT '', at INTEGER NOT NULL,
  UNIQUE(kind, ref))`);
db.exec(`CREATE TABLE IF NOT EXISTS hr_plus_task_done (
  task_id INTEGER PRIMARY KEY, assignee TEXT DEFAULT '', done_at INTEGER NOT NULL)`);

export function has(t) {
  try { return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t); } catch { return false; }
}
const missing = (note) => ({ ok: true, missing: true, note });
const jDay = (ms) => new Date(ms + TZ).toISOString().slice(0, 10);
const jHour = (ms) => new Date(ms + TZ).getUTCHours();
const jDow = (ms) => new Date(ms + TZ).getUTCDay();
const acked = (kind) => new Set(db.prepare("SELECT ref FROM hr_plus_acks WHERE kind=?").all(kind).map((r) => r.ref));

export function ack(kind, ref, note = "") {
  if (!kind || ref == null) return { ok: false, error: "kind/ref مطلوب" };
  db.prepare("INSERT OR REPLACE INTO hr_plus_acks (kind,ref,note,at) VALUES (?,?,?,?)").run(String(kind).slice(0, 30), String(ref).slice(0, 120), String(note).slice(0, 300), Date.now());
  return { ok: true };
}

// لقطة إنجاز المهام: team_tasks ما فيها done_at، فبنسجّل أول مرة شفنا المهمة "منجزة"
function snapDone(now) {
  if (!has("team_tasks")) return;
  try {
    db.prepare(`INSERT OR IGNORE INTO hr_plus_task_done (task_id, assignee, done_at)
      SELECT id, COALESCE(assignee,''), ? FROM team_tasks WHERE status='منجزة'`).run(now);
  } catch {}
}

// 1) ميزان الأحمال: مين محمّل فوق طاقته ومين فاضي + اقتراح نقل مهام
export function workload({ now = Date.now() } = {}) {
  if (!has("team_tasks")) return missing("جدول المهام (team_tasks) مش موجود — افتح صفحة الفريق مرة.");
  const today = jDay(now);
  const rows = db.prepare("SELECT id,title,assignee,status,priority,due_day,created_at FROM team_tasks WHERE status!='منجزة'").all();
  if (!rows.length) return missing("ما في مهام مفتوحة مسجّلة بصفحة الفريق — سجّل المهام عشان نقيس الأحمال.");
  const m = new Map();
  for (const t of rows) {
    const k = (t.assignee || "").trim() || "بدون مسؤول";
    const p = m.get(k) || { person: k, open: 0, high: 0, overdue: 0, score: 0, tasks: [] };
    p.open++; if (t.priority === "عالية") p.high++;
    const od = t.due_day && t.due_day < today; if (od) p.overdue++;
    p.score += (t.priority === "عالية" ? 3 : t.priority === "منخفضة" ? 1 : 2) + (od ? 2 : 0);
    p.tasks.push(t); m.set(k, p);
  }
  const people = [...m.values()].sort((a, b) => b.score - a.score);
  const named = people.filter((p) => p.person !== "بدون مسؤول");
  const avg = named.length ? named.reduce((s, p) => s + p.score, 0) / named.length : 0;
  for (const p of people) p.state = p.person === "بدون مسؤول" ? "يتيمة" : p.score > avg * 1.5 && p.score >= 6 ? "محمّل زيادة" : p.score < avg * 0.5 ? "عنده مجال" : "متوازن";
  const suggestions = [];
  const over = named.filter((p) => p.state === "محمّل زيادة"), light = named.filter((p) => p.state === "عنده مجال").sort((a, b) => a.score - b.score);
  for (const o of over) {
    const t = o.tasks.filter((x) => x.priority !== "عالية").sort((a, b) => a.created_at - b.created_at)[0];
    if (t && light[0]) suggestions.push(`انقل "${t.title}" من ${o.person} إلى ${light[0].person}`);
  }
  const orphan = m.get("بدون مسؤول");
  if (orphan) suggestions.push(`${orphan.open} مهمة بدون مسؤول — حدّد لكل وحدة اسم`);
  return { ok: true, people: people.map(({ tasks, ...p }) => p), avg_score: r1(avg), suggestions };
}

// 2) طابور المتأخر: مهام مرتبة حسب (تأخير × أولوية × عمر)
export function overdueQueue({ now = Date.now() } = {}) {
  if (!has("team_tasks")) return missing("جدول المهام (team_tasks) مش موجود.");
  const today = jDay(now), skip = acked("task");
  const rows = db.prepare("SELECT * FROM team_tasks WHERE status!='منجزة'").all();
  if (!rows.length) return missing("ما في مهام مفتوحة.");
  const items = rows.filter((t) => !skip.has(String(t.id))).map((t) => {
    const age = (now - t.created_at) / DAY;
    const late = t.due_day ? Math.round((Date.parse(today) - Date.parse(t.due_day)) / DAY) : null;
    const w = t.priority === "عالية" ? 3 : t.priority === "منخفضة" ? 1 : 2;
    const score = w * 10 + (late > 0 ? late * 5 : 0) + Math.min(age, 30) + (t.status === "جديدة" && age > 3 ? 10 : 0);
    const why = [late > 0 ? `متأخرة ${late} يوم` : late === 0 ? "مستحقة اليوم" : null, !t.due_day ? "بدون موعد" : null, t.status === "جديدة" && age > 3 ? "ما انبدت" : null, !t.assignee ? "بدون مسؤول" : null].filter(Boolean);
    return { id: t.id, title: t.title, assignee: t.assignee || "—", priority: t.priority, status: t.status, age_d: r1(age), late_d: late, score: Math.round(score), why: why.join(" · ") || "ضمن الوقت" };
  }).sort((a, b) => b.score - a.score);
  return { ok: true, items: items.slice(0, 50), late: items.filter((i) => i.late_d > 0).length, no_due: items.filter((i) => i.why.includes("بدون موعد")).length };
}

// 3) حاسبة التوظيف: كم موظف رد بتحتاج بكل ساعة (من الرسائل الواردة الحقيقية) + what-if نمو
export function staffing({ now = Date.now(), days = 28, capacity = 40, growth = 0 } = {}) {
  if (!has("messages")) return missing("جدول الرسائل مش موجود.");
  const rows = db.prepare("SELECT created_at FROM messages WHERE direction='in' AND created_at>=?").all(now - days * DAY);
  if (rows.length < 20) return missing(`الرسائل الواردة آخر ${days} يوم قليلة (${rows.length}) — ما بنقدر نحسب بدقة.`);
  const cap = Math.max(1, Number(capacity) || 40), g = 1 + (Number(growth) || 0) / 100;
  const hours = Array(24).fill(0);
  for (const r of rows) hours[jHour(r.created_at)]++;
  const perHour = hours.map((n, h) => { const avg = (n / days) * g; return { h, msgs: r1(avg), agents: avg ? Math.ceil(avg / cap) : 0 }; });
  const peak = [...perHour].sort((a, b) => b.msgs - a.msgs)[0];
  const busy = perHour.filter((x) => x.agents > 0);
  const agentHours = perHour.reduce((s, x) => s + x.agents, 0);
  return { ok: true, days, capacity: cap, growth_pct: Number(growth) || 0, per_hour: perHour, peak, agent_hours_per_day: agentHours,
    shifts_8h: Math.ceil(agentHours / 8), first_hour: busy[0]?.h ?? null, last_hour: busy.at(-1)?.h ?? null };
}

// 4) ساعة التحويلات: زباين حوّلهم البوت لموظف وما انسكّروا
export function handoffSla({ now = Date.now(), target_min = 30 } = {}) {
  if (!has("handoffs")) return missing("جدول التحويلات (handoffs) مش موجود.");
  const open = db.prepare("SELECT * FROM handoffs WHERE status='open' ORDER BY created_at ASC").all();
  const closed = db.prepare("SELECT created_at,updated_at FROM handoffs WHERE status='closed' AND created_at>=? AND updated_at>created_at").all(now - 30 * DAY);
  const dur = closed.map((c) => (c.updated_at - c.created_at) / 60000).sort((a, b) => a - b);
  const items = open.map((h) => {
    const m = Math.round((now - h.created_at) / 60000);
    return { ref: h.session_key, page: h.page_name || h.page_id, sender_id: h.sender_id, reason: h.reason || "—", snippet: (h.snippet || "").slice(0, 120), paused: !!h.paused, waiting_min: m, breach: m > target_min };
  }).sort((a, b) => (b.paused - a.paused) || (b.waiting_min - a.waiting_min));
  const reasons = {};
  for (const h of db.prepare("SELECT reason FROM handoffs WHERE created_at>=?").all(now - 30 * DAY)) { const k = h.reason || "بدون سبب"; reasons[k] = (reasons[k] || 0) + 1; }
  return { ok: true, target_min, open: items.length, breached: items.filter((i) => i.breach).length, paused_bot: items.filter((i) => i.paused).length,
    median_close_min: dur.length ? Math.round(dur[Math.floor(dur.length / 2)]) : null, closed_30d: dur.length, items,
    reasons: Object.entries(reasons).map(([reason, n]) => ({ reason, n })).sort((a, b) => b.n - a.n) };
}

// 5) نبض الفريق + إنذار الإرهاق: نشاط كل موظف، شغل بعد الدوام/الجمعة، وغياب مفاجئ
export function pulse({ now = Date.now(), start = 9, end = 21 } = {}) {
  if (!has("activity_log")) return missing("سجل النشاط (activity_log) مش موجود.");
  const rows = db.prepare("SELECT username,created_at FROM activity_log WHERE created_at>=? AND COALESCE(username,'')!=''").all(now - 28 * DAY);
  if (!rows.length) return missing("ما في نشاط مسجّل للموظفين آخر 4 أسابيع.");
  const m = new Map();
  for (const r of rows) {
    const p = m.get(r.username) || { user: r.username, last7: 0, prev21: 0, after: 0, friday: 0, total: 0, last: 0, days: new Set() };
    p.total++; p.last = Math.max(p.last, r.created_at); p.days.add(jDay(r.created_at));
    if (r.created_at >= now - 7 * DAY) p.last7++; else p.prev21++;
    const h = jHour(r.created_at); if (h < start || h >= end) p.after++;
    if (jDow(r.created_at) === 5) p.friday++;
    m.set(r.username, p);
  }
  const people = [...m.values()].map((p) => {
    const base = p.prev21 / 3, flags = [];
    const afterPct = pct(p.after, p.total);
    if (afterPct >= 30) flags.push(`${afterPct}% من شغله بعد الدوام — خطر إرهاق`);
    if (p.friday >= 3) flags.push("بشتغل أيام الجمعة");
    if (base >= 5 && p.last7 < base * 0.4) flags.push("نشاطه نازل بقوة هالأسبوع");
    if (now - p.last > 3 * DAY) flags.push(`غايب من ${Math.floor((now - p.last) / DAY)} يوم`);
    if (p.days.size >= 24) flags.push("ما أخد ولا يوم عطلة بـ4 أسابيع");
    return { user: p.user, last7: p.last7, weekly_avg_before: r1(base), after_hours_pct: afterPct, active_days_28: p.days.size, last_seen_h: Math.round((now - p.last) / HOUR), flags };
  }).sort((a, b) => b.flags.length - a.flags.length || b.last7 - a.last7);
  return { ok: true, hours: `${start}:00–${end}:00`, people, at_risk: people.filter((p) => p.flags.length).length };
}

// 6) انضباط التشيك ليست اليومية: تغطية الأيام، البنود اللي بتنتط دايماً
export function checklistDiscipline({ now = Date.now(), days = 30 } = {}) {
  if (!has("team_checklist")) return missing("جدول التشيك ليست (team_checklist) مش موجود.");
  const since = jDay(now - days * DAY);
  const rows = db.prepare("SELECT item,day,done FROM team_checklist WHERE day>=?").all(since);
  if (!rows.length) return missing(`ما في تشيك ليست مسجّلة آخر ${days} يوم.`);
  const byDay = new Map(), byItem = new Map();
  for (const r of rows) {
    const d = byDay.get(r.day) || { day: r.day, n: 0, done: 0 }; d.n++; d.done += r.done ? 1 : 0; byDay.set(r.day, d);
    const it = byItem.get(r.item) || { item: r.item, n: 0, miss: 0 }; it.n++; if (!r.done) it.miss++; byItem.set(r.item, it);
  }
  const daysArr = [...byDay.values()].sort((a, b) => b.day.localeCompare(a.day)).map((d) => ({ ...d, pct: pct(d.done, d.n) }));
  let streak = 0; for (const d of daysArr) { if (d.pct === 100) streak++; else break; }
  return { ok: true, days_logged: daysArr.length, days_window: days, coverage_pct: pct(daysArr.length, days),
    completion_pct: pct(rows.filter((r) => r.done).length, rows.length), full_streak: streak, recent: daysArr.slice(0, 14),
    most_skipped: [...byItem.values()].map((i) => ({ ...i, miss_pct: pct(i.miss, i.n) })).filter((i) => i.miss).sort((a, b) => b.miss_pct - a.miss_pct).slice(0, 10) };
}

// 7) فجوات تسليم الشفت: أيام فيها طلبات بس ما حدا كتب ملاحظة تسليم
export function handoverGaps({ now = Date.now(), days = 30 } = {}) {
  if (!has("team_shifts")) return missing("جدول ملاحظات الشفت (team_shifts) مش موجود.");
  if (!has("orders")) return missing("جدول الطلبات مش موجود.");
  const since = now - days * DAY;
  const ord = new Map();
  for (const o of db.prepare("SELECT created_at,total FROM orders WHERE created_at>=?").all(since)) {
    const d = jDay(o.created_at), x = ord.get(d) || { n: 0, money: 0 }; x.n++; x.money += Number(o.total) || 0; ord.set(d, x);
  }
  if (!ord.size) return missing(`ما في طلبات آخر ${days} يوم للمقارنة.`);
  const notes = new Map();
  for (const s of db.prepare("SELECT author,created_at FROM team_shifts WHERE created_at>=?").all(since)) {
    const d = jDay(s.created_at), x = notes.get(d) || { n: 0, authors: new Set() }; x.n++; if (s.author) x.authors.add(s.author); notes.set(d, x);
  }
  const gaps = [...ord.entries()].filter(([d]) => !notes.has(d)).map(([day, x]) => ({ day, orders: x.n, money: Math.round(x.money) })).sort((a, b) => b.orders - a.orders);
  const writers = {};
  for (const x of notes.values()) for (const a of x.authors) writers[a] = (writers[a] || 0) + 1;
  return { ok: true, busy_days: ord.size, days_with_notes: [...ord.keys()].filter((d) => notes.has(d)).length, gap_pct: pct(gaps.length, ord.size),
    gaps: gaps.slice(0, 20), writers: Object.entries(writers).map(([author, days]) => ({ author, days })).sort((a, b) => b.days - a.days) };
}

// 8) تدقيق الصلاحيات: حسابات أدمن نايمة أو ما استُخدمت أبداً (ثغرة أمان لما حدا يترك الشغل)
export function accessAudit({ now = Date.now() } = {}) {
  if (!has("users")) return missing("جدول المستخدمين مش موجود.");
  const cols = db.prepare("PRAGMA table_info(users)").all().map((c) => c.name);
  const users = db.prepare(`SELECT id,username,${cols.includes("role") ? "role" : "'admin' AS role"},created_at FROM users`).all();
  if (!users.length) return missing("ما في مستخدمين مسجّلين.");
  const last = new Map();
  if (has("activity_log")) for (const r of db.prepare("SELECT username, MAX(created_at) AS t, COUNT(*) AS n FROM activity_log GROUP BY username").all()) last.set(r.username, r);
  const skip = acked("access");
  const items = users.map((u) => {
    const a = last.get(u.username), idle = a ? Math.floor((now - a.t) / DAY) : null;
    const risk = !a ? "ما استخدم الحساب أبداً" : idle > 30 ? `نايم من ${idle} يوم` : null;
    return { id: u.id, username: u.username, role: u.role || "admin", actions: a?.n || 0, idle_days: idle, risk: risk && !skip.has(String(u.id)) ? risk : null };
  }).sort((a, b) => (!!b.risk - !!a.risk) || ((b.idle_days ?? 1e9) - (a.idle_days ?? 1e9)));
  const admins = items.filter((i) => i.role === "admin").length;
  return { ok: true, users: items, risky: items.filter((i) => i.risk).length, admins,
    advice: admins > 2 ? `في ${admins} حسابات بصلاحية أدمن كاملة — خلي الأدمن لشخص أو اثنين والباقي أدوار أقل.` : "" };
}

// 9) فجوات دليل الإجراءات (SOP): أكثر أسباب التحويل والإلغاء اللي ما إلها دليل مكتوب + أدلة قديمة
export function sopGaps({ now = Date.now() } = {}) {
  if (!has("team_sop")) return missing("جدول الإجراءات (team_sop) مش موجود.");
  const sops = db.prepare("SELECT id,title,content,updated_at FROM team_sop").all();
  const hay = sops.map((s) => (s.title + " " + (s.content || "")).toLowerCase()).join(" \n ");
  const topics = [];
  if (has("handoffs")) for (const r of db.prepare("SELECT reason AS t, COUNT(*) AS n FROM handoffs WHERE created_at>=? AND COALESCE(reason,'')!='' GROUP BY reason").all(now - 60 * DAY)) topics.push({ source: "تحويل لموظف", topic: r.t, n: r.n });
  if (has("orders")) for (const r of db.prepare("SELECT cancel_reason AS t, COUNT(*) AS n FROM orders WHERE created_at>=? AND COALESCE(cancel_reason,'')!='' GROUP BY cancel_reason").all(now - 60 * DAY)) topics.push({ source: "سبب إلغاء", topic: r.t, n: r.n });
  const words = (s) => String(s).toLowerCase().split(/[\s،,.؟?!:\-]+/).filter((w) => w.length >= 3);
  const uncovered = topics.filter((t) => !words(t.topic).some((w) => hay.includes(w))).sort((a, b) => b.n - a.n).slice(0, 10)
    .map((t) => ({ ...t, draft_title: `شو نعمل لما: ${t.topic}`, draft: `الموقف: ${t.topic} (صار ${t.n} مرة آخر 60 يوم)\n1) ...\n2) ...\nمين المسؤول: ...\nالرد المقترح على الزبون: ...` }));
  const stale = sops.filter((s) => now - s.updated_at > 90 * DAY).map((s) => ({ id: s.id, title: s.title, age_d: Math.floor((now - s.updated_at) / DAY) }));
  const thin = sops.filter((s) => String(s.content || "").length < 80).map((s) => ({ id: s.id, title: s.title, chars: String(s.content || "").length }));
  if (!sops.length && !topics.length) return missing("ما في أدلة إجراءات ولا أسباب تحويل/إلغاء مسجّلة بعد.");
  return { ok: true, sop_count: sops.length, topics_checked: topics.length, uncovered, stale, thin };
}

// 10) بطاقة الموظف + مسودة تقدير/جلسة 1:1 أسبوعية (من بياناته الحقيقية)
export function scorecards({ now = Date.now() } = {}) {
  snapDone(now);
  const people = new Map();
  const get = (n) => { const k = String(n || "").trim(); if (!k) return null; if (!people.has(k)) people.set(k, { name: k, done7: 0, open: 0, overdue: 0, actions7: 0, notes7: 0 }); return people.get(k); };
  const today = jDay(now);
  if (has("team_tasks")) for (const t of db.prepare("SELECT assignee,status,due_day FROM team_tasks WHERE status!='منجزة'").all()) { const p = get(t.assignee); if (p) { p.open++; if (t.due_day && t.due_day < today) p.overdue++; } }
  for (const d of db.prepare("SELECT assignee FROM hr_plus_task_done WHERE done_at>=?").all(now - 7 * DAY)) { const p = get(d.assignee); if (p) p.done7++; }
  if (has("activity_log")) for (const a of db.prepare("SELECT username, COUNT(*) n FROM activity_log WHERE created_at>=? GROUP BY username").all(now - 7 * DAY)) { const p = get(a.username); if (p) p.actions7 = a.n; }
  if (has("team_shifts")) for (const s of db.prepare("SELECT author, COUNT(*) n FROM team_shifts WHERE created_at>=? GROUP BY author").all(now - 7 * DAY)) { const p = get(s.author); if (p) p.notes7 = s.n; }
  if (!people.size) return missing("ما في موظفين مرتبطين بمهام أو نشاط أو ملاحظات شفت بعد.");
  const cards = [...people.values()].map((p) => {
    const score = Math.max(0, Math.min(100, 50 + p.done7 * 8 + p.notes7 * 3 + Math.min(p.actions7, 30) - p.overdue * 10));
    const wins = [p.done7 ? `خلّص ${p.done7} مهمة هالأسبوع` : null, p.notes7 ? `كتب ${p.notes7} ملاحظة تسليم شفت` : null].filter(Boolean);
    const asks = [p.overdue ? `في ${p.overdue} مهمة متأخرة — شو اللي معطّلها؟` : null, p.open > 6 ? `عنده ${p.open} مهمة مفتوحة — بدنا نخفف؟` : null, !p.notes7 ? "ما كتب ملاحظات تسليم — نتفق على عادة يومية؟" : null].filter(Boolean);
    const draft = `يا ${p.name} 👋\n${wins.length ? "شكراً إلك: " + wins.join("، ") + " 🙏" : "حابب نقعد ١٠ دقايق نراجع الأسبوع."}\n${asks.length ? "نحكي بجلستنا عن:\n- " + asks.join("\n- ") : "استمر هيك 💪"}`;
    return { ...p, score, wins, asks, draft };
  }).sort((a, b) => b.score - a.score);
  return { ok: true, cards, note: "عدد المهام المنجزة بيبلّش يتسجّل من أول مرة بتفتح هالصفحة (المهام ما فيها تاريخ إنجاز أصلاً)." };
}

const routes = { workload, overdue: overdueQueue, staffing, handoffs: handoffSla, pulse, checklist: checklistDiscipline, handover: handoverGaps, access: accessAudit, sop: sopGaps, scorecards };
for (const [k, fn] of Object.entries(routes)) {
  router.get("/" + k, (req, res) => {
    try { res.json(fn({ ...Object.fromEntries(Object.entries(req.query).map(([a, b]) => [a, Number(b)]).filter(([, b]) => Number.isFinite(b))) })); }
    catch (e) { console.error("hr-plus", k, e.message); res.status(500).json({ ok: false, error: e.message }); }
  });
}
router.post("/ack", (req, res) => { try { res.json(ack(req.body?.kind, req.body?.ref, req.body?.note)); } catch (e) { res.status(500).json({ ok: false, error: e.message }); } });

let started = false;
export async function start() {
  if (started) return; started = true;
  try {
    const bus = await import("./bus.js");
    bus.on?.("task.created", () => snapDone(Date.now()));
  } catch {}
  snapDone(Date.now());
}
