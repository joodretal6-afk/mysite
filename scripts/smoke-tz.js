// اختبار توقيت الأردن: الساعة/اليوم مستقلين عن منطقة توقيت الخادم
import assert from "node:assert/strict";
import { jordanNow, jordanDayStart } from "../src/bot/utils.js";

// 22:30 UTC = 01:30 بتوقيت الأردن من اليوم التالي
const t = Date.parse("2026-12-01T22:30:00Z");
assert.deepEqual(jordanNow(t), { hour: 1, day: "2026-12-02" });
// 20:59 UTC = 23:59 الأردن نفس اليوم
assert.deepEqual(jordanNow(Date.parse("2026-12-01T20:59:00Z")), { hour: 23, day: "2026-12-01" });
// بداية اليوم الأردني = 21:00 UTC من اليوم السابق
assert.equal(jordanDayStart("2026-12-02"), Date.parse("2026-12-01T21:00:00Z"));
console.log("✅ smoke-tz passed");
