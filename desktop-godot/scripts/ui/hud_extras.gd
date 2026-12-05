extends Node
## Web-HQ parity features added to the HUD: approvals inbox, live notifications, meetings,
## voice (TTS playback + push-to-talk STT), Excel export download from chat, phone auto-refresh.
## Created by hud.gd: extras.setup(hud). tick(delta) is driven from hud.tick.

const UI := preload("res://scripts/ui/ui_kit.gd")
const P := "/admin/f-api/hq"

var hud: Node
var appr_list: VBoxContainer
var appr_btn: Button
var notif_since := 0
var _notif_t := 6.0
var _appr_t := 2.0
var _phone_t := 5.0
var _phone_list_t := 20.0
# meetings
var meet_body: VBoxContainer
var meet_list: VBoxContainer
var meet_scroll: ScrollContainer
var meet_input: LineEdit
var meet_topic: LineEdit
var meet_checks: Dictionary = {}
var meet_id := 0
var meet_attendees: Array = []
var meet_busy := false
# voice
var voice_on := false
var tts_player: AudioStreamPlayer
var mic_player: AudioStreamPlayer
var rec_effect: AudioEffectRecord
var mic_btn: Button
var recording := false

func setup(h: Node) -> void:
	hud = h
	notif_since = int(Time.get_unix_time_from_system() * 1000.0) - 3600000
	_build_approvals()
	_build_meeting()
	_build_voice()
	var hb: HBoxContainer = hud.clock_lbl.get_parent()
	var at := hb.get_child_count() - 2
	appr_btn = UI.button("✅ الموافقات", func() -> void: open_approvals(), 16, "الموافقات المعلّقة (N)")
	hb.add_child(appr_btn)
	hb.move_child(appr_btn, at)
	var mb := UI.button("🤝 اجتماع", func() -> void: open_meeting(), 16, "اجتماع مع الموظفين (M)")
	hb.add_child(mb)
	hb.move_child(mb, at + 1)

func _api() -> Node:
	return hud._api()

func _alive() -> bool:
	return is_instance_valid(hud) and hud.is_inside_tree()

# ───────────── approvals ─────────────
func _build_approvals() -> void:
	var vb: VBoxContainer = hud._make_panel("approvals", "✅ الموافقات المعلّقة", 560, 520)
	var sc := ScrollContainer.new()
	sc.size_flags_vertical = Control.SIZE_EXPAND_FILL
	sc.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	vb.add_child(sc)
	appr_list = VBoxContainer.new()
	appr_list.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	appr_list.add_theme_constant_override("separation", 8)
	sc.add_child(appr_list)
	vb.add_child(UI.button("🔄 تحديث", func() -> void: _load_approvals(), 15))

func open_approvals() -> void:
	if hud.touring:
		hud.stop_tour()
	hud.open_panel("approvals")
	_load_approvals()

func _load_approvals() -> void:
	var api := _api()
	if api == null:
		return
	hud._clear(appr_list)
	appr_list.add_child(UI.label("… تحميل", 14, UI.MUTED))
	var r: Dictionary = await api.get_json(P + "/approvals")
	if not _alive():
		return
	hud._clear(appr_list)
	var items: Array = r.get("items", []) if r.get("items") is Array else []
	_set_badge(items)
	if items.is_empty():
		appr_list.add_child(UI.label("👌 ما في شي بانتظار قرارك هلأ", 16, UI.OK))
		return
	for a in items:
		if not (a is Dictionary):
			continue
		var row := HBoxContainer.new()
		var l := UI.label("%s — %s" % [str(a.get("label", "")), UI.fmt_num(a.get("count", 0))], 16, UI.TEXT, "Medium", true)
		l.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		row.add_child(l)
		var link := str(a.get("link", ""))
		if link != "":
			row.add_child(UI.accent_button("فتح ↗", func() -> void: api.open_page(link)))
		appr_list.add_child(row)

func _set_badge(items: Array) -> void:
	var n := 0
	for a in items:
		if a is Dictionary:
			n += int(a.get("count", 0))
	if is_instance_valid(appr_btn):
		appr_btn.text = "✅ الموافقات" + (" 🔴 %d" % n if n > 0 else "")

# ───────────── notifications ─────────────
func _poll_notifications() -> void:
	var api := _api()
	if api == null:
		return
	var r: Dictionary = await api.get_json(P + "/notifications?since=%d" % notif_since)
	if not _alive() or not (r.get("items") is Array):
		return
	var newest := notif_since
	for it in r.items:
		if not (it is Dictionary):
			continue
		var at := int(it.get("at", 0))
		if at <= notif_since:
			continue
		newest = maxi(newest, at)
		var txt := str(it.get("text", it.get("body", it.get("title", ""))))
		var icon: String = {"order": "🛒 ", "stock": "📦 ", "handoff": "💬 "}.get(str(it.get("kind", "")), "🔔 ")
		if txt != "":
			hud.toast(icon + txt, 5.0, UI.ACCENT_2)
	notif_since = newest

func _poll_approvals_badge() -> void:
	var api := _api()
	if api == null:
		return
	var r: Dictionary = await api.get_json(P + "/approvals")
	if _alive() and r.get("items") is Array:
		_set_badge(r.items)

# ───────────── meetings ─────────────
func _build_meeting() -> void:
	meet_body = hud._make_panel("meeting", "🤝 اجتماع", 760, 680)
	open_setup_view()

func open_setup_view() -> void:
	meet_id = 0
	while meet_body.get_child_count() > 2:
		var c := meet_body.get_child(2)
		meet_body.remove_child(c)
		c.queue_free()
	meet_topic = LineEdit.new()
	meet_topic.placeholder_text = "موضوع الاجتماع (مثلاً: خطة مبيعات الأسبوع)"
	meet_topic.custom_minimum_size.y = 42
	meet_body.add_child(meet_topic)
	meet_body.add_child(UI.label("اختر الحضور:", 15, UI.MUTED))
	var sc := ScrollContainer.new()
	sc.size_flags_vertical = Control.SIZE_EXPAND_FILL
	meet_body.add_child(sc)
	var grid := GridContainer.new()
	grid.columns = 3
	grid.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	sc.add_child(grid)
	meet_checks.clear()
	for e in hud._employees():
		var cb := CheckBox.new()
		cb.text = "%s · %s" % [e.get("name", ""), e.get("role", "")]
		cb.focus_mode = Control.FOCUS_NONE
		cb.custom_minimum_size.x = 230
		grid.add_child(cb)
		meet_checks[str(e.get("id", ""))] = cb
	var row := HBoxContainer.new()
	row.add_child(UI.accent_button("▶ ابدأ الاجتماع", func() -> void: _start_meeting()))
	row.add_child(UI.button("📜 الاجتماعات السابقة", func() -> void: _past_meetings(), 15))
	meet_body.add_child(row)

func open_meeting() -> void:
	if hud.touring:
		hud.stop_tour()
	hud.open_panel("meeting")

func _start_meeting() -> void:
	if meet_busy:
		return
	var att: Array = []
	for id in meet_checks:
		if (meet_checks[id] as CheckBox).button_pressed:
			att.append(id)
	var topic := meet_topic.text.strip_edges()
	if att.is_empty() or topic == "":
		hud.toast("اكتب الموضوع واختر موظف واحد على الأقل", 2.5, UI.DANGER)
		return
	meet_attendees = att
	while meet_body.get_child_count() > 2:
		var c := meet_body.get_child(2)
		meet_body.remove_child(c)
		c.queue_free()
	meet_body.add_child(UI.label("📌 " + topic, 17, UI.ACCENT, "SemiBold", true))
	meet_scroll = ScrollContainer.new()
	meet_scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	meet_scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	meet_body.add_child(meet_scroll)
	meet_list = VBoxContainer.new()
	meet_list.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	meet_list.add_theme_constant_override("separation", 8)
	meet_scroll.add_child(meet_list)
	var row := HBoxContainer.new()
	meet_input = LineEdit.new()
	meet_input.placeholder_text = "قول شي للحضور…"
	meet_input.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	meet_input.text_submitted.connect(func(_t: String) -> void: _meeting_say())
	row.add_child(meet_input)
	row.add_child(UI.accent_button("إرسال", func() -> void: _meeting_say()))
	row.add_child(UI.button("⏹ إنهاء", func() -> void: _end_meeting(), 15))
	meet_body.add_child(row)
	meet_busy = true
	var wait := UI.label("… الحضور عم يحضّروا", 14, UI.MUTED)
	meet_list.add_child(wait)
	var r: Dictionary = await _api().post_json(P + "/meeting", {"topic": topic, "attendees": att})
	meet_busy = false
	if not _alive() or not is_instance_valid(meet_list):
		return
	wait.queue_free()
	if r.get("ok", false) != true:
		meet_list.add_child(UI.label("❌ " + str(r.get("error", "تعذّر بدء الاجتماع")), 15, UI.DANGER, "Regular", true))
		return
	meet_id = int(r.get("id", 0))
	_render_replies(r.get("attendees", []))

func _emp_name(id: String) -> String:
	for e in hud._employees():
		if str(e.get("id", "")) == id:
			return str(e.get("name", id))
	return id

func _render_replies(arr: Variant) -> void:
	if not (arr is Array):
		return
	for rp in arr:
		if not (rp is Dictionary):
			continue
		var pc := PanelContainer.new()
		pc.add_theme_stylebox_override("panel", UI.box(Color(1, 1, 1, 0.07), 12, Color(1, 1, 1, 0.05), 10))
		var vb := VBoxContainer.new()
		pc.add_child(vb)
		vb.add_child(UI.label(_emp_name(str(rp.get("id", ""))), 13, UI.ACCENT_2, "SemiBold"))
		var sp := str(rp.get("speech", ""))
		vb.add_child(UI.label(sp, 15, UI.TEXT, "Regular", true))
		if rp.get("items") is Array:
			for it in rp.items:
				var t: String = str(it.get("text", it)) if it is Dictionary else str(it)
				vb.add_child(UI.label("• " + t, 13, UI.MUTED, "Regular", true))
		meet_list.add_child(pc)
		if voice_on and sp != "":
			await speak(str(rp.get("id", "")), sp)
			if not is_instance_valid(meet_list):
				return
	hud._scroll_bottom(meet_scroll)

func _meeting_say() -> void:
	if meet_busy or meet_id == 0:
		return
	var t := meet_input.text.strip_edges()
	if t == "":
		return
	meet_input.text = ""
	var me := UI.label("🧑‍💼 أنت: " + t, 15, UI.ACCENT, "Medium", true)
	meet_list.add_child(me)
	meet_busy = true
	var r: Dictionary = await _api().post_json(P + "/meeting/%d/say" % meet_id, {"text": t, "attendees": meet_attendees, "to": "all"})
	meet_busy = false
	if not _alive() or not is_instance_valid(meet_list):
		return
	if r.get("ok", false) != true:
		meet_list.add_child(UI.label("❌ " + str(r.get("error", "تعذّر")), 14, UI.DANGER))
		return
	_render_replies(r.get("replies", []))

func _end_meeting() -> void:
	if meet_id > 0:
		_api().post_json(P + "/meeting/%d/end" % meet_id, {})
		hud.toast("✅ انتهى الاجتماع وانحفظ المحضر", 3.0, UI.OK)
	open_setup_view()

func _past_meetings() -> void:
	var r: Dictionary = await _api().get_json(P + "/meetings")
	if not _alive():
		return
	var items: Array = r.get("items", []) if r.get("items") is Array else []
	if items.is_empty():
		hud.toast("ما في اجتماعات سابقة", 2.5)
		return
	var lines: PackedStringArray = []
	for m in items.slice(0, 8):
		lines.append("• %s (%s)" % [str(m.get("topic", "")), UI.time_ago(m.get("created_at", 0))])
	hud.toast("📜 آخر الاجتماعات:\n" + "\n".join(lines), 8.0)

# ───────────── voice ─────────────
func _build_voice() -> void:
	tts_player = AudioStreamPlayer.new()
	add_child(tts_player)
	var idx := AudioServer.get_bus_index("Record")
	if idx == -1:
		AudioServer.add_bus()
		idx = AudioServer.bus_count - 1
		AudioServer.set_bus_name(idx, "Record")
		AudioServer.set_bus_mute(idx, true)
		AudioServer.add_bus_effect(idx, AudioEffectRecord.new())
	rec_effect = AudioServer.get_bus_effect(idx, 0) as AudioEffectRecord
	# chat panel: voice toggle + push-to-talk mic button
	var row: HBoxContainer = hud.chat_input.get_parent()
	mic_btn = UI.button("🎤", func() -> void: toggle_record(), 18, "سجّل سؤالك بصوتك (اضغط مرة للبدء ومرة للإرسال)")
	row.add_child(mic_btn)
	var vt := UI.button("🔇", Callable(), 18, "قراءة الردود بصوت الموظف")
	vt.pressed.connect(func() -> void:
		voice_on = not voice_on
		vt.text = "🔊" if voice_on else "🔇"
		if not voice_on and tts_player.playing:
			tts_player.stop())
	row.add_child(vt)

func speak(emp_id: String, text: String) -> void:
	var api := _api()
	if api == null or api.offline or text.strip_edges() == "":
		return
	var b: PackedByteArray = await api.post_bytes(P + "/tts", {"employee": emp_id, "text": text.left(900)})
	if b.is_empty() or not _alive():
		return
	var s := AudioStreamMP3.new()
	s.data = b
	tts_player.stream = s
	tts_player.play()
	await tts_player.finished

func on_answer(emp_id: String, r: Dictionary, ans: String) -> void:
	if r.get("facts") != null and str(r.get("facts")) != "":
		hud._bubble("sys", "📊 " + str(r.get("facts")))
	var x: Variant = r.get("export")
	if x is Dictionary and str(x.get("xlsx_url", "")) != "":
		_export_card(x)
	var f: Variant = r.get("file")
	if f is Dictionary and str(f.get("url", "")) != "":
		var fb := UI.accent_button("📎 " + str(f.get("name", "ملف")) + " — تنزيل", func() -> void: download(str(f.get("url")), str(f.get("name", "file"))))
		hud.chat_list.add_child(fb)
	if voice_on:
		speak(emp_id, ans)

func _export_card(x: Dictionary) -> void:
	var pc := PanelContainer.new()
	pc.add_theme_stylebox_override("panel", UI.box(Color(UI.OK, 0.12), 14, Color(UI.OK, 0.5), 12))
	var vb := VBoxContainer.new()
	pc.add_child(vb)
	vb.add_child(UI.label("📤 قائمة جاهزة: %s سطر" % UI.fmt_num(x.get("count", 0)), 15, UI.OK, "SemiBold"))
	var row := HBoxContainer.new()
	var url := str(x.get("xlsx_url", ""))
	row.add_child(UI.accent_button("⬇️ تنزيل ملف إكسل", func() -> void: download(url, "orders.xlsx"), UI.OK))
	var txt := str(x.get("text", ""))
	if txt != "":
		row.add_child(UI.button("📋 نسخ", func() -> void:
			DisplayServer.clipboard_set(txt)
			hud.toast("✅ انتسخت القائمة", 2.0, UI.OK), 15))
	vb.add_child(row)
	hud.chat_list.add_child(pc)
	hud._scroll_bottom(hud.chat_scroll)

## Downloads a server file (relative "x?y" path under /admin/f-api/hq or absolute "/..." path) to Downloads.
func download(path: String, fname: String) -> void:
	var api := _api()
	if api == null or api.offline:
		hud.toast("التنزيل بحتاج اتصال بالسيرفر", 2.5, UI.DANGER)
		return
	var full := path if path.begins_with("/") or path.begins_with("http") else P + "/" + path
	if full.begins_with("http"):
		OS.shell_open(full)
		return
	hud.toast("⏳ عم ينزل الملف…", 2.0)
	var b: PackedByteArray = await api.get_bytes(full)
	if not _alive():
		return
	if b.is_empty():
		hud.toast("❌ تعذّر تنزيل الملف", 3.0, UI.DANGER)
		return
	var dir := OS.get_system_dir(OS.SYSTEM_DIR_DOWNLOADS)
	if dir == "":
		dir = OS.get_user_data_dir()
	var stamp := Time.get_datetime_string_from_system().replace(":", "-").replace("T", "_")
	var base := fname.get_basename() + "-" + stamp + "." + (fname.get_extension() if fname.get_extension() != "" else "xlsx")
	var out := dir.path_join(base)
	var fa := FileAccess.open(out, FileAccess.WRITE)
	if fa == null:
		hud.toast("❌ ما قدرت أحفظ الملف", 3.0, UI.DANGER)
		return
	fa.store_buffer(b)
	fa.close()
	hud.toast("✅ نزل «%s» على مجلد التنزيلات" % base, 5.0, UI.OK)
	OS.shell_show_in_file_manager(out)

func toggle_record() -> void:
	if hud.chat_emp.is_empty():
		return
	if not recording:
		if mic_player == null:
			mic_player = AudioStreamPlayer.new()
			mic_player.stream = AudioStreamMicrophone.new()
			mic_player.bus = "Record"
			add_child(mic_player)
		mic_player.play()
		rec_effect.set_recording_active(true)
		recording = true
		mic_btn.text = "⏺"
		hud.toast("🎤 عم سجّل… اضغط ⏺ لما تخلص", 3.0, UI.DANGER)
		return
	recording = false
	mic_btn.text = "🎤"
	rec_effect.set_recording_active(false)
	mic_player.stop()
	var wav: AudioStreamWAV = rec_effect.get_recording()
	if wav == null or wav.data.size() < 2000:
		hud.toast("ما وصل صوت — تأكد من المايك", 3.0, UI.DANGER)
		return
	var tmp := OS.get_user_data_dir().path_join("stt.wav")
	wav.save_to_wav(tmp)
	var bytes := FileAccess.get_file_as_bytes(tmp)
	hud.toast("⏳ عم حوّل الصوت لنص…", 2.0)
	var r: Dictionary = await _api().post_raw(P + "/stt", bytes, "audio/wav")
	if not _alive():
		return
	var t := str(r.get("text", "")).strip_edges()
	if t == "":
		hud.toast("❌ " + str(r.get("error", "ما فهمت الصوت")), 3.0, UI.DANGER)
		return
	hud.chat_input.text = t
	hud._send_chat()

# ───────────── per-frame ─────────────
func tick(delta: float) -> void:
	_notif_t -= delta
	if _notif_t <= 0.0:
		_notif_t = 30.0
		_poll_notifications()
	_appr_t -= delta
	if _appr_t <= 0.0:
		_appr_t = 60.0
		_poll_approvals_badge()
	var phone: Control = hud.panels.get("phone")
	if phone and phone.visible:
		if hud.phone_thread != "":
			_phone_t -= delta
			if _phone_t <= 0.0:
				_phone_t = 5.0
				_refresh_thread(hud.phone_thread)
		else:
			_phone_list_t -= delta
			if _phone_list_t <= 0.0:
				_phone_list_t = 20.0
				hud._phone_threads()
	else:
		_phone_t = 5.0
		_phone_list_t = 20.0

func _refresh_thread(id: String) -> void:
	var r: Dictionary = await _api().get_json(P + "/phone/thread/" + id.uri_encode())
	if not _alive() or hud.phone_thread != id or not (r.get("messages") is Array):
		return
	var n: int = (r.messages as Array).size()
	if n != int(get_meta("last_n_" + id, -1)):
		set_meta("last_n_" + id, n)
		hud._render_phone_msgs(r.messages)
