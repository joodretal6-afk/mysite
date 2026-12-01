// ═══════════════════════════════════════════════════════════
// 🎓 تعليم البوت الحي — أسعار/معرفة/قواعد بتنطبق فوراً على ردود الزبائن
//
// كيف البوت بيقرّر السعر (المسار الحقيقي):
//   handler.js → effConfig = PAGES[page] + priceOverrideMap(page)  (جدول price_overrides)
//     • computeOrder(effConfig, cart)  ⇒ الفاتورة والمجموع
//     • askAI(..., effConfig, ..., extraKnowledge) ⇒ كتالوج الأسعار الإلزامي بالبرومبت
//   extraKnowledge = getKnowledge(page) (جدول page_knowledge) + trainingAddendum(page)
//
// price_overrides ما فيه عمود انتهاء ⇒ «اليوم» بينحفظ بجدول bot_price_expiry
// (السعر القديم + آخر اليوم بتوقيت عمّان) وبيرجع تلقائياً لما ينتهي
// (sweepExpiredPrices بتنادى من المعالج قبل كل رد).
//
// كل تغيير بينسجّل بـ bot_training_log مع before/after ⇒ «تراجع» دقيق.
// ممنوع اختراع منتج: المنتج لازم يكون موجود بأسعار الصفحة.
// ═══════════════════════════════════════════════════════════
import { db, retryDb, getKnowledge, setKnowledge, setPriceOverride, deletePriceOverride, listPriceOverrides, priceOverrideMap } from "../db/database.js";
import { PAGES, resolvePageId, normalizeArabicText } from "./brain.js";
import { computeOrder } from "./order.js";

try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS bot_training_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, page_id TEXT, payload TEXT,
      before_json TEXT, after_json TEXT, summary TEXT, actor TEXT, created_at INTEGER, undone_at INTEGER);
    CREATE TABLE IF NOT EXISTS bot_price_expiry (
      page_id TEXT, product TEXT, until INTEGER, prev_price REAL, log_id INTEGER,
      PRIMARY KEY (page_id, product));
    CREATE TABLE IF NOT EXISTS bot_rules (
      id INTEGER PRIMARY KEY AUTOINCREMENT, page_id TEXT, rule TEXT, active INTEGER DEFAULT 1, created_at INTEGER);
  `);
} catch (e) { console.error("botTraining tables:", e && e.message); }

const TZ = "Asia/Amman";
const n = (s) => normalizeArabicText(String(s || "")).replace(/^(ال)/, "");

/** نهاية اليوم الحالي بتوقيت عمّان (ms) */
export function endOfTodayAmman(now = Date.now()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).formatToParts(new Date(now)).map(p => [p.type, p.value]));
  const wall = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour % 24, +parts.minute, +parts.second);
  const offset = wall - Math.floor(now / 1000) * 1000;   // فرق عمّان عن UTC
  return Date.UTC(+parts.year, +parts.month - 1, +parts.day, 23, 59, 59, 999) - offset;
}
/** بداية/نهاية يوم معيّن (YYYY-MM-DD أو اليوم) بتوقيت عمّان */
export function ammanDayRange(date, now = Date.now()) {
  let ref = now;
  if (date && /^\d{4}-\d{2}-\d{2}$/.test(String(date))) {
    const [y, m, d] = String(date).split("-").map(Number);
    ref = Date.UTC(y, m - 1, d, 12) ;   // منتصف النهار ⇒ أكيد نفس اليوم بعمّان
  }
  const end = endOfTodayAmman(ref);
  return { from: end - 86400000 + 1, to: end };
}

function parseUntil(until, now = Date.now()) {
  if (until == null || until === "" || until === false) return null;
  const s = String(until).trim();
  if (/^(اليوم|today|لآخر اليوم|لاخر اليوم|لنهاية اليوم)$/i.test(s) || /اليوم|today/i.test(s)) return endOfTodayAmman(now);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return ammanDayRange(s).to;
  if (/^\d{12,}$/.test(s)) return Number(s);
  return null;
}

// ═══ تحديد الصفحة والمنتج (بدون اختراع) ═══
export function resolvePage(input) {
  const raw = String(input || "").trim();
  if (!raw) return null;
  if (PAGES[raw]) return raw;
  try { const r = resolvePageId(raw); if (r && PAGES[r]) return r; } catch { /* تجاهل */ }
  const q = n(raw);
  const ids = Object.keys(PAGES);
  return ids.find(id => n(PAGES[id].name) === q) ||
         ids.find(id => n(PAGES[id].name).includes(q) || q.includes(n(PAGES[id].name))) || null;
}
export function pageList() { return Object.entries(PAGES).map(([id, p]) => ({ id, name: p.name })); }

export function effectivePrices(pageId) {
  const p = PAGES[pageId]; if (!p) return {};
  let ov = {}; try { sweepExpiredPrices(); ov = priceOverrideMap(pageId); } catch { /* تجاهل */ }
  return { ...(p.PRICES || {}), ...ov };
}
/** نفس دمج المعالج: إعداد الصفحة + تعديلات الأسعار */
export function effectiveConfig(pageId) {
  const p = PAGES[pageId]; if (!p) return null;
  return { ...p, PRICES: effectivePrices(pageId) };
}

export function resolveProduct(pageId, product) {
  const p = PAGES[pageId]; if (!p) return { ok: false, error: "الصفحة مش معروفة" };
  const keys = Object.keys(p.PRICES || {});
  const raw = String(product || "").trim();
  if (!raw) {
    if (keys.length === 1) return { ok: true, product: keys[0] };
    return { ok: false, error: `حدّد الصنف: ${keys.join("، ")}` };
  }
  if (keys.includes(raw)) return { ok: true, product: raw };
  for (const [k, re] of Object.entries(p.PRODUCT_KEYWORDS || {})) {
    try { re.lastIndex = 0; if (keys.includes(k) && re.test(raw)) { re.lastIndex = 0; return { ok: true, product: k }; } } catch { /* تجاهل */ }
  }
  const q = n(raw).replace(/^جبن[هة]\s*/, "");
  const hits = keys.filter(k => n(k).includes(q) || (q && q.includes(n(k))));
  if (hits.length === 1) return { ok: true, product: hits[0] };
  if (keys.length === 1 && (q.includes(n(p.name)) || n(p.name).includes(q))) return { ok: true, product: keys[0] };
  return { ok: false, error: `الصنف «${raw}» مش موجود بصفحة ${p.name}. الأصناف: ${keys.join("، ")}` };
}

function log(kind, pageId, payload, before, after, summary, actor) {
  const r = retryDb(() => db.prepare(`INSERT INTO bot_training_log (kind,page_id,payload,before_json,after_json,summary,actor,created_at) VALUES (?,?,?,?,?,?,?,?)`)
    .run(kind, String(pageId || ""), JSON.stringify(payload || {}), JSON.stringify(before ?? null), JSON.stringify(after ?? null), summary, String(actor || "owner"), Date.now()));
  return Number(r.lastInsertRowid);
}

// ═══ انتهاء الأسعار المؤقتة ═══
export function sweepExpiredPrices(now = Date.now()) {
  let rows = [];
  try { rows = db.prepare(`SELECT * FROM bot_price_expiry WHERE until <= ?`).all(now); } catch { return 0; }
  for (const r of rows) {
    if (r.prev_price == null) deletePriceOverride(r.page_id, r.product);
    else setPriceOverride(r.page_id, r.product, r.prev_price);
    db.prepare(`DELETE FROM bot_price_expiry WHERE page_id=? AND product=?`).run(r.page_id, r.product);
  }
  return rows.length;
}

// ═══ 💵 bot_price ═══
export function applyBotPrice({ page, product, price, until, from } = {}, actor = "owner") {
  const pageId = resolvePage(page);
  if (!pageId) return { ok: false, error: `الصفحة «${page || ""}» مش معروفة. الصفحات: ${pageList().map(p => p.name).join("، ")}` };
  const rp = resolveProduct(pageId, product);
  if (!rp.ok) return rp;
  const pr = Number(String(price ?? "").replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d)));
  if (!Number.isFinite(pr) || pr <= 0 || pr > 10000) return { ok: false, error: "السعر لازم يكون رقم موجب" };
  const name = PAGES[pageId].name;
  const beforeEff = effectivePrices(pageId)[rp.product];
  const prevRow = listPriceOverrides(pageId).find(r => r.product === rp.product);
  const prevExp = db.prepare(`SELECT * FROM bot_price_expiry WHERE page_id=? AND product=?`).get(pageId, rp.product) || null;
  const untilTs = parseUntil(until);
  setPriceOverride(pageId, rp.product, pr);
  db.prepare(`DELETE FROM bot_price_expiry WHERE page_id=? AND product=?`).run(pageId, rp.product);
  const offers = PAGES[pageId].OFFERS?.[rp.product];
  const fromNote = from != null && from !== "" && Number(from) !== Number(beforeEff) ? ` (انتبه: السعر الفعلي كان ${beforeEff} مش ${from})` : "";
  const summary = `سعر «${rp.product}» بـ${name}: ${beforeEff} ← ${pr} دينار` + (untilTs ? " (لآخر اليوم، بعدها بيرجع " + (prevRow ? prevRow.price : beforeEff) + ")" : "") + fromNote +
    (offers ? ` — عروض الكمية (${Object.entries(offers).map(([q, v]) => `${q} بـ${v}`).join("، ")}) ما تغيّرت` : "");
  const id = log("price", pageId, { product: rp.product, price: pr, until: untilTs },
    { override: prevRow ? prevRow.price : null, effective: beforeEff, expiry: prevExp }, { override: pr, effective: pr, until: untilTs }, summary, actor);
  if (untilTs) db.prepare(`INSERT INTO bot_price_expiry (page_id,product,until,prev_price,log_id) VALUES (?,?,?,?,?)`)
    .run(pageId, rp.product, untilTs, prevRow ? prevRow.price : null, id);
  return { ok: true, log_id: id, page_id: pageId, page: name, product: rp.product, before: beforeEff, after: pr, until: untilTs, summary };
}

// ═══ 📚 bot_knowledge ═══
export function applyBotKnowledge({ page, text } = {}, actor = "owner") {
  const pageId = resolvePage(page);
  if (!pageId) return { ok: false, error: `الصفحة «${page || ""}» مش معروفة` };
  const t = String(text || "").trim();
  if (!t) return { ok: false, error: "شو المعلومة؟" };
  if (t.length > 2000) return { ok: false, error: "المعلومة طويلة زيادة" };
  const before = getKnowledge(pageId) || "";
  const line = `• ${t}`;
  const after = before ? before.replace(/\s+$/, "") + "\n" + line : line;
  setKnowledge(pageId, after);
  const summary = `معلومة جديدة لبوت ${PAGES[pageId].name}: «${t}»`;
  const id = log("knowledge", pageId, { text: t, line }, before, after, summary, actor);
  return { ok: true, log_id: id, page_id: pageId, page: PAGES[pageId].name, before, after, summary };
}

// ═══ 📏 bot_rule ═══
export function applyBotRule({ page, rule } = {}, actor = "owner") {
  const all = !page || /^(all|الكل|كل الصفحات|جميع الصفحات|كلهم)$/i.test(String(page).trim());
  const pageId = all ? "all" : resolvePage(page);
  if (!pageId) return { ok: false, error: `الصفحة «${page}» مش معروفة` };
  const r = String(rule || "").trim();
  if (!r) return { ok: false, error: "شو القاعدة؟" };
  const res = db.prepare(`INSERT INTO bot_rules (page_id,rule,active,created_at) VALUES (?,?,1,?)`).run(pageId, r.slice(0, 600), Date.now());
  const ruleId = Number(res.lastInsertRowid);
  const label = pageId === "all" ? "كل الصفحات" : PAGES[pageId].name;
  const summary = `قاعدة جديدة للبوت (${label}): «${r}»`;
  const id = log("rule", pageId, { rule: r }, null, { rule_id: ruleId }, summary, actor);
  return { ok: true, log_id: id, rule_id: ruleId, page_id: pageId, summary };
}

export function listRules(pageId) {
  return db.prepare(`SELECT * FROM bot_rules WHERE active=1 AND (page_id='all' OR page_id=?) ORDER BY id`).all(String(pageId || ""));
}

/** الإضافة اللي بتنحقن ببرومبت البوت (فوق معرفة الصفحة) */
export function trainingAddendum(pageId) {
  if (!PAGES[pageId]) return "";
  const L = [];
  let ov = {}; try { sweepExpiredPrices(); ov = priceOverrideMap(pageId); } catch { /* تجاهل */ }
  const base = PAGES[pageId].PRICES || {};
  for (const [k, v] of Object.entries(ov)) if (base[k] == null || Number(base[k]) !== Number(v))
    L.push(`- السعر المعتمد حالياً لـ«${k}»: ${v} دينار للوحدة. أي سعر مختلف لـ«${k}» مذكور بمعلومات الصفحة قديم وملغي — استعمل ${v}.`);
  for (const r of listRules(pageId)) L.push(`- قاعدة من الإدارة: ${r.rule}`);
  return L.length ? `\n\n[🔴 تحديثات المدير الحية — أولوية فوق أي معلومة أقدم]\n${L.join("\n")}` : "";
}

// ═══ ↩️ التراجع ═══
export function undoTraining(logId) {
  const row = db.prepare(`SELECT * FROM bot_training_log WHERE id=?`).get(Number(logId));
  if (!row) return { ok: false, error: "التعديل مش موجود" };
  if (row.undone_at) return { ok: false, error: "تراجعنا عنه من قبل" };
  const p = JSON.parse(row.payload || "{}"), before = JSON.parse(row.before_json || "null"), after = JSON.parse(row.after_json || "null");
  if (row.kind === "price") {
    if (before.override == null) deletePriceOverride(row.page_id, p.product);
    else setPriceOverride(row.page_id, p.product, before.override);
    db.prepare(`DELETE FROM bot_price_expiry WHERE page_id=? AND product=?`).run(row.page_id, p.product);
    const e = before.expiry;
    if (e) db.prepare(`INSERT INTO bot_price_expiry (page_id,product,until,prev_price,log_id) VALUES (?,?,?,?,?)`).run(e.page_id, e.product, e.until, e.prev_price, e.log_id);
  } else if (row.kind === "knowledge") {
    const cur = getKnowledge(row.page_id) || "";
    // نشيل السطر المضاف بس (لو في تعديلات بعده بتضل)
    const next = cur === after ? before : cur.replace("\n" + p.line, "").replace(p.line, "");
    setKnowledge(row.page_id, next);
  } else if (row.kind === "rule") {
    db.prepare(`UPDATE bot_rules SET active=0 WHERE id=?`).run(after.rule_id);
  } else return { ok: false, error: "نوع غير معروف" };
  db.prepare(`UPDATE bot_training_log SET undone_at=? WHERE id=?`).run(Date.now(), row.id);
  return { ok: true, summary: `↩️ تراجعنا: ${row.summary}` };
}
export function lastTraining(limit = 20) {
  return db.prepare(`SELECT id,kind,page_id,summary,created_at,undone_at FROM bot_training_log ORDER BY id DESC LIMIT ?`).all(limit);
}

/** حساب سعر فعلي بنفس محرك الفاتورة اللي بيستعمله المعالج */
export function quote(pageId, product, qty = 1) {
  const cfg = effectiveConfig(pageId); if (!cfg) return null;
  return computeOrder(cfg, { [product]: qty }, null);
}

// ═══ 🧪 bot_test: تجربة جافة — ولا رسالة بتنبعت لأي زبون ═══
export async function botTest({ page, message } = {}) {
  const pageId = resolvePage(page);
  if (!pageId) return { ok: false, error: `الصفحة «${page || ""}» مش معروفة` };
  const msg = String(message || "").trim();
  if (!msg) return { ok: false, error: "شو الرسالة اللي بدك تجربها؟" };
  const cfg = effectiveConfig(pageId);
  const extra = (getKnowledge(pageId) || "") + trainingAddendum(pageId);
  const memory = { history: [], cart: {}, area: "", phone: "", prov: {} };
  const prices = Object.entries(cfg.PRICES || {}).map(([k, v]) => `${k} ${v}د`).join("، ");
  let reply = null, error = null;
  try {
    const { askAI } = await import("./ai.js");
    reply = await askAI([], msg, null, cfg, memory, {}, extra);
  } catch (e) { error = e && e.message; }
  return { ok: true, dry_run: true, page_id: pageId, page: cfg.name, message: msg, reply: reply || null,
    ai_available: !!reply, prices, note: reply ? null : `الذكاء ما رد${error ? " (" + error + ")" : ""} — الأسعار الفعّالة اللي البوت بيحسب فيها: ${prices}` };
}

/** نقطة تنفيذ موحّدة (للنص والصوت) */
export async function runTrainingAction(name, args = {}, actor = "owner") {
  let a = args; if (typeof a === "string") { try { a = JSON.parse(a); } catch { a = {}; } }
  a = a && typeof a === "object" ? a : {};
  if (name === "bot_price") return applyBotPrice(a, actor);
  if (name === "bot_knowledge") return applyBotKnowledge(a, actor);
  if (name === "bot_rule") return applyBotRule(a, actor);
  if (name === "bot_test") return botTest(a);
  if (name === "bot_undo") return undoTraining(a.log_id ?? (db.prepare(`SELECT id FROM bot_training_log WHERE undone_at IS NULL ORDER BY id DESC LIMIT 1`).get() || {}).id);
  return { ok: false, error: `عملية غير معروفة: ${name}` };
}
