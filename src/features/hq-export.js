// 📤 قسم تصدير الطلبات: كل طلب فيه رقم هاتف (أي حالة، حتى الملغي والناقص)
// فلترة بالكلام: «بدي طلبات اجبان الرياض» ⇒ طلبات هاي الصفحة لليوم بس.
import ExcelJS from "exceljs";
import { db } from "../db/database.js";

const TZ = 3 * 3600000; // توقيت الأردن
const DAY = 86400000;
export const norm = s => String(s || "")
  .replace(/[ً-ْـ]/g, "").replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي")
  .replace(/[^\p{L}\p{N}]+/gu, " ").trim().toLowerCase();
const toLatin = s => String(s || "").replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d)).replace(/[۰-۹]/g, d => "۰۱۲۳۴۵۶۷۸۹".indexOf(d));
const dayStart = (ms, shift = 0) => Math.floor((ms + TZ) / DAY) * DAY - TZ + shift * DAY;

export function pagesList() {
  return db.prepare(`SELECT page_id, MAX(page_name) page_name FROM orders WHERE page_name IS NOT NULL AND page_name<>''
                     GROUP BY page_id ORDER BY page_name`).all();
}

// يفهم الصفحة والفترة من الجملة
export function parseQuery(text, now = Date.now()) {
  const q = " " + norm(text) + " ";
  let page = null, best = 0;
  for (const p of pagesList()) {
    const n = norm(p.page_name); if (!n) continue;
    const variants = [n, n.replace(/(^| )ال/g, "$1")];
    const toks = n.split(" ").filter(t => t.length > 1);
    let score = 0;
    if (variants.some(v => q.includes(" " + v + " ") || q.includes(v))) score = 100 + n.length;
    else if (toks.length > 1 && toks.every(t => q.includes(t) || q.includes(t.replace(/^ال/, "")))) score = 50 + n.length;
    if (score > best) { best = score; page = p; }
  }
  let from = dayStart(now), to = from + DAY, label = "اليوم";
  if (/امبارح|مبارح|امس/.test(q)) { from = dayStart(now, -1); to = from + DAY; label = "مبارح"; }
  else if (/اسبوع|جمعه/.test(q)) { from = dayStart(now, -6); label = "آخر 7 أيام"; }
  else if (/شهر/.test(q)) { from = dayStart(now, -29); label = "آخر 30 يوم"; }
  else if (/كل الفترات|من البدايه|كل الوقت/.test(q)) { from = 0; label = "كل الفترات"; }
  const m = toLatin(text).match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) { from = Date.UTC(+m[1], +m[2] - 1, +m[3]) - TZ; to = from + DAY; label = m[0]; }
  return { page, from, to, label, all_pages: /كل الصفحات|كل الطلبات|جميع/.test(q) && !page };
}

// الكمية من نص الطلب: مجموع الأرقام بين قوسين «شخل (2)» — وإذا ما في، فاضية (ما بنخترع)
export function qtyOf(s) {
  const nums = [...toLatin(s).matchAll(/\((\d+(?:\.\d+)?)/g)].map(x => Number(x[1]));
  return nums.length ? nums.reduce((a, b) => a + b, 0) : null;
}
const phoneOk = p => toLatin(p).replace(/\D/g, "").length >= 7;

export function exportOrders({ page_id = null, from = 0, to = Date.now() + DAY } = {}) {
  const rows = db.prepare(`SELECT id, page_id, page_name, order_string, total, area, phone, status, created_at FROM orders
     WHERE created_at >= ? AND created_at < ? ${page_id ? "AND page_id = ?" : ""} ORDER BY created_at`)
    .all(...[from, to, ...(page_id ? [page_id] : [])]);
  return rows.filter(r => phoneOk(r.phone)).map(r => ({
    id: r.id, page: r.page_name || "", phone: toLatin(r.phone).trim(), total: Number(r.total) || 0,
    qty: qtyOf(r.order_string), order: r.order_string || "", area: r.area || "", status: r.status || "",
    at: new Date(Number(r.created_at) + TZ).toISOString().slice(0, 16).replace("T", " ")
  }));
}

export function asText(rows) {
  return rows.map((r, i) => `${i + 1}. ${r.phone} | ${r.total}د | العدد: ${r.qty ?? "-"} | ${r.order} | ${r.area} | ${r.status}`).join("\n");
}

export async function asXlsx(rows, title = "الطلبات") {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(title.slice(0, 30).replace(/[\\/?*[\]:]/g, " "), { views: [{ rightToLeft: true }] });
  ws.columns = [
    { header: "#", key: "n", width: 5 }, { header: "رقم الطلب", key: "id", width: 10 }, { header: "الصفحة", key: "page", width: 22 },
    { header: "الهاتف", key: "phone", width: 16 }, { header: "القيمة (د)", key: "total", width: 11 }, { header: "العدد", key: "qty", width: 8 },
    { header: "الطلب", key: "order", width: 45 }, { header: "المنطقة", key: "area", width: 16 }, { header: "الحالة", key: "status", width: 12 },
    { header: "الوقت", key: "at", width: 17 }];
  rows.forEach((r, i) => ws.addRow({ n: i + 1, ...r, qty: r.qty ?? "" }));
  ws.getRow(1).font = { bold: true };
  ws.getColumn("phone").numFmt = "@";
  const t = rows.reduce((a, r) => a + r.total, 0);
  ws.addRow({}); ws.addRow({ page: "المجموع", total: Math.round(t * 100) / 100, phone: `${rows.length} طلب` }).font = { bold: true };
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// جواب الموظف على طلب تصدير بالكلام
export function exportFromText(text, now = Date.now()) {
  const p = parseQuery(text, now);
  const rows = exportOrders({ page_id: p.page?.page_id || null, from: p.from, to: p.to });
  const who = p.page ? `«${p.page.page_name}»` : "كل الصفحات";
  const sum = Math.round(rows.reduce((a, r) => a + r.total, 0) * 100) / 100;
  const params = new URLSearchParams({ from: p.from, to: p.to, ...(p.page ? { page_id: p.page.page_id } : {}) });
  return {
    page: p.page, label: p.label, count: rows.length, sum, rows, text: asText(rows),
    xlsx_url: "export.xlsx?" + params, answer: rows.length
      ? `جهّزت ${rows.length} طلب فيهم رقم هاتف من ${who} (${p.label}) — المجموع ${sum}د. القائمة تحت جاهزة للنسخ، والإكسل بكبسة.`
      : `ما في ولا طلب فيه رقم هاتف من ${who} (${p.label}).`
  };
}
