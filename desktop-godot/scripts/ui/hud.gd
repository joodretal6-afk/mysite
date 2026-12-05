extends Node
## HQ HUD: dark-glass Arabic RTL interface. Top bar (directory, phone, secretary, settings,
## photo mode, tour), minimap, interaction prompt, toasts, Esc menu, department panel,
## employee chat with approval cards, and the manager's phone.
## Contract: setup(world, registry) + tick(delta). Exposed via world.get_meta("hud").

const UI := preload("res://scripts/ui/ui_kit.gd")
const ASK_PATH := "/admin/f-api/hq/ask"
const FEED_PATH := "/admin/f-api/hq/magic/feed"
const NORTH := ["marketing", "ads", "sales", "service", "crm", "export", "staff", "meeting", "executive"]
const SOUTH := ["warehouse", "procurement", "shipping", "accounting", "operations", "hr", "tech", "botlab", "development", "games"]

var world: Node3D
var registry: Dictionary = {}
var layer: CanvasLayer
var root: Control
var topbar: PanelContainer
var clock_lbl: Label
var today_lbl: Label
var prompt_box: PanelContainer
var prompt_lbl: Label
var crosshair: Control
var minimap: Control
var toasts: VBoxContainer
var hint_lbl: Label
var dim: ColorRect

var panels: Dictionary = {}            # name -> Control
var dept_panel: PanelContainer
var dept_body: VBoxContainer

# chat state
var chat_emp: Dictionary = {}
var chat_history: Array = []
var chat_scroll: ScrollContainer
var chat_list: VBoxContainer
var chat_input: LineEdit
var chat_title: Label
var chat_sub: Label
var chat_busy := false

# phone state
var phone_list: VBoxContainer
var phone_scroll: ScrollContainer
var phone_title: Label
var phone_input_row: HBoxContainer
var phone_input: LineEdit
var phone_thread := ""
var phone_back: Button

# misc
var photo_mode := false
var photo_hint: Label
var touring := false
var _tour_token := 0
var _feed: Dictionary = {}
var _feed_t := 3.0
var _seen_events: Dictionary = {}
var _mm_t := 0.0
var _clock_t := 0.0
var _room_id := ""
var extras: Node

# ───────────────────────── setup ─────────────────────────
func setup(w: Node3D, reg: Dictionary) -> void:
	world = w
	registry = reg
	world.set_meta("hud", self)
	layer = CanvasLayer.new()
	layer.name = "HudLayer"
	layer.layer = 10
	add_child(layer)
	root = Control.new()
	root.name = "Root"
	root.set_anchors_preset(Control.PRESET_FULL_RECT)
	root.mouse_filter = Control.MOUSE_FILTER_IGNORE
	root.theme = UI.theme()
	root.layout_direction = Control.LAYOUT_DIRECTION_RTL
	layer.add_child(root)
	_build_crosshair()
	_build_topbar()
	_build_minimap()
	_build_prompt()
	_build_toasts()
	_build_dept_panel()
	dim = ColorRect.new()
	dim.color = Color(0, 0, 0, 0.35)
	dim.set_anchors_preset(Control.PRESET_FULL_RECT)
	dim.visible = false
	dim.mouse_filter = Control.MOUSE_FILTER_STOP
	dim.gui_input.connect(func(ev: InputEvent) -> void:
		if ev is InputEventMouseButton and ev.pressed and ev.button_index == MOUSE_BUTTON_LEFT:
			close_panels())
	root.add_child(dim)
	_build_directory()
	_build_settings()
	_build_chat()
	_build_phone()
	_build_menu()
	_build_photo_hint()
	extras = preload("res://scripts/ui/hud_extras.gd").new()
	extras.name = "Extras"
	add_child(extras)
	extras.setup(self)
	var p := _player()
	if p:
		if p.has_signal("focus_changed"):
			p.focus_changed.connect(_on_focus)
		if p.has_signal("room_changed"):
			p.room_changed.connect(_on_room)
	_update_clock()
	_refresh_feed()
	toast("أهلاً بك في المقر 👋 — اضغط Tab للدليل، E للتفاعل", 5.0)
	if world.has_meta("offline") and bool(world.get_meta("offline")):
		toast("وضع عدم الاتصال: بيانات تجريبية", 4.0, UI.ACCENT_2)
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--ui-open="):
			_debug_open(a.substr(10))

func _debug_open(what: String) -> void:
	await get_tree().process_frame
	match what:
		"directory": open_panel("directory")
		"settings": open_panel("settings")
		"phone": open_phone()
		"menu": open_panel("menu")
		"approvals": extras.open_approvals()
		"meeting": extras.open_meeting()
		"dept":
			_on_room(_find_room("sales"))
		"chat":
			var e := _secretary()
			if e.is_empty() and not _employees().is_empty():
				e = _employees()[0]
			open_chat(e)
			await get_tree().create_timer(0.3).timeout
			chat_input.text = "شو وضع مبيعات اليوم؟"
			_send_chat()

func _player() -> Node:
	return world.get_meta("player") if world and world.has_meta("player") else null

func _api() -> Node:
	return get_node_or_null("/root/Api")

func _settings() -> Node:
	return get_node_or_null("/root/Settings")

func _rooms() -> Array:
	return world.get_meta("rooms", []) if world and world.has_meta("rooms") else []

func _find_room(id: String) -> Dictionary:
	for r in _rooms():
		if r is Dictionary and str(r.get("id", "")) == id:
			return r
	return {}

func _employees() -> Array:
	var e: Variant = registry.get("employees", [])
	return e if e is Array else []

func _departments() -> Array:
	var d: Variant = registry.get("departments", [])
	return d if d is Array else []

func _dept(id: String) -> Dictionary:
	for d in _departments():
		if d is Dictionary and str(d.get("id", "")) == id:
			return d
	return {}

func _dept_employees(id: String) -> Array:
	var out: Array = []
	for e in _employees():
		if e is Dictionary and str(e.get("dept", "")) == id:
			out.append(e)
	if out.is_empty():
		var d := _dept(id)
		for e in d.get("employees", []):
			out.append(e)
	return out

func _secretary() -> Dictionary:
	for e in _employees():
		if e is Dictionary and e.get("secretary", false):
			return e
	for e in _employees():
		if e is Dictionary and str(e.get("id", "")) == "layla":
			return e
	return {}

# ───────────────────────── widgets ─────────────────────────
func _build_crosshair() -> void:
	crosshair = Control.new()
	crosshair.set_anchors_preset(Control.PRESET_CENTER)
	crosshair.mouse_filter = Control.MOUSE_FILTER_IGNORE
	crosshair.draw.connect(func() -> void:
		crosshair.draw_circle(Vector2.ZERO, 3.2, Color(0, 0, 0, 0.35))
		crosshair.draw_circle(Vector2.ZERO, 2.0, Color(1, 1, 1, 0.85)))
	root.add_child(crosshair)

func _build_topbar() -> void:
	topbar = UI.glass(UI.GLASS, 16, 10)
	topbar.set_anchors_preset(Control.PRESET_CENTER_TOP)
	topbar.anchor_left = 0.5
	topbar.anchor_right = 0.5
	topbar.offset_top = 14
	topbar.grow_horizontal = Control.GROW_DIRECTION_BOTH
	root.add_child(topbar)
	var hb := HBoxContainer.new()
	hb.add_theme_constant_override("separation", 8)
	topbar.add_child(hb)
	var brand := VBoxContainer.new()
	brand.add_theme_constant_override("separation", -4)
	brand.add_child(UI.label("🏢 مقر الشركة", 17, UI.TEXT, "SemiBold"))
	today_lbl = UI.label("…", 13, UI.MUTED)
	brand.add_child(today_lbl)
	hb.add_child(brand)
	hb.add_child(_vsep())
	hb.add_child(UI.button("🧭 الدليل", func() -> void: toggle_panel("directory"), 16, "دليل الأقسام (Tab)"))
	hb.add_child(UI.button("📱 التلفون", open_phone, 16, "تلفون المدير (P)"))
	hb.add_child(UI.button("🔔 السكرتيرة", call_secretary, 16, "نادِ السكرتيرة (C)"))
	hb.add_child(UI.button("⚙️", func() -> void: toggle_panel("settings"), 16, "الإعدادات"))
	hb.add_child(UI.button("📸", start_photo_mode, 16, "وضع التصوير (F2)"))
	hb.add_child(UI.button("🎬 جولة", start_tour, 16, "جولة إرشادية"))
	hb.add_child(_vsep())
	clock_lbl = UI.label("--:--", 17, UI.ACCENT, "Medium")
	hb.add_child(clock_lbl)

func _vsep() -> VSeparator:
	var s := VSeparator.new()
	var sb := StyleBoxLine.new()
	sb.color = Color(1, 1, 1, 0.1)
	sb.vertical = true
	s.add_theme_stylebox_override("separator", sb)
	return s

func _build_minimap() -> void:
	var pc := UI.glass(UI.GLASS, 14, 8)
	pc.set_anchors_preset(Control.PRESET_BOTTOM_LEFT)
	pc.offset_left = 16
	pc.offset_bottom = -16
	pc.grow_vertical = Control.GROW_DIRECTION_BEGIN
	pc.mouse_filter = Control.MOUSE_FILTER_IGNORE
	root.add_child(pc)
	var vb := VBoxContainer.new()
	pc.add_child(vb)
	vb.add_child(UI.label("🗺️ خريطة الطابق", 13, UI.MUTED))
	minimap = Control.new()
	minimap.custom_minimum_size = Vector2(380, 120)
	minimap.mouse_filter = Control.MOUSE_FILTER_IGNORE
	minimap.layout_direction = Control.LAYOUT_DIRECTION_LTR
	minimap.draw.connect(_draw_minimap)
	vb.add_child(minimap)

func _map_bounds() -> Rect2:
	var rooms := _rooms()
	if rooms.is_empty():
		return Rect2(-24, -11.2, 160, 22.4)
	var x0 := INF; var x1 := -INF; var z0 := INF; var z1 := -INF
	for r in rooms:
		x0 = minf(x0, float(r.get("x0", 0))); x1 = maxf(x1, float(r.get("x1", 0)))
		z0 = minf(z0, float(r.get("z0", 0))); z1 = maxf(z1, float(r.get("z1", 0)))
	return Rect2(x0, z0, x1 - x0, z1 - z0)

func _draw_minimap() -> void:
	var sz := minimap.size
	var b := _map_bounds().grow(1.0)
	var s := minf(sz.x / b.size.x, sz.y / b.size.y)
	var off := (sz - b.size * s) * 0.5
	var to_map := func(x: float, z: float) -> Vector2:
		return off + Vector2((x - b.position.x) * s, (b.end.y - z) * s)
	# corridor
	var c0: Vector2 = to_map.call(b.position.x + 1.0, 2.2)
	var c1: Vector2 = to_map.call(b.end.x - 1.0, -2.2)
	minimap.draw_rect(Rect2(c0, c1 - c0), Color(1, 1, 1, 0.07))
	var f := UI.font("Medium")
	for r in _rooms():
		var p0: Vector2 = to_map.call(float(r.get("x0", 0)), float(r.get("z1", 0)))
		var p1: Vector2 = to_map.call(float(r.get("x1", 0)), float(r.get("z0", 0)))
		var rect := Rect2(p0, p1 - p0).grow(-0.8)
		var cur := str(r.get("id", "")) == _room_id
		minimap.draw_rect(rect, Color(UI.ACCENT, 0.32) if cur else Color(1, 1, 1, 0.09))
		minimap.draw_rect(rect, Color(UI.ACCENT, 0.9) if cur else Color(1, 1, 1, 0.18), false, 1.0)
		var ic := str(r.get("icon", ""))
		if ic != "" and rect.size.x > 10:
			minimap.draw_string(f, rect.get_center() + Vector2(-6, 5), ic, HORIZONTAL_ALIGNMENT_CENTER, -1, 11)
	var p := _player()
	if p and p is Node3D:
		var pos: Vector3 = (p as Node3D).global_position
		var yaw := float(p.get("yaw")) if "yaw" in p else 0.0
		var c: Vector2 = to_map.call(pos.x, pos.z)
		var fwd := Vector2(-sin(yaw), cos(yaw))   # world -Z forward → map up for z flip
		var side := Vector2(fwd.y, -fwd.x)
		minimap.draw_circle(c, 9, Color(UI.ACCENT_2, 0.18))
		minimap.draw_colored_polygon(PackedVector2Array([c + fwd * 8, c - fwd * 5 + side * 5, c - fwd * 2, c - fwd * 5 - side * 5]), UI.ACCENT_2)

func _build_prompt() -> void:
	prompt_box = UI.glass(UI.GLASS_STRONG, 12, 10)
	prompt_box.set_anchors_preset(Control.PRESET_CENTER)
	prompt_box.anchor_top = 0.62
	prompt_box.anchor_bottom = 0.62
	prompt_box.grow_horizontal = Control.GROW_DIRECTION_BOTH
	prompt_box.mouse_filter = Control.MOUSE_FILTER_IGNORE
	prompt_box.visible = false
	var hb := HBoxContainer.new()
	var key := UI.label(" E ", 15, Color.BLACK, "Bold")
	var ks := StyleBoxFlat.new()
	ks.bg_color = UI.ACCENT
	ks.set_corner_radius_all(6)
	ks.content_margin_left = 4
	ks.content_margin_right = 4
	key.add_theme_stylebox_override("normal", ks)
	hb.add_child(key)
	prompt_lbl = UI.label("", 16)
	hb.add_child(prompt_lbl)
	prompt_box.add_child(hb)
	root.add_child(prompt_box)
	hint_lbl = UI.label("انقر داخل المشهد للتحكم بالكاميرا", 14, UI.MUTED)
	hint_lbl.set_anchors_preset(Control.PRESET_CENTER_BOTTOM)
	hint_lbl.offset_bottom = -24
	hint_lbl.grow_horizontal = Control.GROW_DIRECTION_BOTH
	hint_lbl.grow_vertical = Control.GROW_DIRECTION_BEGIN
	hint_lbl.visible = false
	root.add_child(hint_lbl)

func _build_toasts() -> void:
	toasts = VBoxContainer.new()
	toasts.set_anchors_preset(Control.PRESET_TOP_LEFT)
	toasts.offset_left = 16
	toasts.offset_top = 90
	toasts.custom_minimum_size.x = 340
	toasts.mouse_filter = Control.MOUSE_FILTER_IGNORE
	toasts.add_theme_constant_override("separation", 8)
	root.add_child(toasts)

func toast(text: String, secs: float = 3.5, color: Color = UI.ACCENT) -> void:
	if toasts == null:
		return
	var pc := UI.glass(UI.GLASS_STRONG, 12, 10)
	pc.mouse_filter = Control.MOUSE_FILTER_IGNORE
	var hb := HBoxContainer.new()
	var bar := ColorRect.new()
	bar.color = color
	bar.custom_minimum_size = Vector2(3, 0)
	hb.add_child(bar)
	var l := UI.label(text, 15, UI.TEXT, "Regular", true)
	l.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	l.custom_minimum_size.x = 300
	hb.add_child(l)
	pc.add_child(hb)
	pc.modulate.a = 0.0
	toasts.add_child(pc)
	while toasts.get_child_count() > 5:
		toasts.get_child(0).queue_free()
		toasts.remove_child(toasts.get_child(0))
	var tw := pc.create_tween()
	tw.tween_property(pc, "modulate:a", 1.0, 0.25)
	tw.tween_interval(secs)
	tw.tween_property(pc, "modulate:a", 0.0, 0.5)
	tw.tween_callback(pc.queue_free)

# ───────────────────────── department panel ─────────────────────────
func _build_dept_panel() -> void:
	dept_panel = UI.glass(UI.GLASS, 16, 14)
	dept_panel.set_anchors_preset(Control.PRESET_TOP_RIGHT)
	dept_panel.offset_right = -16
	dept_panel.offset_top = 90
	dept_panel.grow_horizontal = Control.GROW_DIRECTION_BEGIN
	dept_panel.custom_minimum_size = Vector2(330, 0)
	dept_panel.visible = false
	dept_body = VBoxContainer.new()
	dept_body.add_theme_constant_override("separation", 8)
	dept_panel.add_child(dept_body)
	root.add_child(dept_panel)

func _on_room(r: Dictionary) -> void:
	_room_id = str(r.get("id", ""))
	if minimap:
		minimap.queue_redraw()
	if r.is_empty():
		dept_panel.visible = false
		return
	_fill_dept(r)
	dept_panel.visible = not photo_mode
	dept_panel.modulate.a = 0.0
	dept_panel.create_tween().tween_property(dept_panel, "modulate:a", 1.0, 0.3)

func _fill_dept(r: Dictionary) -> void:
	for c in dept_body.get_children():
		c.queue_free()
	var id := str(r.get("id", ""))
	var d := _dept(id)
	var name := str(d.get("name", r.get("name", id)))
	dept_body.add_child(UI.label("%s %s" % [str(r.get("icon", "🏢")), name], 21, UI.TEXT, "SemiBold"))
	var kpi: Variant = _feed.get("kpi", {}).get(id) if _feed.get("kpi") is Dictionary else null
	if kpi is Dictionary:
		var row := HBoxContainer.new()
		var v := UI.label("%s %s" % [UI.fmt_num(kpi.get("value", 0)), str(kpi.get("unit", ""))], 26, UI.ACCENT, "Bold")
		row.add_child(v)
		var tr := int(kpi.get("trend", 0))
		row.add_child(UI.label(("▲ %d%%" if tr >= 0 else "▼ %d%%") % absi(tr), 14, UI.OK if tr >= 0 else UI.DANGER))
		dept_body.add_child(UI.label(str(kpi.get("label", "")), 13, UI.MUTED))
		dept_body.add_child(row)
	var emps := _dept_employees(id)
	if not emps.is_empty():
		dept_body.add_child(UI.hsep())
		dept_body.add_child(UI.label("👥 الفريق", 14, UI.MUTED))
		for e in emps:
			var b := UI.button("💬 %s — %s" % [e.get("name", ""), e.get("role", "")], func() -> void: open_chat(e), 14)
			b.alignment = HORIZONTAL_ALIGNMENT_LEFT
			b.clip_text = true
			b.custom_minimum_size.x = 300
			dept_body.add_child(b)
	var pages: Array = []
	var seen := {}
	for e in emps:
		for p in e.get("pages", []):
			if p is Dictionary and not seen.has(str(p.get("path", ""))):
				seen[str(p.get("path", ""))] = true
				pages.append(p)
	for p in d.get("pages", []):
		if p is Dictionary and not seen.has(str(p.get("path", ""))):
			seen[str(p.get("path", ""))] = true
			pages.append(p)
	if not pages.is_empty():
		dept_body.add_child(UI.hsep())
		dept_body.add_child(UI.label("🔗 صفحات القسم", 14, UI.MUTED))
		var grid := GridContainer.new()
		grid.columns = 2
		for p in pages.slice(0, 8):
			var path := str(p.get("path", ""))
			grid.add_child(UI.button("↗ " + str(p.get("title", path)), func() -> void: open_site(path), 13, path))
		dept_body.add_child(grid)
	dept_body.add_child(UI.label("ادخل وكلّم الموظفين بـ E", 12, Color(UI.MUTED, 0.7)))

func open_site(path: String) -> void:
	var api := _api()
	var base := str(api.base_url) if api and "base_url" in api else "https://ajban-bot.onrender.com"
	OS.shell_open(base + (path if path.begins_with("/") else "/" + path))
	toast("فتحت الصفحة بالمتصفح ↗", 2.5)

# ───────────────────────── panels (modal) ─────────────────────────
func _make_panel(pname: String, title: String, w: float, h: float) -> VBoxContainer:
	var pc := UI.glass(UI.GLASS_STRONG, 18, 18)
	pc.set_anchors_preset(Control.PRESET_CENTER)
	pc.custom_minimum_size = Vector2(w, h)
	pc.offset_left = -w * 0.5
	pc.offset_right = w * 0.5
	pc.offset_top = -h * 0.5
	pc.offset_bottom = h * 0.5
	pc.visible = false
	pc.mouse_filter = Control.MOUSE_FILTER_STOP
	root.add_child(pc)
	var vb := VBoxContainer.new()
	vb.add_theme_constant_override("separation", 10)
	pc.add_child(vb)
	var head := HBoxContainer.new()
	var t := UI.label(title, 22, UI.TEXT, "SemiBold")
	t.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	t.name = "Title"
	head.add_child(t)
	head.add_child(UI.button("✕", close_panels, 16, "إغلاق (Esc)"))
	vb.add_child(head)
	vb.add_child(UI.hsep())
	panels[pname] = pc
	return vb

func is_panel_open() -> bool:
	for k in panels:
		if (panels[k] as Control).visible:
			return true
	return false

func open_panel(pname: String) -> void:
	for k in panels:
		(panels[k] as Control).visible = (k == pname)
	var pc: Control = panels.get(pname)
	if pc == null:
		return
	dim.visible = true
	pc.pivot_offset = pc.size * 0.5
	pc.scale = Vector2(0.96, 0.96)
	pc.modulate.a = 0.0
	var tw := pc.create_tween().set_parallel()
	tw.tween_property(pc, "scale", Vector2.ONE, 0.18).set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_OUT)
	tw.tween_property(pc, "modulate:a", 1.0, 0.18)
	_set_player_input(false)

func toggle_panel(pname: String) -> void:
	var pc: Control = panels.get(pname)
	if pc and pc.visible:
		close_panels()
	else:
		open_panel(pname)

func close_panels() -> void:
	for k in panels:
		(panels[k] as Control).visible = false
	dim.visible = false
	_set_player_input(true)

func _set_player_input(on: bool) -> void:
	var p := _player()
	if p and p.has_method("set_input_enabled"):
		p.set_input_enabled(on)
	elif DisplayServer.get_name() != "headless":
		Input.mouse_mode = Input.MOUSE_MODE_CAPTURED if on else Input.MOUSE_MODE_VISIBLE

# directory
func _build_directory() -> void:
	var vb := _make_panel("directory", "🧭 دليل المقر", 760, 560)
	vb.add_child(UI.label("اختر قسماً لتنتقل إليه — الأرقام حسب ترتيب الطابق", 14, UI.MUTED))
	var sc := ScrollContainer.new()
	sc.size_flags_vertical = Control.SIZE_EXPAND_FILL
	sc.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	vb.add_child(sc)
	var grid := GridContainer.new()
	grid.columns = 3
	grid.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	grid.add_theme_constant_override("h_separation", 10)
	grid.add_theme_constant_override("v_separation", 10)
	sc.add_child(grid)
	var ids: Array = []
	for r in _rooms():
		if not ids.has(str(r.get("id", ""))):
			ids.append(str(r.get("id", "")))
	if ids.is_empty():
		for d in _departments():
			ids.append(str(d.get("id", "")))
	# order: reception first, then north, south, then the rest
	var ordered: Array = []
	for id in ["reception"] + NORTH + SOUTH:
		if ids.has(id):
			ordered.append(id)
	for id in ids:
		if not ordered.has(id):
			ordered.append(id)
	var n := 1
	for id in ordered:
		var r := _find_room(id)
		var d := _dept(id)
		var name := str(d.get("name", r.get("name", id)))
		var icon := str(r.get("icon", "🏢"))
		var cnt := _dept_employees(id).size()
		var b := UI.button("%d. %s %s%s" % [n, icon, name, ("  · %d👤" % cnt) if cnt > 0 else ""],
			func() -> void: go_to_room(id), 15)
		b.alignment = HORIZONTAL_ALIGNMENT_LEFT
		b.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		b.custom_minimum_size = Vector2(230, 46)
		b.clip_text = true
		grid.add_child(b)
		n += 1

func go_to_room(id: String) -> void:
	close_panels()
	var p := _player()
	var r := _find_room(id)
	if p and p.has_method("glide_to_room") and not r.is_empty():
		p.glide_to_room(id)
		toast("🚶 في الطريق إلى %s" % str(_dept(id).get("name", r.get("name", id))), 2.5)
	else:
		toast("القسم غير موجود في المبنى", 2.5, UI.DANGER)

# settings
var _srv_edit: LineEdit
func _build_settings() -> void:
	var vb := _make_panel("settings", "⚙️ الإعدادات", 560, 520)
	var s := _settings()
	var grid := GridContainer.new()
	grid.columns = 2
	grid.add_theme_constant_override("h_separation", 16)
	grid.add_theme_constant_override("v_separation", 12)
	vb.add_child(grid)
	grid.add_child(UI.label("جودة الرسومات", 16))
	var ob := OptionButton.new()
	ob.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	var qn: Array = s.QUALITY_NAMES if s else ["low", "high", "ultra", "cinematic"]
	for i in qn.size():
		ob.add_item(str(s.QUALITY_LABELS.get(qn[i], qn[i])) if s else str(qn[i]), i)
		if s and s.quality == qn[i]:
			ob.select(i)
	ob.item_selected.connect(func(i: int) -> void:
		if s: s.set_quality(qn[i])
		toast("الجودة: " + ob.get_item_text(i), 2.0))
	grid.add_child(ob)
	_slider_row(grid, "مجال الرؤية FOV", 50, 110, 1, float(s.fov) if s else 70.0, "fov", "%d°")
	_slider_row(grid, "حساسية الماوس", 0.0005, 0.006, 0.0001, float(s.mouse_sensitivity) if s else 0.0022, "mouse_sensitivity", "%.4f")
	_slider_row(grid, "الصوت", 0.0, 1.0, 0.05, float(s.master_volume) if s else 0.8, "master_volume", "%.2f")
	grid.add_child(UI.label("ملء الشاشة", 16))
	var fs := CheckButton.new()
	fs.button_pressed = bool(s.fullscreen) if s else true
	fs.toggled.connect(func(on: bool) -> void: if s: s.set_value("fullscreen", on))
	grid.add_child(fs)
	grid.add_child(UI.label("عكس المحور Y", 16))
	var iy := CheckButton.new()
	iy.button_pressed = bool(s.invert_y) if s else false
	iy.toggled.connect(func(on: bool) -> void: if s: s.set_value("invert_y", on))
	grid.add_child(iy)
	vb.add_child(UI.hsep())
	vb.add_child(UI.label("السيرفر", 16))
	var hb := HBoxContainer.new()
	_srv_edit = LineEdit.new()
	_srv_edit.layout_direction = Control.LAYOUT_DIRECTION_LTR
	_srv_edit.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_srv_edit.text = str(s.server_url) if s else ""
	hb.add_child(_srv_edit)
	hb.add_child(UI.accent_button("حفظ", func() -> void:
		var u := _srv_edit.text.strip_edges()
		if s: s.set_value("server_url", u)
		var api := _api()
		if api and "base_url" in api and u != "":
			api.base_url = u.trim_suffix("/")
		toast("تم حفظ عنوان السيرفر — سجّل دخول من جديد لتطبيقه", 3.0)))
	vb.add_child(hb)

func _slider_row(grid: GridContainer, title: String, mn: float, mx: float, step: float, val: float, key: String, fmt: String) -> void:
	grid.add_child(UI.label(title, 16))
	var hb := HBoxContainer.new()
	hb.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	var sl := HSlider.new()
	sl.min_value = mn
	sl.max_value = mx
	sl.step = step
	sl.value = val
	sl.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	sl.custom_minimum_size.x = 220
	sl.layout_direction = Control.LAYOUT_DIRECTION_LTR
	var vl := UI.label(fmt % val, 14, UI.MUTED)
	vl.custom_minimum_size.x = 60
	sl.value_changed.connect(func(v: float) -> void:
		vl.text = fmt % v
		var s := _settings()
		if s: s.set_value(key, v))
	hb.add_child(sl)
	hb.add_child(vl)
	grid.add_child(hb)

# esc menu
func _build_menu() -> void:
	var vb := _make_panel("menu", "القائمة", 380, 330)
	for it in [["▶ متابعة", close_panels], ["⚙️ الإعدادات", func() -> void: open_panel("settings")],
			["🚪 تسجيل خروج", logout], ["⏻ خروج من البرنامج", func() -> void: get_tree().quit()]]:
		var b := UI.button(it[0], it[1], 18)
		b.custom_minimum_size.y = 50
		vb.add_child(b)

func logout() -> void:
	var api := _api()
	if api and "cookie" in api:
		api.cookie = ""
	if api and "offline" in api:
		api.offline = false
	_set_player_input(false)
	if DisplayServer.get_name() != "headless":
		Input.mouse_mode = Input.MOUSE_MODE_VISIBLE
	get_tree().change_scene_to_file("res://scenes/boot.tscn")

# ───────────────────────── chat ─────────────────────────
func _build_chat() -> void:
	var pc := UI.glass(UI.GLASS_STRONG, 18, 16)
	pc.set_anchors_preset(Control.PRESET_RIGHT_WIDE)
	pc.offset_right = -16
	pc.offset_left = -500
	pc.offset_top = 84
	pc.offset_bottom = -16
	pc.visible = false
	root.add_child(pc)
	panels["chat"] = pc
	var vb := VBoxContainer.new()
	vb.add_theme_constant_override("separation", 10)
	pc.add_child(vb)
	var head := HBoxContainer.new()
	var av := UI.label("👤", 30)
	av.name = "Avatar"
	head.add_child(av)
	var tv := VBoxContainer.new()
	tv.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	tv.add_theme_constant_override("separation", -2)
	chat_title = UI.label("", 20, UI.TEXT, "SemiBold")
	chat_sub = UI.label("", 13, UI.MUTED)
	tv.add_child(chat_title)
	tv.add_child(chat_sub)
	head.add_child(tv)
	head.add_child(UI.button("✕", close_panels, 16))
	vb.add_child(head)
	vb.add_child(UI.hsep())
	chat_scroll = ScrollContainer.new()
	chat_scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	chat_scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	vb.add_child(chat_scroll)
	chat_list = VBoxContainer.new()
	chat_list.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	chat_list.add_theme_constant_override("separation", 8)
	chat_scroll.add_child(chat_list)
	var row := HBoxContainer.new()
	chat_input = LineEdit.new()
	chat_input.placeholder_text = "اكتب سؤالك أو طلبك…"
	chat_input.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	chat_input.custom_minimum_size.y = 44
	chat_input.text_submitted.connect(func(_t: String) -> void: _send_chat())
	row.add_child(chat_input)
	row.add_child(UI.accent_button("إرسال", _send_chat))
	vb.add_child(row)

func open_chat(emp: Variant) -> void:
	if not (emp is Dictionary) or (emp as Dictionary).is_empty():
		toast("ما في موظف هون", 2.0, UI.DANGER)
		return
	if str(chat_emp.get("id", "")) != str(emp.get("id", "")):
		chat_history = []
		for c in chat_list.get_children():
			c.queue_free()
		_bubble("them", "أهلاً أستاذ 👋 أنا %s، %s. كيف بقدر أساعدك؟" % [emp.get("name", ""), emp.get("role", "")])
	chat_emp = emp
	chat_title.text = str(emp.get("name", ""))
	var dn := str(_dept(str(emp.get("dept", ""))).get("name", emp.get("dept", "")))
	chat_sub.text = "%s · %s" % [emp.get("role", ""), dn]
	(panels["chat"].find_child("Avatar", true, false) as Label).text = "👩‍💼" if emp.get("female", false) else "👨‍💼"
	open_panel("chat")
	dim.visible = false
	chat_input.grab_focus()

func _bubble(who: String, text: String) -> PanelContainer:
	var me := who == "me"
	var hb := HBoxContainer.new()
	var pc := PanelContainer.new()
	var col := Color(UI.ACCENT, 0.24) if me else Color(1, 1, 1, 0.07)
	if who == "sys":
		col = Color(UI.ACCENT_2, 0.15)
	pc.add_theme_stylebox_override("panel", UI.box(col, 14, Color(1, 1, 1, 0.06), 12))
	pc.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN if me else Control.SIZE_SHRINK_END
	var l := UI.label(text, 15, UI.TEXT, "Regular", true)
	l.custom_minimum_size.x = clampf(text.length() * 8.5, 60, 360)
	pc.add_child(l)
	var sp := Control.new()
	sp.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	if me:
		hb.add_child(pc); hb.add_child(sp)
	else:
		hb.add_child(sp); hb.add_child(pc)
	chat_list.add_child(hb)
	_scroll_bottom(chat_scroll)
	return pc

func _scroll_bottom(sc: ScrollContainer) -> void:
	await get_tree().process_frame
	await get_tree().process_frame
	if is_instance_valid(sc):
		sc.scroll_vertical = int(sc.get_v_scroll_bar().max_value)

func _send_chat() -> void:
	var q := chat_input.text.strip_edges()
	if q == "" or chat_busy or chat_emp.is_empty():
		return
	chat_input.text = ""
	_bubble("me", q)
	var typing := _bubble("them", "… يكتب")
	chat_busy = true
	var api := _api()
	var r: Dictionary = {}
	if api:
		r = await api.post_json(ASK_PATH, {"employee": chat_emp.get("id", ""), "question": q, "history": chat_history})
	chat_busy = false
	if is_instance_valid(typing):
		typing.get_parent().queue_free()
	var ans := str(r.get("answer", "")) if r.get("answer") != null else ""
	if ans == "" and r.get("status_items") is Array and not r.status_items.is_empty():
		ans = "\n".join(PackedStringArray(r.status_items))
	if ans == "":
		ans = str(r.get("error", "ما قدرت أرد هلأ — جرّب كمان شوي."))
	_bubble("them", ans)
	chat_history.append({"role": "me", "text": q})
	chat_history.append({"role": "them", "text": ans})
	if chat_history.size() > 16:
		chat_history = chat_history.slice(chat_history.size() - 16)
	if r.get("executed") is Dictionary:
		_bubble("sys", "✅ تم: " + str(r.executed.get("summary", r.executed.get("name", ""))))
	if r.get("action_error") != null and str(r.get("action_error")) != "":
		_bubble("sys", "⚠️ " + str(r.action_error))
	if r.get("action") is Dictionary:
		_approval_card(r.action)
	if extras:
		extras.on_answer(str(chat_emp.get("id", "")), r, ans)

func _approval_card(action: Dictionary) -> void:
	var pc := PanelContainer.new()
	pc.add_theme_stylebox_override("panel", UI.box(Color(UI.ACCENT_2, 0.12), 14, Color(UI.ACCENT_2, 0.6), 14))
	var vb := VBoxContainer.new()
	pc.add_child(vb)
	vb.add_child(UI.label("📝 طلب موافقة: " + str(action.get("title", action.get("name", ""))), 16, UI.ACCENT_2, "SemiBold", true))
	var summ := str(action.get("summary", ""))
	if summ == "" and action.get("body") != null:
		summ = JSON.stringify(action.get("body"), "  ")
	if summ != "":
		var l := UI.label(summ, 14, UI.TEXT, "Regular", true)
		l.custom_minimum_size.x = 380
		vb.add_child(l)
	vb.add_child(UI.label("%s %s" % [str(action.get("method", "POST")), str(action.get("path", ""))], 12, UI.MUTED))
	var row := HBoxContainer.new()
	var status := UI.label("", 14, UI.MUTED)
	var ok_b: Button = UI.accent_button("✔ موافق، نفّذ", Callable(), UI.OK)
	var no_b: Button = UI.button("✕ إلغاء", Callable())
	ok_b.pressed.connect(func() -> void:
		if bool(action.get("sensitive", false)) and ok_b.text != "⚠️ أكّد مرة ثانية":
			ok_b.text = "⚠️ أكّد مرة ثانية"
			return
		ok_b.disabled = true
		no_b.disabled = true
		status.text = "… جاري التنفيذ"
		var api := _api()
		var res: Dictionary = {}
		var apath := str(action.get("path", ""))
		if not apath.begins_with("/admin/") or apath.contains(".."):
			res = {"ok": false, "error": "مسار غير مسموح"}
			api = null
		if api:
			var body: Variant = action.get("body", {})
			if str(action.get("method", "POST")).to_upper() == "GET":
				res = await api.get_json(str(action.get("path", "")))
			else:
				res = await api.post_json(str(action.get("path", "")), body if body is Dictionary else {})
		if not is_instance_valid(status):
			return
		var good: bool = not res.is_empty() and res.get("ok", true) != false
		status.text = ("✅ تم التنفيذ" + (" #%s" % str(res.get("id")) if res.get("id") != null else "")) if good else "❌ فشل: " + str(res.get("error", "خطأ بالاتصال"))
		status.add_theme_color_override("font_color", UI.OK if good else UI.DANGER)
		toast(status.text, 3.0, UI.OK if good else UI.DANGER))
	no_b.pressed.connect(func() -> void:
		ok_b.disabled = true
		no_b.disabled = true
		status.text = "تم الإلغاء")
	row.add_child(ok_b)
	row.add_child(no_b)
	row.add_child(status)
	vb.add_child(row)
	chat_list.add_child(pc)
	_scroll_bottom(chat_scroll)

func call_secretary() -> void:
	var e := _secretary()
	if e.is_empty():
		toast("السكرتيرة مش موجودة حالياً", 2.5, UI.DANGER)
		return
	toast("🔔 %s جاية…" % e.get("name", ""), 2.0)
	open_chat(e)

# ───────────────────────── phone ─────────────────────────
func _build_phone() -> void:
	var pc := UI.glass(Color(0.03, 0.04, 0.05, 0.94), 34, 16)
	pc.set_anchors_preset(Control.PRESET_CENTER_LEFT)
	pc.offset_left = 40
	pc.custom_minimum_size = Vector2(400, 700)
	pc.offset_top = -350
	pc.offset_bottom = 350
	pc.offset_right = 440
	pc.visible = false
	root.add_child(pc)
	panels["phone"] = pc
	var vb := VBoxContainer.new()
	vb.add_theme_constant_override("separation", 8)
	pc.add_child(vb)
	var head := HBoxContainer.new()
	phone_back = UI.button("→", func() -> void: _phone_threads(), 16, "رجوع")
	head.add_child(phone_back)
	phone_title = UI.label("📱 المحادثات", 19, UI.TEXT, "SemiBold")
	phone_title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	head.add_child(phone_title)
	head.add_child(UI.button("✕", close_panels, 16))
	vb.add_child(head)
	vb.add_child(UI.hsep())
	phone_scroll = ScrollContainer.new()
	phone_scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	phone_scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	vb.add_child(phone_scroll)
	phone_list = VBoxContainer.new()
	phone_list.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	phone_list.add_theme_constant_override("separation", 6)
	phone_scroll.add_child(phone_list)
	phone_input_row = HBoxContainer.new()
	phone_input = LineEdit.new()
	phone_input.placeholder_text = "رسالة…"
	phone_input.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	phone_input.text_submitted.connect(func(_t: String) -> void: _phone_send())
	phone_input_row.add_child(phone_input)
	phone_input_row.add_child(UI.accent_button("➤", _phone_send))
	vb.add_child(phone_input_row)

func open_phone() -> void:
	open_panel("phone")
	dim.visible = false
	_phone_threads()

func _clear(c: Node) -> void:
	for ch in c.get_children():
		ch.queue_free()

func _phone_threads() -> void:
	phone_thread = ""
	phone_back.visible = false
	phone_input_row.visible = false
	phone_title.text = "📱 المحادثات"
	_clear(phone_list)
	phone_list.add_child(UI.label("… تحميل", 14, UI.MUTED))
	var api := _api()
	var r: Dictionary = await api.get_json("/admin/f-api/hq/phone/threads") if api else {}
	_clear(phone_list)
	var threads: Array = r.get("threads", []) if r.get("threads") is Array else []
	if threads.is_empty():
		threads = [{"id": "group", "name": "مجموعة الشركة", "role": "كل الموظفين", "group": true}]
		for e in _employees():
			threads.append({"id": e.get("id"), "name": e.get("name"), "role": e.get("role"), "female": e.get("female", false)})
	for t in threads:
		var last: Variant = t.get("last")
		var sub := str(t.get("role", ""))
		if last is Dictionary:
			sub = str(last.get("text", "")).replace("\n", " ").left(48)
		var unread := int(t.get("unread", 0))
		var txt := "%s %s%s\n%s" % ["👥" if t.get("group", false) else ("👩" if t.get("female", false) else "👨"),
			str(t.get("name", "")), ("   🔴 %d" % unread) if unread > 0 else "", sub]
		var b := UI.button(txt, func() -> void: _phone_open(str(t.get("id", "")), str(t.get("name", ""))), 14)
		b.alignment = HORIZONTAL_ALIGNMENT_LEFT
		b.clip_text = true
		b.custom_minimum_size = Vector2(340, 56)
		phone_list.add_child(b)

func _phone_open(id: String, name: String) -> void:
	phone_thread = id
	phone_back.visible = true
	phone_input_row.visible = true
	phone_title.text = name
	_clear(phone_list)
	var api := _api()
	var r: Dictionary = await api.get_json("/admin/f-api/hq/phone/thread/" + id.uri_encode()) if api else {}
	if id != phone_thread or not is_inside_tree():
		return
	_render_phone_msgs(r.get("messages", []))
	phone_input.grab_focus()

func _render_phone_msgs(msgs: Variant) -> void:
	_clear(phone_list)
	if not (msgs is Array) or msgs.is_empty():
		phone_list.add_child(UI.label("ما في رسائل بعد — ابدأ المحادثة", 14, UI.MUTED))
		return
	for m in msgs:
		var me := str(m.get("sender", "")) == "me"
		var hb := HBoxContainer.new()
		var pc := PanelContainer.new()
		pc.add_theme_stylebox_override("panel", UI.box(Color(0.15, 0.45, 0.35, 0.55) if me else Color(1, 1, 1, 0.08), 12, Color(0, 0, 0, 0), 10))
		var vb := VBoxContainer.new()
		if phone_thread == "group" and not me:
			var en := str(m.get("sender", ""))
			for e in _employees():
				if str(e.get("id", "")) == en:
					en = str(e.get("name", en))
			vb.add_child(UI.label(en, 12, UI.ACCENT_2, "SemiBold"))
		var l := UI.label(str(m.get("text", "")), 14, UI.TEXT, "Regular", true)
		l.custom_minimum_size.x = clampf(str(m.get("text", "")).length() * 8.0, 50, 270)
		vb.add_child(l)
		vb.add_child(UI.label(UI.time_ago(m.get("at", 0)), 10, UI.MUTED))
		pc.add_child(vb)
		var sp := Control.new()
		sp.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		if me:
			hb.add_child(pc); hb.add_child(sp)
		else:
			hb.add_child(sp); hb.add_child(pc)
		phone_list.add_child(hb)
	_scroll_bottom(phone_scroll)

func _phone_send() -> void:
	var t := phone_input.text.strip_edges()
	if t == "" or phone_thread == "":
		return
	phone_input.text = ""
	var hb := HBoxContainer.new()
	hb.add_child(UI.label("⏳ " + t, 14, UI.MUTED, "Regular", true))
	phone_list.add_child(hb)
	var api := _api()
	if api == null:
		return
	var id := phone_thread
	var r: Dictionary = await api.post_json("/admin/f-api/hq/phone/send", {"thread": id, "text": t})
	if id != phone_thread:
		return
	if r.get("messages") is Array:
		_render_phone_msgs(r.messages)
	else:
		var r2: Dictionary = await api.get_json("/admin/f-api/hq/phone/thread/" + id.uri_encode())
		if r2.get("messages") is Array and not r2.messages.is_empty():
			_render_phone_msgs(r2.messages)
		elif r.is_empty() or r.get("ok", true) == false:
			toast("تعذّر الإرسال", 2.5, UI.DANGER)

# ───────────────────────── photo mode ─────────────────────────
func _build_photo_hint() -> void:
	photo_hint = UI.label("📸 وضع التصوير — WASD + Q/E للتحليق · F12 أو Enter لحفظ صورة · Esc للخروج", 15, UI.TEXT)
	photo_hint.set_anchors_preset(Control.PRESET_CENTER_BOTTOM)
	photo_hint.offset_bottom = -20
	photo_hint.grow_horizontal = Control.GROW_DIRECTION_BOTH
	photo_hint.grow_vertical = Control.GROW_DIRECTION_BEGIN
	photo_hint.add_theme_color_override("font_shadow_color", Color(0, 0, 0, 0.8))
	photo_hint.visible = false
	var l2 := CanvasLayer.new()
	l2.layer = 11
	var c := Control.new()
	c.set_anchors_preset(Control.PRESET_FULL_RECT)
	c.mouse_filter = Control.MOUSE_FILTER_IGNORE
	c.theme = UI.theme()
	c.add_child(photo_hint)
	l2.add_child(c)
	add_child(l2)

func start_photo_mode() -> void:
	close_panels()
	photo_mode = true
	root.visible = false
	photo_hint.visible = true
	var p := _player()
	if p and p.has_method("set_free_cam"):
		p.set_free_cam(true)
	_set_player_input(true)

func stop_photo_mode() -> void:
	photo_mode = false
	root.visible = true
	photo_hint.visible = false
	var p := _player()
	if p and p.has_method("set_free_cam"):
		p.set_free_cam(false)

func save_photo() -> void:
	photo_hint.visible = false
	await RenderingServer.frame_post_draw
	var img := get_viewport().get_texture().get_image()
	photo_hint.visible = photo_mode
	var dir := OS.get_system_dir(OS.SYSTEM_DIR_PICTURES)
	if dir == "" or not DirAccess.dir_exists_absolute(dir):
		dir = OS.get_user_data_dir()
	var stamp := Time.get_datetime_string_from_system().replace(":", "-").replace("T", "_")
	var path := dir.path_join("HQ-%s.png" % stamp)
	var err := img.save_png(path)
	if err == OK:
		toast("📸 انحفظت الصورة: " + path, 4.0, UI.OK)
	else:
		toast("تعذّر حفظ الصورة", 3.0, UI.DANGER)
	if photo_mode:
		root.visible = false
		# show toast briefly even in photo mode
		photo_hint.text = "📸 انحفظت: " + path.get_file()
		await get_tree().create_timer(2.0).timeout
		photo_hint.text = "📸 وضع التصوير — WASD + Q/E للتحليق · F12 أو Enter لحفظ صورة · Esc للخروج"

# ───────────────────────── guided tour ─────────────────────────
func start_tour() -> void:
	close_panels()
	var p := _player()
	if p == null or not p.has_method("glide_to_room"):
		toast("الجولة غير متاحة", 2.0, UI.DANGER)
		return
	touring = true
	_tour_token += 1
	var tok := _tour_token
	toast("🎬 بدأت الجولة — Esc للإيقاف", 3.0)
	var order: Array = []
	for id in ["reception"] + NORTH + SOUTH:
		if not _find_room(id).is_empty():
			order.append(id)
	for id in order:
		if tok != _tour_token:
			return
		p.glide_to_room(id)
		await get_tree().process_frame
		while p.has_method("is_gliding") and p.is_gliding():
			await get_tree().process_frame
			if tok != _tour_token:
				return
		var d := _dept(id)
		var line := "%s %s" % [str(_find_room(id).get("icon", "")), str(d.get("name", _find_room(id).get("name", id)))]
		var k: Variant = _feed.get("kpi", {}).get(id) if _feed.get("kpi") is Dictionary else null
		if k is Dictionary:
			line += " — %s: %s %s" % [k.get("label", ""), UI.fmt_num(k.get("value", 0)), k.get("unit", "")]
		toast(line, 3.0)
		await get_tree().create_timer(3.2).timeout
	if tok == _tour_token:
		touring = false
		toast("🎬 انتهت الجولة", 2.5)

func stop_tour() -> void:
	_tour_token += 1
	touring = false
	toast("أُوقفت الجولة", 2.0)

# ───────────────────────── input ─────────────────────────
func _unhandled_input(ev: InputEvent) -> void:
	if not (ev is InputEventKey) or not ev.pressed or ev.echo:
		return
	var k: int = ev.physical_keycode
	if photo_mode:
		if k == KEY_ESCAPE:
			stop_photo_mode()
		elif k == KEY_F12 or k == KEY_ENTER or k == KEY_KP_ENTER:
			save_photo()
		get_viewport().set_input_as_handled()
		return
	if touring and k in [KEY_TAB, KEY_P, KEY_C, KEY_N, KEY_M, KEY_F2]:
		stop_tour()
	match k:
		KEY_ESCAPE:
			if touring:
				stop_tour()
			elif is_panel_open():
				close_panels()
			else:
				open_panel("menu")
		KEY_TAB:
			toggle_panel("directory")
		KEY_P:
			if (panels["phone"] as Control).visible: close_panels()
			else: open_phone()
		KEY_C:
			call_secretary()
		KEY_F2:
			start_photo_mode()
		KEY_N:
			if is_panel_open(): return
			extras.open_approvals()
		KEY_M:
			if is_panel_open(): return
			extras.open_meeting()
		KEY_F12:
			save_photo()
		_:
			return
	get_viewport().set_input_as_handled()

func _on_focus(prompt: String) -> void:
	prompt_lbl.text = prompt
	prompt_box.visible = prompt != "" and not is_panel_open()

# ───────────────────────── tick ─────────────────────────
func tick(delta: float) -> void:
	_mm_t -= delta
	if minimap and root.visible and _mm_t <= 0.0:
		_mm_t = 0.1
		minimap.queue_redraw()
	_clock_t -= delta
	if _clock_t <= 0.0:
		_clock_t = 1.0
		_update_clock()
		if hint_lbl:
			hint_lbl.visible = DisplayServer.get_name() != "headless" and not is_panel_open() and not photo_mode \
				and Input.mouse_mode != Input.MOUSE_MODE_CAPTURED
		if prompt_box and is_panel_open():
			prompt_box.visible = false
		crosshair.visible = not is_panel_open()
	if extras:
		extras.tick(delta)
	_feed_t -= delta
	if _feed_t <= 0.0:
		_feed_t = 20.0
		_refresh_feed()

func _update_clock() -> void:
	var t := Time.get_datetime_dict_from_system()
	var lt: Object = world.get_meta("lighting") if world and world.has_meta("lighting") else null
	if lt and "_hour_override" in lt and float(lt._hour_override) >= 0.0:
		var h := float(lt._hour_override)
		clock_lbl.text = "%02d:%02d" % [int(h), int(fmod(h, 1.0) * 60.0)]
		return
	clock_lbl.text = "%02d:%02d" % [t.hour, t.minute]

func _refresh_feed() -> void:
	var f: Variant = world.get_meta("feed") if world.has_meta("feed") else null
	if not (f is Dictionary) or (f as Dictionary).is_empty():
		var api := _api()
		if api == null:
			return
		f = await api.get_json(FEED_PATH)
	if not (f is Dictionary) or (f as Dictionary).is_empty():
		return
	var first := _feed.is_empty()
	_feed = f
	var td: Variant = _feed.get("today")
	if td is Dictionary:
		var tgt := float(td.get("target", 0))
		today_lbl.text = "اليوم: %s طلب · %s د%s" % [UI.fmt_num(td.get("orders", 0)), UI.fmt_num(td.get("sales", 0)),
			(" · %d%% من الهدف" % int(100.0 * float(td.get("sales", 0)) / tgt)) if tgt > 0 else ""]
	for e in _feed.get("events", []):
		if not (e is Dictionary):
			continue
		var key := "%s|%s|%s" % [e.get("type", ""), e.get("entity_id", ""), e.get("at", "")]
		if _seen_events.has(key):
			continue
		_seen_events[key] = true
		if _seen_events.size() > 500:
			_seen_events.erase(_seen_events.keys()[0])
		if first:
			continue
		var data: Dictionary = e.get("data", {}) if e.get("data") is Dictionary else {}
		match str(e.get("type", "")):
			"order.created": toast("🛒 طلب جديد #%s — %s د" % [e.get("entity_id", ""), UI.fmt_num(data.get("total", 0))], 4.0, UI.OK)
			"order.paid": toast("💰 دفع طلب #%s" % e.get("entity_id", ""), 3.5, UI.OK)
			"order.status": toast("📦 طلب #%s: %s" % [e.get("entity_id", ""), data.get("status", "")], 3.0)
	if _room_id != "" and dept_panel.visible:
		_fill_dept(_find_room(_room_id))
