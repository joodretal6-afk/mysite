// self-test for procurement-plus on a scratch DB
import fs from "fs";
process.env.DB_PATH = "./data/smoke-procurement-plus.db";
for (const f of ["", "-wal", "-shm"]) try { fs.unlinkSync(process.env.DB_PATH + f); } catch {}
const { db } = await import("../src/db/database.js");
const P = await import("../src/features/procurement-plus.js");
let fail = 0;
const t = (name, cond) => { console.log((cond ? "✅ " : "❌ ") + name); if (!cond) fail++; };

// missing-data path first
t("runway reports missing tables", Array.isArray(P.runway().missing) || P.runway().rows.length === 0);

db.exec(`
CREATE TABLE IF NOT EXISTS stock_items (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, unit TEXT DEFAULT 'حبة', barcode TEXT DEFAULT '', cost REAL NOT NULL DEFAULT 0, price REAL NOT NULL DEFAULT 0, reorder_point REAL NOT NULL DEFAULT 0, shelf_life INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS stock_moves (id INTEGER PRIMARY KEY AUTOINCREMENT, item_id INTEGER NOT NULL, qty REAL NOT NULL, kind TEXT NOT NULL, ref_type TEXT DEFAULT '', ref_id TEXT DEFAULT '', batch TEXT DEFAULT '', expiry TEXT DEFAULT '', unit_cost REAL NOT NULL DEFAULT 0, note TEXT DEFAULT '', at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS hq_purchase_log (id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL UNIQUE, bill_id INTEGER, move_id INTEGER, item_id INTEGER, item_name TEXT, unit TEXT, qty REAL, unit_cost REAL, total REAL, supplier_id INTEGER, supplier_name TEXT, prev_cost REAL, new_cost REAL, source TEXT DEFAULT '', employee TEXT DEFAULT '', created_at INTEGER NOT NULL, undone_at INTEGER, undo_move_id INTEGER, credit_bill_id INTEGER);
CREATE TABLE IF NOT EXISTS procure_suppliers (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, phone TEXT DEFAULT '', items_text TEXT DEFAULT '', pay_terms TEXT DEFAULT 'نقدي', lead_days INTEGER NOT NULL DEFAULT 0, note TEXT DEFAULT '', active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS procure_prices (id INTEGER PRIMARY KEY AUTOINCREMENT, supplier_id INTEGER NOT NULL, item_name TEXT NOT NULL, unit TEXT DEFAULT 'حبة', price REAL NOT NULL, note TEXT DEFAULT '', updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS procure_orders (id INTEGER PRIMARY KEY AUTOINCREMENT, supplier_id INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'مسودة', expected_at TEXT DEFAULT '', note TEXT DEFAULT '', created_at INTEGER NOT NULL, sent_at INTEGER, received_at INTEGER);
CREATE TABLE IF NOT EXISTS procure_order_lines (id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL, item_name TEXT NOT NULL, unit TEXT DEFAULT 'حبة', qty REAL NOT NULL, unit_price REAL NOT NULL DEFAULT 0, received_qty REAL NOT NULL DEFAULT 0, note TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS procure_bills (id INTEGER PRIMARY KEY AUTOINCREMENT, supplier_id INTEGER NOT NULL, order_id INTEGER, ref TEXT DEFAULT '', amount REAL NOT NULL, bill_date TEXT DEFAULT '', note TEXT DEFAULT '', created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS procure_payments (id INTEGER PRIMARY KEY AUTOINCREMENT, supplier_id INTEGER NOT NULL, bill_id INTEGER, amount REAL NOT NULL, paid_at TEXT DEFAULT '', method TEXT DEFAULT 'نقدي', note TEXT DEFAULT '', created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS procure_cost_hist (id INTEGER PRIMARY KEY AUTOINCREMENT, item_name TEXT NOT NULL, supplier_id INTEGER NOT NULL, price REAL NOT NULL, source TEXT DEFAULT '', at INTEGER NOT NULL);
`);
const now = Date.now(), D = 864e5;
db.prepare("INSERT INTO stock_items (name,unit,cost,price,created_at) VALUES ('جبنة نابلسية','كيلو',4,4.5,?)").run(now);
db.prepare("INSERT INTO stock_items (name,unit,cost,price,created_at) VALUES ('صابون','حبة',1,2,?)").run(now);
db.prepare("INSERT INTO stock_moves (item_id,qty,kind,at) VALUES (1,100,'شراء',?)").run(now - 40 * D);
db.prepare("INSERT INTO stock_moves (item_id,qty,kind,at) VALUES (1,-60,'بيع',?)").run(now - 5 * D);
db.prepare("INSERT INTO stock_moves (item_id,qty,kind,at) VALUES (2,50,'شراء',?)").run(now - 40 * D);
db.prepare("INSERT INTO procure_suppliers (name,phone,pay_terms,lead_days,created_at) VALUES ('ألبان الشمال','079',  'آجل 7 أيام',3,?)").run(now);
db.prepare("INSERT INTO procure_suppliers (name,pay_terms,lead_days,created_at) VALUES ('مورد ب','نقدي',20,?)").run(now);
db.prepare("INSERT INTO procure_prices (supplier_id,item_name,price,updated_at) VALUES (1,'جبنة نابلسية',3.5,?)").run(now - 45 * D);
db.prepare("INSERT INTO procure_prices (supplier_id,item_name,price,updated_at) VALUES (2,'جبنة نابلسية',3.9,?)").run(now);
[3, 3.1, 3, 4].forEach((p, i) => db.prepare("INSERT INTO hq_purchase_log (order_id,item_id,item_name,qty,unit_cost,total,supplier_name,created_at) VALUES (?,1,'جبنة نابلسية',25,?,?,'مورد ب',?)").run(i + 1, p, p * 25, now - (30 - i * 5) * D));
db.prepare("INSERT INTO procure_orders (supplier_id,status,created_at,sent_at) VALUES (1,'مرسل',?,?)").run(now - 10 * D, now - 10 * D);
db.prepare("INSERT INTO procure_order_lines (order_id,item_name,qty) VALUES (1,'جبنة نابلسية',20)").run();
db.prepare("INSERT INTO procure_bills (supplier_id,amount,created_at) VALUES (1,100,?)").run(now - 20 * D);
db.prepare("INSERT INTO procure_payments (supplier_id,amount,created_at) VALUES (1,30,?)").run(now);

const rw = P.runway({ now }); const ch = rw.rows.find(r => r.item === "جبنة نابلسية");
t("runway: daily 2 & 20 days left", ch && ch.daily === 2 && ch.days_left === 20);
t("runway: no-sales item flagged none", rw.rows.find(r => r.item === "صابون").level === "none");
const cr = P.creep(); t("creep: detects price jump", cr.rows[0] && cr.rows[0].change_pct > 25);
const lk = P.leak({ now }); t("leak: extra paid vs cheaper supplier", lk.total_leak > 0 && lk.rows[0].cheaper === "ألبان الشمال");
const rk = P.risk({ now }); t("risk: 100% share one supplier", rk.rows[0].share_pct === 100 && rk.level === "عالي");
const st = P.stale({ now }); t("stale: draft for old price list", st.rows.length === 1 && st.rows[0].draft.includes("جبنة"));
const sl = P.sla({ now }); t("sla: order late 7 days", sl.rows[0].late_days > 6 && sl.rows[0].level === "late");
const cp = P.cashplan({ now }); t("cashplan: 70 overdue", cp.buckets.overdue === 70);
const dd = P.deadbuy({ now }); t("deadbuy: soap tied cash 50", dd.rows.find(r => r.item === "صابون")?.tied_cash === 50);
const sq = P.squeeze(); t("squeeze: cheese margin thin", sq.rows.find(r => r.item === "جبنة نابلسية")?.margin_pct < 15);
const wi = P.whatif({ item: "جبنة نابلسية", qty: 100, price: 3.5, now }); t("whatif: saving 50, cover 70d", wi.saving === 50 && wi.cover_days === 70);
t("router exported", typeof P.router === "function" && P.slug === "procurement-plus");

db.close?.();
for (const f of ["", "-wal", "-shm"]) try { fs.unlinkSync(process.env.DB_PATH + f); } catch {}
console.log(fail ? `❌ ${fail} failed` : "✅ all passed");
process.exit(fail ? 1 : 0);
