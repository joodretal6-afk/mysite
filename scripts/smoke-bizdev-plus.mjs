import fs from "fs";
const DB = "./data/smoke-bizdev-plus.db";
const clean = () => { for (const f of [DB, DB + "-wal", DB + "-shm"]) try { fs.unlinkSync(f); } catch {} };
clean();
process.env.DB_PATH = DB;
const { db } = await import("../src/db/database.js");
await import("../src/features/docs.js"); // جداول الأرشيف
const S = await import("../src/features/bizdev-plus.js");
let bad = 0; const t = (n, c) => { console.log((c ? "✅ " : "❌ ") + n); if (!c) bad++; };
const now = Date.now(), D = 864e5;
const ds = (ms) => new Date(ms + 3 * 3600e3).toISOString().slice(0, 10);
const ins = db.prepare("INSERT INTO orders (page_id,page_name,sender_id,order_string,total,area,phone,status,created_at) VALUES (?,?,?,?,?,?,?,?,?)");
for (let i = 0; i < 40; i++) {
  const p1 = i % 2 === 1;
  ins.run(p1 ? "p1" : "p2", p1 ? "جبنة" : "منظفات", "s" + (i % 12), p1 ? "جبنة بيضا (2 كيلو) + لبنة (1 كيلو)" : "صابون (1 علبة)", p1 ? 20 : 8,
    i % 4 === 0 ? "الزرقاء" : "عمان", "079", p1 ? "تم التسليم" : (i % 4 === 0 ? "ملغي" : "تم التسليم"), now - (i + 1) * D);
}
for (let i = 0; i < 6; i++) ins.run("p1", "جبنة", "z" + i, "جبنة حلوم (1 كيلو)", 15, "إربد", "079", "تم التسليم", now - (i + 1) * D);
ins.run("p1", "جبنة", "z0", "جبنة حلوم (1 كيلو)", 15, "إربد", "079", "تم التسليم", now - 3600e3);
const msg = db.prepare("INSERT INTO messages (page_id,page_name,sender_id,direction,body,created_at) VALUES (?,?,?,'in',?,?)");
for (let i = 0; i < 6; i++) msg.run("p1", "جبنة", "m" + i, "مرحبا عندكم زعتر؟", now - D);
for (let i = 0; i < 30; i++) msg.run("p1", "جبنة", "c" + i, "بكم", now - 2 * D);
for (let i = 0; i < 40; i++) msg.run("p2", "منظفات", "d" + i, "بكم", now - 2 * D);
db.prepare("INSERT INTO price_overrides (page_id,product,price,updated_at) VALUES ('p1','جبنة بيضا',5,?),('p2','جبنة بيضا',6,?)").run(now, now);
db.prepare("INSERT INTO docs_files (title,doc_type,size,ext,extracted,created_at) VALUES ('فاتورة أ','فاتورة',100,'pdf',1,?),('فاتورة أ نسخة','فاتورة',100,'pdf',0,?)").run(now, now);
db.prepare("INSERT INTO docs_required (doc_type,created_at) VALUES ('سجل تجاري',?)").run(now);
db.prepare("INSERT INTO docs_licenses (name,expires_at,created_at) VALUES ('رخصة مهن',?,?)").run(ds(now + 10 * D), now);
const cid = db.prepare("INSERT INTO docs_contracts (title,party,ends_at,notice_days,created_at) VALUES ('توريد حليب','مزرعة الخير',?,30,?)").run(ds(now + 40 * D), now).lastInsertRowid;

const a = S.areaRadar(now); t("Areas: Irbid new + Zarqa verdict", a.rows.some(r => r.area === "إربد") && a.rows.some(r => r.area === "الزرقاء" && r.cancel_pct > 0));
const g = S.demandGaps(now); t("Gaps: زعتر not in catalog", g.rows[0]?.term === "زعتر" && g.rows[0].askers === 6 && !g.rows[0].in_catalog);
const ad = S.newProductAdoption(now); t("Adoption: حلوم repeat", ad.rows.some(r => r.product === "جبنة حلوم" && r.repeat_buyers === 1));
const w = S.whatIf({ orders_per_day: 2, margin_pct: 25, ad_budget_month: 50 }, now); t("What-if numbers", w.month.revenue > 0 && w.month.net != null && w.month.breakeven_orders_per_day > 0);
const w2 = S.whatIf({}, now); t("What-if no margin = missing", w2.month.gross === null && w2.note);
const c = S.concentration(now); t("Concentration 3 dims", c.dims.length === 3 && c.dims[0].hhi > 0);
const p = S.pagePlaybook(now); t("Playbook best=p1 + tips for p2", p.best === "جبنة" && p.tips[0].tips.length > 0 && p.tips[0].tips.some(x => x.includes("سعر")));
const id = S.addDecision({ title: "فتح إربد", metric: "orders", review_days: 5 }, now); const dec = S.decisions(now + 6 * D);
t("Decision snapshot + due", dec.rows[0].baseline > 0 && dec.rows[0].due === true); t("Close decision", S.closeDecision(id, "نجح") === 1);
const m = S.monthlyArchive(now); t("Monthly archive rows", m.rows.length > 0 && m.rows[0].score <= 100);
const h = S.archiveHygiene(); t("Hygiene: dup + no-text + required", ["مكرر محتمل", "بلا نص قابل للبحث", "نوع وثيقة مطلوب وما في ولا نسخة", "عقد بلا نسخة موقعة"].every(k => h.items.some(i => i.kind === k)));
const dl = S.deadlines(now); t("Deadlines: license + contract notice", dl.rows.some(r => r.kind === "انتهاء رخصة" && r.days_left === 10) && dl.rows.some(r => r.kind === "آخر يوم إشعار عقد" && r.days_left === 10));
const dr = S.renewalDraft(cid); t("Renewal is draft only", dr.draft.includes("مزرعة الخير") && dr.note.includes("مسودة"));
t("start idempotent", S.start() === undefined && S.start() === undefined);
t("router exported", typeof S.router === "function" && S.slug === "bizdev-plus");
try { db.close?.(); } catch {}
clean();
console.log(bad ? `❌ ${bad} failed` : "✅ all passed");
process.exit(bad ? 1 : 0);
