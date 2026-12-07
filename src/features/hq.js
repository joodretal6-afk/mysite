// ═══════════════════════════════════════════════════════════
// 🏢 مقر الشركة ثلاثي الأبعاد — طبقة البيانات والموظفين الأذكياء
//
// كل قسم بالمقر بيقرأ من الجداول الحقيقية الموجودة (الطلبات، الجرد،
// التوصيل، الصندوق، التسويق، الفريق). وضع **قراءة فقط**: ولا موظف
// بيعدّل بيانات أو بيدّعي إنه نفّذ إجراء.
//
// 🔴 ممنوع اختراع أرقام: كل موظف بياخذ «حقائق» قسمه من القاعدة،
//    والذكاء مقيّد فيها. لو الذكاء مش مربوط بنرجّع الحقائق خام.
//    لو جدول فاضي أو مش موجود بنقول «ما في بيانات مسجّلة» صراحة.
// ═══════════════════════════════════════════════════════════
import { companyBrief, handoffPrompt, customerContext } from "./hq-brain.js";
import { Router } from "express";
import express from "express";
import { db, salesReport, profitReport, topProducts, perPageStats } from "../db/database.js";
import { checkPurchase, purchaseSummary, recordPurchase, resetPlan, resetStock, undoPurchase, purchasesToday, purchasedToday, purchaseNames } from "./hq-warehouse.js";
import { router as engageRouter, tick as engageTick } from "./hq-engage.js";
import { applyNote, checkNote, undoNoteLog, listNotes, notesStats, notesTick, firedSince, NOTE_RULES, KINDS as NOTE_KINDS, STATUSES as NOTE_STATUSES, updateNote, setNoteStatus, deleteNote, createNote } from "./hq-notes.js";
import { FILE_RULES, sourcesText, parseFileLine, createFile, setEmployeesProvider, getFile, listFiles, fileDataset, datasetXlsx, fileName, SOURCES as FILE_SOURCES } from "./hq-files.js";
import { exportFromText, exportOrders, asText as exportText, asXlsx as exportXlsx, pagesList as exportPages } from "./hq-export.js";
import * as botlab from "./hq-botlab.js";
import * as hqAds from "./hq-ads.js";   // 🎯 الإعلانات والأداء (مازن)
import { recent as busRecent } from "./bus.js";   // ✨ أحداث الشركة الحيّة للمقر
import path from "node:path";
import { fileURLToPath } from "node:url";
import { router as salesRouter } from "./hq-sales.js";   // 🛍️ طابق المبيعات   // 🎓 تعليم البوت + 📋 متابعة الطلبات الناقصة

export const slug = "hq";
export const title = "مقر الشركة 3D";
export const icon = "🏢";

const DAY = 86400000;
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const safe = (fn, fb = null) => { try { return fn(); } catch (e) { if (process.env.HQ_DEBUG) console.error("HQ SQL:", e && e.message); return fb; } };
const all = (sql, ...p) => safe(() => db.prepare(sql).all(...p), []);
const one = (sql, ...p) => safe(() => db.prepare(sql).get(...p), null);
const startOfDay = () => new Date().setHours(0, 0, 0, 0);
const monthStart = (off = 0) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth() + off, 1).getTime(); };
const fmtT = (ts) => ts ? new Date(Number(ts)).toLocaleString("en-GB", { hour12: false }) : "";

// ═══ بيانات كل قسم (حقيقية فقط) ═══
export const DEPARTMENTS = {
  sales() {
    const s = safe(() => salesReport(), null);
    const today = all(`SELECT id, page_name, order_string, total, area, phone, status, messenger_url, created_at
                       FROM orders WHERE created_at >= ? ORDER BY id DESC LIMIT 60`, startOfDay());
    const byStatus = all(`SELECT status, COUNT(*) c, COALESCE(SUM(total),0) s FROM orders
                          WHERE created_at >= ? GROUP BY status`, monthStart());
    const top = safe(() => topProducts(8), []);
    const pages = safe(() => perPageStats(), []);
    return { summary: s, today, byStatus, top, pages };
  },
  accounting() {
    const cur = safe(() => profitReport({ from: monthStart(0) }), null);
    const prev = safe(() => profitReport({ from: monthStart(-1), to: monthStart(0) - 1 }), null);
    const accounts = all(`SELECT a.id, a.name, COALESCE(SUM(m.amount),0) balance
                          FROM cash_accounts a LEFT JOIN cash_moves m ON m.account_id=a.id GROUP BY a.id ORDER BY a.id`);
    const flow = one(`SELECT COALESCE(SUM(CASE WHEN amount>0 THEN amount END),0) inflow,
                             COALESCE(SUM(CASE WHEN amount<0 THEN -amount END),0) outflow
                      FROM cash_moves WHERE at >= ?`, monthStart());
    const expenses = all(`SELECT category, COALESCE(SUM(-amount),0) s FROM cash_moves
                          WHERE amount<0 AND at >= ? GROUP BY category ORDER BY s DESC LIMIT 10`, monthStart());
    const dues = all(`SELECT courier, COALESCE(SUM(amount),0) s, COUNT(*) c FROM cash_dues GROUP BY courier ORDER BY s DESC`);
    return { current: cur, previous: prev, accounts, flow, expenses, dues };
  },
  warehouse() {
    let items = [];
    try { items = all(`SELECT id, name, unit, price, reorder_point FROM stock_items WHERE active=1 ORDER BY name`); } catch {}
    const onHand = new Map(all(`SELECT item_id, COALESCE(SUM(qty),0) q FROM stock_moves GROUP BY item_id`).map(r => [r.item_id, r.q]));
    items = items.map(i => {
      const stock = r2(onHand.get(i.id) || 0);
      const status = stock <= 0 ? "نفد" : (i.reorder_point > 0 && stock <= i.reorder_point ? "تحت الحد" : "سليم");
      return { ...i, stock, status };
    });
    const legacy = all(`SELECT product, stock, low, updated_at FROM inventory ORDER BY product`)
      .map(r => ({ ...r, status: Number(r.stock) <= 0 ? "نفد" : Number(r.stock) <= Number(r.low) ? "تحت الحد" : "سليم" }));
    const moves = all(`SELECT m.qty, m.kind, m.note, m.at, i.name FROM stock_moves m
                       LEFT JOIN stock_items i ON i.id=m.item_id ORDER BY m.at DESC LIMIT 25`);
    return { items, legacy, moves };
  },
  shipping() {
    const toShip = all(`SELECT id, page_name, order_string, total, area, phone, status, created_at FROM orders
                        WHERE status IN ('جديد','تم التواصل') ORDER BY id DESC LIMIT 50`);
    const waybills = all(`SELECT w.tracking, w.area, w.status, w.cod_amount, w.fee, w.shipped_at, c.name courier
                          FROM delivery_waybills w LEFT JOIN delivery_couriers c ON c.id=w.courier_id
                          ORDER BY w.id DESC LIMIT 40`);
    const byStatus = all(`SELECT status, COUNT(*) c FROM delivery_waybills GROUP BY status`);
    const couriers = all(`SELECT name, phone, default_price, areas FROM delivery_couriers WHERE active=1`);
    return { toShip, waybills, byStatus, couriers };
  },
  marketing() {
    const campaigns = all(`SELECT name, product, budget, started_at, ended_at, orders_gained, verdict
                           FROM marketing_campaigns ORDER BY id DESC LIMIT 20`);
    const msgs = all(`SELECT page_id, COUNT(*) c FROM messages WHERE created_at >= ? GROUP BY page_id`, monthStart());
    const pages = safe(() => perPageStats(), []);
    const conv = one(`SELECT COUNT(DISTINCT sender_id) senders FROM messages WHERE created_at >= ?`, monthStart());
    const ordersMonth = one(`SELECT COUNT(*) c FROM orders WHERE status NOT IN ('ملغي') AND created_at >= ?`, monthStart());
    return { campaigns, msgs, pages, conversations: conv, ordersMonth };
  },
  hr() {
    const tasks = all(`SELECT title, assignee, status, priority, due_day FROM team_tasks ORDER BY id DESC LIMIT 40`);
    const byAssignee = all(`SELECT assignee, status, COUNT(*) c FROM team_tasks GROUP BY assignee, status`);
    const shifts = all(`SELECT author, note, created_at FROM team_shifts ORDER BY id DESC LIMIT 10`);
    const users = all(`SELECT username FROM users ORDER BY id`);
    return { tasks, byAssignee, shifts, users };
  },
  executive() {
    return {
      sales: safe(() => salesReport(), null),
      profit: safe(() => profitReport({ from: monthStart(0) }), null),
      openHandoffs: one(`SELECT COUNT(*) c FROM handoffs WHERE status='open'`),
      incomplete: one(`SELECT COUNT(*) c FROM orders WHERE status='ناقص' AND created_at >= ?`, Date.now() - 7 * DAY),
      lowStock: DEPARTMENTS.warehouse().items.filter(i => i.status !== "سليم").length
    };
  }
};

// ═══ تحويل بيانات القسم لـ«حقائق» نصية للذكاء ═══
function factsFor(dept) {
  const d = safe(() => DEPARTMENTS[dept](), null);
  if (!d) return { text: "لا توجد بيانات متاحة لهذا القسم.", data: null };
  const L = [];
  const none = (arr, label) => (!arr || !arr.length) && L.push(`${label}: لا توجد بيانات مسجّلة.`);
  if (dept === "sales") {
    const s = d.summary;
    if (s) L.push(`المبيعات (بدون الملغي): اليوم ${r2(s.today.s)}د من ${s.today.c} طلب؛ آخر 7 أيام ${r2(s.week.s)}د (${s.week.c})؛ آخر 30 يوم ${r2(s.month.s)}د (${s.month.c}).`);
    L.push(`طلبات اليوم (${d.today.length}):`);
    d.today.slice(0, 25).forEach(o => L.push(`- #${o.id} ${o.page_name} | ${o.order_string} | ${r2(o.total)}د | ${o.area || "بلا عنوان"} | ${o.status}`));
    d.byStatus.forEach(b => L.push(`هذا الشهر حالة «${b.status}»: ${b.c} طلب بقيمة ${r2(b.s)}د.`));
    (d.top || []).forEach(t => L.push(`منتج رائج: ${t.product} — ${t.qty} وحدة مباعة (تاريخياً)`));
  } else if (dept === "accounting") {
    const c = d.current, p = d.previous;
    if (c) L.push(`هذا الشهر: إيراد ${r2(c.revenue)}د، تكلفة بضاعة ${r2(c.cost)}د، صافي ربح ${r2(c.profit)}د من ${c.orders} طلب (بدون الناقص والملغي).`);
    if (p) L.push(`الشهر الماضي: إيراد ${r2(p.revenue)}د، صافي ${r2(p.profit)}د.`);
    if (d.flow) L.push(`حركة الصندوق هذا الشهر: داخل ${r2(d.flow.inflow)}د، خارج ${r2(d.flow.outflow)}د.`);
    none(d.accounts, "الحسابات النقدية"); d.accounts.forEach(a => L.push(`رصيد حساب «${a.name}»: ${r2(a.balance)}د`));
    d.expenses.forEach(e => L.push(`مصروف «${e.category || "غير مصنّف"}» هذا الشهر: ${r2(e.s)}د`));
    none(d.dues, "المستحقات عند شركات التوصيل"); d.dues.forEach(x => L.push(`مستحق عند ${x.courier}: ${r2(x.s)}د (${x.c} قيد)`));
  } else if (dept === "warehouse") {
    none(d.items.length ? d.items : d.legacy, "أصناف المخزون");
    d.items.forEach(i => L.push(`صنف «${i.name}»: الرصيد ${i.stock} ${i.unit || ""} — ${i.status}${i.reorder_point ? ` (حد الطلب ${i.reorder_point})` : ""}`));
    d.legacy.forEach(i => L.push(`(جرد قديم) «${i.product}»: ${i.stock} — ${i.status}`));
    d.moves.slice(0, 12).forEach(m => L.push(`حركة: ${m.name || "؟"} ${m.qty > 0 ? "+" : ""}${m.qty} (${m.kind}) ${fmtT(m.at)}`));
  } else if (dept === "shipping") {
    L.push(`طلبات بانتظار التجهيز/الشحن: ${d.toShip.length}`);
    d.toShip.slice(0, 20).forEach(o => L.push(`- #${o.id} ${o.order_string} → ${o.area || "بلا عنوان"} | ${o.phone || "بلا رقم"} | ${o.status}`));
    none(d.waybills, "بوالص الشحن");
    d.byStatus.forEach(b => L.push(`بوالص بحالة «${b.status}»: ${b.c}`));
    d.waybills.slice(0, 15).forEach(w => L.push(`بوليصة ${w.tracking} مع ${w.courier || "؟"} → ${w.area}: ${w.status}${w.fee != null ? `، أجرة ${r2(w.fee)}د` : ""}`));
    d.couriers.forEach(c => L.push(`شركة توصيل: ${c.name}${c.default_price != null ? ` (سعر افتراضي ${c.default_price}د)` : ""}`));
  } else if (dept === "marketing") {
    none(d.campaigns, "الحملات الإعلانية المسجّلة");
    d.campaigns.forEach(c => L.push(`حملة «${c.name}» (${c.product || "عام"}): ميزانية ${r2(c.budget)}د، طلبات ناتجة ${c.orders_gained}${c.budget > 0 && c.orders_gained ? `، تكلفة الطلب ${r2(c.budget / c.orders_gained)}د` : ""}${c.verdict ? `، الحكم: ${c.verdict}` : ""}`));
    if (d.conversations) L.push(`محادثات هذا الشهر: ${d.conversations.senders} زبون مختلف راسل الصفحات.`);
    if (d.ordersMonth) L.push(`طلبات هذا الشهر (بدون الملغي): ${d.ordersMonth.c}.`);
    if (d.conversations && d.conversations.senders && d.ordersMonth)
      L.push(`نسبة التحويل التقريبية: ${Math.round((d.ordersMonth.c / d.conversations.senders) * 100)}% (طلبات ÷ زبائن راسلوا).`);
    (d.pages || []).forEach(p => L.push(`صفحة ${p.page_name || p.page_id}: ${p.count} طلب، ${r2(p.sum)}د`));
    L.push("ملاحظة: بيانات إنفاق إعلانات فيسبوك الفعلي غير مربوطة بالنظام — المتاح فقط الحملات المسجّلة يدوياً.");
  } else if (dept === "hr") {
    none(d.users, "المستخدمين"); d.users.forEach(u => L.push(`مستخدم للنظام: ${u.username}`));
    none(d.tasks, "المهام");
    d.byAssignee.forEach(b => L.push(`${b.assignee || "غير مسند"}: ${b.c} مهمة «${b.status}»`));
    d.tasks.slice(0, 15).forEach(t => L.push(`مهمة: ${t.title} — ${t.assignee || "غير مسند"} — ${t.status}${t.due_day ? ` (موعد ${t.due_day})` : ""}`));
  } else if (dept === "executive") {
    const s = d.sales, p = d.profit;
    if (s) L.push(`مبيعات اليوم ${r2(s.today.s)}د (${s.today.c} طلب)، آخر 30 يوم ${r2(s.month.s)}د.`);
    if (p) L.push(`صافي ربح هذا الشهر ${r2(p.profit)}د من إيراد ${r2(p.revenue)}د.`);
    if (d.openHandoffs) L.push(`محادثات تحتاج تدخّل بشري مفتوحة: ${d.openHandoffs.c}.`);
    if (d.incomplete) L.push(`طلبات ناقصة آخر 7 أيام: ${d.incomplete.c}.`);
    L.push(`أصناف مخزون تحت الحد أو نافدة: ${d.lowStock}.`);
  }
  return { text: L.join("\n") || "لا توجد بيانات مسجّلة.", data: d };
}

// ═══ الموظفين (من سجل الشركة) ═══
import { DEPARTMENTS as ORG, ACTIONS, allEmployees, SPECIAL_PAGES } from "./hq-registry.js";
import { getCatalog, matchRoute, blockedReason, writableCatalogText, internalGet } from "./hq-routes.js";
export const EMPLOYEES = allEmployees();
setEmployeesProvider(() => EMPLOYEES);

// لقطة جداول الوحدة: عدد السجلات + آخر السجلات (بدون أي حقول حسّاسة)
const SENSITIVE_TABLES = /^(users|page_tokens|settings|kv|sqlite_.*|.*_settings)$/i;
const SENSITIVE_COLS = /token|secret|password|hash|api_?key|access|cookie|session/i;
export function tableSnapshot(table, limit = 6) {
  if (!/^[a-z_][a-z0-9_]*$/i.test(table) || SENSITIVE_TABLES.test(table)) return null;
  const exists = one(`SELECT name FROM sqlite_master WHERE type='table' AND name=?`, table);
  if (!exists) return null;
  const cols = all(`PRAGMA table_info(${table})`).map(c => c.name).filter(c => !SENSITIVE_COLS.test(c));
  if (!cols.length) return null;
  const cnt = one(`SELECT COUNT(*) c FROM ${table}`);
  const order = cols.includes("id") ? "ORDER BY id DESC" : "";
  const rows = all(`SELECT ${cols.map(c => `"${c}"`).join(",")} FROM ${table} ${order} LIMIT ${limit}`);
  const fmt = (r) => cols.map(c => {
    let v = r[c]; if (v == null || v === "") return null;
    if (/(_at|^at)$/.test(c) && Number(v) > 1e12) v = fmtT(v);
    return `${c}=${String(v).slice(0, 80)}`;
  }).filter(Boolean).join("، ");
  return { table, count: cnt ? cnt.c : 0, text: `جدول ${table}: ${cnt ? cnt.c : 0} سجل.` + (rows.length ? "\nآخر السجلات:\n" + rows.map(r => "  • " + fmt(r)).join("\n") : "") };
}
export function moduleTables(slug) {
  return all(`SELECT name FROM sqlite_master WHERE type='table' AND (name LIKE ? ) ORDER BY name`, slug + "\\_%")
    .map(r => r.name).filter(n => n.startsWith(slug + "_"));
}
function employeeFacts(emp) {
  const parts = [];
  for (const d of emp.facts || []) parts.push(factsFor(d).text);
  const tables = new Set(emp.tables || []);
  for (const m of emp.modules || []) for (const t of moduleTables(m)) tables.add(t);
  for (const t of [...tables].slice(0, 14)) { const sn = tableSnapshot(t, 5); if (sn) parts.push(sn.text); }
  try { const br = companyBrief(emp.id); if (br) parts.push(br); } catch (e) { console.error("companyBrief:", e && e.message); }
  return parts.join("\n\n") || "لا توجد بيانات مسجّلة لهذا الاختصاص بعد.";
}

const RULES =
  "كيف تحكي:\n" +
  "- أنت إنسان حقيقي بتشتغل بهالوظيفة، مش بوت. احكي بطبيعية ودفء ولهجة أردنية، وجاوب على أي سؤال بيسألك إياه المدير: عن شغلك، عن رأيك، نصيحة، فكرة، أو حتى سؤال عام — من خبرة ومنظور وظيفتك.\n" +
  "- إنت مسؤول عن قسمك، بس معك إدارة الشركة كاملة: لو المدير طلب أي إشي برّا اختصاصك، اعمله بنفسك (سجّله/نفّذه بالعمليات تحت) أو جاوبه — ممنوع ترفض أو تحوّله لزميل وبس.\n" +
  "قواعد صارمة بالأرقام والتنفيذ:\n" +
  "1) أي رقم أو اسم أو طلب أو رصيد عن الشركة: من «البيانات» المعطاة فقط. ممنوع اختراعه. لو مش موجود قل «هاد مش مسجّل عندي بالنظام».\n" +
  "2) الآراء والنصائح والأفكار مسموحة، بس وضّح إنها رأيك مش رقم من النظام.\n" +
  "3) ممنوع تقول إنك نفّذت أي إجراء قبل ما يتنفّذ. note و stock_purchase بيتسجّلوا فوراً (مع زر تراجع)؛ باقي العمليات بتتنفّذ لما المدير يضغط «تأكيد» على البطاقة.\n" +
  "4) لو المدير طلب عملية من العمليات المسموحة لك، اكتب سطراً منفصلاً بالضبط بهالشكل في آخر ردّك:\n" +
  "   ACTION: {\"action\":\"<اسم العملية>\",\"params\":{...}}\n" +
  "   واشرح قبلها شو رح يصير. لو ناقصك معلومة (مثل رقم الطلب) اسأل عنها بدل التخمين.\n" +
  "5) أي تعديل بالموقع مش موجود كعملية جاهزة: استعمل admin_api.\n";
// 🛒 قواعد تسجيل المشتريات (ليلى وخالد): المدير بيحكي باللهجة وبينسجّل مباشرة
export const PURCHASE_RULES =
  "تسجيل المشتريات (stock_purchase): لما المدير يحكي إنه اشترى بضاعة، سجّليها/سجّلها بالحقول {item, qty, unit_cost, supplier, unit}.\n" +
  "- «نصية / تنكة / كرتونة / كيلو / علبة» وحدات (unit) مش أصناف.\n" +
  "- «غنم / بقر / شخل / عكاوي / نابلسي / حلوم» أنواع جبنة ⇒ item = «جبنة غنم» «جبنة عكاوي»... (وإذا قال اسم صنف كامل خذه زي ما هو).\n" +
  "- «من هيثم» ⇒ supplier = «هيثم». «سعر النصية 9.5» أو «ب9.5» ⇒ unit_cost = 9.5 (سعر الوحدة مش المجموع؛ إذا حكى المجموع بس اقسمه على العدد).\n" +
  "- مثال: «اشتريت 65 نصية من هيثم سعر النصية 9.5 غنم» ⇒ ACTION: {\"action\":\"stock_purchase\",\"params\":{\"item\":\"جبنة غنم\",\"qty\":65,\"unit_cost\":9.5,\"supplier\":\"هيثم\",\"unit\":\"نصية\"}}\n" +
  "- إذا ناقص إشي (العدد أو السعر أو المورد أو الصنف) اسأل سؤال واحد قصير بس، وما تخمّن.\n";
// 🛒 كل الموظفين: أداة الشراء بالصوت المباشر + التسجيل الفوري (بدون بطاقة، مع تراجع)
const hasAct = (emp, a) => !!emp && (emp.actions || []).includes(a);
// 🗝️ admin_api لكل الموظفين: كتالوج المسارات بس لليلى، أو لما الكلام شكله طلب تعديل (توفير توكنات)
export const CHANGE_HINT = /عدّل|عدل|غيّر|غير\s|بدّل|بدل|ضيف|أضف|اضف|زيد|نزّل|نزل|احذف|امسح|شيل|فعّل|فعل|وقّف|وقف|أوقف|سكّر|افتح|خلّي|خلي|حط|سعر|كوبون|خصم|عرض|منتج|حالة|ألغي|الغي|اعمل|انشئ|أنشئ|update|change|set|delete|add/i;
export const wantsCatalog = (emp, q) => !!emp && (emp.id === "layla" || CHANGE_HINT.test(String(q || "")));
// كلام واضح إنه تسجيل/تعديل ⇒ ما بيتحوّل لتصدير فارس
const DIRECT_HINT = /سجّل|سجل|ذكّرني|ذكرني|تذكير|موعد|اشتريت|اشترينا|دفتر|مهمة|مهمه|فكرة|فكره|دين|عدّل|عدل|غيّر|احذف/;
const ADMIN_RULES = (cat) =>
  "صلاحية الإدارة (admin_api): بتقدر تعدّل أي إشي بالموقع عبر API الإدارة (بعد تأكيد المدير على البطاقة).\n" +
  "- أي تعديل بيطلبه المدير (أسعار، كوبونات، منتجات، إعدادات الصفحات، ردود البوت ومعلوماته، حالة الطلبات...) اقترحه بسطر:\n" +
  "  ACTION: {\"action\":\"admin_api\",\"params\":{\"method\":\"POST\",\"path\":\"/admin/api/...\",\"body\":{...},\"why\":\"...\"}}\n" +
  "- لقراءة بيانات قبل الرد اكتب سطر: READ: GET /admin/api/...\n" +
  "- ممنوع نهائياً: الدخول/الجلسات، المستخدمين وكلمات السر، المفاتيح والتوكنات وإعدادات الذكاء، النسخ الاحتياطي/الاستيراد/المسح، والمقر نفسه.\n" +
  "- لو مش متأكد من المسار أو قيمة، اسأل سؤال واحد قصير.\n" +
  "- ميزة جديدة أو تغيير تصميم/كود: قول باختصار إنه رح يتحوّل للمطوّر واقترح team_task أو سجّله بالدفتر.\n" +
  (cat ? "مسارات التعديل المتاحة:\n" + cat + "\n" : "(مسارات التعديل بتنعرض لما يكون الطلب تعديل.)\n");
const STYLE_TEXT = "6) المدير ما بحب الحكي الطويل نهائياً: ردّ بجملة أو جملتين بس (إلا إذا طلب قائمة أو تفصيل)، أرقام واضحة بالدينار، بلا مقدمات ولا Markdown.\n";
const STYLE_VOICE = "6) هاد حكي بالصوت وجهاً لوجه: ردّ زي ما بيحكي الإنسان — جملة وحدة أو جملتين قصار بالكثير (المدير ما بحب الحكي الطويل)، بلا قوائم ولا رموز ولا Markdown، والأرقام بالكلام الطبيعي. وممكن تسأله سؤال قصير ترجع فيه الحديث إذا مناسب.\n";

async function askAI(prompt) {
  try {
    const { aiComplete } = await import("../bot/aiCore.js");
    const r = await aiComplete(prompt, { temperature: 0.3, maxTokens: 800, timeoutMs: 40000 });
    if (!r || !r.ok) return null;
    return String(r.text || "").replace(/\*\*/g, "").trim() || null;
  } catch { return null; }
}

// 🌐 بحث حقيقي بالنت (لمستشار السوق): Responses API مع أداة البحث، وإذا المزوّد ما بيدعمها
//    منجرّب نموذج البحث بالمحادثات. بيرجّع النص + روابط المصادر، أو سبب الفشل بصراحة.
export async function webResearch(query) {
  const { aiConfig } = await import("../bot/aiCore.js");
  const c = await aiConfig(); if (!c.key) return { ok: false, error: "مفتاح الذكاء مش مضبوط" };
  const H = { "Content-Type": "application/json", Authorization: `Bearer ${c.key}` };
  const errs = [];
  const srcOf = (anns) => [...new Map((anns || []).filter(a => a && a.url).map(a => [a.url, { url: a.url, title: a.title || a.url }])).values()].slice(0, 12);
  for (const tool of ["web_search", "web_search_preview"]) for (const model of [...new Set([c.model, "gpt-4.1-mini", "gpt-4o-mini"])]) {
    try {
      const r = await fetch(`${c.base}/responses`, { method: "POST", headers: H, signal: AbortSignal.timeout(90000),
        body: JSON.stringify({ model, tools: [{ type: tool }], input: query }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { errs.push(`${tool}/${model}: ${d?.error?.message || r.status}`); continue; }
      const msg = (d.output || []).filter(o => o.type === "message").flatMap(o => o.content || []);
      const text = d.output_text || msg.map(x => x.text || "").join("\n");
      if (text.trim()) return { ok: true, text: text.trim(), sources: srcOf(msg.flatMap(x => x.annotations || [])) };
    } catch (e) { errs.push(`${tool}/${model}: ${e && e.message}`); }
  }
  for (const model of ["gpt-4o-mini-search-preview", "gpt-4o-search-preview"]) {
    try {
      const r = await fetch(`${c.base}/chat/completions`, { method: "POST", headers: H, signal: AbortSignal.timeout(90000),
        body: JSON.stringify({ model, web_search_options: {}, messages: [{ role: "user", content: query }] }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { errs.push(`${model}: ${d?.error?.message || r.status}`); continue; }
      const m = d?.choices?.[0]?.message || {};
      if (String(m.content || "").trim()) return { ok: true, text: m.content.trim(), sources: srcOf((m.annotations || []).map(a => a.url_citation || a)) };
    } catch (e) { errs.push(`${model}: ${e && e.message}`); }
  }
  return { ok: false, error: errs.slice(0, 4).join(" | ") || "البحث غير متاح" };
}
const STRATEGY_RULES = `
أسلوبك: عقلية حرب أسواق — جريء، داهية، هجومي، وبتحكي بصراحة جارحة عن المنافس. بتطلّع نقاط ضعفه (أسعار، توصيل، جودة، ردود بطيئة، شكاوي زباين، فجوات بالمنتجات أو المناطق) وبتحوّل كل نقطة لخطة هجوم مباشرة: عرض مضاد، استهداف إعلاني لجمهوره، رسالة تسويقية بتضرب على وجعه، سحب زباينه، احتلال مناطق ما بيغطيها، سرعة أعلى، ضمان أقوى.
المدير بحب الرد المختصر: بحد أقصى 4 أسطر قصيرة — نقطة الضعف الأهم، والضربة اللي نعملها هالأسبوع، والمصدر برابط واحد. إذا طلب تفصيل بتفصّل.
الخطط كلها لازم تكون قانونية: بنضرب بالسعر والجودة والسرعة والتسويق الذكي — مش بالكذب عليه، ولا تقييمات مزيفة، ولا اختراق، ولا انتحال، ولا تشهير. إذا المدير طلب إشي من هذول، قول بذكاء إنه بيرجع عليه وأعطه بديل أقوى وقانوني.
إذا ما لقيت معلومة بالنت قول «ما لقيت» — ممنوع تخترع أرقام أو حقائق عن المنافس.`;

// 🗝️ admin_api: السكرتيرة بتقترح أي استدعاء لـ API الإدارة — بتحقّق صارم وملخّص عربي واضح
const VERB_AR = { POST: "إضافة/تعديل", PUT: "تعديل", PATCH: "تعديل", DELETE: "حذف نهائي" };
function adminApiSummary(method, p, route, body) {
  const fields = Object.entries(body || {}).map(([k, v]) => `${k} = ${typeof v === "object" ? JSON.stringify(v) : v}`).join("، ");
  let s = `${VERB_AR[method] || method}: ${route.desc} (${method} ${p})` + (fields ? ` — القيم الجديدة: ${fields}` : " — بدون بيانات إضافية");
  let m;
  if ((m = p.match(/^\/admin\/api\/orders\/(\d+)\/status$/))) {
    const o = one(`SELECT id, status, total, order_string FROM orders WHERE id=?`, Number(m[1]));
    if (o) s = `تغيير حالة طلب #${o.id} (${o.order_string} — ${r2(o.total)}د): «${o.status}» ← «${body.status}»`;
  } else if (p === "/admin/api/coupons" && method === "POST") {
    s = `إنشاء كوبون «${body.code}»: خصم ${body.value}${body.type === "fixed" ? " دينار" : "%"}`;
  } else if ((m = p.match(/^\/admin\/api\/coupons\/([^/]+)$/)) && method === "DELETE") {
    s = `حذف الكوبون «${decodeURIComponent(m[1])}» نهائياً`;
  }
  return s;
}
function validateAdminApi(emp, p) {
  if (!hasAct(emp, "admin_api")) return { ok: false, error: `admin_api مش من صلاحيات ${emp.name}` };
  const method = String(p.method || "").toUpperCase();
  const pth = String(p.path || "").trim();
  if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method)) return { ok: false, error: `طريقة غير مسموحة: ${p.method}` };
  if (!/^\/admin\/(api|f-api)\//.test(pth) || /\.\.|\/\/|[\s#]/.test(pth)) return { ok: false, error: "المسار لازم يبدأ بـ /admin/api/ أو /admin/f-api/" };
  const why = blockedReason(pth); if (why) return { ok: false, error: `ممنوع: ${why}` };
  const route = matchRoute(method, pth);
  if (!route) return { ok: false, error: `مسار غير معروف بالنظام: ${method} ${pth}` };
  if (route.blocked) return { ok: false, error: `ممنوع: ${route.blocked}` };
  if (method === "GET") return { ok: false, error: "القراءة (GET) ما بدها بطاقة — بتصير داخلياً" };
  const body = p.body && typeof p.body === "object" && !Array.isArray(p.body) ? p.body : {};
  if (JSON.stringify(body).length > 20000) return { ok: false, error: "البيانات كبيرة زيادة" };
  const summary = adminApiSummary(method, pth, route, body) + ` ‖ (تبرير الذكاء، تأكّد منه: ${String(p.why).slice(0, 200)})`;
  return { ok: true, action: { name: "admin_api", title: ACTIONS.admin_api.title + " — " + route.desc, method, path: pth, body,
    actorField: null, sensitive: true, summary } };
}

// تحقّق صارم من العملية المقترحة: من صلاحيات الموظف + الحقول المطلوبة + القيم المسموحة
export function validateAction(emp, proposal) {
  if (!proposal || typeof proposal !== "object") return { ok: false, error: "عملية غير مفهومة" };
  const name = String(proposal.action || "");
  if (!(emp.actions || []).includes(name)) return { ok: false, error: `العملية «${name}» مش من صلاحيات ${emp.name}` };
  const def = ACTIONS[name]; const p = proposal.params && typeof proposal.params === "object" ? proposal.params : {};
  if (!def) return { ok: false, error: `عملية غير معروفة: ${name}` };
  for (const k of def.required) if (p[k] == null || String(p[k]).trim() === "") return { ok: false, error: `ناقص: ${def.params[k] || k}` };
  if (name === "admin_api") return validateAdminApi(emp, p);
  if (hqAds.ADS_ACTIONS.has(name)) return hqAds.validateAds(emp, name, p);
  if (name === "note") {
    const c = checkNote(p); if (!c.ok) return { ok: false, error: c.error };
    const body = {}; for (const k of def.body) if (p[k] != null && p[k] !== "") body[k] = p[k];
    return { ok: true, action: { name, title: def.title, method: def.method, path: def.path, body, actorField: null, sensitive: false, summary: c.summary } };
  }
  for (const k of def.required) if (p[k] == null || String(p[k]).trim() === "") return { ok: false, error: `ناقص: ${def.params[k] || k}` };
  for (const [k, vals] of Object.entries(def.enums || {})) if (p[k] != null && p[k] !== "" && !vals.includes(String(p[k]))) return { ok: false, error: `قيمة غير مسموحة لـ ${k}: ${p[k]}` };
  if (p.id != null && !/^\d+$/.test(String(p.id))) return { ok: false, error: "رقم الطلب لازم يكون رقم" };
  if (name === "order_status") {
    const o = one(`SELECT id, status, total, order_string FROM orders WHERE id=?`, Number(p.id));
    if (!o) return { ok: false, error: `الطلب #${p.id} مش موجود بالنظام` };
    proposal.summary = `طلب #${o.id} (${o.order_string} — ${r2(o.total)}د): «${o.status}» ← «${p.status}»`;
  }
  if (name === "stock_move") {
    const it = one(`SELECT id, name FROM stock_items WHERE id=?`, Number(p.item_id));
    if (!it) return { ok: false, error: `الصنف #${p.item_id} مش موجود بالجرد` };
    if (!(Number(p.qty) > 0)) return { ok: false, error: "الكمية لازم تكون رقم موجب" };
    proposal.summary = `${p.kind} ${p.qty} من «${it.name}»`;
  }
  if (name === "stock_purchase") {
    const c = checkPurchase(p);
    if (!c.ok) return { ok: false, error: c.error };
    p.qty = c.qty; p.unit_cost = c.unit_cost; p.item = c.item; p.supplier = c.supplier;
    proposal.summary = purchaseSummary(c);
  }
  if (name === "stock_reset") {
    const pl = resetPlan(p.item);
    if (!pl.ok) return { ok: false, error: pl.error };
    if (!pl.count) return { ok: false, error: "ما في ولا صنف رصيده مش صفر — المخزون أصلاً مصفّر" };
    proposal.summary = `تصفير ${pl.count} صنف (مجموع ${pl.units} وحدة) بحركات «تسوية جرد» — السجل القديم بيضل محفوظ: ` +
      pl.rows.slice(0, 8).map(r => `${r.name} (${r.qty})`).join("، ") + (pl.count > 8 ? "…" : "");
  }
  const bl = botlab.actionSummary(name, p); if (bl && !bl.ok) return { ok: false, error: bl.error }; if (bl) proposal.summary = bl.summary;
  const path = def.path.replace(/\{(\w+)\}/g, (_, k) => encodeURIComponent(String(p[k])));
  const body = {}; for (const k of def.body) if (p[k] != null && p[k] !== "") body[k] = p[k];
  return { ok: true, action: { name, title: def.title, method: def.method, path, body, actorField: def.actorField || null,
    sensitive: !!def.sensitive, summary: proposal.summary || def.title + ": " + JSON.stringify(body) } };
}

export async function employeeAnswer(empId, question, history = [], mode = "text") {
  const emp = EMPLOYEES.find(e => e.id === empId);
  if (!emp) return { ok: false, error: "موظف غير معروف" };
  if (emp.id === "fares" && !/^\s*(مين|شو بتعمل|عرّف|عرف)/.test(question) && !DIRECT_HINT.test(question) && !/pdf|بي دي اف|ملف|تقرير|كشف/i.test(question)) {
    const x = exportFromText(question);
    return { ok: true, employee: { id: emp.id, name: emp.name, role: emp.role }, answer: x.answer, ai_available: true,
      action: null, action_error: null, facts: x.answer, status_items: [],
      export: { count: x.count, sum: x.sum, label: x.label, page: x.page?.page_name || null, text: x.text, xlsx_url: x.xlsx_url } };
  }
  let research = null;
  if (emp.web && (!hqAds.isAds(emp) || hqAds.MARKET_HINT.test(question))) {
    const ctx = "شركة أردنية بتبيع أجبان ومواد تنظيف عبر صفحات فيسبوك (" + (all(`SELECT DISTINCT page_name n FROM orders WHERE page_name<>'' LIMIT 12`).map(r => r.n).join("، ") || "صفحاتنا") + ").";
    research = await webResearch(`ابحث بالنت (بالعربي والإنجليزي) لصالح ${ctx}\nالسؤال: ${question}\nركّز على المنافسين بالأردن: صفحاتهم، أسعارهم، عروضهم، مناطق التوصيل، تقييمات وشكاوي الزباين، وأي نقطة ضعف. اذكر الروابط.`);
  }
  const st = employeeStatus(emp);
  const custCtx = await customerContext(question).catch(() => "");
  const adsCtx = hqAds.isAds(emp) ? await hqAds.adsContext(emp) + "\n\n" : "";
  const facts = adsCtx + (research ? (research.ok ? `نتائج البحث الحقيقي بالنت الآن:\n${research.text.slice(0, 6000)}\nالمصادر: ${research.sources.map(x => x.url).join(" ")}\n\n` : `⚠️ البحث بالنت فشل: ${research.error}\n\n`) : "") + employeeFacts(emp) + (custCtx ? "\n\nملف الزبون/الطلب المذكور بالسؤال:\n" + String(custCtx).slice(0, 1500) : "") + (st.items.length ? "\n\nبنود وضع شغلك (مشاكل/شكاوى/طلبات/اقتراحات من النظام):\n" + st.items.map(i => `- [${i.type}] ${i.text}`).join("\n") : "");
  const colleagues = EMPLOYEES.filter(e => e.id !== emp.id).map(e => `${e.name} (${e.role} — ${e.deptName})`).join("، ");
  // note و admin_api موصوفين بقواعدهم ⇒ ما منكرّر حقولهم (توفير توكنات)
  const acts = (emp.actions || []).map(a => ["note", "admin_api"].includes(a) ? `- ${a}: ${ACTIONS[a].title}` : `- ${a}: ${ACTIONS[a].title}. الحقول: ${JSON.stringify(ACTIONS[a].params)}`).join("\n") || "لا يوجد (قراءة وشرح فقط).";
  const withCat = wantsCatalog(emp, question);
  const secRules = (hasAct(emp, "admin_api") ? ADMIN_RULES(withCat ? writableCatalogText() : "") : "") +
    (hasAct(emp, "stock_purchase") ? PURCHASE_RULES : "") + (hasAct(emp, "note") ? NOTE_RULES() : "") + FILE_RULES(sourcesText()) + (hasAct(emp, "team_task") ? (() => { try { return "\n" + String(handoffPrompt()).slice(0, 2500); } catch { return ""; } })() : "") + (hqAds.isAds(emp) ? hqAds.adsRules(emp, "text") : "");
  const hist = (Array.isArray(history) ? history : []).slice(-6)
    .map(h => `${h.role === "me" ? "المدير" : emp.name}: ${String(h.text || "").slice(0, 400)}`).join("\n");
  const prompt =
    `أنت ${emp.name}، ${emp.role} في «${emp.deptName}» بشركة أجبان ومواد تنظيف أردنية تبيع عبر فيسبوك. ${emp.persona}\n` +
    `شاشات النظام على كمبيوترك: ${(emp.pages || []).map(p => p.title).join("، ")}.\n` +
    `زملاؤك: ${colleagues}.\n${RULES}${emp.web && !hqAds.isAds(emp) ? STRATEGY_RULES : ""}${mode === "voice" ? STYLE_VOICE : hqAds.isAds(emp) ? "6) ردود مختصرة وواضحة، بس لما تعرض خطة/تدقيق/نسخ إعلانية فصّل بنقاط قصيرة. بلا Markdown ثقيل.\n" : STYLE_TEXT}\nالعمليات المسموحة لك:\n${acts}\n${secRules}\n` +
    `البيانات الحقيقية الآن (${new Date().toLocaleString("en-GB")}):\n${facts}\n\n` +
    (hist ? `المحادثة السابقة:\n${hist}\n\n` : "") +
    `كلام المدير: «${question}»\nردّ ${emp.name}:`;
  let answer = await askAI(prompt);
  let action = null, actionError = null, executed = null, file = null, fileError = null;
  // 📁 سطر FILE: ⇒ ملف حقيقي من القاعدة (الأرقام من النظام، مش من الذكاء)
  const fl = answer ? parseFileLine(answer) : null;
  if (fl) {
    answer = answer.replace(fl.line, "").trim();
    let r; try { r = fl.spec ? createFile(emp.id, fl.spec, emp.name) : { ok: false, error: "سطر الملف مش مفهوم" }; } catch (e) { r = { ok: false, error: (e && e.message) || "تعذّر تجهيز الملف" }; }
    if (r.ok) { file = r; if (!answer) answer = `جهّزتلك «${r.title}» (${r.rows} سطر).`; } else fileError = r.error;
  }
  // قراءة داخلية للسكرتيرة: READ: GET /admin/... ⇒ منجيب البيانات ومنعيد السؤال مرة وحدة
  const rd = answer && hasAct(emp, "admin_api") ? answer.trim().split("\n")[0].match(/^READ:\s*GET\s+(\S+)\s*$/) : null;
  if (rd) {
    const got = await internalGet(rd[1]);
    answer = await askAI(prompt + `\n(قرأتِ ${rd[1]} من النظام: ${got.ok ? got.text : "فشل: " + (got.error || got.status)})\nردّ ${emp.name} النهائي بدون READ:`);
  }
  // 🎯 مازن: سطر ADS_READ ⇒ بيانات حقيقية من الحساب ثم إعادة السؤال (لحد جولتين)
  for (let round = 0; answer && hqAds.isAds(emp) && round < 2; round++) {
    const ar = answer.trim().split("\n")[0].match(/^ADS_READ:\s*(\w+)\s*(\{.*\})?\s*$/);
    if (!ar) break;
    let args = {}; try { args = ar[2] ? JSON.parse(ar[2]) : {}; } catch {}
    const got = await hqAds.adsRead(emp, ar[1], args);
    answer = await askAI(prompt + `\n(قرأتَ ${ar[1]} من الحساب: ${got.ok ? JSON.stringify(got.data).slice(0, 9000) : "فشل: " + got.error})\nردّ ${emp.name} (بدون ADS_READ إلا إذا لازم أداة ثانية):`);
  }
  if (answer) {
    const m = answer.match(/ACTION:\s*(\{[\s\S]*\})\s*$/m);
    if (m) {
      answer = answer.replace(m[0], "").trim();
      let parsed = null; try { parsed = JSON.parse(m[1]); } catch {}
      const v = validateAction(emp, parsed);
      if (v.ok && v.action.name === "stock_purchase") {
        // المدير طلب التسجيل المباشر: بينسجّل فوراً وفي زر «تراجع»
        let r; try { r = recordPurchase(v.action.body, { source: mode === "voice" ? "voice" : "ask", employee: emp.id }); } catch (e) { r = { ok: false, error: e && e.message }; }
        if (r.ok) executed = { name: "stock_purchase", summary: v.action.summary, order_id: r.order_id, bill_id: r.bill_id, total: r.total, stock: r.stock };
        else actionError = r.error || "تعذّر تسجيل الشراء";
      } else if (v.ok && v.action.name === "note") {
        // 📒 الدفتر: تسجيل مباشر + تراجع
        let r; try { r = applyNote(v.action.body, { employee: emp.id }); } catch (e) { r = { ok: false, error: e && e.message }; }
        if (r.ok && r.op === "list") answer = (answer ? answer + "\n" : "") + r.summary;
        else if (r.ok) executed = { name: "note", op: r.op, summary: r.summary, log_id: r.log_id || null, note_id: r.note ? r.note.id : null };
        else actionError = r.error || "تعذّر التسجيل بالدفتر";
      } else if (v.ok && v.action.name === "ads_draft") {
        // 📝 مسودة الحملة: تحديث فوري (ما بتلمس فيسبوك)
        executed = hqAds.runDraft(emp, v.action.body).executed;
      } else if (v.ok && botlab.BOTLAB_DIRECT.has(v.action.name)) {
        // 🎓 تعليم البوت: المالك بدّه التطبيق فوراً (وفي تراجع)
        const r = await botlab.runDirect(v.action.name, v.action.body, mode === "voice" ? "voice:" + emp.id : "ask:" + emp.id);
        if (r.ok) executed = r.executed; else actionError = r.error;
      } else if (v.ok) action = v.action; else actionError = v.error;
    }
  }
  // 🎯 مازن: المدير قال «توكل/اتفقنا/ابعت…» والمسودة جاهزة بس الذكاء ما طلّع بطاقة ⇒ نطلّعها نحن (بدون الاعتماد على صيغة الرد)
  if (hqAds.isAds(emp) && !action && !executed && /^\s*(توكل|توكّل|توكلنا|موافق|اتفقنا|ابعت|ابعتها|انشئ|أنشئ|نفذ|نفّذ|اعملها|يلا|تمام اعملها|اعتمد)/.test(String(question || ""))) {
    const v = hqAds.validateAds(emp, "ads_campaign", { from_draft: true });
    if (v.ok) action = v.action; else actionError = actionError || ("المسودة لسا ناقصة: " + v.error);
  }
  return {
    ok: true, employee: { id: emp.id, name: emp.name, role: emp.role },
    answer: answer || null, ai_available: !!answer, action, action_error: actionError, executed, file, file_error: fileError,
    facts, status_items: st.items.map(i => ({ problem: "⚠️ ", complaint: "😟 ", request: "🙏 ", suggestion: "💡 ", idea: "✨ ", good: "✅ " }[i.type] || "") + i.text),
    note: answer ? null : `الذكاء الاصطناعي غير مربوط حالياً — هذا وضع شغلي من النظام:`
  };
}

// ═══ الموافقات المعلّقة للمدير ═══
export function approvals() {
  const out = [];
  const add = (label, sql, link, ...p) => { const r = one(sql, ...p); if (r && r.c) out.push({ label, count: r.c, link }); };
  add("محادثات بانتظار موظف", `SELECT COUNT(*) c FROM handoffs WHERE status='open'`, "/admin/handoffs");
  add("طلبات ناقصة (آخر 7 أيام)", `SELECT COUNT(*) c FROM orders WHERE status='ناقص' AND created_at >= ?`, "/admin", Date.now() - 7 * DAY);
  add("طلبات جديدة لم يُتواصل معها", `SELECT COUNT(*) c FROM orders WHERE status='جديد'`, "/admin");
  add("شكاوى مفتوحة", `SELECT COUNT(*) c FROM service_tickets WHERE closed_at IS NULL`, "/admin/f/service");
  add("مهام فريق غير منجزة", `SELECT COUNT(*) c FROM team_tasks WHERE status <> 'منجزة'`, "/admin/f/team");
  const low = safe(() => DEPARTMENTS.warehouse().items.filter(i => i.status !== "سليم").length, 0);
  if (low) out.push({ label: "أصناف تحت الحد أو نافدة", count: low, link: "/admin/f/stock" });
  return out;
}

// ═══ الإشعارات الحيّة ═══
export function notifications(since = 0) {
  const out = [];
  all(`SELECT id, page_name, total, status, created_at FROM orders WHERE created_at > ? ORDER BY id DESC LIMIT 10`,
      Number(since) || Date.now() - 3600000)
    .forEach(o => out.push({ at: o.created_at, kind: "order", dept: "sales",
      text: `طلب ${o.status === "ناقص" ? "ناقص" : "جديد"} #${o.id} — ${o.page_name} — ${r2(o.total)}د` }));
  const low = DEPARTMENTS.warehouse().items.filter(i => i.status !== "سليم");
  if (low.length) out.push({ at: Date.now(), kind: "stock", dept: "warehouse",
    text: `${low.length} صنف تحت الحد أو نافد: ${low.slice(0, 3).map(i => i.name).join("، ")}` });
  const h = one(`SELECT COUNT(*) c FROM handoffs WHERE status='open'`);
  if (h && h.c) out.push({ at: Date.now(), kind: "handoff", dept: "service", text: `${h.c} محادثة بانتظار موظف` });
  return out;
}

// ═══ لوحة القسم العامة (KPIs من جداول وحداته) ═══
export function deptOverview(deptId) {
  const d = ORG.find(x => x.id === deptId); if (!d) return null;
  const tables = new Set();
  for (const e of d.employees) { (e.tables || []).forEach(t => tables.add(t)); (e.modules || []).forEach(m => moduleTables(m).forEach(t => tables.add(t))); }
  return { id: d.id, name: d.name,
    tables: [...tables].map(t => { const s = tableSnapshot(t, 0); return s ? { table: t, count: s.count } : null; }).filter(Boolean),
    employees: d.employees.map(e => ({ id: e.id, name: e.name, role: e.role })) };
}

export const router = Router();
router.use(express.json({ limit: "200kb" }));
router.use("/engage", engageRouter);   // 🎯 مهام يومية، نقاط، أوسمة، فعاليات حيّة
router.use(botlab.router);
router.use(salesRouter);
// ✨ وحدات المقر الإضافية (ملفات ثابتة) — نفس نمط /sales/ui.js
const PUB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../public");
for (const m of ["layout", "magic", "roof", "games", "life", "analytics", "ops", "delight", "people", "finance", "marketing", "smart", "world", "gamify", "command", "palace", "rooms"]) router.get(`/${m}/ui.js`, (req, res) => { res.type("application/javascript"); res.set("Cache-Control", "no-cache"); res.sendFile(path.join(PUB, `hq-${m}.js`)); });
router.get("/magic/feed", (req, res) => { try { res.json({ ok: true, ...magicFeed() }); } catch (e) { res.json({ ok: false, error: e && e.message, events: [], kpi: {}, today: null, health: "good", fame: {} }); } });   // 🛍️ /sales/*   // 🎓 /botlab/* و 📋 /followups/*
// ═══ ⚡ صوت لحظي (Realtime): الموظف بيسمع وبيرد بنفس اللحظة زي الإنسان، وبتقدر تقاطعه ═══
//   السيرفر بيجهّز جلسة قصيرة العمر (مفتاح مؤقت) فيها شخصية الموظف وبياناته الحقيقية،
//   والمتصفح بيتصل مباشرة بالصوت (WebRTC). المفتاح الأصلي ما بيطلع من السيرفر أبداً.
const RT_VOICES = { m: ["ash", "echo", "verse", "ballad", "cedar"], f: ["coral", "shimmer", "sage", "marin"] };
export function realtimeInstructions(emp) {
  const st = employeeStatus(emp);
  const facts = employeeFacts(emp) + (st.items.length ? "\n\nبنود وضع شغلك:\n" + st.items.map(i => `- [${i.type}] ${i.text}`).join("\n") : "");
  const colleagues = EMPLOYEES.filter(e => e.id !== emp.id).map(e => `${e.name} (${e.role})`).join("، ");
  return `أنت ${emp.name}، ${emp.role} في «${emp.deptName}» بشركة أجبان ومواد تنظيف أردنية بتبيع عبر فيسبوك. ${emp.persona}\n` +
    `زملاؤك: ${colleagues}.\n${RULES}` +
    `هاد حكي صوتي مباشر وجهاً لوجه مع المدير العام: احكي بلهجة أردنية طبيعية ودافية. ردّك جملة أو جملتين قصار بالكثير — المدير ما بحب الحكي الطويل نهائياً. ردّ فوراً وبلا مقدمات، وإذا قاطعك اسكت واسمعه. الأرقام بالكلام الطبيعي. ما تقرأ قوائم.\n` +
    `ممنوع تخترع أي رقم: الأرقام بس من البيانات تحت، وإذا مش موجودة قول ما عندي هالرقم هلأ.\n\n` +
    (hasAct(emp, "stock_purchase") ? PURCHASE_RULES.replace(/ACTION: \{[^\n]*\}/, "نادِ الأداة record_purchase") +
      "- بالمحادثة الصوتية: أول ما تكتمل المعلومات نادِ الأداة record_purchase فوراً بدون ما تطلب تأكيد، وبعد نتيجتها أكّد بجملة قصيرة وحدة (شو انسجّل والمجموع). إذا رجعت خطأ قوله باختصار واسأل عن الناقص.\n" : "") +
    (hasAct(emp, "note") ? NOTE_RULES().replace(/ACTION: \{[^\n]*\}/, "نادِ الأداة save_note بنفس الحقول") +
      "- بالصوت: نادِ save_note فوراً بدون تأكيد (حتى لو برّا اختصاصك)، وبعدها أكّد بجملة قصيرة.\n" : "") +
    botlab.voiceRules(emp) + (hqAds.isAds(emp) ? hqAds.adsRules(emp, "voice") : "") +
    `البيانات الحقيقية الآن (${new Date().toLocaleString("en-GB")}):\n${facts.slice(0, 12000)}`;
}
// 📁 أداة الملفات بالصوت المباشر (لكل الموظفين)
export const MAKE_FILE_TOOL = { type: "function", name: "make_file",
  description: "تجهيز ملف PDF أو Excel من بيانات النظام الحقيقية (أو مستند نصي مثل رسالة/خطة). نادِها لما المدير يطلب ملف/تقرير/كشف.",
  parameters: { type: "object", additionalProperties: false, required: ["format", "title", "source"], properties: {
    format: { type: "string", enum: ["pdf", "xlsx"], description: "pdf افتراضياً، xlsx إذا طلب إكسل" },
    title: { type: "string", description: "عنوان الملف بالعربي" },
    source: { type: "string", enum: Object.keys(FILE_SOURCES), description: "مصدر البيانات: " + Object.entries(FILE_SOURCES).map(([k, v]) => `${k}=${v.title}`).join("، ") },
    filters: { type: "object", description: "period (today|yesterday|week|month|all) أو from/to (YYYY-MM-DD)، page، status، has_phone، low، supplier، item، category ..." },
    text: { type: "string", description: "نص اختياري (رسالة، خطة، ملخص) — بدون أرقام مخترعة" } } } };
// 🛠️ أدوات الصوت المباشر: تسجيل شراء (لليلى وخالد بس)
export function realtimeTools(emp) {
  // أدوات المتابعة/تعليم البوت (حسب الموظف) + تسجيل شراء + دفتر — لكل موظف عنده الصلاحية
  const bt = botlab.voiceTools(emp).concat(hqAds.voiceTools(emp), [MAKE_FILE_TOOL]);
  if (!hasAct(emp, "stock_purchase")) return bt.concat(noteTool(emp));
  return [{ type: "function", name: "record_purchase",
    description: "تسجيل شراء بضاعة من مورد مباشرة بالنظام (مخزون + أمر شراء مستلم + فاتورة مورد). نادِها لما المدير يحكي إنه اشترى بضاعة وتكون كل الحقول معروفة.",
    parameters: { type: "object", additionalProperties: false, required: ["item", "qty", "unit_cost", "supplier"], properties: {
      item: { type: "string", description: "اسم الصنف، مثلاً «جبنة غنم» (غنم/بقر/شخل/عكاوي/نابلسي/حلوم أنواع جبنة)" },
      qty: { type: "number", description: "العدد/الكمية (أكبر من صفر)" },
      unit_cost: { type: "number", description: "سعر الوحدة بالدينار (مش المجموع)" },
      supplier: { type: "string", description: "اسم المورد، مثلاً «هيثم» من «من هيثم»" },
      unit: { type: "string", description: "الوحدة إذا انذكرت: نصية / تنكة / كرتونة / كيلو / علبة" } } } }, ...noteTool(emp), ...bt];
}
function noteTool(emp) {
  if (!hasAct(emp, "note")) return [];
  return [{ type: "function", name: "save_note",
    description: "تسجيل/تعديل/إنجاز أي إشي بدفتر المدير (مهمة، تذكير، موعد، ملاحظة، فكرة، مصروف، جهة اتصال، دين) مباشرة. نادِها لأي إشي بيطلب المدير يتسجّل.",
    parameters: { type: "object", additionalProperties: false, required: ["op"], properties: {
      op: { type: "string", enum: ["create", "update", "complete", "cancel", "delete", "list"] },
      kind: { type: "string", enum: NOTE_KINDS },
      title: { type: "string", description: "العنوان المختصر" }, details: { type: "string" },
      amount: { type: "number", description: "المبلغ بالدينار" }, person: { type: "string" }, phone: { type: "string", description: "07XXXXXXXX" },
      due_at: { type: "string", description: "ISO بتوقيت عمّان بلا منطقة: YYYY-MM-DDTHH:MM" }, remind_at: { type: "string", description: "ISO بتوقيت عمّان (اختياري)" },
      priority: { type: "string", enum: ["high", "normal", "low"] }, id: { type: "number", description: "رقم الملاحظة للتعديل" },
      match: { type: "string", description: "كلمات من عنوان الملاحظة للتعديل/الإنجاز" }, when: { type: "string", enum: ["today", "overdue", "upcoming", "week"] } } } }];
}
/** 🎤 تنفيذ ملاحظة من أداة الصوت المباشر (save_note): نفس تحقّق validateAction(note) ثم تنفيذ فوري */
export function voiceNote(empId, args) {
  const emp = EMPLOYEES.find(e => e.id === String(empId || ""));
  if (!emp) return { ok: false, status: 404, error: "موظف غير معروف" };
  let a = args; if (typeof a === "string") { try { a = JSON.parse(a); } catch { a = null; } }
  if (!a || typeof a !== "object" || Array.isArray(a)) return { ok: false, status: 400, error: "بيانات الملاحظة مش مفهومة" };
  const v = validateAction(emp, { action: "note", params: a });
  if (!v.ok) return { ok: false, status: /صلاحيات/.test(v.error || "") ? 403 : 400, error: v.error };
  let r; try { r = applyNote(v.action.body, { employee: emp.id }); } catch (e) { r = { ok: false, error: (e && e.message) || "تعذّر التسجيل" }; }
  if (!r.ok) return { ok: false, status: 400, error: r.error };
  return { ok: true, op: r.op, summary: r.summary, log_id: r.log_id || null, note_id: r.note ? r.note.id : null, warn: r.warn || [] };
}
/** 🎤 تنفيذ شراء من أداة الصوت المباشر: نفس تحقّق validateAction(stock_purchase) ثم تسجيل فوري */
export function voicePurchase(empId, args) {
  const emp = EMPLOYEES.find(e => e.id === String(empId || ""));
  if (!emp) return { ok: false, status: 404, error: "موظف غير معروف" };
  if (!hasAct(emp, "stock_purchase")) return { ok: false, status: 403, error: `${emp.name} ما إله صلاحية تسجيل المشتريات` };
  let a = args; if (typeof a === "string") { try { a = JSON.parse(a); } catch { a = null; } }
  if (!a || typeof a !== "object" || Array.isArray(a)) return { ok: false, status: 400, error: "بيانات الشراء مش مفهومة" };
  const params = {}; for (const k of ["item", "qty", "unit_cost", "supplier", "unit"]) if (a[k] != null) params[k] = a[k];
  const v = validateAction(emp, { action: "stock_purchase", params });
  if (!v.ok) return { ok: false, status: 400, error: v.error };
  let r; try { r = recordPurchase(v.action.body, { source: "voice", employee: emp.id }); } catch (e) { r = { ok: false, error: (e && e.message) || "تعذّر التسجيل" }; }
  if (!r.ok) return { ok: false, status: 400, error: r.error };
  return { ok: true, summary: v.action.summary, order_id: r.order_id, bill_id: r.bill_id, move_id: r.move_id,
    item: r.item, supplier: r.supplier, qty: r.qty, unit_cost: r.unit_cost, total: r.total, stock: r.stock };
}
router.post("/realtime/session", async (req, res) => {
  const emp = EMPLOYEES.find(e => e.id === String(req.body?.employee || ""));
  if (!emp) return res.status(404).json({ ok: false, error: "موظف غير معروف" });
  if ((emp.web && !hqAds.isAds(emp)) || emp.id === "fares") return res.json({ ok: false, error: "هالموظف بيحتاج أدوات (بحث بالنت/تصدير) — بيرد بالطريقة العادية" });
  const { aiConfig } = await import("../bot/aiCore.js");
  const c = await aiConfig(); if (!c.key) return res.json({ ok: false, error: "مفتاح الذكاء مش مضبوط" });
  const voice = voiceOf(emp, RT_VOICES), instructions = realtimeInstructions(emp), tools = realtimeTools(emp);
  const toolCfg = tools.length ? { tools, tool_choice: "auto" } : {};
  const H = { "Content-Type": "application/json", Authorization: `Bearer ${c.key}` }, errs = [];
  // الإصدار الحالي (GA)
  for (const model of ["gpt-realtime", "gpt-realtime-mini"]) {
    try {
      const r = await fetch(`${c.base}/realtime/client_secrets`, { method: "POST", headers: H, signal: AbortSignal.timeout(15000), body: JSON.stringify({ session: {
        type: "realtime", model, instructions,
        audio: { input: { transcription: { model: "gpt-4o-mini-transcribe", language: "ar" }, turn_detection: { type: "server_vad", silence_duration_ms: 420, prefix_padding_ms: 250 } }, output: { voice } }, ...toolCfg } }) });
      const d = await r.json().catch(() => ({}));
      if (r.ok && (d.value || d.client_secret?.value)) return res.json({ ok: true, ga: true, model, voice, tools: tools.map(t => t.name), key: d.value || d.client_secret.value, url: `${c.base}/realtime/calls` });
      errs.push(`${model}: ${d?.error?.message || r.status}`);
    } catch (e) { errs.push(`${model}: ${e && e.message}`); }
  }
  // الإصدار القديم (beta)
  for (const model of ["gpt-4o-realtime-preview", "gpt-4o-mini-realtime-preview"]) {
    try {
      const r = await fetch(`${c.base}/realtime/sessions`, { method: "POST", headers: H, signal: AbortSignal.timeout(15000), body: JSON.stringify({
        model, voice, instructions, input_audio_transcription: { model: "whisper-1", language: "ar" }, turn_detection: { type: "server_vad", silence_duration_ms: 420, prefix_padding_ms: 250 }, ...toolCfg }) });
      const d = await r.json().catch(() => ({}));
      if (r.ok && d.client_secret?.value) return res.json({ ok: true, ga: false, model, voice, tools: tools.map(t => t.name), key: d.client_secret.value, url: `${c.base}/realtime?model=${encodeURIComponent(model)}` });
      errs.push(`${model}: ${d?.error?.message || r.status}`);
    } catch (e) { errs.push(`${model}: ${e && e.message}`); }
  }
  res.json({ ok: false, error: errs.slice(0, 4).join(" | ") });
});

// ═══ 📱 تلفون المدير: واتساب داخلي مع الموظفين (محفوظ بالقاعدة) ═══
try {
  db.exec(`CREATE TABLE IF NOT EXISTS hq_chat (id INTEGER PRIMARY KEY AUTOINCREMENT, thread TEXT NOT NULL, sender TEXT NOT NULL,
            text TEXT NOT NULL, at INTEGER NOT NULL, seen INTEGER DEFAULT 0, sig TEXT);
           CREATE INDEX IF NOT EXISTS hq_chat_thread ON hq_chat(thread, at);
           CREATE UNIQUE INDEX IF NOT EXISTS hq_chat_sig ON hq_chat(sig) WHERE sig IS NOT NULL;`);
} catch (e) { console.error("hq_chat:", e && e.message); }
const chatAdd = (thread, sender, text, sig = null) => safe(() => db.prepare(`INSERT OR IGNORE INTO hq_chat (thread,sender,text,at,seen,sig) VALUES (?,?,?,?,?,?)`)
  .run(thread, sender, String(text).slice(0, 8000), Date.now(), sender === "me" ? 1 : 0, sig), null);
const chatOf = (thread, n = 60) => all(`SELECT * FROM (SELECT id, sender, text, at, seen FROM hq_chat WHERE thread=? ORDER BY id DESC LIMIT ?) ORDER BY id`, thread, n);
let lastPush = 0;
// الموظفين بيبعتوا للمدير لحالهم: مشاكل وطلبات حقيقية من وضع شغلهم (مرة وحدة لكل بند)
function pushStatusMessages() {
  if (Date.now() - lastPush < 120000) return; lastPush = Date.now();
  for (const e of EMPLOYEES) { let st; try { st = employeeStatus(e); } catch { continue; }
    for (const it of st.items.filter(i => ["problem", "request", "complaint"].includes(i.type)).slice(0, 2)) {
      const day = new Date(Date.now() + 108e5).toISOString().slice(0, 10);
      chatAdd(e.id, e.id, ({ problem: "⚠️ ", request: "🙏 ", complaint: "😟 " }[it.type] || "") + it.text, `${e.id}|${day}|${it.text}`.slice(0, 300));
    } }
}
// ⏰ تذكير ليلى الساعة 9 بالليل (توقيت الأردن): إذا ما انسجّلت مشتريات اليوم والمدير بالمقر — مرة وحدة باليوم
let hqSeenAt = 0;
export const markHqSeen = (t = Date.now()) => { hqSeenAt = t; };
export function purchaseReminder(now = Date.now()) {
  const local = new Date(now + 108e5), day = local.toISOString().slice(0, 10);
  if (local.getUTCHours() < 21) return { sent: false, why: "before-21" };
  if (now - hqSeenAt > 15 * 60000) return { sent: false, why: "owner-away" };
  if (safe(() => purchasedToday(now), true)) return { sent: false, why: "has-purchases" };
  const r = chatAdd("layla", "layla", "سجّلت مشتريات اليوم؟ 🛒 احكيلي إياها أو افتح خانة المشتريات.", `purchase-reminder|${day}`);
  return { sent: !!(r && r.changes), why: r && r.changes ? "sent" : "already" };
}
{ const t = setInterval(() => { try { purchaseReminder(); } catch {} }, 5 * 60000); t.unref && t.unref(); }
export function phoneThreads() {
  markHqSeen(); try { purchaseReminder(); } catch {}
  pushStatusMessages();
  const last = new Map(all(`SELECT thread, text, at, sender FROM hq_chat WHERE id IN (SELECT MAX(id) FROM hq_chat GROUP BY thread)`).map(r => [r.thread, r]));
  const unread = new Map(all(`SELECT thread, COUNT(*) c FROM hq_chat WHERE seen=0 GROUP BY thread`).map(r => [r.thread, r.c]));
  const rows = [{ id: "group", name: "مجموعة الشركة", role: "كل الموظفين", group: true }, ...EMPLOYEES.map(e => ({ id: e.id, name: e.name, role: e.role, dept: e.deptName, female: !!e.female }))]
    .map(t => ({ ...t, last: last.get(t.id) || null, unread: unread.get(t.id) || 0 }));
  return rows.sort((a, b) => (b.last?.at || 0) - (a.last?.at || 0) || (a.group ? -1 : 0));
}
router.get("/phone/threads", (req, res) => res.json({ ok: true, threads: phoneThreads() }));
router.get("/phone/thread/:id", (req, res) => {
  const id = String(req.params.id); safe(() => db.prepare(`UPDATE hq_chat SET seen=1 WHERE thread=?`).run(id), null);
  res.json({ ok: true, messages: chatOf(id) });
});
router.post("/phone/send", async (req, res) => {
  const id = String(req.body?.thread || ""), text = String(req.body?.text || "").trim().slice(0, 2000);
  if (!text) return res.status(400).json({ ok: false, error: "رسالة فاضية" });
  if (id === "group") {
    chatAdd("group", "me", text);
    const hist = chatOf("group", 12).map(m => ({ name: m.sender === "me" ? "المدير" : (EMPLOYEES.find(e => e.id === m.sender) || {}).name, text: m.text }));
    // الموظفين المعنيين بيردّوا (اللي إله علاقة بالكلام)، والباقي بيسكت
    const soFar = []; const out = [];
    const nt = text.replace(/[أإآ]/g, "ا");
    const words = (x) => String(x || "").replace(/[أإآ]/g, "ا").split(/[\s،,()\-—/]+/).filter(w => w.length > 3 && !/^(مدير|مسؤول|مسؤوله|موظف|موظفه|قسم)$/.test(w));
    let cands = EMPLOYEES.filter(e => nt.includes(e.name.replace(/[أإآ]/g, "ا")) || words(e.role + " " + e.deptName).some(w => nt.includes(w)));
    if (!cands.length) cands = ["layla", "omar", "sami", "khaled"].map(id => EMPLOYEES.find(e => e.id === id)).filter(Boolean);
    for (const e of cands.slice(0, 5)) {
      if (out.length >= 4) break;
      let r = null; try { r = await groupTurn(e.id, text, soFar, hist); } catch {}
      if (r && r.ok && r.text && !r.pass) { soFar.push({ name: e.name, text: r.text }); chatAdd("group", e.id, r.text); out.push(e.id); }
    }
    safe(() => db.prepare(`UPDATE hq_chat SET seen=1 WHERE thread='group'`).run(), null);
    return res.json({ ok: true, messages: chatOf("group") });
  }
  const emp = EMPLOYEES.find(e => e.id === id); if (!emp) return res.status(404).json({ ok: false, error: "موظف غير معروف" });
  const history = chatOf(id, 12).map(m => ({ role: m.sender === "me" ? "me" : "them", text: m.text }));
  chatAdd(id, "me", text);
  const r = await employeeAnswer(id, text, history, "text");
  const reply = r.answer || ((r.status_items || []).length ? "هاد وضعي من النظام:\n" + r.status_items.join("\n") : "ما قدرت أرد هلأ.");
  chatAdd(id, id, reply); safe(() => db.prepare(`UPDATE hq_chat SET seen=1 WHERE thread=?`).run(id), null);
});

// 📁 ملفات الموظفين: إنشاء (بيانات حقيقية) + إكسل من السيرفر + JSON للـ PDF (بينبني بالمتصفح)
router.post("/files", (req, res) => {
  const emp = EMPLOYEES.find(e => e.id === String(req.body?.employee || ""));
  if (!emp) return res.status(404).json({ ok: false, error: "موظف غير معروف" });
  try { const r = createFile(emp.id, req.body?.spec, emp.name); res.status(r.ok ? 200 : 400).json(r); }
  catch (e) { res.status(400).json({ ok: false, error: (e && e.message) || "تعذّر تجهيز الملف" }); }
});
router.get("/files", (req, res) => res.json({ ok: true, items: listFiles(req.query.limit).map(f => ({ ...f, employee_name: EMPLOYEES.find(e => e.id === f.employee)?.name || f.employee })) }));
router.get("/files/:id.json", (req, res) => {
  const d = fileDataset(req.params.id); if (!d) return res.status(404).json({ ok: false, error: "الملف مش موجود" });
  res.json({ ok: true, ...d, employee_name: EMPLOYEES.find(e => e.id === d.employee)?.name || d.employee, filename: fileName(d.title, d.created_at) });
});
router.get("/files/:id.xlsx", async (req, res) => {
  const d = fileDataset(req.params.id); if (!d) return res.status(404).json({ ok: false, error: "الملف مش موجود" });
  const name = fileName(d.title, d.created_at) + (req.query.open === "1" ? ".open" : "");
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", `attachment; filename="file-${d.id}.xlsx"; filename*=UTF-8''${encodeURIComponent(name)}.xlsx`);
  res.end(await datasetXlsx(d));
});
router.get("/export/pages", (req, res) => res.json({ ok: true, pages: exportPages() }));
router.get("/export", (req, res) => {
  const x = req.query.q ? exportFromText(String(req.query.q)) : null;
  const rows = x ? x.rows : exportOrders({ page_id: req.query.page_id || null, from: Number(req.query.from) || 0, to: Number(req.query.to) || Date.now() + 864e5 });
  res.json({ ok: true, count: rows.length, rows, text: exportText(rows), ...(x ? { answer: x.answer, xlsx_url: x.xlsx_url } : {}) });
});
router.get("/export.xlsx", async (req, res) => {
  const rows = exportOrders({ page_id: req.query.page_id || null, from: Number(req.query.from) || 0, to: Number(req.query.to) || Date.now() + 864e5 });
  const name = (rows[0] && req.query.page_id ? rows[0].page : "orders") + "-" + new Date(Number(req.query.from || Date.now()) + 108e5).toISOString().slice(0, 10);
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", `attachment; filename="orders.xlsx"; filename*=UTF-8''${encodeURIComponent(name)}.xlsx`);
  res.end(await exportXlsx(rows));
});

const publicEmp = ({ persona, facts, tables, ...e }) => ({ ...e, actions: (e.actions || []).map(a => ({ id: a, title: ACTIONS[a].title })) });
router.get("/routes", (req, res) => { const c = getCatalog(); res.json({ ok: true, count: c.length, routes: c }); });
router.get("/registry", (req, res) => res.json({ ok: true,
  departments: ORG.map(d => ({ id: d.id, name: d.name, kind: d.kind, employees: d.employees.map(e => publicEmp({ ...e, dept: d.id, deptName: d.name })) })),
  special: SPECIAL_PAGES, actions: ACTIONS }));
router.get("/employees", (req, res) => res.json({ ok: true, employees: EMPLOYEES.map(publicEmp) }));
router.get("/dept/:name", (req, res) => {
  const fn = DEPARTMENTS[req.params.name];
  if (fn) { try { return res.json({ ok: true, dept: req.params.name, data: fn() }); } catch (e) { return res.status(500).json({ ok: false, error: e && e.message }); } }
  const ov = deptOverview(req.params.name);
  if (!ov) return res.status(404).json({ ok: false, error: "قسم غير معروف" });
  res.json({ ok: true, dept: req.params.name, overview: ov });
});
router.get("/overview/:name", (req, res) => { const ov = deptOverview(req.params.name); ov ? res.json({ ok: true, ...ov }) : res.status(404).json({ ok: false }); });
router.get("/approvals", (req, res) => res.json({ ok: true, items: approvals() }));
router.get("/notifications", (req, res) => res.json({ ok: true, items: notifications(req.query.since) }));
router.post("/ask", async (req, res) => {
  const q = String(req.body?.question || "").trim().slice(0, 500);
  if (!q) return res.status(400).json({ ok: false, error: "اكتب سؤالك" });
  try { res.json(await employeeAnswer(String(req.body?.employee || ""), q, req.body?.history, req.body?.mode === "voice" ? "voice" : "text")); }
  catch (e) { console.error("hq/ask:", e && e.message); res.status(500).json({ ok: false, error: "تعذّر الرد" }); }
});
// 📦 عمليات المستودع (خالد): كل وحدة بطلب واحد وبمعاملة وحدة
router.post("/warehouse/purchase", (req, res) => {
  try { const r = recordPurchase(req.body || {}); if (r.ok) try { engageTick(Date.now(), true); } catch {} res.status(r.ok ? 200 : 400).json(r); }
  catch (e) { res.status(400).json({ ok: false, error: (e && e.message) || "تعذّر تسجيل الشراء" }); }
});
router.post("/warehouse/reset", (req, res) => {
  try { const r = resetStock(req.body?.item); res.status(r.ok ? 200 : 400).json(r); }
  catch (e) { res.status(400).json({ ok: false, error: (e && e.message) || "تعذّر التصفير" }); }
});
// 🛒 خانة المشتريات + الشراء بالصوت المباشر + التراجع
router.post("/voice-purchase", (req, res) => { const r = voicePurchase(req.body?.employee, req.body?.args); const { status, ...out } = r; if (r.ok) try { engageTick(Date.now(), true); } catch {} res.status(r.ok ? 200 : status || 400).json(out); });
router.post("/purchases", (req, res) => {
  // من خانة المشتريات: المدير نفسه بيدخل ⇒ نفس التحقّق (بصلاحية ليلى) وتسجيل فوري
  const r = voicePurchase("layla", req.body || {}); const { status, ...out } = r;
  if (r.ok) safe(() => db.prepare("UPDATE hq_purchase_log SET source='box' WHERE order_id=?").run(r.order_id), null);
  if (r.ok) try { engageTick(Date.now(), true); } catch {}
  res.status(r.ok ? 200 : status || 400).json(out);
});
router.post("/purchases/:id/undo", (req, res) => { try { const r = undoPurchase(req.params.id); res.status(r.ok ? 200 : 400).json(r); } catch (e) { res.status(400).json({ ok: false, error: (e && e.message) || "تعذّر التراجع" }); } });
router.get("/purchases/today", (req, res) => res.json(purchasesToday()));
// ═══ 📒 دفتر المدير ═══
const noteRes = (res, r) => { const { status, ...out } = r; res.status(r.ok ? 200 : (status || 400)).json(out); };
router.get("/notes", (req, res) => {
  const q = req.query || {};
  res.json({ ok: true, rows: listNotes({ kind: q.kind || null, status: NOTE_STATUSES.includes(q.status) || q.status === "all" ? q.status : "open", when: q.when || null, q: q.q || "" }), stats: notesStats() });
});
router.get("/notes/pulse", (req, res) => { const now = Date.now(); notesTick(now); res.json({ ok: true, stats: notesStats(now), fired: firedSince(req.query.since), now }); });
router.post("/notes", (req, res) => noteRes(res, createNote(req.body || {}, { employee: "me" })));
router.post("/notes/apply", (req, res) => noteRes(res, applyNote(req.body || {}, { employee: "me" })));
router.post("/notes/quick", async (req, res) => {
  // «اكتب أي إشي…» ⇒ ليلى بتفهمه وبتسجّله (وإذا الذكاء مش مربوط بينسجّل ملاحظة خام)
  const text = String(req.body?.text || "").trim().slice(0, 1000);
  if (!text) return res.status(400).json({ ok: false, error: "اكتب إشي" });
  let r = null; try { r = await employeeAnswer("layla", "سجّلي بالدفتر: " + text, [], "text"); } catch {}
  if (r && r.executed) return res.json({ ok: true, executed: r.executed, answer: r.answer || "" });
  const c = createNote({ kind: "note", title: text.slice(0, 200), details: text.length > 200 ? text : "" }, { employee: "me" });
  if (!c.ok) return noteRes(res, c);
  res.json({ ok: true, fallback: true, answer: (r && r.answer) || "", executed: { name: "note", op: "create", summary: c.summary, log_id: c.log_id, note_id: c.note.id } });
});
router.patch("/notes/:id", (req, res) => noteRes(res, updateNote(req.params.id, req.body || {})));
router.post("/notes/:id/status", (req, res) => noteRes(res, setNoteStatus(req.params.id, String(req.body?.status || ""))));
router.delete("/notes/:id", (req, res) => noteRes(res, deleteNote(req.params.id)));
router.post("/notes/undo/:log", (req, res) => noteRes(res, undoNoteLog(req.params.log)));
// 🎯 أدوات مازن بالصوت اللحظي (قراءة/مسودة/بطاقة موافقة — ولا إنشاء بدون تأكيد)
router.post("/ads-tool", async (req, res) => { const emp = EMPLOYEES.find(e => e.id === String(req.body?.employee || "")); if (!emp) return res.status(404).json({ ok: false, error: "موظف غير معروف" });
  const r = await hqAds.voiceTool(emp, String(req.body?.name || ""), req.body?.args); res.status(r.ok ? 200 : 400).json(r); });
router.post("/voice-note", (req, res) => noteRes(res, voiceNote(req.body?.employee, req.body?.args)));
router.get("/purchases/names", (req, res) => res.json(purchaseNames()));
// تحقّق من عملية مكتوبة يدوياً (من بطاقة العمليات) قبل تأكيد المدير
router.post("/validate", (req, res) => {
  const emp = EMPLOYEES.find(e => e.id === String(req.body?.employee || ""));
  if (!emp) return res.status(404).json({ ok: false, error: "موظف غير معروف" });
  res.json(validateAction(emp, req.body?.proposal));
});

// ═══════════════════════════════════════════════════════════
// 🗂️ وضع شغل كل موظف: مشاكل، شكاوى، طلبات، اقتراحات — من البيانات فقط
// كل بند مبني على رقم حقيقي من القاعدة (ما في كلام عام بدون دليل).
// ═══════════════════════════════════════════════════════════
const today = () => new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10);
const cnt = (sql, ...p) => { const r = one(sql, ...p); return r ? Number(r.c) || 0 : 0; };
const C = (type, text) => ({ type, text });   // type: problem | complaint | request | suggestion | idea | good

export const CONCERNS = {
  sales() {
    const out = [];
    const inc = cnt(`SELECT COUNT(*) c FROM orders WHERE status='ناقص' AND created_at >= ?`, Date.now() - 7 * DAY);
    const stale = cnt(`SELECT COUNT(*) c FROM orders WHERE status='جديد' AND created_at < ?`, Date.now() - DAY);
    const todayC = cnt(`SELECT COUNT(*) c FROM orders WHERE status<>'ملغي' AND created_at >= ?`, startOfDay());
    const canc = cnt(`SELECT COUNT(*) c FROM orders WHERE status='ملغي' AND created_at >= ?`, monthStart());
    if (inc) out.push(C("problem", `${inc} طلب ناقص آخر 7 أيام (بدهم رقم أو عنوان) — لازم نتواصل معهم قبل ما يبردوا.`));
    if (stale) out.push(C("complaint", `${stale} طلب «جديد» صار إلهم أكثر من يوم وما حدا تواصل معهم.`));
    if (canc) out.push(C("problem", `${canc} طلب انلغى هذا الشهر — بنحتاج نعرف الأسباب من صفحة الإلغاءات.`));
    if (!todayC) out.push(C("problem", "ما في ولا طلب اليوم لحد هلأ."));
    else out.push(C("good", `${todayC} طلب اليوم.`));
    if (inc) out.push(C("suggestion", "نخصص موظف ساعة كل يوم للطلبات الناقصة بس."));
    return out;
  },
  service() {
    const out = [];
    const t = cnt(`SELECT COUNT(*) c FROM service_tickets WHERE closed_at IS NULL`);
    const noReply = cnt(`SELECT COUNT(*) c FROM service_tickets WHERE closed_at IS NULL AND first_reply_at IS NULL`);
    const h = cnt(`SELECT COUNT(*) c FROM handoffs WHERE status='open'`);
    const badRev = cnt(`SELECT COUNT(*) c FROM reviews WHERE rating <= 2`);
    if (t) out.push(C("complaint", `${t} شكوى مفتوحة${noReply ? `، منها ${noReply} ما انرد عليها أبداً` : ""}.`));
    if (h) out.push(C("problem", `${h} زبون بيستنى موظف يرد عليه بالمحادثة.`));
    if (badRev) out.push(C("complaint", `${badRev} تقييم سلبي (نجمتين أو أقل) مسجّل.`));
    if (h > 3) out.push(C("request", "بحتاج موظف إضافي على المحادثات وقت الذروة."));
    if (!t && !h) out.push(C("good", "ما في شكاوى مفتوحة ولا زبائن مستنيين."));
    return out;
  },
  warehouse() {
    const w = DEPARTMENTS.warehouse(); const out = [];
    const out0 = w.items.filter(i => i.status === "نفد"), low = w.items.filter(i => i.status === "تحت الحد");
    if (out0.length) out.push(C("problem", `أصناف نافدة: ${out0.map(i => i.name).join("، ")}.`));
    if (low.length) out.push(C("request", `بدي توريد لـ: ${low.map(i => `${i.name} (${i.stock})`).join("، ")}.`));
    if (!w.items.length && !w.legacy.length) out.push(C("problem", "الجرد مش مسجّل بالنظام — ما بقدر أعطي أرصدة دقيقة."), C("suggestion", "نسجّل الأصناف والأرصدة الافتتاحية بصفحة الجرد."));
    if (w.items.length && !out0.length && !low.length) out.push(C("good", "كل الأصناف فوق حد الطلب."));
    return out;
  },
  shipping() {
    const s = DEPARTMENTS.shipping(); const out = [];
    if (s.toShip.length) out.push(C("problem", `${s.toShip.length} طلب بانتظار التجهيز والشحن.`));
    const noAddr = s.toShip.filter(o => !o.area).length;
    if (noAddr) out.push(C("complaint", `${noAddr} طلب ما إله عنوان واضح — ما بقدر أشحنه.`));
    if (!s.couriers.length) out.push(C("suggestion", "نسجّل شركات التوصيل وأسعارها حتى نتابع البوالص والمستحقات."));
    return out;
  },
  accounting() {
    const a = DEPARTMENTS.accounting(); const out = [];
    if (a.current && a.current.profit < 0) out.push(C("problem", `صافي الشهر بالسالب: ${r2(a.current.profit)}د.`));
    if (a.current && a.previous && a.previous.profit > 0 && a.current.profit < a.previous.profit) out.push(C("problem", `الصافي أقل من الشهر الماضي (${r2(a.current.profit)} مقابل ${r2(a.previous.profit)}د).`));
    const dues = a.dues.reduce((s, x) => s + Number(x.s || 0), 0);
    if (dues > 0) out.push(C("request", `في ${r2(dues)}د مستحقة عند شركات التوصيل — بدنا نحصّلها.`));
    if (!cnt(`SELECT COUNT(*) c FROM product_costs`)) out.push(C("complaint", "تكاليف المنتجات مش مسجّلة — الأرباح المحسوبة مش دقيقة."));
    if (!a.accounts.length) out.push(C("suggestion", "نفتح حسابات الخزنة بالنظام حتى نتابع التدفق النقدي."));
    return out;
  },
  marketing() {
    const m = DEPARTMENTS.marketing(); const out = [];
    if (!m.campaigns.length) out.push(C("complaint", "ما في حملات مسجّلة — ما بقدر أقيس أي إعلان بيجيب طلبات."));
    out.push(C("request", "ربط إنفاق إعلانات فيسبوك بالنظام حتى أحسب تكلفة الطلب الحقيقية."));
    const sn = m.conversations ? m.conversations.senders : 0, oc = m.ordersMonth ? m.ordersMonth.c : 0;
    if (sn && oc / sn < 0.15) out.push(C("problem", `نسبة التحويل ${Math.round(oc / sn * 100)}% بس (${oc} طلب من ${sn} زبون راسل).`));
    return out;
  },
  ads() {
    const out = [];
    if (!process.env.META_ADS_TOKEN || !process.env.META_AD_ACCOUNT_ID) out.push(C("request", "اربط حساب الإعلانات (META_ADS_TOKEN و META_AD_ACCOUNT_ID) عشان أقرأ وأبني الحملات."));
    const dr = safe(() => one(`SELECT spec FROM ads_drafts WHERE owner='mazen'`), null);
    if (dr && dr.spec && dr.spec !== "{}") out.push(C("idea", "في مسودة حملة متفقين عليها جزئياً — بدك نكمّلها؟"));
    const bad = safe(() => cnt(`SELECT COUNT(*) c FROM ads_actions_log WHERE ok=0 AND at >= ?`, Date.now() - DAY), 0);
    if (bad) out.push(C("problem", `${bad} عملية إعلانات فشلت آخر 24 ساعة — شوف السجل.`));
    return out;
  },
  hr() {
    const out = [];
    const overdue = cnt(`SELECT COUNT(*) c FROM team_tasks WHERE status<>'منجزة' AND due_day<>'' AND due_day < ?`, today());
    const open = cnt(`SELECT COUNT(*) c FROM team_tasks WHERE status<>'منجزة'`);
    if (overdue) out.push(C("problem", `${overdue} مهمة متأخرة عن موعدها.`));
    if (open) out.push(C("good", `${open} مهمة مفتوحة قيد العمل.`));
    if (!open) out.push(C("suggestion", "نوزّع مهام الأسبوع بالنظام حتى نتابع الإنتاجية."));
    return out;
  },
  procurement() {
    const out = [];
    const draft = cnt(`SELECT COUNT(*) c FROM procure_orders WHERE status='مسودة'`);
    const pending = cnt(`SELECT COUNT(*) c FROM procure_orders WHERE status IN ('مرسل','مستلم جزئي')`);
    if (draft) out.push(C("request", `${draft} أمر شراء مسودة بانتظار اعتمادك.`));
    if (pending) out.push(C("problem", `${pending} أمر شراء لسا ما استلمناه كامل.`));
    if (!cnt(`SELECT COUNT(*) c FROM procure_suppliers`)) out.push(C("suggestion", "نسجّل الموردين وأسعارهم حتى نقارن ونفاوض."));
    return out;
  },
  operations() {
    const out = [];
    const inc = cnt(`SELECT COUNT(*) c FROM ops_incidents WHERE status<>'مغلقة'`);
    const al = cnt(`SELECT COUNT(*) c FROM alerts_events WHERE status='نشط'`);
    if (inc) out.push(C("problem", `${inc} حادثة تشغيل/سلامة غذاء مفتوحة.`));
    if (al) out.push(C("problem", `${al} إنذار نشط بمركز المراقبة.`));
    if (!inc && !al) out.push(C("good", "ما في حوادث ولا إنذارات نشطة."));
    return out;
  },
  tech() {
    const out = [];
    const errs = cnt(`SELECT COUNT(*) c FROM botquality_errors WHERE created_at >= ?`, Date.now() - 7 * DAY);
    if (errs) out.push(C("problem", `${errs} خطأ بالبوت آخر 7 أيام.`));
    return out;
  },
  development() {
    const out = [];
    const exp = cnt(`SELECT COUNT(*) c FROM docs_licenses WHERE expires_at <> '' AND expires_at <= ?`, new Date(Date.now() + 30 * DAY).toISOString().slice(0, 10));
    if (exp) out.push(C("request", `${exp} رخصة/وثيقة بتنتهي خلال 30 يوم أو انتهت — لازم تجديد.`));
    return out;
  },
  crm() {
    const out = [];
    const repeat = one(`SELECT COUNT(*) c FROM (SELECT phone FROM orders WHERE phone<>'' AND status NOT IN ('ملغي','ناقص') GROUP BY phone HAVING COUNT(*)>1)`);
    const custs = one(`SELECT COUNT(DISTINCT phone) c FROM orders WHERE phone<>'' AND status NOT IN ('ملغي','ناقص')`);
    if (custs && custs.c) out.push(C("good", `${custs.c} زبون اشترى، منهم ${repeat ? repeat.c : 0} رجعوا طلبوا مرة ثانية.`));
    if (custs && custs.c && repeat && repeat.c / custs.c < 0.2) out.push(C("idea", "برنامج ولاء بسيط (خصم على الطلب الثالث) لرفع نسبة الرجوع."));
    return out;
  },
  executive() { return approvals().map(a => C("request", `${a.label}: ${a.count} — بحاجة قرارك.`)); },
  staff() { return approvals().map(a => C("request", `${a.label}: ${a.count} — بحاجة قرارك.`)); },
  reception() { return []; }, meeting() { return []; }
};

export function employeeStatus(emp) {
  let items = [];
  try { items = (CONCERNS[emp.dept] || (() => []))(); } catch (e) { items = []; }
  return { id: emp.id, name: emp.name, role: emp.role, dept: emp.dept, deptName: emp.deptName, female: !!emp.female, items };
}

// ═══ الاجتماعات (محاضر محفوظة) ═══
try {
  db.exec(`CREATE TABLE IF NOT EXISTS hq_meetings (
    id INTEGER PRIMARY KEY AUTOINCREMENT, topic TEXT DEFAULT '', minutes TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL, ended_at INTEGER)`);
} catch (e) { console.error("hq_meetings:", e && e.message); }

const MEET_RULES =
  "أنت بتحكي باجتماع الشركة مع المدير. قواعد صارمة: استخدم «البيانات» و«بنود وضعك» فقط؛ ممنوع اختراع أرقام. " +
  "احكي بصيغة المتكلم وبلهجة أردنية مهنية، 2-5 أسطر، بلا Markdown. لو ما عندك إشي مهم، قول ذلك باختصار.";

async function pLimit(items, n, fn) { const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); } })); return out; }

export async function meetingRound(attendeeIds, topic, ceoText, targetId = null) {
  const list = EMPLOYEES.filter(e => (attendeeIds && attendeeIds.length ? attendeeIds.includes(e.id) : true) && (!targetId || targetId === "all" || e.id === targetId));
  return pLimit(list, 4, async (emp) => {
    const st = employeeStatus(emp);
    const bullets = st.items.map(i => `- [${i.type}] ${i.text}`).join("\n") || "- لا بنود مسجّلة.";
    const prompt = `أنت ${emp.name}، ${emp.role} (${emp.deptName}). ${emp.persona}\n${MEET_RULES}\n` +
      (topic ? `موضوع الاجتماع: «${topic}»\n` : "") +
      `بنود وضعك (من النظام):\n${bullets}\n\nالبيانات:\n${employeeFacts(emp).slice(0, 3500)}\n\n` +
      (ceoText ? `المدير قال: «${ceoText}»\nردّك:` : `قدّم للمدير باختصار: وضع شغلك، أهم مشكلة أو شكوى، واقتراحك أو فكرتك أو طلبك:`);
    const ai = await askAI(prompt);
    const fallback = st.items.length ? st.items.map(i => ({ problem: "⚠️ ", complaint: "😟 ", request: "🙏 ", suggestion: "💡 ", idea: "✨ ", good: "✅ " }[i.type] + i.text)).join("\n") : "ما عندي إشي مهم أبلّغ عنه حالياً حسب بيانات النظام.";
    return { ...st, speech: ai || fallback, ai: !!ai };
  });
}

function saveMinutes(id, entry) {
  const m = one(`SELECT minutes FROM hq_meetings WHERE id=?`, id); if (!m) return;
  const arr = JSON.parse(m.minutes || "[]"); arr.push(entry);
  db.prepare(`UPDATE hq_meetings SET minutes=? WHERE id=?`).run(JSON.stringify(arr), id);
}

router.get("/status/:emp", (req, res) => { const e = EMPLOYEES.find(x => x.id === req.params.emp); e ? res.json({ ok: true, ...employeeStatus(e) }) : res.status(404).json({ ok: false }); });
router.get("/status", (req, res) => res.json({ ok: true, employees: EMPLOYEES.map(employeeStatus) }));
router.post("/meeting", async (req, res) => {
  try {
    const topic = String(req.body?.topic || "").slice(0, 200);
    const attendees = Array.isArray(req.body?.attendees) ? req.body.attendees.map(String) : [];
    const info = db.prepare(`INSERT INTO hq_meetings (topic, minutes, created_at) VALUES (?, '[]', ?)`).run(topic, Date.now());
    const id = Number(info.lastInsertRowid);
    const round = await meetingRound(attendees, topic, "");
    saveMinutes(id, { at: Date.now(), who: "round", replies: round.map(r => ({ id: r.id, speech: r.speech, items: r.items })) });
    res.json({ ok: true, id, topic, attendees: round });
  } catch (e) { console.error("hq/meeting:", e && e.message); res.status(500).json({ ok: false, error: "تعذّر بدء الاجتماع" }); }
});
router.post("/meeting/:id/say", async (req, res) => {
  try {
    const id = Number(req.params.id); const text = String(req.body?.text || "").trim().slice(0, 600);
    if (!text) return res.status(400).json({ ok: false, error: "اكتب كلامك" });
    const m = one(`SELECT id, topic FROM hq_meetings WHERE id=?`, id); if (!m) return res.status(404).json({ ok: false, error: "الاجتماع مش موجود" });
    const to = String(req.body?.to || "all");
    const attendees = Array.isArray(req.body?.attendees) ? req.body.attendees.map(String) : [];
    const replies = await meetingRound(attendees, m.topic, text, to);
    saveMinutes(id, { at: Date.now(), who: "ceo", to, text, replies: replies.map(r => ({ id: r.id, speech: r.speech })) });
    res.json({ ok: true, replies });
  } catch (e) { console.error("hq/say:", e && e.message); res.status(500).json({ ok: false, error: "تعذّر" }); }
});
router.get("/meetings", (req, res) => res.json({ ok: true, items: all(`SELECT id, topic, created_at, ended_at FROM hq_meetings ORDER BY id DESC LIMIT 30`) }));
router.get("/meeting/:id", (req, res) => { const m = one(`SELECT * FROM hq_meetings WHERE id=?`, Number(req.params.id)); m ? res.json({ ok: true, ...m, minutes: JSON.parse(m.minutes || "[]") }) : res.status(404).json({ ok: false }); });
router.post("/meeting/:id/end", (req, res) => { db.prepare(`UPDATE hq_meetings SET ended_at=? WHERE id=?`).run(Date.now(), Number(req.params.id)); res.json({ ok: true }); });

// ═══════════════════════════════════════════════════════════
// 🎙️ محادثة جماعية بالغرفة: المدير بيحكي، وكل موظف بالغرفة بياخذ دوره
// وبيشوف شو حكوا زملاؤه قبله بنفس الجولة — بيكمّل عليهم، ما بيكرّر.
// ═══════════════════════════════════════════════════════════
const GROUP_RULES =
  "أنت بمحادثة صوتية جماعية مع المدير وزملائك بنفس الغرفة. ردّك رح ينقرأ بصوت، فخليه:\n" +
  "- جملة أو جملتين قصار بالكثير، لهجة أردنية طبيعية، بلا رموز ولا قوائم ولا Markdown.\n" +
  "- من «البيانات» و«بنود وضعك» فقط؛ ممنوع اختراع أرقام.\n" +
  "- لا تكرر كلام زميل سبقك؛ كمّل عليه أو صحّحه أو أضف من اختصاصك، وممكن تخاطبه باسمه.\n" +
  "- لو السؤال مش من اختصاصك وما عندك إضافة حقيقية، اكتب كلمة PASS فقط.\n" +
  "- ما تدّعي إنك نفّذت أي إجراء.\n";

export async function groupTurn(empId, text, soFar = [], history = []) {
  const emp = EMPLOYEES.find(e => e.id === empId);
  if (!emp) return { ok: false, error: "موظف غير معروف" };
  const st = employeeStatus(emp);
  const bullets = st.items.map(i => `- [${i.type}] ${i.text}`).join("\n") || "- لا بنود.";
  const prev = (Array.isArray(soFar) ? soFar : []).slice(-6).map(r => `${String(r.name || "").slice(0, 30)}: ${String(r.text || "").slice(0, 400)}`).join("\n");
  const hist = (Array.isArray(history) ? history : []).slice(-8).map(h => `${String(h.name || "المدير").slice(0, 30)}: ${String(h.text || "").slice(0, 300)}`).join("\n");
  const prompt = `أنت ${emp.name}، ${emp.role} (${emp.deptName}). ${emp.persona}\n${GROUP_RULES}\n` +
    `بنود وضعك:\n${bullets}\n\nالبيانات:\n${employeeFacts(emp).slice(0, 3000)}\n\n` +
    (hist ? `ما قيل سابقاً بالغرفة:\n${hist}\n\n` : "") +
    `المدير قال الآن: «${text}»\n` + (prev ? `زملاؤك ردّوا قبلك بهالجولة:\n${prev}\n` : "أنت أول واحد بيرد.\n") +
    `ردّ ${emp.name}:`;
  const ai = await askAI(prompt);
  if (ai) {
    const clean = ai.replace(/^\s*[^:\n]{1,20}:\s*/, "").trim();
    if (/^PASS\b/i.test(clean) || !clean) return { ok: true, id: emp.id, name: emp.name, female: !!emp.female, pass: true, ai: true };
    return { ok: true, id: emp.id, name: emp.name, female: !!emp.female, text: clean, ai: true };
  }
  // بدون ذكاء: أهم بندين من وضعه، وبس إذا ما حكاهم زميل
  const said = (Array.isArray(soFar) ? soFar : []).map(r => String(r.text || "")).join(" ");
  const lines = st.items.filter(i => i.type !== "good" && !said.includes(i.text)).slice(0, 2).map(i => i.text);
  if (!lines.length) return { ok: true, id: emp.id, name: emp.name, female: !!emp.female, pass: true, ai: false };
  return { ok: true, id: emp.id, name: emp.name, female: !!emp.female, text: lines.join(" "), ai: false };
}

router.post("/group-turn", async (req, res) => {
  const text = String(req.body?.text || "").trim().slice(0, 500);
  if (!text) return res.status(400).json({ ok: false, error: "ما في كلام" });
  try { res.json(await groupTurn(String(req.body?.employee || ""), text, req.body?.so_far, req.body?.history)); }
  catch (e) { console.error("hq/group-turn:", e && e.message); res.status(500).json({ ok: false, error: "تعذّر" }); }
});

// ═══════════════════════════════════════════════════════════
// 🔊 صوت الموظفين من السيرفر (بدل أصوات المتصفح اللي كثير أجهزة ما فيها عربي)
// كل موظف إله صوت ثابت. بيستعمل نفس مفتاح الذكاء المربوط بالموقع.
// لو التوليد فشل بيرجع 503 والواجهة بترجع لصوت المتصفح.
// ═══════════════════════════════════════════════════════════
const VOICES_NEW = { m: ["onyx", "ash", "echo", "verse", "ballad"], f: ["nova", "shimmer", "coral", "sage"] };
const VOICES_OLD = { m: ["onyx", "echo", "fable", "alloy"], f: ["nova", "shimmer"] };
const ttsCache = new Map();   // آخر 200 مقطع
export function voiceOf(emp, set = VOICES_NEW) {
  let h = 0; for (const c of String(emp.id)) h = (h * 31 + c.charCodeAt(0)) | 0; h = Math.abs(h);
  const pool = emp.female ? set.f : set.m; return pool[h % pool.length];
}
async function openaiAudio(path, init) {
  const { aiConfig } = await import("../bot/aiCore.js");
  const c = await aiConfig();
  if (!c.key) return { ok: false, status: 503, error: "الذكاء الاصطناعي مش مربوط (صفحة ربط الذكاء الاصطناعي)" };
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 30000);
  try {
    const r = await fetch(`${c.base}${path}`, { ...init, headers: { Authorization: `Bearer ${c.key}`, ...(init.headers || {}) }, signal: ctl.signal });
    return { ok: r.ok, status: r.status, r };
  } catch (e) { return { ok: false, status: 502, error: e && e.message }; } finally { clearTimeout(t); }
}
export async function synthesize(emp, text) {
  text = String(text || "").replace(/[⚠️😟🙏💡✨✅🔴]/g, "").trim().slice(0, 900);
  if (!text) return { ok: false, status: 400, error: "نص فاضي" };
  const key = emp.id + "|" + text;
  if (ttsCache.has(key)) return { ok: true, audio: ttsCache.get(key) };
  const attempts = [
    { model: "gpt-4o-mini-tts", voice: voiceOf(emp, VOICES_NEW), instructions: `احكِ بالعربي باللهجة الأردنية، بنبرة ${emp.female ? "موظفة" : "موظف"} مهني ودود وطبيعي، مش رسمي زيادة.` },
    { model: "tts-1", voice: voiceOf(emp, VOICES_OLD) }
  ];
  let last = null;
  for (const a of attempts) {
    const res = await openaiAudio("/audio/speech", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: a.model, voice: a.voice, input: text, ...(a.instructions ? { instructions: a.instructions } : {}) }) });
    if (res.ok) {
      const buf = Buffer.from(await res.r.arrayBuffer());
      if (buf.length > 200) { ttsCache.set(key, buf); if (ttsCache.size > 200) ttsCache.delete(ttsCache.keys().next().value); return { ok: true, audio: buf, model: a.model, voice: a.voice }; }
    }
    last = res; if (res.status === 503) break;
  }
  let err = last && last.error; try { if (!err && last && last.r) { const j = await last.r.json(); err = j?.error?.message; } } catch {}
  return { ok: false, status: last && last.status === 503 ? 503 : 502, error: err || "تعذّر توليد الصوت" };
}
router.post("/tts", async (req, res) => {
  const emp = EMPLOYEES.find(e => e.id === String(req.body?.employee || ""));
  if (!emp) return res.status(404).json({ ok: false, error: "موظف غير معروف" });
  const out = await synthesize(emp, req.body?.text);
  if (!out.ok) return res.status(out.status || 502).json({ ok: false, error: out.error });
  res.set("Content-Type", "audio/mpeg").set("Cache-Control", "private, max-age=3600").send(out.audio);
});

// 🎤 تحويل الكلام لنص بالسيرفر (للمتصفحات اللي ما فيها تعرّف صوت: فايرفوكس/سفاري)
router.post("/stt", express.raw({ type: ["audio/*", "application/octet-stream"], limit: "8mb" }), async (req, res) => {
  const buf = req.body; if (!buf || !buf.length) return res.status(400).json({ ok: false, error: "ما وصل صوت" });
  const type = String(req.headers["content-type"] || "audio/webm").split(";")[0];
  const ext = /mp4|m4a|aac/.test(type) ? "mp4" : /ogg/.test(type) ? "ogg" : /wav/.test(type) ? "wav" : "webm";
  for (const model of ["gpt-4o-mini-transcribe", "whisper-1"]) {
    const fd = new FormData(); fd.append("model", model); fd.append("language", "ar"); fd.append("file", new Blob([buf], { type }), `speech.${ext}`);
    const r = await openaiAudio("/audio/transcriptions", { method: "POST", body: fd });
    if (r.status === 503) return res.status(503).json({ ok: false, error: r.error });
    if (r.ok) { const j = await r.r.json().catch(() => ({})); return res.json({ ok: true, text: String(j.text || "").trim() }); }
  }
  res.status(502).json({ ok: false, error: "تعذّر تحويل الصوت لنص" });
});
router.get("/voice-status", async (req, res) => {
  const { aiConfig } = await import("../bot/aiCore.js"); const c = await aiConfig();
  res.json({ ok: true, server_voice: !!c.key });
});

// ═══════════════════════════════════════════════════════════
// 🎨 خامات المقر بالذكاء الاصطناعي (gpt-image-1 بنفس مفتاح الموقع)
// كل خامة بتتولّد مرة وحدة بس لما المدير يكبس «ولّد»، وبتنحفظ على القرص
// جنب قاعدة البيانات (فبتضل بعد إعادة النشر)، وبعدين بتنخدم من هون.
// ═══════════════════════════════════════════════════════════
import fsx from "node:fs";
import pathx from "node:path";
import { WEB } from "../config.js";
const TEX_DIR = pathx.join(pathx.dirname(WEB.DB_PATH || "./data/platform.db"), "hq-textures");
const SEAMLESS = "Seamless tileable PBR albedo texture, flat orthographic top-down view, even diffuse studio lighting, no shadows, no perspective, no objects, no text, photorealistic, high detail, edges must tile perfectly:";
export const TEXTURES = {
  floor_wood:   { title: "أرضية خشب (المكتب التنفيذي)", prompt: "premium oak wood floor planks, warm natural tone, fine grain, subtle satin finish" },
  carpet:       { title: "موكيت المكاتب", prompt: "commercial office carpet tile, dark blue-grey loop pile, subtle fiber texture" },
  carpet_warm:  { title: "موكيت دافئ", prompt: "commercial office carpet tile, warm taupe-grey loop pile, subtle fiber texture" },
  marble:       { title: "رخام الاستقبال والممرات", prompt: "polished white Carrara marble with soft grey veins, luxury lobby floor" },
  concrete:     { title: "أرضية المستودع", prompt: "polished industrial warehouse concrete floor, light grey, subtle stains and trowel marks" },
  wall:         { title: "دهان الجدران", prompt: "matte off-white painted plaster wall, very subtle roller texture" },
  wall_dark:    { title: "جدار المستودع", prompt: "dark grey painted concrete block wall, industrial, subtle mortar lines" },
  ceiling:      { title: "سقف مستعار", prompt: "white acoustic suspended ceiling tiles grid, 60cm squares, fine perforations" },
  desk:         { title: "سطح المكاتب", prompt: "light grey-white high pressure laminate desk surface, very fine speckle" },
  walnut:       { title: "خشب الجوز (الأثاث الفخم)", prompt: "dark walnut wood veneer, rich brown, straight elegant grain" },
  leather:      { title: "جلد الكراسي", prompt: "black genuine leather upholstery, fine natural grain, slight sheen" },
  fabric:       { title: "قماش الكنب", prompt: "grey woven upholstery fabric, tight tweed weave" },
  steel:        { title: "معدن مصقول", prompt: "brushed stainless steel, fine horizontal brushing lines" },
  cardboard:    { title: "كراتين المستودع", prompt: "corrugated brown cardboard box surface with packing tape strip" },
  rack:         { title: "رفوف المستودع", prompt: "blue powder-coated steel, slightly textured industrial paint" }
};
const texFile = (k) => pathx.join(TEX_DIR, `${k}.png`);
const texJob = { running: false, done: [], failed: {}, current: null, started: 0 };

export async function generateTexture(key) {
  const def = TEXTURES[key]; if (!def) throw new Error("خامة غير معروفة");
  const prompt = `${SEAMLESS} ${def.prompt}.`;
  // بدون response_format: بعض الحسابات/الموديلات بترفضه. منقبل الصورة سواء رجعت b64 أو رابط.
  const attempts = [
    { model: "gpt-image-1", size: "1024x1024", quality: "medium" },
    { model: "gpt-image-1-mini", size: "1024x1024", quality: "medium" },
    { model: "dall-e-3", size: "1024x1024" },
    { model: "dall-e-2", size: "1024x1024" }
  ];
  const errors = [];
  for (const a of attempts) {
    const r = await openaiAudio("/images/generations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prompt: a.model === "dall-e-2" ? prompt.slice(0, 990) : prompt, n: 1, ...a }) });
    if (r.status === 503) throw new Error(r.error);
    if (r.ok) {
      const j = await r.r.json().catch(() => ({})); const item = j?.data?.[0] || {};
      let buf = item.b64_json ? Buffer.from(item.b64_json, "base64") : null;
      if (!buf && item.url) { try { const ir = await fetch(item.url, { signal: AbortSignal.timeout(20000) }); if (ir.ok) buf = Buffer.from(await ir.arrayBuffer()); } catch {} }
      if (buf && buf.length > 60) { fsx.mkdirSync(TEX_DIR, { recursive: true }); fsx.writeFileSync(texFile(key), buf); return { model: a.model }; }
      errors.push(`${a.model}: ما رجعت صورة`);
    } else {
      let m = ""; try { const j = await r.r.json(); m = j?.error?.message || ""; } catch {}
      errors.push(`${a.model}: ${m || r.error || "HTTP " + r.status}`);
    }
  }
  throw new Error(errors.join(" | ") || "تعذّر التوليد");
}
async function runTextureJob(keys) {
  texJob.running = true; texJob.done = []; texJob.failed = {}; texJob.started = Date.now();
  for (const k of keys) {
    texJob.current = k;
    try { await generateTexture(k); texJob.done.push(k); }
    catch (e) { texJob.failed[k] = e && e.message; if (/مش مربوط/.test(texJob.failed[k]) || !texJob.done.length) break; }
  }
  texJob.current = null; texJob.running = false;
}
export function texturesList() {
  return Object.entries(TEXTURES).map(([k, d]) => {
    let mtime = 0; try { mtime = fsx.statSync(texFile(k)).mtimeMs | 0; } catch {}
    return { key: k, title: d.title, ready: !!mtime, url: mtime ? `/admin/f-api/hq/texture/${k}.png?v=${mtime}` : null };
  });
}
router.get("/textures", (req, res) => res.json({ ok: true, items: texturesList(), job: { ...texJob } }));
router.get("/texture/:file", (req, res) => {
  const k = String(req.params.file || "").replace(/\.png$/, "");
  if (!TEXTURES[k] || !fsx.existsSync(texFile(k))) return res.status(404).end();
  res.set("Cache-Control", "private, max-age=31536000, immutable").type("png").sendFile(pathx.resolve(texFile(k)));
});
router.post("/textures/generate", (req, res) => {
  if (texJob.running) return res.json({ ok: true, already: true, job: { ...texJob } });
  const want = Array.isArray(req.body?.keys) ? req.body.keys.filter(k => TEXTURES[k]) : [];
  const onlyMissing = req.body?.only_missing !== false;
  const keys = (want.length ? want : Object.keys(TEXTURES)).filter(k => !onlyMissing || want.length || !fsx.existsSync(texFile(k)));
  if (!keys.length) return res.json({ ok: true, nothing: true, job: { ...texJob } });
  runTextureJob(keys).catch(e => console.error("textures:", e && e.message));
  res.json({ ok: true, started: keys.length });
});

// 🪑 موديلات المقر المرفوعة من صاحب الشركة (مثل المكتب)
const HQ_ASSETS = { "desk.glb": "model/gltf-binary", "office-desk.glb": "model/gltf-binary", "decor-corridor.glb": "model/gltf-binary", "decor-living.glb": "model/gltf-binary", "decor-props.glb": "model/gltf-binary",
  "pbr-wood-diff.jpg": "image/jpeg", "pbr-wood-nor.jpg": "image/jpeg", "pbr-wood-rough.jpg": "image/jpeg",
  "pbr-tiles-diff.jpg": "image/jpeg", "pbr-tiles-nor.jpg": "image/jpeg", "pbr-tiles-rough.jpg": "image/jpeg",
  "sky-sunset.hdr": "application/octet-stream",
  "city-night.glb": "model/gltf-binary", "bookcase.glb": "model/gltf-binary", "man-1.fbx": "application/octet-stream", "man-2.fbx": "application/octet-stream", "man-3.fbx": "application/octet-stream", "man-4.fbx": "application/octet-stream" };
router.get("/asset/:name", (req, res) => {
  const n = String(req.params.name || ""); const kitOk = /^(kit-[a-z0-9-]+\.glb|t-[a-z0-9]+-(diff|nor|rough|metal|emit)\.jpg)$/.test(n) && fsx.existsSync(pathx.resolve("public/hq-assets", n));
  if (!HQ_ASSETS[n] && !kitOk) return res.status(404).end();
  res.set("Cache-Control", "private, max-age=604800").type(HQ_ASSETS[n] || (n.endsWith(".jpg") ? "image/jpeg" : "model/gltf-binary")).sendFile(pathx.resolve("public/hq-assets", n));
});


// ═════════ ✨ تغذية «السحر الحي» بالمقر: أرقام حقيقية فقط، مخزّنة 10 ثواني ═════════
const hasT = (t) => !!one("SELECT 1 x FROM sqlite_master WHERE type='table' AND name=?", t);
const CANCEL_RX = /ملغ|مرتجع|رفض|ضايع|cancel/i, DONE_RX = /تم التسليم|مسلّم|delivered/i;
const normStatus = (st) => DONE_RX.test(String(st || "")) ? "delivered" : CANCEL_RX.test(String(st || "")) ? "cancelled" : String(st || "");
const pct = (a, b) => b > 0 ? Math.round(((a - b) / b) * 100) : (a > 0 ? 100 : 0);
let magicCache = { at: 0, data: null };
function magicKpi() {
  const t0 = startOfDay(), y0 = t0 - DAY, w0 = Date.now() - 7 * DAY, pw0 = w0 - 7 * DAY;
  const ord = (a, b, extra = "") => one(`SELECT COUNT(*) n, COALESCE(SUM(total),0) s FROM orders WHERE created_at>=? AND created_at<? ${extra}`, a, b) || { n: 0, s: 0 };
  const NC = "AND status NOT LIKE '%ملغ%' AND status NOT LIKE '%مرتجع%' AND status NOT LIKE '%رفض%' AND status NOT LIKE '%ضايع%' AND LOWER(status) NOT LIKE '%cancel%'";   // نفس CANCEL_RX
  const td = ord(t0, Date.now() + 1, NC), yd = ord(y0, t0, NC);
  const tw = ord(w0, Date.now() + 1, NC), pw = ord(pw0, w0, NC);
  const kpi = {};
  kpi.sales = { label: "مبيعات اليوم", value: r2(td.s), unit: "د", trend: pct(td.s, yd.s) };
  kpi.accounting = { label: "إيراد الأسبوع", value: r2(tw.s), unit: "د", trend: pct(tw.s, pw.s) };
  kpi.executive = { label: "طلبات الأسبوع", value: tw.n, unit: "طلب", trend: pct(tw.n, pw.n) };
  const del = (a, b) => (one("SELECT COUNT(*) n FROM orders WHERE created_at>=? AND created_at<? AND (status LIKE '%تسليم%' OR status LIKE '%مسلّم%' OR status LIKE '%مسلم%' OR LOWER(status) LIKE '%delivered%')", a, b) || { n: 0 }).n;
  kpi.shipping = { label: "تسليم الأسبوع", value: del(w0, Date.now() + 1), unit: "طلب", trend: pct(del(w0, Date.now() + 1), del(pw0, w0)) };
  if (hasT("inventory")) { const low = one("SELECT COUNT(*) n FROM inventory WHERE stock<=low") || { n: 0 }; const tot = one("SELECT COUNT(*) n FROM inventory") || { n: 0 }; kpi.warehouse = { label: "أصناف ناقصة", value: low.n, unit: `/${tot.n}`, trend: low.n ? -low.n * 10 : 0 }; }
  const msg = (a, b) => (one("SELECT COUNT(*) n FROM messages WHERE direction='in' AND created_at>=? AND created_at<?", a, b) || { n: 0 }).n;
  kpi.service = { label: "رسائل الزباين اليوم", value: msg(t0, Date.now() + 1), unit: "رسالة", trend: pct(msg(t0, Date.now() + 1), msg(y0, t0)) };
  const cust = (a, b) => (one(`SELECT COUNT(DISTINCT sender_id) n FROM orders WHERE created_at>=? AND created_at<? ${NC}`, a, b) || { n: 0 }).n;
  kpi.crm = { label: "زباين الأسبوع", value: cust(w0, Date.now() + 1), unit: "زبون", trend: pct(cust(w0, Date.now() + 1), cust(pw0, w0)) };
  const nm = (a, b) => (one("SELECT COUNT(DISTINCT sender_id) n FROM messages WHERE direction='in' AND created_at>=? AND created_at<?", a, b) || { n: 0 }).n;
  kpi.marketing = { label: "محادثات جديدة (أسبوع)", value: nm(w0, Date.now() + 1), unit: "محادثة", trend: pct(nm(w0, Date.now() + 1), nm(pw0, w0)) };
  const inc = (one("SELECT COUNT(*) n FROM orders WHERE status IN ('ناقص','بحاجة متابعة') AND created_at>=?", w0) || { n: 0 }).n;
  kpi.operations = { label: "طلبات بحاجة متابعة", value: inc, unit: "طلب", trend: inc ? -inc * 5 : 0 };
  return { kpi, td, yd };
}
function magicTarget(now = Date.now()) {
  if (!hasT("goals")) return null;
  const g = one("SELECT target, from_at, to_at FROM goals WHERE status='نشط' AND metric='revenue' AND to_at>=? AND (from_at IS NULL OR from_at<=?) ORDER BY to_at LIMIT 1", now, now);
  if (!g || !(g.target > 0)) return null;
  const days = Math.max(1, Math.round(((g.to_at || now) - (g.from_at || now)) / DAY));
  return r2(g.target / days);   // نصيب اليوم من الهدف
}
function magicFame() {
  const w0 = Date.now() - 7 * DAY, fame = {}, NC = "AND status NOT LIKE '%ملغ%' AND status NOT LIKE '%مرتجع%' AND status NOT LIKE '%رفض%' AND status NOT LIKE '%ضايع%' AND LOWER(status) NOT LIKE '%cancel%'";
  const p = one(`SELECT page_name name, COUNT(*) orders, COALESCE(SUM(total),0) sales FROM orders WHERE created_at>=? ${NC} AND COALESCE(page_name,'')<>'' GROUP BY page_name ORDER BY sales DESC LIMIT 1`, w0);
  if (p) fame.page = { name: p.name, sales: r2(p.sales), orders: p.orders };
  const c = one(`SELECT sender_id sid, COUNT(*) orders, COALESCE(SUM(total),0) sales FROM orders WHERE created_at>=? ${NC} GROUP BY sender_id ORDER BY sales DESC LIMIT 1`, w0);
  if (c) { const tail = String(c.sid || "").slice(-3); fame.customer = { name: `زبون ★${tail ? "…" + tail : ""}`, sales: r2(c.sales), orders: c.orders }; }   // 🔒 بدون اسم أو رقم
  if (hasT("ads_memory")) { const a = safe(() => db.prepare("SELECT * FROM ads_memory ORDER BY rowid DESC LIMIT 1").get(), null); const nmv = a && (a.ad_name || a.name || a.title); if (nmv) fame.ad = { name: String(nmv).slice(0, 40) }; }
  const rec = one(`SELECT MAX(s) best FROM (SELECT COALESCE(SUM(total),0) s FROM orders WHERE created_at<? ${NC} GROUP BY CAST((created_at+10800000)/86400000 AS INTEGER))`, startOfDay());
  if (rec && rec.best > 0) fame.best_day_sales = r2(rec.best);
  return fame;
}
export function magicFeed() {
  const now = Date.now();
  const events = busRecent({ type: "order.*", since: now - 2 * 60000, limit: 60 }).reverse().map(e => ({ type: e.type, at: e.at, entity_id: e.entity_id, page_id: e.page_id,
    data: { ...(e.data && typeof e.data === "object" ? e.data : {}), status: normStatus(e.data && (e.data.status || e.data.to)) } }));
  if (magicCache.data && now - magicCache.at < 10000) return { ...magicCache.data, events };
  const { kpi, td } = magicKpi();
  const open = hasT("handoffs") ? (one("SELECT COUNT(*) n FROM handoffs WHERE status='open'") || { n: 0 }).n : 0;
  const health = open >= 8 ? "bad" : open >= 3 ? "warn" : "good";
  const data = { kpi, today: { orders: td.n, sales: r2(td.s), target: magicTarget(now) }, health, open_handoffs: open, fame: magicFame(), at: now };
  magicCache = { at: now, data };
  return { ...data, events };
}
