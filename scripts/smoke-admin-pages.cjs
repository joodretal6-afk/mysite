// فحص صفحات الإدارة بمتصفح حقيقي: يفتح /admin و /admin/empire وكل /admin/f/<slug>
// ويجمع أخطاء JS والكونسول وطلبات 4xx/5xx والروابط المكسورة.
// يتخطّى بهدوء إذا Playwright/Chromium مش متوفر.
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

let chromium;
try { ({ chromium } = require("playwright")); }
catch { try { ({ chromium } = require(path.join(require("node:child_process").execSync("npm root -g").toString().trim(), "playwright"))); } catch { console.log("⏭️  Playwright غير متوفر — تخطّي"); process.exit(0); } }

const ROOT = path.join(__dirname, "..");
const PORT = 3900 + Math.floor(Math.random() * 60);
const BASE = `http://localhost:${PORT}`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "adminpages-"));
const src = fs.readFileSync(path.join(ROOT, "src/features/index.js"), "utf8");
const SLUGS = src.match(/SLUGS = \[([\s\S]*?)\];/)[1].match(/"(\w+)"/g).map(x => x.slice(1, -1))
  .filter(s => s !== "hq" && fs.existsSync(path.join(ROOT, "public", `features-${s}.html`)));

const srv = spawn(process.execPath, ["src/server.js"], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"],
  env: { ...process.env, PORT: String(PORT), ADMIN_USER: "a", ADMIN_PASS: "pass12345", DB_PATH: path.join(dir, "x.db") } });
let log = ""; srv.stdout.on("data", d => log += d); srv.stderr.on("data", d => log += d);

const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  let fail = 0;
  for (let i = 0; i < 60; i++) { try { await fetch(BASE + "/admin/login"); break; } catch { await sleep(250); } }
  const b = await chromium.launch(); const ctx = await b.newContext();
  const lr = await ctx.request.post(BASE + "/admin/login", { data: { username: "a", password: "pass12345" } });
  if (lr.status() >= 400) { console.log("❌ login", lr.status()); fail++; }
  const pages = ["/admin", "/admin/empire", ...SLUGS.map(s => "/admin/f/" + s)];
  const links = new Set(); const forms = new Set();
  const seen = new Set(pages);
  for (let i = 0; i < pages.length; i++) {
    const u = pages[i];
    const p = await ctx.newPage(); const errs = [];
    p.on("pageerror", e => errs.push("EXC " + e.message));
    p.on("console", m => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errs.push("CON " + m.text()); });
    p.on("response", x => { if (x.status() >= 400 && x.url().startsWith(BASE)) errs.push("HTTP " + x.status() + " " + x.request().method() + " " + x.url().slice(BASE.length)); });
    try { await p.goto(BASE + u, { waitUntil: "networkidle", timeout: 20000 }); } catch (e) { errs.push("NAV " + e.message.split("\n")[0]); }
    await p.waitForTimeout(500);
    (await p.$$eval("a[href]", as => as.map(a => a.getAttribute("href"))).catch(() => []))
      .forEach(h => {
        if (!h || !h.startsWith("/")) return;
        const l = h.split("#")[0]; links.add(l);
        // نزور كمان صفحات الإدارة المرتبطة (ما عدا المقر 3D والتصدير/الخروج)
        if (/^\/admin\/[\w\/-]+$/.test(l) && !/hq|logout|export|download|backup|\/api\/|\.(csv|xlsx|pdf)/.test(l) && !seen.has(l)) { seen.add(l); pages.push(l); }
      });
    (await p.$$eval("form[action]", f => f.map(x => x.getAttribute("action"))).catch(() => [])).forEach(a => forms.add(a));
    const uniq = [...new Set(errs)];
    if (uniq.length) { fail++; console.log("❌ " + u + "\n   " + uniq.join("\n   ")); } else console.log("✅ " + u);
    await p.close();
  }
  for (const l of links) {
    const s = (await ctx.request.get(BASE + l, { maxRedirects: 0 })).status();
    if (s >= 400) { fail++; console.log("❌ رابط مكسور", l, s); }
  }
  // كل GET بدون باراميترات بوحدات الميزات لازم ما يرجّع 500 على قاعدة فاضية
  for (const s of SLUGS) {
    const code = fs.readFileSync(path.join(ROOT, "src/features", s + ".js"), "utf8");
    const routes = [...code.matchAll(/router\.get\(\s*["'`](\/[^"'`:]*)["'`]/g)].map(m => m[1]);
    for (const r of new Set(routes)) {
      if (/export|download|csv|xlsx|pdf|print/.test(r)) continue;
      const st = (await ctx.request.get(`${BASE}/admin/f-api/${s}${r}`, { timeout: 20000 }).catch(() => ({ status: () => 0 }))).status();
      if ((st >= 500 && st !== 503) || st === 0) { fail++; console.log(`❌ API ${st} GET /admin/f-api/${s}${r}`); }
    }
  }
  for (const a of forms) console.log("ℹ️ form action:", a);
  await b.close(); srv.kill();
  if (process.env.SHOW_LOG) console.log(log);
  console.log(fail ? `\n❌ فشل ${fail}` : "\n✅ كل صفحات الإدارة نظيفة");
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); srv.kill(); process.exit(1); });
