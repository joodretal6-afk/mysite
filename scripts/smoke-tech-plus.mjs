// 🧪 اختبار مختبر التقنية والذكاء (tech-plus) على قاعدة تجريبية
process.env.DB_PATH = "./data/smoke-tech-plus.db";
delete process.env.TURSO_DATABASE_URL;
import fs from "node:fs";
const wipe = () => ["", "-wal", "-shm"].forEach(x => { try { fs.rmSync(process.env.DB_PATH + x); } catch {} });
wipe();
const { db } = await import("../src/db/database.js");
const T = await import("../src/features/tech-plus.js");
await import("../src/bot/botTraining.js").catch(() => {});
let fail = 0;
const ok = (c, m) => { console.log((c ? "✅ " : "❌ ") + m); if (!c) fail++; };
const H = 3600000, D = 24 * H, now = Date.now();
try {
  const msg = db.prepare("INSERT INTO messages (page_id,page_name,sender_id,direction,body,created_at) VALUES (?,?,?,?,?,?)");
  const ord = db.prepare("INSERT INTO orders (page_id,page_name,sender_id,order_string,total,area,phone,status,created_at) VALUES (?,?,?,?,?,?,?,?,?)");
  // A: سأل سعر، رد بطيء (120ث)، طلب
  msg.run("p1","جبنة","A","in","بكم الكيلو",now-3*D); msg.run("p1","جبنة","A","out","الكيلو 5 دنانير",now-3*D+120000);
  ord.run("p1","جبنة","A","جبنة 1",5,"عمان","0791234567","تم التسليم",now-3*D+H);
  // B: نية شراء بلا طلب، آخر رسالة من البوت قبل يومين
  msg.run("p1","جبنة","B","in","بدي اطلب توصيل",now-3*D); msg.run("p1","جبنة","B","out","وين منطقتك؟",now-3*D+10000);
  // C: لفّة بوت
  msg.run("p2","منظفات","C","in","مرحبا",now-2*D);
  for (let i=0;i<3;i++){ msg.run("p2","منظفات","C","out","ما فهمت عليك",now-2*D+(i+1)*20000); }
  // طلب ناقص البيانات
  ord.run("p2","منظفات","C","",0,"","123","جديد",now-D);
  // رسائل كثيرة للتوقع وجرس الصمت (in مستمر حتى الآن، out واقف)
  for (let i=1;i<=40;i++) msg.run("p1","جبنة","Z"+i,"in","سلام",now-i*10*60000);
  for (let i=1;i<=100;i++) msg.run("p1","جبنة","Y"+i,"out","أهلا",now-5*D-i*10*60000);
  db.prepare("INSERT INTO handoffs (session_key,page_id,page_name,sender_id,reason,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)").run("p1_A","p1","جبنة","A","غضب","closed",now-D,now-D+30*60000);
  try { db.prepare("INSERT INTO bot_training_log (kind,page_id,summary,created_at) VALUES (?,?,?,?)").run("bot_price","p1","تغيير سعر",now-10*D); } catch {}
} catch (e) { ok(false, "seed: " + e.message); }

const s = T.responseSla({ now }); ok(s.ok && s.slow.some(x => x.seconds >= 120), "SLA يلقط الرد البطيء");
const f = T.funnel({ now }); const p1 = f.pages.find(p => p.page_id === "p1"); ok(p1 && p1.ordered === 1 && p1.delivered === 1, "قمع التحويل يحسب الطلب والتسليم");
const l = T.lostIntents({ now }); ok(l.items.some(x => x.key === "p1|B") && !l.items.some(x => x.key === "p1|A"), "صائد الطلبات الضائعة يلقط B ويتجاهل A");
ok(l.items.every(x => x.draft && !/07\d/.test(x.sender)), "مسودات بدون أرقام هواتف");
const lp = T.botLoops({ now }); ok(lp.items.some(x => x.repeats === 3), "كاشف لفّات البوت");
const dr = T.dropOffReplies({ now }); ok(dr.items.some(x => x.reply === "وين منطقتك؟"), "آخر رد قبل الهروب");
const tr = T.trainingImpact({ now }); ok(tr.ok && Array.isArray(tr.items), "أثر التعليم يرجع نتيجة" + (tr.missing ? " (ناقص: " + tr.missing + ")" : ""));
const hm = T.handoffHeatmap({ now }); ok(hm.total === 1 && hm.median_close_min === 30, "خريطة التحويل ووسيط الإغلاق");
const ex = T.extractionScore({ now }); const e2 = ex.pages.find(p => p.page_id === "p2"); ok(e2 && e2.bad_phone === 1 && e2.score < 50, "بطاقة دقة الاستخراج");
const fc = T.loadForecast({ now }); ok(fc.next24.length === 24 && fc.samples >= 40, "توقّع الضغط 24 ساعة");
const sw = T.silenceWatch({ now }); ok(sw.items.find(i => i.key === "messages_out")?.status === "alarm" && sw.bot_down, "جرس الصمت يكشف توقف البوت");
await T.start(); await T.start(); ok(true, "start() idempotent");
ok(typeof T.router === "function" && T.slug === "tech-plus", "router و slug");
try { db.close?.(); } catch {}
wipe();
console.log(fail ? `❌ فشل ${fail}` : "✅ كل الاختبارات نجحت");
process.exit(fail ? 1 : 0);
