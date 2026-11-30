// ═══════════════════════════════════════════════════════════
// 🏢 مقر الشركة — برنامج سطح المكتب
// نافذة مستقلة بتفتح نفس النظام الحقيقي (نفس البيانات والطلبات والصلاحيات)،
// مع حفظ تسجيل الدخول والشخصيات المخزّنة، وإذن المايك تلقائياً لموقعك فقط.
// ═══════════════════════════════════════════════════════════
const { app, BrowserWindow, Menu, shell, session, ipcMain, dialog } = require("electron");
const path = require("node:path");
const fs = require("node:fs");

const DEFAULT_URL = "https://ajban-bot.onrender.com";
const cfgFile = () => path.join(app.getPath("userData"), "config.json");
function loadCfg() { try { return { url: DEFAULT_URL, ...JSON.parse(fs.readFileSync(cfgFile(), "utf8")) }; } catch { return { url: DEFAULT_URL }; } }
function saveCfg(c) { fs.mkdirSync(path.dirname(cfgFile()), { recursive: true }); fs.writeFileSync(cfgFile(), JSON.stringify(c, null, 2)); }
let cfg = null, win = null;
const origin = () => { try { return new URL(cfg.url).origin; } catch { return DEFAULT_URL; } };

// أداء الرسوم ثلاثية الأبعاد: استعمال كرت الشاشة دايماً، وما في إبطاء بالخلفية
app.commandLine.appendSwitch("ignore-gpu-blocklist");
app.commandLine.appendSwitch("enable-gpu-rasterization");
app.commandLine.appendSwitch("enable-zero-copy");
app.commandLine.appendSwitch("disable-background-timer-throttling");
app.commandLine.appendSwitch("force_high_performance_gpu");
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
app.commandLine.appendSwitch("enable-features", "CanvasOopRasterization");

// ⚡ أولوية أعلى للرسم وكرت الشاشة عند ويندوز (فوق العادي، مش «حرجة» عشان الجهاز ما يعلق)
const os = require("node:os");
function boostPriority() {
  try {
    for (const m of app.getAppMetrics()) if (["GPU", "Tab", "Browser"].includes(m.type)) { try { os.setPriority(m.pid, os.constants.priority.PRIORITY_ABOVE_NORMAL); } catch {} }
  } catch {}
}

if (!app.requestSingleInstanceLock()) app.quit();
app.on("second-instance", () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

function openSettings(parent) {
  const w = new BrowserWindow({ parent, modal: !!parent, width: 520, height: 300, resizable: false, title: "إعدادات البرنامج", autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, preload: undefined } });
  w.loadFile(path.join(__dirname, "settings.html"), { query: { url: cfg.url } });
  w.webContents.on("will-navigate", (e, u) => {
    // settings.html بيبعت العنوان الجديد كـ hash بدل ما نفتح صلاحيات Node للصفحة
    e.preventDefault();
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
      { label: "عنوان الموقع…", click: () => openSettings(win) },
      { label: "مسح البيانات المحفوظة (تسجيل خروج)", click: async () => { await ses.clearStorageData(); win.loadURL(cfg.url + "/admin/login"); } },
      { type: "separator" },
      { label: "خروج", role: "quit" }
    ] }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(tpl));
  win.loadURL(cfg.url + "/admin/hq");
}

app.whenReady().then(() => { cfg = loadCfg(); createWindow(); });
app.on("window-all-closed", () => app.quit());
