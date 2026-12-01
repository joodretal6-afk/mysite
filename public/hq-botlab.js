// ═══════════════════════════════════════════════════════════
// 🎓 غرفة تعليم البوت + 📋 مشاكل الطلبات الناقصة — واجهة المقر
// ملف مستقل (بينحمّل من features-hq.html بسطر واحد):
//   • زر 📋 عائم ⇒ لوحة المشاكل + زر «متابعة الطلبات الناقصة» (خطة ⇒ تأكيد ⇒ إرسال)
//   • أدوات الصوت اللحظي (bot_* و followup_*) ⇒ window.__hqBotlabTool
//   • تنبيه التنفيذ الفوري مع «تراجع» ⇒ window.__hqBotlabExecuted
// ═══════════════════════════════════════════════════════════
(function () {
  const API = "/admin/f-api/hq";
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  async function call(path, body, method) {
    try {
      const r = await fetch(API + path, body === undefined && !method ? {} : { method: method || "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
      return await r.json();
    } catch { return { ok: false, error: "تعذّر الاتصال بالنظام" }; }
  }
  function note(text, undo) {
    const host = document.getElementById("toasts") || document.body;
    const d = document.createElement("div"); d.className = "toast"; d.textContent = text + " ";
    if (undo) {
      const b = document.createElement("button"); b.className = "undo"; b.textContent = "↩️ تراجع";
      b.onclick = async () => { b.disabled = true; const j = await call(`/botlab/undo/${encodeURIComponent(undo)}`, {}); b.textContent = j.ok ? "✅ تراجعت" : "❌ " + (j.error || "فشل"); };
      d.appendChild(b);
    }
    host.prepend(d); setTimeout(() => d.remove(), 20000);
  }
  window.__hqBotlabExecuted = (summary, logId) => note("🎓 " + summary, logId || null);

  // ═══ أدوات الصوت اللحظي ═══
  window.__hqBotlabTool = async (emp, rt, callId, name, args, alive) => {
    rt.calls ||= new Set(); if (rt.calls.has(callId)) return; rt.calls.add(callId);
    const j = await call("/botlab/voice-tool", { employee: emp.id, name, args });
    if (j.ok && j.log_id) note("🎓 " + j.summary, j.log_id);
    else if (j.ok && name === "bot_test") note(`🧪 البوت رح يرد: ${j.reply || j.note || ""}`);
    else if (j.ok && j.summary) note("📋 " + j.summary);
    else if (!j.ok) note("⚠️ " + (j.error || "ما زبط"));
    if (name.startsWith("followup_") && panel.open) load();
    if (!alive() || !rt.dc || rt.dc.readyState !== "open") return;
    rt.dc.send(JSON.stringify({ type: "conversation.item.create", item: { type: "function_call_output", call_id: callId, output: JSON.stringify(j).slice(0, 6000) } }));
    const how = !j.ok ? "قول للمدير باختصار ليش ما زبط واسأله عن الناقص."
      : name === "bot_test" ? "احكي للمدير بجملتين شو البوت رح يرد على الزبون."
      : name.startsWith("bot_") ? "أكّد بجملة قصيرة (قبل ← بعد)، وبعدها نادِ bot_test برسالة زبون مناسبة عشان المدير يسمع الرد الجديد."
      : j.confirm_required ? "احكي للمدير الخطة (كم رح ينبعتلهم وكم برّا 24 ساعة) واسأله «أبعت؟». لا تبعت إلا بموافقة صريحة."
      : "أكّد للمدير بجملة قصيرة شو صار.";
    rt.dc.send(JSON.stringify({ type: "response.create", response: { instructions: how } }));
  };

  // ═══ 📋 لوحة مشاكل الطلبات الناقصة ═══
  const css = document.createElement("style");
  css.textContent = `#blFab{position:fixed;left:14px;bottom:86px;z-index:60;border:0;border-radius:22px;padding:9px 13px;background:#1f2a44;color:#fff;font:600 14px system-ui;box-shadow:0 4px 14px #0006;cursor:pointer}
#blFab b{background:#e5484d;border-radius:10px;padding:0 6px;margin-inline-start:4px}
#blPanel{position:fixed;inset:5% 5% auto 5%;max-height:88vh;overflow:auto;z-index:61;background:#111827;color:#e5e7eb;border-radius:14px;padding:14px;font:14px system-ui;direction:rtl;box-shadow:0 10px 40px #000a;display:none}
#blPanel.open{display:block}#blPanel h3{margin:0 0 8px}#blPanel button{border:0;border-radius:8px;padding:5px 9px;margin:2px;cursor:pointer;background:#374151;color:#fff}
#blPanel button.p{background:#2563eb}#blPanel button.g{background:#15803d}#blPanel .row{border:1px solid #374151;border-radius:10px;padding:8px;margin:6px 0}
#blPanel .row.rev{border-color:#f59e0b}#blPanel .m{opacity:.75;font-size:12px}#blPanel input{width:60%;padding:5px;border-radius:6px;border:1px solid #4b5563;background:#0b1220;color:#fff}
#blPanel .plan{background:#0b1220;border-radius:10px;padding:8px;margin:6px 0}`;
  document.head.appendChild(css);
  const fab = document.createElement("button"); fab.id = "blFab"; fab.innerHTML = "📋 مشاكل الطلبات الناقصة <b id=blCnt>0</b>";
  const box = document.createElement("div"); box.id = "blPanel";
  document.body.append(fab, box);
  const panel = { open: false };
  fab.onclick = () => { panel.open = !panel.open; box.classList.toggle("open", panel.open); if (panel.open) load(); };
  // ما نسرق مفاتيح الحركة من المشهد وإحنا بنكتب
  box.addEventListener("keydown", e => e.stopPropagation()); box.addEventListener("keyup", e => e.stopPropagation());

  async function load() {
    const j = await call("/followups");
    const items = (j && j.items) || [];
    const rev = items.filter(i => i.needs_review).length;
    document.getElementById("blCnt").textContent = rev;
    box.innerHTML = `<h3>📋 مشاكل الطلبات الناقصة <button data-x=close style="float:left">✕</button></h3>
      <div><input type=date id=blDate> <button class=p data-x=plan>📨 متابعة الطلبات الناقصة</button>
      ${j && j.running ? "<span class=m>⏳ في حملة شغّالة…</span>" : ""}</div><div id=blPlan></div>
      ${items.length ? "" : "<p class=m>ما في متابعات لسا.</p>"}
      ${items.map(i => `<div class="row ${i.needs_review ? "rev" : ""}" data-id=${i.id}>
        <div><b>${esc(i.page)}</b> — طلب #${esc(i.order_id)} (${esc(i.order || "")}) <span class=m>[${esc(i.status)}${i.category_label ? " · " + esc(i.category_label) : ""}]</span></div>
        <div>🧩 ${esc(i.problem_summary || (i.customer_reply ? "…بيتصنّف" : "ما ردّ لسا"))}</div>
        ${i.customer_reply ? `<div class=m>💬 الزبون: ${esc(i.customer_reply)}</div>` : ""}
        ${i.last_message ? `<div class=m>آخر رسالة (${i.last_message.direction === "in" ? "الزبون" : "إحنا"}): ${esc(String(i.last_message.body).slice(0, 160))}</div>` : ""}
        <div class=m>${i.in_window ? "✅ داخل نافذة 24 ساعة" : "⛔ برّا 24 ساعة — ممنوع الإرسال"}</div>
        <div><input placeholder="نص الرد أو تعليمات للبوت (مثلاً: قله التوصيل ببلاش اليوم)" data-in=${i.id}>
        <button class=p data-x=reply ${i.in_window ? "" : "disabled"}>رد</button>
        <button class=p data-x=bot ${i.in_window ? "" : "disabled"}>خلّي البوت يرد</button>
        <button class=g data-x=complete>أكمل الطلب</button><button data-x=ignore>تجاهل</button></div></div>`).join("")}`;
  }
  box.addEventListener("click", async (e) => {
    const b = e.target.closest("button[data-x]"); if (!b) return;
    const x = b.dataset.x, row = b.closest(".row"), id = row && row.dataset.id;
    const val = id ? (box.querySelector(`input[data-in="${id}"]`).value || "").trim() : "";
    if (x === "close") { panel.open = false; box.classList.remove("open"); return; }
    if (x === "plan") {
      const d = document.getElementById("blDate").value;
      const p = await call("/followups/campaign/plan" + (d ? "?date=" + encodeURIComponent(d) : ""));
      const el = document.getElementById("blPlan");
      el.innerHTML = `<div class=plan><div>${esc(p.summary || p.error)}</div>
        ${(p.skipped || []).map(s => `<div class=m>⛔ ${esc(s.page)} — طلب #${s.order_id}: ${esc(s.reason)}</div>`).join("")}
        ${(p.eligible || []).length ? `<div class=m>نموذج الرسالة: ${esc(p.eligible[0].message)}</div><button class=g data-x=send data-d="${esc(d)}">✅ أكّد وابعت لـ ${p.eligible.length}</button>` : ""}</div>`;
      return;
    }
    if (x === "send") {
      if (!confirm("أكيد؟ رح تنبعت رسالة متابعة للزباين داخل نافذة 24 ساعة بس.")) return;
      b.disabled = true; const r = await call("/followups/campaign/send", { date: b.dataset.d || undefined });
      note(r.ok !== false ? "📨 بلّشت الحملة: " + r.summary : "⚠️ " + r.error); setTimeout(load, 1500); return;
    }
    if (!id) return;
    let r;
    if (x === "reply") { if (!val) return note("اكتب نص الرد"); r = await call(`/followups/${id}/owner-reply`, { text: val }); }
    if (x === "bot") {
      if (!val) return note("اكتب تعليمات للبوت");
      const pv = await call(`/followups/${id}/preview`, { instruction: val });
      if (!pv.ok) return note("⚠️ " + pv.error);
      if (!confirm("البوت رح يبعت:\n\n" + pv.preview + "\n\nأبعت؟")) return;
      r = await call(`/followups/${id}/reply`, { text: pv.preview });
    }
    if (x === "complete") r = await call(`/followups/${id}/complete`, {});
    if (x === "ignore") r = await call(`/followups/${id}/ignore`, {});
    note(r && r.ok ? "✅ " + (r.summary || "تم") : "⚠️ " + ((r && r.error) || "ما زبط")); load();
  });
  // عدّاد خفيف كل دقيقة
  const tick = async () => { const j = await call("/followups?status=replied"); const c = document.getElementById("blCnt"); if (c && j && j.items) c.textContent = j.items.filter(i => i.needs_review).length; };
  tick(); setInterval(tick, 60000);
})();
