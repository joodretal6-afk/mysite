// ═══════════════════════════════════════════════════════════
// 🏢 مقر الشركة — برنامج سطح المكتب
// نافذة مستقلة بتفتح نفس النظام الحقيقي (نفس البيانات والطلبات والصلاحيات)،
// مع حفظ تسجيل الدخول والشخصيات المخزّنة، وإذن المايك تلقائياً لموقعك فقط.
// ═══════════════════════════════════════════════════════════
const { app, BrowserWindow, Menu, shell, session, ipcMain, dialog, Notification } = require("electron");
const path = require("node:path");
const fs = require("node:fs");

const DEFAULT_URL = "https://ajban-bot.onrender.com";
const cfgFile = () => path.join(app.getPath("userData"), "config.json");
function loadCfg() { try { return { url: DEFAULT_URL, ...JSON.parse(fs.readFileSync(cfgFile(), "utf8")) }; } catch { return { url: DEFAULT_URL }; } }
function saveCfg(c) { fs.mkdirSync(path.dirname(cfgFile()), { recursive: true }); fs.writeFileSync(cfgFile(), JSON.stringify(c, null, 2)); }
let cfg = null, win = null;
const origin = () => { try { return new URL(cfg.url).origin; } catch { return DEFAULT_URL; } };

// أداء الرسوم ثلاثية الأبعاد: استعمال كرت الشاشة دايماً، وما في إبطاء بالخلفية
// (شلنا enable-zero-copy و CanvasOopRasterization: بيعملوا شاشة بيضا مع بعض تعريفات كروت الشاشة)
const bootCfg = (() => { try { return JSON.parse(fs.readFileSync(path.join(app.getPath("userData"), "config.json"), "utf8")); } catch { return {}; } })();
if (bootCfg.gpuSafe) {
  // وضع آمن بعد انهيارات متكررة لكرت الشاشة: بدون تجاوز القائمة السوداء للتعريفات
  app.commandLine.appendSwitch("disable-gpu-rasterization");
} else {
  app.commandLine.appendSwitch("ignore-gpu-blocklist");
  app.commandLine.appendSwitch("force_high_performance_gpu");
}
app.commandLine.appendSwitch("disable-background-timer-throttling");
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

// ⚡ أولوية أعلى للرسم وكرت الشاشة عند ويندوز (فوق العادي، مش «حرجة» عشان الجهاز ما يعلق)
const os = require("node:os");
function boostPriority() {
  try {
    for (const m of app.getAppMetrics()) if (["GPU", "Tab", "Browser"].includes(m.type)) { try { os.setPriority(m.pid, os.constants.priority.PRIORITY_ABOVE_NORMAL); } catch {} }
  } catch {}
}

if (!app.requestSingleInstanceLock()) app.quit();
app.on("second-instance", () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

// ⬇️ التنزيلات: كل ملف مرفق (PDF، Excel، CSV…) بينحفظ مباشرة بمجلد التنزيلات بدون نافذة «حفظ باسم»
//    (ملفات PDF اللي بتنفتح كصفحة عادية — بدون attachment — بتضل تنعرض جوّا البرنامج متل ما هي)
const downloadDir = () => { const d = cfg && cfg.downloadDir; try { if (d && fs.statSync(d).isDirectory()) return d; } catch {} return app.getPath("downloads"); };
function uniquePath(dir, name) {
  const clean = String(name || "file").replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").trim() || "file";
  const ext = path.extname(clean), base = clean.slice(0, clean.length - ext.length);
  let p = path.join(dir, clean), i = 1;
  while (fs.existsSync(p) || reserved.has(p)) p = path.join(dir, `${base} (${i++})${ext}`);
  return p;
}
const reserved = new Set();   // أسماء محجوزة لتنزيلات لسا شغالة (عشان ما يتصادم ملفين بنفس الاسم)
function setupDownloads(ses) {
  ses.on("will-download", (e, item) => {
    const dir = downloadDir();
    try { fs.mkdirSync(dir, { recursive: true }); } catch {}
    // 📂 «فتح» من المقر: اسم الملف بينتهي بـ ".open.pdf" / ".open.xlsx" ⇒ منشيل العلامة ومنفتح الملف بعد التنزيل
    const raw = item.getFilename(), autoOpen = /\.open\.(pdf|xlsx)$/i.test(raw);
    const target = uniquePath(dir, autoOpen ? raw.replace(/\.open(\.(pdf|xlsx))$/i, "$1") : raw);
    reserved.add(target);
    item.setSavePath(target);   // بدون نافذة حفظ
    item.once("done", (ev, state) => {
      reserved.delete(target);
      const name = path.basename(target);
      if (state !== "completed") {
        if (state === "interrupted" && Notification.isSupported()) new Notification({ title: "فشل التنزيل", body: name }).show();
        return;
      }
      if (autoOpen) { shell.openPath(target).then(err => { if (err && Notification.isSupported()) new Notification({ title: "تعذّر فتح الملف", body: err }).show(); }); return; }
      if (Notification.isSupported()) {
        const n = new Notification({ title: "تم تنزيل الملف: " + name, body: "اضغط لفتح الملف", actions: [{ type: "button", text: "إظهار في المجلد" }] });
        n.on("click", () => shell.openPath(target));
        n.on("action", () => shell.showItemInFolder(target));
        n.show();
      } else if (win && !win.isDestroyed()) {
        dialog.showMessageBox(win, { type: "info", title: "تم التنزيل", message: "تم تنزيل الملف: " + name, buttons: ["فتح الملف", "إظهار في المجلد", "إغلاق"], cancelId: 2 })
          .then(({ response }) => { if (response === 0) shell.openPath(target); else if (response === 1) shell.showItemInFolder(target); });
      }
    });
  });
}

function openSettings(parent) {
  const w = new BrowserWindow({ parent, modal: !!parent, width: 520, height: 420, resizable: false, title: "إعدادات البرنامج", autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, preload: undefined } });
  w.loadFile(path.join(__dirname, "settings.html"), { query: { url: cfg.url, dl: downloadDir() } });
  w.webContents.on("will-navigate", async (e, u) => {
    // settings.html بيبعت العنوان الجديد كـ hash بدل ما نفتح صلاحيات Node للصفحة
    e.preventDefault();
    let sp = null; try { sp = new URL(u).searchParams; } catch {}
    if (sp && sp.has("pickdir")) {
      const r = await dialog.showOpenDialog(w, { title: "اختر مجلد التنزيلات", defaultPath: downloadDir(), properties: ["openDirectory", "createDirectory"] });
      if (!r.canceled && r.filePaths[0]) { cfg.downloadDir = r.filePaths[0]; saveCfg(cfg); }
      w.webContents.executeJavaScript(`setDl(${JSON.stringify(downloadDir())})`).catch(() => {});
      return;
    }
    if (sp && sp.has("resetdir")) { delete cfg.downloadDir; saveCfg(cfg); w.webContents.executeJavaScript(`setDl(${JSON.stringify(downloadDir())})`).catch(() => {}); return; }
    if (sp && sp.has("opendir")) { shell.openPath(downloadDir()); return; }
    try { const q = new URL(u).searchParams.get("save"); if (q) { const nu = new URL(q); if (!/^https?:$/.test(nu.protocol)) throw 0; cfg.url = nu.origin; saveCfg(cfg); w.close(); if (win) win.loadURL(cfg.url + "/admin/hq"); } }
    catch { dialog.showErrorBox("عنوان غير صحيح", "اكتب عنوان كامل يبدأ بـ https://"); }
  });
}

function createWindow() {
  const ses = session.fromPartition("persist:company-hq");   // بيحفظ الدخول والكاش والشخصيات
  // المايك (للحكي مع الموظفين) والقفل على الماوس (للمشي) — لموقعك فقط
  ses.setPermissionRequestHandler((wc, perm, cb, details) => {
    const okOrigin = String(details.requestingUrl || wc.getURL()).startsWith(origin());
    cb(okOrigin && ["media", "microphone", "pointerLock", "fullscreen", "clipboard-sanitized-write"].includes(perm));
  });
  setupDownloads(ses);   // نفس الجلسة لكل النوافذ والـ iframes والنوافذ المفتوحة بـ window.open
  ses.setPermissionCheckHandler((wc, perm, reqOrigin) => String(reqOrigin || "").startsWith(origin()) && ["media", "microphone", "pointerLock", "fullscreen"].includes(perm));

  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1024, minHeight: 640, show: false, backgroundColor: "#0b0d12",
    title: "مقر الشركة", icon: path.join(__dirname, "build", "icon.png"), autoHideMenuBar: true,
    webPreferences: { partition: "persist:company-hq", contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false, spellcheck: false }
  });
  win.once("ready-to-show", () => { win.maximize(); win.show(); boostPriority(); });
  win.webContents.on("did-finish-load", boostPriority);

  // روابط خارجية (ماسنجر، فيسبوك…) بتنفتح بالمتصفح؛ صفحات النظام بنافذة جوّا البرنامج
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(origin())) return { action: "allow", overrideBrowserWindowOptions: { autoHideMenuBar: true, webPreferences: { partition: "persist:company-hq", contextIsolation: true, sandbox: true } } };
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => { if (!url.startsWith(origin()) && /^https?:/.test(url)) { e.preventDefault(); shell.openExternal(url); } });
  win.webContents.on("did-fail-load", (e, code, desc, url, isMain) => {
    if (isMain && code !== -3) win.loadFile(path.join(__dirname, "offline.html"), { query: { url: cfg.url, err: desc } });
  });
  win.webContents.on("before-input-event", (e, input) => {
    if (input.type !== "keyDown") return;
    if (input.key === "F11") { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); }
    if (input.key === "F5" || (input.control && input.key.toLowerCase() === "r")) { win.webContents.reload(); e.preventDefault(); }
    if (input.control && input.shift && input.key.toLowerCase() === "i") { win.webContents.toggleDevTools(); e.preventDefault(); }
  });

  const tpl = [
    { label: "البرنامج", submenu: [
      { label: "مقر الشركة (3D)", accelerator: "CmdOrCtrl+H", click: () => win.loadURL(cfg.url + "/admin/hq") },
      { label: "النظام التقليدي", click: () => win.loadURL(cfg.url + "/admin") },
      { type: "separator" },
      { label: "إعادة تحميل", accelerator: "F5", click: () => win.webContents.reload() },
      { label: "ملء الشاشة", accelerator: "F11", click: () => win.setFullScreen(!win.isFullScreen()) },
      { label: "الإعدادات (عنوان الموقع ومجلد التنزيلات)…", click: () => openSettings(win) },
      { label: "فتح مجلد التنزيلات", click: () => shell.openPath(downloadDir()) },
      { label: "وضع الرسم الآمن (لو الشاشة بتصير بيضا)", type: "checkbox", checked: !!cfg.gpuSafe, click: (it) => { cfg.gpuSafe = it.checked; saveCfg(cfg); app.relaunch(); app.exit(0); } },
      { label: "مسح البيانات المحفوظة (تسجيل خروج)", click: async () => { await ses.clearStorageData(); win.loadURL(cfg.url + "/admin/login"); } },
      { type: "separator" },
      { label: "خروج", role: "quit" }
    ] }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(tpl));
  win.loadURL(cfg.url + "/admin/hq");
}

// 🛟 لو انهار الرسم أو كرت الشاشة: منعيد تحميل النافذة بدل الشاشة البيضا،
//    ولو تكرر 3 مرات خلال 10 دقائق منحوّل للوضع الآمن من التشغيل الجاي.
const crashes = [];
function onGpuTrouble(reason) {
  const now = Date.now(); crashes.push(now); while (crashes.length && now - crashes[0] > 600000) crashes.shift();
  if (crashes.length >= 3 && !cfg.gpuSafe) {
    cfg.gpuSafe = true; saveCfg(cfg);
    dialog.showMessageBox({ type: "warning", title: "كرت الشاشة", message: "كرت الشاشة انهار أكثر من مرة. البرنامج رح يعيد التشغيل بالوضع الآمن.", detail: String(reason || "") }).then(() => { app.relaunch(); app.exit(0); });
    return;
  }
  if (win && !win.isDestroyed()) setTimeout(() => { try { win.webContents.reload(); } catch {} }, 800);
}
app.on("child-process-gone", (e, d) => { if (d.type === "GPU" && d.reason !== "clean-exit") onGpuTrouble("GPU: " + d.reason); });
app.on("render-process-gone", (e, wc, d) => { if (d.reason !== "clean-exit") onGpuTrouble("Renderer: " + d.reason); });

app.whenReady().then(() => { cfg = loadCfg(); createWindow(); });
app.on("window-all-closed", () => app.quit());
