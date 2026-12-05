// 🧭 البوت الثاني: تكملة العناوين الناقصة من كلام الزبون (بدون تخمين)
process.env.ADDRESS_BOT_DISABLE = "1";
const { db, saveOrder, logMessage } = await import("../src/db/database.js");
const A = await import("../src/bot/addressBot.js");
let fail = 0; const ok = (c, m) => { console.log((c ? "✅ " : "❌ ") + m); if (!c) fail++; };
const P = "211000052105556";
const seed = (sender, msgs, area) => {
  const id = saveOrder({ page_id: P, page_name: "أجبان غزة", sender_id: sender, session_key: P + "_" + sender, order_string: "شخل (1)", total: 17, area, phone: "0790001122", status: "ناقص", created_at: Date.now() });
  for (const t of msgs) logMessage({ page_id: P, sender_id: sender, direction: "in", body: t, created_at: Date.now() });
  return id;
};

// (1) الزبون ذكر التكملة بمكان ثاني بالمحادثة ⇒ بيكمّل
const id1 = seed("c1", ["بدي نصيتين", "انا بعمان", "صويلح خلف مسجد الكالوتي عمارة 5"], "عمان");
const r1 = A.tryCompleteOrder(db.prepare("SELECT * FROM orders WHERE id=?").get(id1));
ok(r1.completed, "كمّل عنوان من كلام الزبون (صويلح + معلم)");
ok(db.prepare("SELECT status FROM orders WHERE id=?").get(id1).status === "جديد", "الطلب صار جديد");
const area1 = db.prepare("SELECT area FROM orders WHERE id=?").get(id1).area;
ok(/صويلح|الكالوتي/.test(area1), "العنوان المكمّل فيه كلام الزبون: " + area1);

// (2) الزبون قال «عمان» بس ⇒ ما بيكمّل (ما في تفصيل)
const id2 = seed("c2", ["بدي وحدة", "عمان"], "عمان");
const r2 = A.tryCompleteOrder(db.prepare("SELECT * FROM orders WHERE id=?").get(id2));
ok(!r2.completed, "محافظة لحالها (عمان) ⇒ ما بيكمّل، بيضل ناقص");
ok(db.prepare("SELECT status FROM orders WHERE id=?").get(id2).status === "ناقص", "ضل ناقص");

// (3) ما في أي ذكر لمنطقة ⇒ ما بيكمّل (صفر تخمين)
const id3 = seed("c3", ["بدي اطلب", "ابعتولي بسرعة"], "");
const r3 = A.tryCompleteOrder(db.prepare("SELECT * FROM orders WHERE id=?").get(id3));
ok(!r3.completed, "ما في منطقة بكلام الزبون ⇒ ما بيخترع عنوان");

// (4) الجولة الكاملة — نزرع طلب جديد قابل للتكملة
seed("c4", ["بدي ثلاثة", "اربد", "دوار الشهداء مقابل البنك عمارة 12"], "اربد");
const t = A.completeAddressesTick({ days: 1 });
ok(t.completed >= 1, "الجولة كمّلت الطلب القابل للتكملة فقط (" + t.completed + ")");

console.log(fail ? "🔴 فشل " + fail : "🟢 تمام"); process.exit(fail ? 1 : 0);
