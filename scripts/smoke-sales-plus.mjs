import fs from "fs";
const DB = "./data/smoke-sales-plus.db";
const clean = () => { for (const f of [DB, DB + "-wal", DB + "-shm"]) try { fs.unlinkSync(f); } catch {} };
clean();
process.env.DB_PATH = DB;
const { db } = await import("../src/db/database.js");
const S = await import("../src/features/sales-plus.js");
let bad = 0; const t = (n, c) => { console.log((c ? "✅ " : "❌ ") + n); if (!c) bad++; };
const now = Date.now(), D = 864e5;
const ins = db.prepare("INSERT INTO orders (page_id,page_name,sender_id,order_string,total,area,phone,status,created_at) VALUES (?,?,?,?,?,?,?,?,?)");
for (let i = 0; i < 40; i++) {
  const st = i % 5 === 0 ? "ملغي" : "تم التسليم";
  ins.run(i % 2 ? "p1" : "p2", i % 2 ? "جبنة" : "منظفات", "s" + (i % 12), i % 3 ? "جبنة بيضا (2 كيلو) + لبنة (1 كيلو)" : "جبنة بيضا (1 كيلو)", 10 + (i % 4), i % 5 === 0 ? "الزرقاء" : "عمان", "0790000" + String(i % 12).padStart(3, "0"), st, now - (i + 1) * D);
}
ins.run("p1", "جبنة", "s1", "جبنة بيضا (1 كيلو)", 12, "الزرقاء", "0790000000", "جديد", now - 3 * 3600e3);
ins.run("p1", "جبنة", "sNew", "لبنة (1 كيلو)", 9, "عمان", "", "جديد", now - 10 * 60e3);
ins.run("p2", "منظفات", "s3", "جبنة بيضا (50 كيلو)", 900, "عمان", "0790000003", "جديد", now - 3600e3);
db.prepare("INSERT INTO messages (page_id,page_name,sender_id,direction,body,created_at) VALUES ('p1','جبنة','s1','in','بكم',?)").run(now - D);
db.prepare("INSERT INTO product_costs (product,cost,updated_at) VALUES ('جبنة بيضا',4,?)").run(now);

const sla = S.slaBoard(now); t("SLA: open + breach", sla.open === 3 && sla.breached >= 1 && sla.items[0].priority >= sla.items.at(-1).priority);
const r = S.cancelRisk(now); t("Risk scores + drafts", r.items.length === 3 && r.items.every(i => i.draft.includes("الاستلام")) && r.base_cancel_rate === 20);
const b = S.basketPairs(now); t("Basket pair found", b.pairs.some(p => p.pair.includes("لبنة") && p.together >= 2));
const h = S.heatmap(now); t("Heatmap 7x24", h.orders.length === 7 && h.orders[0].length === 24);
const a = S.areaScorecard(now); t("Area scorecard: Zarqa lossy", a.areas[0].area === "الزرقاء" && a.areas[0].cancel_rate > 50);
const p = S.pageScorecard(now); t("Page scorecard", p.pages.length === 2 && p.pages.find(x => x.page_id === "p1").chatters === 1);
const f = S.forecast(now); t("Forecast 7 days", f.next7.length === 7 && f.week_orders > 0 && f.has_history);
const an = S.anomalies(now); t("Anomaly: outlier 900", an.items.some(x => x.kind === "قيمة شاذة"));
const m = S.marginLeaks(now); t("Margin: missing cost لبنة", m.missing_costs[0]?.product === "لبنة" && m.measured_orders > 0);
const c = S.cohorts(now); t("Cohorts", c.customers > 0 && c.cohorts.length > 0);
const w = S.whatIf({ cancel_cut: 50, aov_up: 10 }, now); t("What-if gain > 0", w.scenario.gain > 0);
t("start idempotent", (await S.start()) === true && (await S.start()) === true);
t("router exported", typeof S.router === "function" && S.slug === "sales-plus");
try { db.close?.(); } catch {}
clean();
console.log(bad ? `❌ ${bad} failed` : "✅ all passed");
process.exit(bad ? 1 : 0);
