// ═══════════════════════════════════════════════════════════
// 🛰️ التشغيل والجودة بلس — 10 أدوات ذكية فوق البيانات الحقيقية (بدون أرقام وهمية)
// كل أداة بتقرأ من الجداول الموجودة؛ لو الجدول فاضي أو مش موجود بنقول "البيانات ناقصة".
// ما في أي رسالة بتنبعت للزبون: بس مسودّات جاهزة، والمدير هو اللي ببعت.
// ═══════════════════════════════════════════════════════════
import { Router } from "express";
import express from "express";
import { db } from "../db/database.js";

export const slug = "ops-plus";
export const title = "التشغيل والجودة بلس";
export const icon = "🛰️";
export const router = Router();
router.use(express.json());

const TZ = 3 * 3600000, DAY = 864e5, HOUR = 36e5;
const r1 = (v) => Math.round((Number(v) || 0) * 10) / 10;
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const CANCEL = ["ملغي", "مرتجع"];
const DONE = ["تم التسليم", "مكتملة", "مكتمل", "تم التوصيل"];
const OPEN = ["جديد", "تم التواصل"];

db.exec(`CREATE TABLE IF NOT EXISTS ops_plus_acks (
  id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, ref TEXT NOT NULL, note TEXT DEFAULT '', at INTEGER NOT NULL,
  UNIQUE(kind, ref))`);
db.exec(`CREATE TABLE IF NOT EXISTS ops_plus_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, entity_id TEXT, at INTEGER NOT NULL)`);

export function has(t) {
  try { return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t); } catch { return false; }
}
function cols(t) { try { return db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name); } catch { return []; } }
const missing = (what) => ({ ok: true, missing: true, note: `البيانات ناقصة: ${what}` });
const ph = (a) => a.map(() => "?").join(",");
const ms = (v) => { const n = Number(v) || 0; return n && n < 1e12 ? n * 1000 : n; };   // يتحمل ثواني أو ملي
const jDate = (t) => new Date(ms(t) + TZ);
const acked = (kind) => new Set(db.prepare("SELECT ref FROM ops_plus_acks WHERE kind=?").all(kind).map((r) => r.ref));

// ═══ 1) ⏱️ ساعة توقيت الطلبات (SLA): طابور مرتب بالأولوية = عمر الطلب × قيمته ═══
export function slaQueue({ now = Date.now(), slaHours = 2 } = {}) {
  if (!has("orders")) return missing("جدول الطلبات");
  const rows = db.prepare(`SELECT id,page_name,area,total,status,created_at,address_level FROM orders WHERE status IN (${ph(OPEN)}) ORDER BY created_at ASC LIMIT 500`).all(...OPEN);
  if (!rows.length) return { ok: true, items: [], buckets: {}, note: "ما في طلبات مفتوحة هسه 👌" };
  const done = acked("sla");
  const items = rows.filter((o) => !done.has(String(o.id))).map((o) => {
    const ageH = Math.max(0, (now - ms(o.created_at)) / HOUR);
    const breach = ageH > slaHours;
    const score = r1(ageH * (1 + (Number(o.total) || 0) / 20) * (o.status === "جديد" ? 1.5 : 1) * (/ناقص|غير/.test(o.address_level || "") ? 1.3 : 1));
    return { id: o.id, page: o.page_name, area: o.area, total: o.total, status: o.status, age_h: r1(ageH), breach, score,
      why: [breach ? `متأخر ${r1(ageH - slaHours)} ساعة عن الهدف` : "ضمن الوقت", o.status === "جديد" ? "لسا ما حدا تواصل" : "", /ناقص|غير/.test(o.address_level || "") ? "العنوان ناقص" : ""].filter(Boolean).join(" · ") };
  }).sort((a, b) => b.score - a.score);
  const buckets = { "أقل من ساعة": 0, "1-2 ساعة": 0, "2-6 ساعات": 0, "6-24 ساعة": 0, "أكثر من يوم": 0 };
  for (const i of items) buckets[i.age_h < 1 ? "أقل من ساعة" : i.age_h < 2 ? "1-2 ساعة" : i.age_h < 6 ? "2-6 ساعات" : i.age_h < 24 ? "6-24 ساعة" : "أكثر من يوم"]++;
  return { ok: true, sla_hours: slaHours, breached: items.filter((i) => i.breach).length, money_waiting: r2(items.reduce((s, i) => s + (Number(i.total) || 0), 0)), buckets, items: items.slice(0, 60) };
}

// ═══ 2) 🔥 خريطة الضغط: الطلبات والرسائل حسب اليوم × الساعة + اقتراح أوقات الدوام ═══
export function loadHeatmap({ days = 28, now = Date.now() } = {}) {
  if (!has("orders")) return missing("جدول الطلبات");
  const since = now - days * DAY;
  const grid = Array.from({ length: 7 }, () => Array(24).fill(0));
  const os = db.prepare("SELECT created_at FROM orders WHERE created_at >= ?").all(since);
  for (const o of os) { const d = jDate(o.created_at); grid[d.getUTCDay()][d.getUTCHours()]++; }
  const msg = Array(24).fill(0);
  if (has("messages")) for (const m of db.prepare("SELECT created_at FROM messages WHERE direction='in' AND created_at >= ?").all(since)) msg[jDate(m.created_at).getUTCHours()]++;
  if (!os.length) return { ok: true, missing: true, note: `البيانات ناقصة: ما في طلبات آخر ${days} يوم`, grid, msg_by_hour: msg };
  const byHour = Array(24).fill(0).map((_, h) => grid.reduce((s, d) => s + d[h], 0));
  const peak = byHour.map((n, h) => ({ h, n })).sort((a, b) => b.n - a.n).slice(0, 3);
  const dayNames = ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
  const byDay = grid.map((r, i) => ({ day: dayNames[i], n: r.reduce((a, b) => a + b, 0) }));
  // أقصر نافذة 8 ساعات بتغطي أكبر نسبة طلبات
  let best = { start: 0, share: 0 }; const tot = byHour.reduce((a, b) => a + b, 0);
  for (let s = 0; s < 24; s++) { let c = 0; for (let k = 0; k < 8; k++) c += byHour[(s + k) % 24]; if (c > best.share) best = { start: s, share: c }; }
  return { ok: true, total: tot, grid, by_hour: byHour, msg_by_hour: msg, by_day: byDay, peak_hours: peak,
    shift_hint: `أفضل دوام 8 ساعات: من ${best.start}:00 لـ ${(best.start + 8) % 24}:00 بيغطي ${Math.round(best.share / tot * 100)}% من الطلبات` };
}

// ═══ 3) 🕳️ كاشف التسريب: وين بنخسر طلبات (إلغاء/مرتجع) حسب الصفحة والمنطقة والسبب ═══
export function cancelLeaks({ days = 60, now = Date.now(), minOrders = 3 } = {}) {
  if (!has("orders")) return missing("جدول الطلبات");
  const since = now - days * DAY;
  const rows = db.prepare("SELECT page_name,area,status,total,cancel_reason FROM orders WHERE created_at >= ?").all(since);
  if (!rows.length) return { ok: true, missing: true, note: `البيانات ناقصة: ما في طلبات آخر ${days} يوم` };
  const group = (key) => {
    const m = new Map();
    for (const o of rows) { const k = (o[key] || "غير محدد").trim() || "غير محدد"; const g = m.get(k) || { key: k, n: 0, lost: 0, lost_money: 0 }; g.n++; if (CANCEL.includes(o.status)) { g.lost++; g.lost_money += Number(o.total) || 0; } m.set(k, g); }
    return [...m.values()].filter((g) => g.n >= minOrders).map((g) => ({ ...g, lost_money: r2(g.lost_money), rate: Math.round(g.lost / g.n * 100) })).sort((a, b) => b.lost_money - a.lost_money);
  };
  const lost = rows.filter((o) => CANCEL.includes(o.status));
  const reasons = new Map();
  for (const o of lost) { const k = (o.cancel_reason || "").trim() || "بدون سبب مسجّل"; reasons.set(k, (reasons.get(k) || 0) + 1); }
  const overall = Math.round(lost.length / rows.length * 100);
  const byArea = group("area"), byPage = group("page_name");
  const hot = [...byArea.map((g) => ({ ...g, dim: "منطقة" })), ...byPage.map((g) => ({ ...g, dim: "صفحة" }))].filter((g) => g.rate >= overall + 10 && g.lost >= 2);
  return { ok: true, days, orders: rows.length, lost: lost.length, rate: overall, lost_money: r2(lost.reduce((s, o) => s + (Number(o.total) || 0), 0)),
    by_area: byArea.slice(0, 15), by_page: byPage.slice(0, 15), reasons: [...reasons].map(([k, n]) => ({ reason: k, n })).sort((a, b) => b.n - a.n),
    no_reason_pct: lost.length ? Math.round((reasons.get("بدون سبب مسجّل") || 0) / lost.length * 100) : 0,
    hotspots: hot.map((g) => `${g.dim} «${g.key}»: إلغاء ${g.rate}% (المعدل ${overall}%) — خسارة ${r2(g.lost_money)} د.أ`) };
}

// ═══ 4) 📍 طلبات عناوينها ضعيفة + مسودة رسالة تأكيد (المدير ببعتها بإيده) ═══
export function addressRisk({ now = Date.now() } = {}) {
  if (!has("orders")) return missing("جدول الطلبات");
  if (!cols("orders").includes("address_level")) return missing("عمود تقييم العنوان");
  const rows = db.prepare(`SELECT id,page_name,area,total,status,address_level,address_score,messenger_url,created_at FROM orders
    WHERE status IN (${ph(OPEN)}) AND (address_level IN ('ناقص','غير كافٍ','غير كاف') OR (address_score >= 0 AND address_score < 50)) ORDER BY total DESC LIMIT 100`).all(...OPEN);
  const done = acked("addr");
  const items = rows.filter((o) => !done.has(String(o.id))).map((o) => ({ id: o.id, page: o.page_name, area: o.area || "—", total: o.total, level: o.address_level || "غير مقاس", score: o.address_score, link: o.messenger_url || "",
    age_h: r1((now - ms(o.created_at)) / HOUR),
    draft: `هلا فيك 🌷 طلبك جاهز للتجهيز${o.area ? " لمنطقة " + o.area : ""}، بس عشان المندوب يوصلك بسرعة بدون اتصالات كتير: ممكن تبعتلنا أقرب معلم (مسجد/مدرسة/محل) ورقم العمارة أو لوكيشن؟ يسلموا 🙏` }));
  const scored = db.prepare("SELECT COUNT(*) n FROM orders WHERE address_score >= 0").get().n;
  return { ok: true, items, money_at_risk: r2(items.reduce((s, i) => s + (Number(i.total) || 0), 0)), note: scored ? "" : "ملاحظة: ولا طلب عليه تقييم عنوان لسا (الطلبات القديمة غير مقاسة)" };
}

// ═══ 5) 🧊 مؤشر خطر سلسلة التبريد: لكل براد — آخر قراءة، فجوات، انحرافات، واتجاه الحرارة ═══
export function coldChainRisk({ now = Date.now(), days = 14 } = {}) {
  if (!has("ops_units") || !has("ops_temps")) return missing("جداول البرادات/الحرارة (صفحة التشغيل)");
  const units = db.prepare("SELECT * FROM ops_units WHERE active=1").all();
  if (!units.length) return missing("ما في برادات مسجّلة بصفحة التشغيل");
  const since = now - days * DAY;
  const out = units.map((u) => {
    const t = db.prepare("SELECT celsius,at,status FROM ops_temps WHERE unit_id=? AND voided=0 AND at >= ? ORDER BY at ASC").all(u.id, since);
    if (!t.length) return { unit: u.name, risk: 100, level: "مجهول", reasons: ["ما في ولا قراءة آخر " + days + " يوم — هاد أخطر إشي"], last_h: null, readings: 0 };
    const last = t[t.length - 1]; const lastH = (now - ms(last.at)) / HOUR;
    const out = t.filter((x) => x.celsius < u.min_c || x.celsius > u.max_c).length;
    let maxGap = 0; for (let i = 1; i < t.length; i++) maxGap = Math.max(maxGap, (ms(t[i].at) - ms(t[i - 1].at)) / HOUR);
    const near = t.filter((x) => x.celsius >= u.max_c - 0.5 && x.celsius <= u.max_c).length;
    // اتجاه: ميل آخر 10 قراءات (درجة/يوم)
    const tail = t.slice(-10); let slope = 0;
    if (tail.length >= 3) { const xs = tail.map((x) => ms(x.at) / DAY), ys = tail.map((x) => x.celsius); const mx = xs.reduce((a, b) => a + b) / xs.length, my = ys.reduce((a, b) => a + b) / ys.length;
      const num = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0), den = xs.reduce((s, x) => s + (x - mx) ** 2, 0); slope = den ? num / den : 0; }
    const reasons = []; let risk = 0;
    if (lastH > 12) { risk += 30; reasons.push(`آخر قراءة قبل ${r1(lastH)} ساعة`); }
    if (out) { risk += Math.min(40, out * 10); reasons.push(`${out} قراءة برّا الحدود`); }
    if (maxGap > 24) { risk += 15; reasons.push(`فجوة ${r1(maxGap)} ساعة بدون قياس`); }
    if (near >= 2) { risk += 10; reasons.push(`${near} قراءات على حافة الحد الأعلى`); }
    if (slope > 0.3) { risk += 15; reasons.push(`الحرارة طالعة ${r1(slope)}°/يوم — افحص الكمبروسر/الجلدة`); }
    if (!reasons.length) reasons.push("ثابت وضمن الحدود ✅");
    risk = Math.min(100, risk);
    return { unit: u.name, risk, level: risk >= 50 ? "عالي" : risk >= 20 ? "متوسط" : "منخفض", reasons, last_c: last.celsius, last_h: r1(lastH), readings: t.length, slope_per_day: r2(slope), range: `${u.min_c}..${u.max_c}` };
  }).sort((a, b) => b.risk - a.risk);
  return { ok: true, units: out };
}

// ═══ 6) 🔁 الحوادث المتكررة: نفس المشكلة بترجع؟ + متوسط وقت الإغلاق ═══
const norm = (s) => String(s || "").replace(/[إأآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/[^\p{L}\p{N} ]/gu, " ").split(/\s+/).filter((w) => w.length > 2).slice(0, 3).sort().join(" ");
export function incidentPatterns({ days = 90, now = Date.now() } = {}) {
  if (!has("ops_incidents")) return missing("جدول الحوادث (صفحة التشغيل)");
  const rows = db.prepare("SELECT * FROM ops_incidents WHERE at >= ? ORDER BY at ASC").all(now - days * DAY);
  if (!rows.length) return { ok: true, missing: true, note: `ما في حوادث مسجّلة آخر ${days} يوم (إما الأمور تمام أو ما حدا بسجّل)` };
  const m = new Map();
  for (const r of rows) { const k = norm(r.title) || "أخرى"; const g = m.get(k) || { key: k, sample: r.title, n: 0, open: 0, closeH: [], causes: new Set(), last: 0 }; g.n++; if (r.status !== "مغلقة") g.open++; if (r.closed_at) g.closeH.push((ms(r.closed_at) - ms(r.at)) / HOUR); if (r.cause) g.causes.add(r.cause); g.last = Math.max(g.last, ms(r.at)); m.set(k, g); }
  const groups = [...m.values()].map((g) => ({ title: g.sample, n: g.n, open: g.open, mttr_h: g.closeH.length ? r1(g.closeH.reduce((a, b) => a + b) / g.closeH.length) : null, causes: [...g.causes].slice(0, 3), last_days: r1((now - g.last) / DAY),
    advice: g.n >= 3 ? "متكررة ≥3 مرات: بدها حل جذري مش ترقيع — اعمل بند ثابت بقائمة الفحص" : g.n === 2 ? "صارت مرتين — راقبها" : "" })).sort((a, b) => b.n - a.n);
  const closed = rows.filter((r) => r.closed_at);
  return { ok: true, total: rows.length, open: rows.filter((r) => r.status !== "مغلقة").length, mttr_h: closed.length ? r1(closed.reduce((s, r) => s + (ms(r.closed_at) - ms(r.at)) / HOUR, 0) / closed.length) : null,
    no_cause_pct: Math.round(rows.filter((r) => !r.cause).length / rows.length * 100), groups: groups.slice(0, 20) };
}

// ═══ 7) ✅ بطاقة الالتزام بقوائم الفحص: مين بكمّل، وأي بند حرج بيتنط دايماً ═══
export function checklistScore({ days = 30, now = Date.now() } = {}) {
  if (!has("ops_runs") || !has("ops_run_items")) return missing("جداول قوائم الفحص (صفحة التشغيل)");
  const runs = db.prepare("SELECT * FROM ops_runs WHERE started_at >= ?").all(now - days * DAY);
  if (!runs.length) return { ok: true, missing: true, note: `ما في ولا قائمة فحص انفتحت آخر ${days} يوم` };
  const ids = runs.map((r) => r.id);
  const items = db.prepare(`SELECT * FROM ops_run_items WHERE run_id IN (${ph(ids)})`).all(...ids);
  const people = new Map(), skipped = new Map();
  for (const r of runs) { const its = items.filter((i) => i.run_id === r.id); const p = r.person || "بدون اسم"; const g = people.get(p) || { person: p, runs: 0, items: 0, done: 0, crit_miss: 0 }; g.runs++; g.items += its.length; g.done += its.filter((i) => i.done).length; g.crit_miss += its.filter((i) => i.critical && !i.done).length; people.set(p, g); }
  for (const i of items) if (!i.done) { const g = skipped.get(i.text) || { text: i.text, critical: !!i.critical, miss: 0 }; g.miss++; skipped.set(i.text, g); }
  const daysSet = new Set(runs.map((r) => r.day));
  const tot = items.length, dn = items.filter((i) => i.done).length;
  return { ok: true, runs: runs.length, active_days: daysSet.size, coverage_pct: Math.round(daysSet.size / days * 100), completion_pct: tot ? Math.round(dn / tot * 100) : 0,
    people: [...people.values()].map((g) => ({ ...g, pct: g.items ? Math.round(g.done / g.items * 100) : 0 })).sort((a, b) => b.pct - a.pct),
    most_skipped: [...skipped.values()].sort((a, b) => (b.critical - a.critical) || (b.miss - a.miss)).slice(0, 10),
    left_open: runs.filter((r) => r.status !== "مغلق" && !r.closed_at && r.day < jDate(now).toISOString().slice(0, 10)).length };
}

// ═══ 8) 💬 فجوات الرد: زباين كتبوا وما حدا رد عليهم (لا بوت ولا موظف) ═══
export function replyGaps({ now = Date.now(), minMinutes = 15, hours = 48 } = {}) {
  if (!has("messages")) return missing("جدول الرسائل");
  const since = now - hours * HOUR;
  const rows = db.prepare(`SELECT sender_id,page_name,MAX(CASE WHEN direction='in' THEN created_at END) last_in, MAX(CASE WHEN direction='out' THEN created_at END) last_out, COUNT(*) n
    FROM messages WHERE created_at >= ? GROUP BY sender_id,page_id`).all(since);
  if (!rows.length) return { ok: true, missing: true, note: `ما في رسائل آخر ${hours} ساعة` };
  const done = acked("gap");
  const waiting = rows.filter((r) => r.last_in && (!r.last_out || ms(r.last_out) < ms(r.last_in)) && (now - ms(r.last_in)) / 60000 >= minMinutes && !done.has(`${r.sender_id}|${r.last_in}`))
    .map((r) => ({ sender_id: r.sender_id, ref: `${r.sender_id}|${r.last_in}`, page: r.page_name, waiting_min: Math.round((now - ms(r.last_in)) / 60000), msgs: r.n,
      has_order: has("orders") ? !!db.prepare("SELECT 1 FROM orders WHERE sender_id=? LIMIT 1").get(r.sender_id) : false }))
    .sort((a, b) => (b.has_order - a.has_order) || (b.waiting_min - a.waiting_min));
  // زمن الرد الوسيط (لأول رد بعد كل رسالة واردة)
  const pairs = db.prepare("SELECT sender_id,direction,created_at FROM messages WHERE created_at >= ? ORDER BY sender_id, created_at").all(since);
  const lat = []; let pend = null, cur = null;
  for (const m of pairs) { if (m.sender_id !== cur) { cur = m.sender_id; pend = null; } if (m.direction === "in" && pend == null) pend = ms(m.created_at); else if (m.direction === "out" && pend != null) { lat.push((ms(m.created_at) - pend) / 1000); pend = null; } }
  lat.sort((a, b) => a - b);
  return { ok: true, conversations: rows.length, waiting: waiting.slice(0, 50), waiting_count: waiting.length, median_reply_sec: lat.length ? Math.round(lat[Math.floor(lat.length / 2)]) : null, p90_reply_sec: lat.length ? Math.round(lat[Math.floor(lat.length * 0.9)]) : null };
}

// ═══ 9) 🔮 توقع بكرا: عدد الطلبات + أكثر الأصناف (من نفس اليوم بآخر 4 أسابيع) → ورقة تجهيز مسبقة ═══
export function forecastTomorrow({ now = Date.now(), weeks = 4 } = {}) {
  if (!has("orders")) return missing("جدول الطلبات");
  const tomorrow = jDate(now + DAY); const wd = tomorrow.getUTCDay();
  const startToday = Date.UTC(jDate(now).getUTCFullYear(), jDate(now).getUTCMonth(), jDate(now).getUTCDate()) - TZ;
  const samples = [], words = new Map();
  for (let w = 1; w <= weeks; w++) {
    const s = startToday + DAY - w * 7 * DAY, e = s + DAY;
    const os = db.prepare("SELECT order_string,total,status FROM orders WHERE created_at >= ? AND created_at < ?").all(s, e);
    samples.push(os.length);
    for (const o of os) for (const part of String(o.order_string || "").split(/[+،,\n]/)) { const name = part.replace(/[\d٠-٩]+/g, "").replace(/(كيلو|كغ|حبة|علبة|x|×)/g, "").trim(); if (name.length > 1) words.set(name, (words.get(name) || 0) + 1); }
  }
  const withData = samples.filter((n) => n > 0).length;
  if (!withData) return { ok: true, missing: true, note: "البيانات ناقصة: ما في طلبات بنفس اليوم بالأسابيع الماضية" };
  const avg = samples.reduce((a, b) => a + b, 0) / weeks;
  const sd = Math.sqrt(samples.reduce((s, n) => s + (n - avg) ** 2, 0) / weeks);
  const dayNames = ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
  return { ok: true, day: dayNames[wd], samples, expected: Math.round(avg), low: Math.max(0, Math.round(avg - sd)), high: Math.round(avg + sd), confidence: withData >= 3 && sd < avg * 0.5 ? "معقولة" : "ضعيفة (بيانات قليلة أو متذبذبة)",
    top_items: [...words].map(([name, n]) => ({ name, per_day: r1(n / weeks) })).sort((a, b) => b.per_day - a.per_day).slice(0, 10) };
}

// ═══ 10) 🔕 ضجيج الإنذارات: أي قاعدة بتزعج كتير وما حدا بيتفاعل معها (بدها تعديل حد) ═══
export function alertNoise({ days = 30, now = Date.now() } = {}) {
  if (!has("alerts_events")) return missing("جدول الإنذارات");
  const c = cols("alerts_events");
  const rows = db.prepare("SELECT * FROM alerts_events WHERE " + (c.includes("last_at") ? "last_at" : "id") + " >= ?").all(c.includes("last_at") ? now - days * DAY : 0);
  if (!rows.length) return { ok: true, missing: true, note: "ما في إنذارات انطلقت بالفترة" };
  const m = new Map();
  for (const e of rows) { const k = e.rule_name || `قاعدة ${e.rule_id}`; const g = m.get(k) || { rule: k, events: 0, hits: 0, active: 0, snoozed: 0, thresholds: new Set(), observed: [] }; g.events++; g.hits += Number(e.hits) || 1; if (e.status === "نشط") g.active++; if (Number(e.snooze_until) > now) g.snoozed++; g.thresholds.add(e.threshold); g.observed.push(Number(e.observed)); m.set(k, g); }
  const rules = [...m.values()].map((g) => { const obs = g.observed.sort((a, b) => a - b); const med = obs[Math.floor(obs.length / 2)];
    const noisy = g.hits >= 10 || (g.events >= 5 && g.active / g.events > 0.7);
    return { rule: g.rule, events: g.events, hits: g.hits, ignored_pct: Math.round(g.active / g.events * 100), snoozed: g.snoozed, threshold: [...g.thresholds][0], median_observed: med,
      verdict: noisy ? `مزعجة: جرّب ترفع الحد لقرب ${r2(med)} أو تخليها ملخص يومي` : "طبيعية" }; }).sort((a, b) => b.hits - a.hits);
  return { ok: true, total_events: rows.length, rules, noisy: rules.filter((r) => r.verdict !== "طبيعية").length };
}

// ═══ ملخص الصباح (للفريق — مش للزبائن) ═══
export function morningBrief({ now = Date.now() } = {}) {
  const s = slaQueue({ now }), cc = coldChainRisk({ now }), g = replyGaps({ now }), f = forecastTomorrow({ now }), inc = incidentPatterns({ now });
  const lines = ["صباح الخير يا شباب ☀️ — ملخص التشغيل:"];
  if (!s.missing) lines.push(`• طلبات مفتوحة: ${s.items?.length || 0} (متأخرة: ${s.breached || 0}) بقيمة ${s.money_waiting || 0} د.أ`);
  if (!cc.missing) { const hi = cc.units.filter((u) => u.level !== "منخفض"); lines.push(hi.length ? `• برادات بدها انتباه: ${hi.map((u) => u.unit).join("، ")}` : "• البرادات كلها تمام ✅"); }
  if (!g.missing) lines.push(`• محادثات بلا رد: ${g.waiting_count}`);
  if (!f.missing) lines.push(`• توقع بكرا (${f.day}): ~${f.expected} طلب (${f.low}-${f.high})`);
  if (!inc.missing) lines.push(`• حوادث مفتوحة: ${inc.open}`);
  return { ok: true, text: lines.join("\n") };
}

// ═══ الراوتر ═══
const wrap = (fn) => (req, res) => { try { const q = {}; for (const [k, v] of Object.entries(req.query || {})) q[k] = isNaN(Number(v)) ? v : Number(v); res.json(fn(q)); } catch (e) { res.status(500).json({ ok: false, error: String(e.message || e) }); } };
router.get("/sla", wrap(slaQueue));
router.get("/heatmap", wrap(loadHeatmap));
router.get("/leaks", wrap(cancelLeaks));
router.get("/address", wrap(addressRisk));
router.get("/coldchain", wrap(coldChainRisk));
router.get("/incidents", wrap(incidentPatterns));
router.get("/checklists", wrap(checklistScore));
router.get("/gaps", wrap(replyGaps));
router.get("/forecast", wrap(forecastTomorrow));
router.get("/noise", wrap(alertNoise));
router.get("/brief", wrap(morningBrief));
export function ack(kind, ref, note = "") {
  if (!["sla", "addr", "gap"].includes(kind) || !ref) return { ok: false, error: "نوع غير معروف" };
  db.prepare("INSERT OR IGNORE INTO ops_plus_acks (kind,ref,note,at) VALUES (?,?,?,?)").run(kind, String(ref), String(note).slice(0, 300), Date.now());
  return { ok: true };
}
router.post("/ack", (req, res) => res.json(ack(req.body?.kind, req.body?.ref, req.body?.note)));

// ═══ اشتراك اختياري بالناقل (idempotent): بنسجّل بس الأحداث المهمة للتشغيل ═══
let _started = false;
export async function start() {
  if (_started) return true; _started = true;
  try { const bus = await import("./bus.js");
    for (const t of ["order.status", "delivery.status", "stock.low"]) bus.on(t, (p) => { try { db.prepare("INSERT INTO ops_plus_log (type,entity_id,at) VALUES (?,?,?)").run(t, String(p?.entity_id ?? ""), Date.now()); } catch {} });
  } catch {}
  return true;
}
export default { slug, title, icon, router, start };
