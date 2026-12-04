import fs from "fs";
const DB = "./data/smoke-pulse.db";
for (const s of ["", "-wal", "-shm"]) try { fs.unlinkSync(DB + s); } catch {}
process.env.DB_PATH = DB; delete process.env.META_ADS_TOKEN;
const { db } = await import("../src/db/database.js");
await import("../src/features/stock.js"); await import("../src/features/delivery.js"); await import("../src/features/cash.js"); await import("../src/features/service.js");
const P = await import("../src/features/pulse.js");
const ok = (c, m) => { if (!c) { console.error("FAIL:", m); process.exit(1); } console.log("ok -", m); };
const now = Date.now();
// فاضية: ولا رقم مخترع
let p = await P.pulse({ now });
ok(p.sales.periods.d30.totals.orders === 0 && p.profit.revenue === 0, "empty DB → zeros");
ok(p.profit.cogs === null && !p.profit.complete, "cost missing flagged");
ok(p.ads.available === false && /توكن/.test(p.ads.note), "ads unavailable explained");
const ins = db.prepare("INSERT INTO orders (page_id,page_name,sender_id,order_string,total,status,created_at) VALUES (?,?,?,?,?,?,?)");
ins.run("p1", "صفحة أ", "s1", "عطر ورد x2", 20, "جديد", now - 3 * 86400000);
ins.run("p1", "صفحة أ", "s2", "عطر ورد", 10, "تم التسليم", now - 1000);
ins.run("p2", "صفحة ب", "s3", "شي", 15, "ملغي", now - 2000);
db.prepare("INSERT INTO product_costs (product,cost,updated_at) VALUES ('عطر ورد',3,?)").run(now);
db.prepare("INSERT INTO stock_items (name,cost,price,reorder_point,created_at) VALUES ('عطر ورد',3,10,5,?)").run(now);
db.prepare("INSERT INTO handoffs (session_key,page_id,page_name,sender_id,reason,snippet,paused,status,created_at,updated_at) VALUES ('p1_s9','p1','صفحة أ','s9','زعلان','وين طلبي',1,'open',?,?)").run(now, now);
p = await P.pulse({ now });
const m = p.sales.periods.d30.totals;
ok(m.orders === 3 && m.revenue === 30 && m.cancelled === 1, "30d totals from orders");
ok(p.sales.periods.today.totals.orders === 2, "today count");
ok(p.profit.cogs === 9 && p.profit.cogs_coverage === 100, "COGS from product_costs (2×3 + 3)");
ok(p.profit.net === 21 && p.profit.missing.length === 2, "net = 30-9, delivery+ads missing");
ok(p.stock.out.length === 1, "stock out alert");
ok(p.attention[0].link === "/admin/handoffs", "handoff ranked first");
ok(p.attention.every(a => a.link && a.source), "every attention item has link + source");
db.close(); for (const s of ["", "-wal", "-shm"]) try { fs.unlinkSync(DB + s); } catch {}
console.log("smoke-pulse: PASS");
