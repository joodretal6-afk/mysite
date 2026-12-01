// ═══════════════════════════════════════════════════════════
// 📒 دفتر المدير: أي إشي بيحكيه المدير لأي موظف بينسجّل هون ومنظّم
//   (مهام، تذكيرات، مواعيد، ملاحظات، أفكار، مصاريف، جهات اتصال، ديون…)
//
// - التسجيل مباشر (بدون بطاقة تأكيد) وكل تغيير إله سجل ⇒ زر «تراجع».
// - التواريخ بتوقيت الأردن (UTC+3 ثابت): الذكاء بيعطي ISO محلي
//   (2026-12-02T10:00) أو عبارة («بكرا الساعة 10»، «الخميس»، «بعد ساعتين»)
//   والسيرفر بيحسبها بشكل حتمي وبيتحقّق منها.
// - التذكير: لما يوصل remind_at ليلى بتبعت رسالة واتساب داخلية (مرة وحدة).
// - ملخص الصبح: ليلى بتبعت مهام ومواعيد اليوم (مرة وحدة باليوم).
// ═══════════════════════════════════════════════════════════
import { db } from "../db/database.js";

const TZ = 3 * 3600000;               // الأردن: UTC+3 طول السنة
const HOUR = 3600000, DAY = 24 * HOUR;
const clean = (s) => String(s ?? "").trim().replace(/\s+/g, " ");
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

export const KINDS = ["task", "reminder", "appointment", "note", "idea", "expense", "contact", "debt", "other"];
export const KIND_AR = { task: "مهمة", reminder: "تذكير", appointment: "موعد", note: "ملاحظة", idea: "فكرة", expense: "مصروف", contact: "جهة اتصال", debt: "دين", other: "أخرى" };
export const KIND_ICON = { task: "✅", reminder: "⏰", appointment: "📅", note: "📝", idea: "💡", expense: "💸", contact: "📇", debt: "🤝", other: "📌" };
const KIND_ALIAS = { "مهمه": "task", "مهمة": "task", "شغله": "task", "تذكير": "reminder", "ذكرني": "reminder", "موعد": "appointment", "اجتماع": "appointment",
  "ملاحظه": "note", "ملاحظة": "note", "فكره": "idea", "فكرة": "idea", "مصروف": "expense", "مصاريف": "expense", "دفعه": "expense",
  "رقم": "contact", "جهة اتصال": "contact", "اتصال": "contact", "دين": "debt", "ديون": "debt", "الي الي": "debt" };
const PRIO_ALIAS = { high: "high", "عاليه": "high", "عالية": "high", "عاجل": "high", "مهم": "high", normal: "normal", "عاديه": "normal", "عادية": "normal", "عادي": "normal", low: "low", "منخفضه": "low", "منخفضة": "low" };
export const STATUSES = ["open", "done", "cancelled"];

db.exec(`CREATE TABLE IF NOT EXISTS hq_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL DEFAULT 'note', title TEXT NOT NULL, details TEXT DEFAULT '',
  amount REAL, person TEXT DEFAULT '', phone TEXT DEFAULT '', due_at INTEGER, remind_at INTEGER, reminded_at INTEGER,
  priority TEXT DEFAULT 'normal', status TEXT NOT NULL DEFAULT 'open', tags TEXT DEFAULT '', created_by TEXT DEFAULT '',
  created_at INTEGER NOT NULL, updated_at INTEGER, done_at INTEGER);
  CREATE INDEX IF NOT EXISTS hq_notes_status ON hq_notes(status, due_at);
  CREATE INDEX IF NOT EXISTS hq_notes_remind ON hq_notes(remind_at) WHERE reminded_at IS NULL;
  CREATE TABLE IF NOT EXISTS hq_note_log (id INTEGER PRIMARY KEY AUTOINCREMENT, note_id INTEGER NOT NULL, op TEXT NOT NULL,
    prev TEXT, at INTEGER NOT NULL, undone_at INTEGER);
  CREATE TABLE IF NOT EXISTS hq_chat (id INTEGER PRIMARY KEY AUTOINCREMENT, thread TEXT NOT NULL, sender TEXT NOT NULL,
    text TEXT NOT NULL, at INTEGER NOT NULL, seen INTEGER DEFAULT 0, sig TEXT);
  CREATE UNIQUE INDEX IF NOT EXISTS hq_chat_sig ON hq_chat(sig) WHERE sig IS NOT NULL;`);

// ═══ ⏱️ وقت الأردن ═══
const loc = (ts) => new Date(Number(ts) + TZ);                    // getUTC* = ساعة الأردن
const fromLocal = (y, mo, d, h = 9, mi = 0) => Date.UTC(y, mo, d, h, mi) - TZ;
export const jDay = (ts = Date.now()) => loc(ts).toISOString().slice(0, 10);
export const jDayStart = (ts = Date.now()) => { const l = loc(ts); return fromLocal(l.getUTCFullYear(), l.getUTCMonth(), l.getUTCDate(), 0, 0); };
export const jNowText = (ts = Date.now()) => { const l = loc(ts); return `${l.toISOString().slice(0, 16).replace("T", " ")} (${WD_AR[l.getUTCDay()]}) بتوقيت عمّان`; };
export const fmtWhen = (ts, now = Date.now()) => {
  if (!ts) return ""; const l = loc(ts), d = jDay(ts), t = l.toISOString().slice(11, 16);
  const diff = Math.round((jDayStart(ts) - jDayStart(now)) / DAY);
  const day = diff === 0 ? "اليوم" : diff === 1 ? "بكرا" : diff === -1 ? "مبارح" : `${WD_AR[l.getUTCDay()]} ${d.slice(5).split("-").reverse().join("/")}`;
  return `${day} ${t}`;
};
const WD_AR = ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];

const AR_DIG = (s) => String(s ?? "").replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d)).replace(/[۰-۹]/g, d => "۰۱۲۳۴۵۶۷۸۹".indexOf(d)).replace(/٫/g, ".");
const normAr = (s) => AR_DIG(clean(s)).toLowerCase().replace(/[ً-ٰٟـ]/g, "").replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي");

const WD = [[/الاحد|احد/, 0], [/الاثنين|الاتنين|اثنين|تنين/, 1], [/الثلاثاء|الثلاثا|التلات|تلاتا|ثلاثاء/, 2], [/الاربعاء|الاربعا|اربعا/, 3], [/الخميس|خميس/, 4], [/الجمعه|جمعه/, 5], [/السبت|سبت/, 6]];
const NUMW = { "ساعه": 1, "ساعتين": 2, "يوم": 1, "يومين": 2, "دقيقه": 1, "دقيقتين": 2, "اسبوع": 1, "اسبوعين": 2, "شهر": 1, "شهرين": 2 };

/** 🕐 تحويل أي موعد لـ timestamp (ms) بتوقيت الأردن — حتمي. null إذا مش مفهوم. */
export function parseWhen(v, now = Date.now()) {
  if (v == null || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) && v > 1e12 ? v : null;
  const raw = AR_DIG(String(v)).trim();
  // ISO: 2026-12-02 / 2026-12-02T10:00 / مع Z أو +03:00
  const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i);
  if (m) {
    const [, y, mo, d, h, mi, , tz] = m;
    if (+mo < 1 || +mo > 12 || +d < 1 || +d > 31 || (h != null && +h > 23) || (mi != null && +mi > 59)) return null;
    if (tz && h != null) { const t = Date.parse(raw.replace(" ", "T")); return Number.isFinite(t) ? t : null; }
    const t = fromLocal(+y, +mo - 1, +d, h != null ? +h : 9, mi != null ? +mi : 0);
    return loc(t).getUTCDate() === +d ? t : null;   // 2026-02-31 ⇒ مرفوض
  }
  if (/^\d{13}$/.test(raw)) return Number(raw);
  return parseArabicWhen(raw, now);
}

function parseArabicWhen(text, now) {
  const s = normAr(text);
  // «بعد ساعتين» «بعد 3 ساعات» «بعد نص ساعه» «بعد يومين»
  let m = s.match(/بعد\s+(?:(\d+(?:\.\d+)?)\s*)?(نص|ربع)?\s*(دقيقتين|دقيقه|دقايق|دقائق|ساعتين|ساعات|ساعه|يومين|ايام|يوم|اسبوعين|اسابيع|اسبوع|شهرين|شهر)/);
  if (m) {
    let n = m[1] ? Number(m[1]) : (NUMW[m[3]] || 1);
    if (m[2] === "نص") n = 0.5; if (m[2] === "ربع") n = 0.25;
    const u = /دق/.test(m[3]) ? 60000 : /ساع/.test(m[3]) ? HOUR : /يوم|ايام/.test(m[3]) ? DAY : /اسب/.test(m[3]) ? 7 * DAY : 30 * DAY;
    const t = now + n * u;
    if (u >= DAY) { const tm = timeOf(s); if (tm) { const l = loc(t); return fromLocal(l.getUTCFullYear(), l.getUTCMonth(), l.getUTCDate(), tm[0], tm[1]); } }
    return Math.round(t);
  }
  const L = loc(now);
  let dayOff = null;
  if (/بعد\s*(بكرا|بكره|بكرة|غدا)/.test(s)) dayOff = 2;
  else if (/بكرا|بكره|غدا|الغد|بكير الصبح بكرا/.test(s)) dayOff = 1;
  else if (/اليوم|هلا|هلق|الليله|العصر|المسا/.test(s)) dayOff = 0;
  else for (const [re, wd] of WD) if (re.test(s)) { dayOff = (wd - L.getUTCDay() + 7) % 7; if (dayOff === 0) { const tm = timeOf(s); if (!tm || fromLocal(L.getUTCFullYear(), L.getUTCMonth(), L.getUTCDate(), tm[0], tm[1]) <= now) dayOff = 7; } break; }
  // تاريخ صريح: 5/12 أو 5-12
  const dm = s.match(/(?:^|\s)(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?(?:\s|$)/);
  const tm = timeOf(s);
  if (dm) {
    let y = dm[3] ? Number(dm[3].length === 2 ? "20" + dm[3] : dm[3]) : L.getUTCFullYear();
    let t = fromLocal(y, Number(dm[2]) - 1, Number(dm[1]), tm ? tm[0] : 9, tm ? tm[1] : 0);
    if (!dm[3] && t < now - DAY) t = fromLocal(y + 1, Number(dm[2]) - 1, Number(dm[1]), tm ? tm[0] : 9, tm ? tm[1] : 0);
    return Number.isFinite(t) ? t : null;
  }
  if (dayOff == null && !tm) return null;
  if (dayOff == null) {   // ساعة بس: اليوم إذا لسّا جاي، وإلا بكرا
    const t = fromLocal(L.getUTCFullYear(), L.getUTCMonth(), L.getUTCDate(), tm[0], tm[1]);
    return t > now ? t : t + DAY;
  }
  return fromLocal(L.getUTCFullYear(), L.getUTCMonth(), L.getUTCDate() + dayOff, tm ? tm[0] : 9, tm ? tm[1] : 0);
}
// «الساعه 10» «10:30» «5 المسا» «الظهر» ⇒ [ساعة, دقيقة] بتوقيت الأردن
function timeOf(s) {
  if (/(^|\s)الظهر|الظهريه/.test(s) && !/\d/.test(s.replace(/بعد\s+\d+/, ""))) return [12, 0];
  const m = s.match(/(?:الساعه|ساعه|عالساعه|ع الساعه)?\s*(\d{1,2})(?::(\d{2}))?\s*(و\s*نص|ونص|و\s*ربع|وربع|الا\s*ربع|إلا\s*ربع)?\s*(الصبح|صباحا|صباح|الصباح|am|الظهر|بعد الظهر|العصر|المسا|مساء|مسا|بالليل|الليل|المغرب|pm)?/);
  if (!m || (!/ساع/.test(m[0]) && !m[2] && !m[4] && !m[3])) return null;
  let h = Number(m[1]), mi = m[2] ? Number(m[2]) : 0;
  if (h > 23 || mi > 59) return null;
  if (m[3]) { if (/نص/.test(m[3])) mi = 30; else if (/الا/.test(m[3])) { h -= 1; mi = 45; } else mi = 15; }
  const pm = m[4] && /الظهر|العصر|مسا|الليل|المغرب|pm/.test(m[4]);
  const am = m[4] && /صب|am/.test(m[4]);
  if (pm && h < 12) h += 12;
  else if (!am && !m[4] && h >= 1 && h <= 7) h += 12;   // «الساعة 5» بالشغل يعني العصر
  return [h % 24, mi];
}

/** 💵 المبلغ بالدينار: «5 دنانير» «2.5» «٣٠٠ دينار» «1.5 الف» */
export function parseAmount(v) {
  if (v == null || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? r2(v) : null;
  const s = normAr(v).replace(/,/g, "");
  const m = s.match(/-?\d+(?:\.\d+)?/); if (!m) return null;
  let n = Number(m[0]); if (/الف|الاف/.test(s)) n *= 1000;
  return Number.isFinite(n) ? r2(n) : null;
}
/** 📞 رقم أردني ⇒ 07XXXXXXXX، وإلا الأرقام زي ما هي (7–15 رقم)، وإلا null */
export function normPhone(v) {
  if (v == null || v === "") return null;
  let d = AR_DIG(v).replace(/[^\d+]/g, "");
  d = d.replace(/^(?:\+|00)?962/, "0").replace(/^\+/, "");
  if (/^7[789]\d{7}$/.test(d)) d = "0" + d;
  if (/^07[789]\d{7}$/.test(d)) return d;
  return /^\d{7,15}$/.test(d) ? d : null;
}
const normKind = (k) => { const s = clean(k).toLowerCase(); if (KINDS.includes(s)) return s; const n = normAr(s); return KIND_ALIAS[n] || KIND_ALIAS[s] || null; };
const normPrio = (p) => PRIO_ALIAS[normAr(p)] || PRIO_ALIAS[clean(p).toLowerCase()] || null;

// ═══ تحقّق + تطبيع بيانات ملاحظة (بدون تنفيذ) ═══
const FIELDS = ["kind", "title", "details", "amount", "person", "phone", "due_at", "remind_at", "priority", "tags"];
export function checkNoteFields(p = {}, { partial = false, now = Date.now() } = {}) {
  const out = {}, warn = [];
  if (!partial || p.kind != null) { const k = p.kind == null || p.kind === "" ? "note" : normKind(p.kind); if (!k) return { ok: false, error: `نوع غير معروف: ${p.kind}` }; out.kind = k; }
  if (!partial || p.title != null) { const t = clean(p.title).slice(0, 200); if (!t) return { ok: false, error: "ناقص: شو بدك أسجّل (العنوان)" }; out.title = t; }
  if (p.details != null) out.details = String(p.details).trim().slice(0, 4000);
  if (p.person != null) out.person = clean(p.person).slice(0, 120);
  if (p.tags != null) out.tags = (Array.isArray(p.tags) ? p.tags : String(p.tags).split(/[,،#]/)).map(clean).filter(Boolean).slice(0, 10).join(",");
  if (p.amount != null && p.amount !== "") { const a = parseAmount(p.amount); if (a == null) return { ok: false, error: `المبلغ مش مفهوم: ${p.amount}` }; out.amount = a; }
  if (p.phone != null && p.phone !== "") { const ph = normPhone(p.phone); if (!ph) return { ok: false, error: `رقم الهاتف مش صحيح: ${p.phone}` }; out.phone = ph; }
  if (p.priority != null && p.priority !== "") { const pr = normPrio(p.priority); if (!pr) return { ok: false, error: `أولوية غير معروفة: ${p.priority}` }; out.priority = pr; }
  for (const f of ["due_at", "remind_at"]) {
    if (p[f] == null || p[f] === "") continue;
    const t = parseWhen(p[f], now);
    if (t == null) return { ok: false, error: `الموعد مش مفهوم: «${p[f]}» — اكتبه ISO بتوقيت عمّان (YYYY-MM-DDTHH:MM)` };
    if (t < now - 366 * DAY || t > now + 5 * 366 * DAY) return { ok: false, error: `الموعد بعيد زيادة: ${p[f]}` };
    out[f] = t;
  }
  // تذكير تلقائي: التذكير بوقته، والموعد قبل نص ساعة
  if (!partial && out.remind_at == null && out.due_at != null && out.due_at > now) {
    if (out.kind === "reminder") out.remind_at = out.due_at;
    else if (out.kind === "appointment") out.remind_at = Math.max(now, out.due_at - 30 * 60000);
  }
  if (out.remind_at != null && out.remind_at < now - 60000) warn.push("وقت التذكير فات");
  return { ok: true, fields: out, warn };
}

const getNote = (id) => db.prepare("SELECT * FROM hq_notes WHERE id=?").get(Number(id));
const logOp = (noteId, op, prev) => Number(db.prepare("INSERT INTO hq_note_log (note_id,op,prev,at) VALUES (?,?,?,?)").run(noteId, op, prev ? JSON.stringify(prev) : null, Date.now()).lastInsertRowid);

/** 🔎 إيجاد ملاحظة: برقمها أو بتطابق نصّي مع العنوان/الشخص (المفتوحة أولاً) */
export function findNote(p = {}) {
  if (p.id != null && /^\d+$/.test(String(p.id))) return getNote(p.id) || null;
  const q = normAr(p.match || p.title || ""); if (!q) return null;
  const rows = db.prepare("SELECT * FROM hq_notes ORDER BY (status='open') DESC, id DESC LIMIT 500").all();
  const words = q.split(" ").filter(w => w.length > 1);
  let best = null, score = 0;
  for (const r of rows) {
    const hay = normAr(`${r.title} ${r.person} ${r.details}`);
    if (hay.includes(q)) return r;
    const s = words.filter(w => hay.includes(w)).length / (words.length || 1);
    if (s > score) { score = s; best = r; }
  }
  return score >= 0.6 ? best : null;
}

export function noteLine(n, now = Date.now()) {
  const bits = [`${KIND_ICON[n.kind] || "📌"} #${n.id} ${n.title}`];
  if (n.due_at) bits.push(`🕐 ${fmtWhen(n.due_at, now)}`);
  if (n.amount != null) bits.push(`${n.amount}د`);
  if (n.person) bits.push(`👤 ${n.person}`);
  if (n.phone) bits.push(`📞 ${n.phone}`);
  if (n.status !== "open") bits.push(n.status === "done" ? "✔️ منجز" : "✖️ ملغي");
  return bits.join(" · ");
}

export function createNote(p = {}, meta = {}) {
  const c = checkNoteFields(p, { now: meta.now || Date.now() }); if (!c.ok) return c;
  const now = Date.now(), f = c.fields;
  const id = Number(db.prepare(`INSERT INTO hq_notes (kind,title,details,amount,person,phone,due_at,remind_at,priority,status,tags,created_by,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,'open',?,?,?,?)`).run(f.kind, f.title, f.details || "", f.amount ?? null, f.person || "", f.phone || "", f.due_at ?? null, f.remind_at ?? null,
    f.priority || "normal", f.tags || "", String(meta.employee || "").slice(0, 30), now, now).lastInsertRowid);
  const n = getNote(id), log_id = logOp(id, "create", null);
  return { ok: true, op: "create", note: n, log_id, warn: c.warn, summary: `${KIND_AR[n.kind]}: ${noteLine(n)}` };
}
export function updateNote(target, p = {}) {
  const n = target && typeof target === "object" ? target : getNote(target); if (!n) return { ok: false, error: "الملاحظة مش موجودة" };
  const c = checkNoteFields(p, { partial: true }); if (!c.ok) return c;
  const f = c.fields; if (!Object.keys(f).length) return { ok: false, error: "ما في إشي يتعدّل" };
  if (f.due_at != null && f.remind_at == null && n.remind_at != null) { f.remind_at = n.kind === "appointment" ? f.due_at - 30 * 60000 : f.due_at; }
  if (f.remind_at != null) f.reminded_at = null;
  const sets = Object.keys(f).map(k => `${k}=@${k}`).join(",");
  const log_id = logOp(n.id, "update", n);
  db.prepare(`UPDATE hq_notes SET ${sets}, updated_at=@u WHERE id=@id`).run({ ...f, u: Date.now(), id: n.id });
  const m = getNote(n.id);
  return { ok: true, op: "update", note: m, log_id, summary: `تعديل: ${noteLine(m)}` };
}
export function setNoteStatus(target, status) {
  const n = target && typeof target === "object" ? target : getNote(target); if (!n) return { ok: false, error: "الملاحظة مش موجودة" };
  if (!STATUSES.includes(status)) return { ok: false, error: "حالة غير معروفة" };
  if (n.status === status) return { ok: true, op: status, note: n, already: true, summary: `#${n.id} أصلاً ${status === "done" ? "منجزة" : status === "open" ? "مفتوحة" : "ملغاة"}` };
  const log_id = logOp(n.id, "status", n);
  db.prepare("UPDATE hq_notes SET status=?, done_at=?, updated_at=? WHERE id=?").run(status, status === "done" ? Date.now() : null, Date.now(), n.id);
  const m = getNote(n.id);
  return { ok: true, op: status === "done" ? "complete" : status, note: m, log_id, summary: `${status === "done" ? "✔️ خلصت" : status === "open" ? "↩️ رجعت مفتوحة" : "✖️ انلغت"}: ${m.title}` };
}
export function deleteNote(target) {
  const n = target && typeof target === "object" ? target : getNote(target); if (!n) return { ok: false, error: "الملاحظة مش موجودة" };
  const log_id = logOp(n.id, "delete", n);
  db.prepare("DELETE FROM hq_notes WHERE id=?").run(n.id);
  return { ok: true, op: "delete", note: n, log_id, summary: `🗑️ انحذفت: ${n.title}` };
}
/** ↩️ تراجع عن عملية بالدفتر (مرة وحدة) */
export function undoNoteLog(logId) {
  const L = db.prepare("SELECT * FROM hq_note_log WHERE id=?").get(Number(logId));
  if (!L) return { ok: false, error: "العملية مش موجودة" };
  if (L.undone_at) return { ok: true, already: true, summary: "أصلاً متراجَع عنها" };
  let prev = L.prev ? JSON.parse(L.prev) : null;
  db.transaction(() => {
    if (L.op === "create") db.prepare("DELETE FROM hq_notes WHERE id=?").run(L.note_id);
    else if (prev) {
      const known = new Set(db.prepare("PRAGMA table_info(hq_notes)").all().map(c => c.name));
      const cols = Object.keys(prev).filter(c => known.has(c)); prev = Object.fromEntries(cols.map(c => [c, prev[c]]));
      db.prepare(`INSERT OR REPLACE INTO hq_notes (${cols.join(",")}) VALUES (${cols.map(c => "@" + c).join(",")})`).run(prev);
    }
    db.prepare("UPDATE hq_note_log SET undone_at=? WHERE id=?").run(Date.now(), L.id);
  })();
  return { ok: true, note_id: L.note_id, summary: L.op === "create" ? "↩️ انشال من الدفتر" : "↩️ رجعت زي ما كانت" };
}

/** 📋 قائمة بفلاتر: kind, status (open|done|cancelled|all), when (today|overdue|upcoming|week), q */
export function listNotes(o = {}, now = Date.now()) {
  const where = [], args = {};
  const status = o.status || "open";
  if (status !== "all") { where.push("status=@status"); args.status = status; }
  const kind = o.kind ? normKind(o.kind) : null; if (kind) { where.push("kind=@kind"); args.kind = kind; }
  const ds = jDayStart(now);
  if (o.when === "today") { where.push("due_at>=@a AND due_at<@b"); args.a = ds; args.b = ds + DAY; }
  else if (o.when === "overdue") { where.push("status='open' AND due_at IS NOT NULL AND due_at<@now"); args.now = now; }
  else if (o.when === "upcoming") { where.push("due_at>=@now"); args.now = now; }
  else if (o.when === "week") { where.push("due_at>=@a AND due_at<@b"); args.a = ds; args.b = ds + 7 * DAY; }
  let rows = db.prepare(`SELECT * FROM hq_notes ${where.length ? "WHERE " + where.join(" AND ") : ""}
    ORDER BY (due_at IS NULL), due_at, CASE priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END, id DESC LIMIT 1000`).all(args);
  const q = normAr(o.q || "");
  if (q) rows = rows.filter(r => normAr(`${r.title} ${r.details} ${r.person} ${r.phone} ${r.tags}`).includes(q));
  return rows.slice(0, Math.min(Number(o.limit) || 300, 1000));
}
export function notesStats(now = Date.now()) {
  const ds = jDayStart(now), g = (sql, ...a) => db.prepare(sql).get(...a).c;
  return { open: g("SELECT COUNT(*) c FROM hq_notes WHERE status='open'"),
    overdue: g("SELECT COUNT(*) c FROM hq_notes WHERE status='open' AND due_at IS NOT NULL AND due_at<?", now),
    today: g("SELECT COUNT(*) c FROM hq_notes WHERE status='open' AND due_at>=? AND due_at<?", ds, ds + DAY) };
}

// ═══ 🧠 العملية الموحّدة «note» (من أي موظف، كتابة أو صوت) ═══
export const NOTE_OPS = ["create", "update", "complete", "reopen", "cancel", "delete", "list"];
/** تحقّق بدون تنفيذ: بيرجع ملخص مفهوم */
export function checkNote(p = {}) {
  const op = clean(p.op || "create").toLowerCase();
  if (!NOTE_OPS.includes(op)) return { ok: false, error: `عملية دفتر غير معروفة: ${p.op}` };
  if (op === "list") return { ok: true, op, summary: "عرض الدفتر" };
  if (op === "create") { const c = checkNoteFields(p); return c.ok ? { ok: true, op, summary: `تسجيل ${KIND_AR[c.fields.kind]}: ${c.fields.title}` } : c; }
  const n = findNote(p); if (!n) return { ok: false, error: `ما لقيت بالدفتر: ${p.id ? "#" + p.id : p.match || p.title || "؟"}` };
  return { ok: true, op, note: n, summary: `${op} #${n.id} ${n.title}` };
}
export function applyNote(p = {}, meta = {}) {
  const op = clean(p.op || "create").toLowerCase();
  if (!NOTE_OPS.includes(op)) return { ok: false, error: `عملية دفتر غير معروفة: ${p.op}` };
  if (op === "list") {
    const rows = listNotes({ kind: p.kind, status: p.status || "open", when: p.when, q: p.q || p.match, limit: 25 });
    const st = notesStats();
    return { ok: true, op, rows, summary: rows.length ? `بالدفتر (${rows.length}، متأخر ${st.overdue}):\n` + rows.map(r => "- " + noteLine(r)).join("\n") : "الدفتر فاضي بهالفلتر." };
  }
  if (op === "create") return createNote(p, meta);
  const n = findNote(p); if (!n) return { ok: false, error: `ما لقيت بالدفتر: ${p.id ? "#" + p.id : p.match || p.title || "؟"}` };
  if (op === "complete") return setNoteStatus(n, "done");
  if (op === "reopen") return setNoteStatus(n, "open");
  if (op === "cancel") return setNoteStatus(n, "cancelled");
  if (op === "delete") return deleteNote(n);
  const { id, match, op: _o, ...rest } = p;
  if (p.match && rest.title === p.match) delete rest.title;
  return updateNote(n, rest);
}

// ═══ ⏰ التذكيرات + ☀️ ملخص الصبح (من ليلى على واتساب الشركة) ═══
const chatIns = (text, sig) => db.prepare(`INSERT OR IGNORE INTO hq_chat (thread,sender,text,at,seen,sig) VALUES ('layla','layla',?,?,0,?)`).run(String(text).slice(0, 8000), Date.now(), sig);
/** بترجع التذكيرات اللي انبعتت هلأ (كل وحدة مرة وحدة بس) */
export function dispatchReminders(now = Date.now()) {
  const due = db.prepare("SELECT * FROM hq_notes WHERE status='open' AND remind_at IS NOT NULL AND remind_at<=? AND reminded_at IS NULL ORDER BY remind_at LIMIT 50").all(now);
  const sent = [];
  for (const n of due) {
    const claim = db.prepare("UPDATE hq_notes SET reminded_at=? WHERE id=? AND reminded_at IS NULL").run(now, n.id);
    if (!claim.changes) continue;
    const text = `⏰ تذكير: ${n.title}${n.due_at ? ` — ${fmtWhen(n.due_at, now)}` : ""}${n.person ? ` · ${n.person}` : ""}${n.phone ? ` · ${n.phone}` : ""}${n.amount != null ? ` · ${n.amount}د` : ""}${n.details ? `\n${n.details.slice(0, 300)}` : ""}`;
    const r = chatIns(text, `note-remind|${n.id}|${n.remind_at}`);
    if (r.changes) sent.push({ id: n.id, title: n.title, text, at: now });
  }
  return sent;
}
export function morningDigest(now = Date.now(), { hour = 8 } = {}) {
  const l = loc(now); if (l.getUTCHours() < hour) return { sent: false, why: "early" };
  const ds = jDayStart(now);
  const today = db.prepare("SELECT * FROM hq_notes WHERE status='open' AND due_at>=? AND due_at<? ORDER BY due_at").all(ds, ds + DAY);
  const late = db.prepare("SELECT * FROM hq_notes WHERE status='open' AND due_at IS NOT NULL AND due_at<? ORDER BY due_at LIMIT 10").all(ds);
  if (!today.length && !late.length) return { sent: false, why: "empty" };
  const text = `☀️ صباح الخير! برنامجك اليوم (${today.length}):\n` + (today.map(n => "- " + noteLine(n, now)).join("\n") || "- ما في مواعيد اليوم") +
    (late.length ? `\n\n⚠️ متأخرات (${late.length}):\n` + late.map(n => "- " + noteLine(n, now)).join("\n") : "") + "\n(📒 دفتري لكل التفاصيل)";
  const r = chatIns(text, `note-digest|${jDay(now)}`);
  return { sent: !!r.changes, why: r.changes ? "sent" : "already", count: today.length, late: late.length };
}
const fired = [];   // آخر التذكيرات المرسلة (للمتصفح: توست + جرس)
export function notesTick(now = Date.now()) {
  let s = []; try { s = dispatchReminders(now); } catch (e) { if (process.env.HQ_DEBUG) console.error("notes remind:", e && e.message); }
  try { morningDigest(now); } catch {}
  fired.push(...s); while (fired.length > 50) fired.shift();
  return s;
}
export const firedSince = (since = 0) => fired.filter(f => f.at > Number(since || 0));
{ const t = setInterval(() => notesTick(), 60000); t.unref && t.unref(); }

// ═══ قواعد البرومبت (مختصرة) ═══
export const NOTE_RULES = (now = Date.now()) =>
  `📒 دفتر المدير (note): أي إشي بيحكيه المدير (مهمة، تذكير، موعد، ملاحظة، فكرة، مصروف، رقم/جهة اتصال، دين، أي إشي) سجّله فوراً بسطر:\n` +
  `ACTION: {"action":"note","params":{"op":"create","kind":"task|reminder|appointment|note|idea|expense|contact|debt|other","title":"...","details":"","amount":0,"person":"","phone":"","due_at":"YYYY-MM-DDTHH:MM","priority":"high|normal|low"}}\n` +
  `- الوقت الآن: ${jNowText(now)}. احسب التواريخ وأعطها ISO بتوقيت عمّان بلا منطقة زمنية («بكرا الساعة 10» ⇒ تاريخ بكرا T10:00). المبالغ بالدينار رقم. الأرقام 07XXXXXXXX.\n` +
  `- حط بس الحقول المعروفة. التسجيل بيصير مباشرة (فيه زر تراجع) — ما تطلب تأكيد، وأكّد بجملة قصيرة.\n` +
  `- تعديل/إنجاز/إلغاء/حذف: {"op":"update|complete|cancel|delete","id":رقم أو "match":"كلمات من العنوان", ...الحقول الجديدة}. عرض: {"op":"list","when":"today|overdue|upcoming|week","kind":"..."}.\n`;
