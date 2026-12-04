// اختبار ذاتي لوحدة crm-plus على قاعدة تجريبية
import fs from "node:fs";
process.env.DB_PATH = "./data/smoke-crm-plus.db";
delete process.env.TURSO_DATABASE_URL;
for (const f of ["", "-wal", "-shm"]) try { fs.unlinkSync(process.env.DB_PATH + f); } catch {}
const { db } = await import("../src/db/database.js");
const M = await import("../src/features/crm-plus.js");
let fail = 0;
const ok = (c, m) => { console.log((c ? "✅ " : "❌ ") + m); if (!c) fail++; };
const D = 86400000, t = Date.now();
const ins = db.prepare("INSERT INTO orders (page_id,page_name,sender_id,order_string,total,area,phone,status,created_at) VALUES (?,?,?,?,?,?,?,?,?)");
ins.run("p1","صفحة الجبنة","A","جبنة نابلسية (2 كيلو)",20,"عمان","0790000001","تم",t-12*D);
ins.run("p1","صفحة الجبنة","B","جبنة (1 كيلو)",30,"الزرقاء","0790000002","تم",t-90*D);
ins.run("p1","صفحة الجبنة","B","جبنة (1 كيلو)",30,"الزرقاء","0790000002","تم",t-60*D);
ins.run("p1","صفحة الجبنة","B","جبنة (1 كيلو)",10,"الزرقاء","0790000002","تم",t-5*D);
ins.run("p2","صفحة المنظفات","B2","منظف",15,"الزرقاء","0790000002","تم",t-3*D);
for (let i=0;i<6;i++) ins.run("p2","صفحة المنظفات","C"+i,"منظف",5,"إربد","0791"+i,"ملغي",t-i*D);
db.prepare("INSERT INTO messages (page_id,page_name,sender_id,direction,body,created_at) VALUES (?,?,?,?,?,?)").run("p1","صفحة الجبنة","A","in","بدي اطلب",t-120*60000);
for (let i=0;i<4;i++) db.prepare("INSERT INTO messages (page_id,page_name,sender_id,direction,body,created_at) VALUES (?,?,?,?,?,?)").run("p1","x","B","in","hi",t-i*D);
db.prepare("INSERT INTO reviews (page_id,page_name,sender_id,phone,rating,comment,created_at) VALUES (?,?,?,?,?,?,?)").run("p1","صفحة الجبنة","A","",2,"تأخر",t-4*D);
try {
  const s = M.secondOrder(); ok(s.list.some(x=>x.sender_id==="A" && x.draft), "الطلبية الثانية + مسودة");
  ok(M.cohorts().rows.length>0, "الأفواج");
  const sla = M.slaInbox(); ok(sla.list.some(x=>x.sender_id==="A"), "مؤقت الرد");
  const du = M.duplicates(); ok(du.count===1 && !JSON.stringify(du).includes("0790000002"), "هويات مكررة + الرقم مخفي");
  ok(M.cancelHotspots().list.some(x=>x.area==="إربد"), "بؤر الإلغاء");
  ok(M.pageScorecard().list.length===2, "بطاقة الصفحات");
  ok(M.basketShrink().list.some(x=>x.sender_id==="B"), "انكماش السلة");
  ok(M.silentUnhappy().list.some(x=>x.sender_id==="A"), "الزعلانين الساكتين");
  ok(M.bestHour().list.some(x=>x.sender_id==="B"), "أفضل ساعة");
  const w = M.whatIf({repeat_up:20,cancel_down:50}); ok(w.uplift>0, "ماذا لو");
  ok(M.markDone("second","A") && !M.secondOrder().list.some(x=>x.sender_id==="A"), "تعليم كمنجز");
  ok(!M.markDone("bad","A"), "رفض ميزة غير معروفة");
  ok(typeof M.router === "function" && M.slug==="crm-plus", "الراوتر والسلَغ");
} catch (e) { ok(false, "استثناء: " + e.stack); }
try { db.close(); } catch {}
for (const f of ["", "-wal", "-shm"]) try { fs.unlinkSync(process.env.DB_PATH + f); } catch {}
console.log(fail ? `❌ ${fail} فشل` : "✅ كل الاختبارات نجحت");
process.exit(fail ? 1 : 0);
