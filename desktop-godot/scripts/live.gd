extends Node3D
## Live layer: polls GET /admin/f-api/hq/magic/feed every 10 s (offline: OfflineData.feed()),
## publishes world.set_meta("feed", feed), sends order light-trails through the departments,
## shows KPI holograms above department doors, and celebrates when today's sales ≥ target.
## Contract: setup(world, registry) + tick(delta).

signal feed_updated(feed: Dictionary)

const OfflineDataScript := preload("res://scripts/offline_data.gd")
const TrailScript := preload("res://scripts/live/order_trail.gd")
const FEED_PATH := "/admin/f-api/hq/magic/feed"
const POLL := 10.0
const FLOW := ["sales", "warehouse", "shipping", "accounting"]
const FONT_PATH := "res://fonts/IBMPlexSansArabic-Medium.ttf"
const MAX_TRAILS := {"low": 2, "high": 4, "ultra": 6, "cinematic": 8}

var world: Node3D
var registry: Dictionary = {}
var feed: Dictionary = {}
var _rooms: Array = []
var _quality := "ultra"
var _poll_left := 0.0
var _busy := false
var _seen: Dictionary = {}
var _first := true
var _holo: Dictionary = {}       # dept -> Label3D
var _holo_bar: Dictionary = {}
var _trails: Node3D
var _queue: Array = []
var _spawn_gap := 0.0
var _celebrating := false
var _celebrate_force := false
var _confetti: Array = []
var _t := 0.0
var _font: Font

func setup(w: Node3D, reg: Dictionary) -> void:
	world = w
	registry = reg
	var s := get_node_or_null("/root/Settings")
	if s and "quality" in s:
		_quality = str(s.quality)
		if s.has_signal("changed"):
			s.changed.connect(func() -> void: _quality = str(s.quality))
	_rooms = w.get_meta("rooms", []) if w.has_meta("rooms") else []
	var f: Variant = load(FONT_PATH) if ResourceLoader.exists(FONT_PATH) else null
	_font = f if f is Font else null
	for a in OS.get_cmdline_user_args():
		if a == "--celebrate":
			_celebrate_force = true
	_trails = Node3D.new()
	_trails.name = "Trails"
	add_child(_trails)
	w.set_meta("live", self)
	_poll_left = POLL
	await _poll()

func _offline() -> bool:
	if world and world.has_meta("offline") and bool(world.get_meta("offline")):
		return true
	var api := get_node_or_null("/root/Api")
	return api == null or ("offline" in api and bool(api.offline))

func _poll() -> void:
	if _busy:
		return
	_busy = true
	var f: Dictionary = {}
	if _offline():
		f = OfflineDataScript.feed()
	else:
		var api := get_node_or_null("/root/Api")
		if api and api.has_method("get_json"):
			var r: Variant = await api.get_json(FEED_PATH)
			if r is Dictionary:
				f = r
	_busy = false
	if f.is_empty():
		return
	feed = f
	if world:
		world.set_meta("feed", feed)
	_apply_feed()
	feed_updated.emit(feed)

func _room(id: String) -> Dictionary:
	for r in _rooms:
		if r is Dictionary and str(r.get("id", "")) == id:
			return r
	return {}

func _door(id: String) -> Variant:
	var r := _room(id)
	if r.is_empty():
		return null
	return r.door if r.get("door") is Vector3 else null

# ───────────────────────── feed → visuals ─────────────────────────
func _apply_feed() -> void:
	var kpi: Variant = feed.get("kpi", {})
	if kpi is Dictionary:
		for dept in kpi:
			_update_holo(str(dept), kpi[dept])
	var evs: Variant = feed.get("events", [])
	if evs is Array:
		for e in evs:
			if not (e is Dictionary):
				continue
			var key := "%s|%s|%s" % [e.get("type", ""), e.get("entity_id", ""), e.get("at", "")]
			if _seen.has(key):
				continue
			_seen[key] = true
			var ty := str(e.get("type", ""))
			if ty.begins_with("order") and (not _first or _queue.size() < 2):
				_queue.append(e)
	_first = false
	if _seen.size() > 400:
		_seen.clear()
	var today: Variant = feed.get("today", {})
	var hit := _celebrate_force
	if today is Dictionary:
		var target := float(today.get("target", 0))
		hit = hit or (target > 0.0 and float(today.get("sales", 0)) >= target)
	if hit and not _celebrating:
		_start_celebration()
	elif not hit and _celebrating:
		_stop_celebration()

func _fmt(v: Variant) -> String:
	var x := float(v)
	if absf(x - roundf(x)) < 0.001:
		return str(int(roundf(x)))
	return "%.1f" % x

func _update_holo(dept: String, k: Variant) -> void:
	if not (k is Dictionary):
		return
	var r := _room(dept)
	if r.is_empty() or not (r.get("door") is Vector3):
		return
	var door: Vector3 = r.door
	var north := door.z > 0.0
	var corr := -1.0 if north else 1.0
	var lbl: Label3D = _holo.get(dept)
	var trend := int(k.get("trend", 0))
	var col := Color(0.45, 0.95, 1.0) if trend >= 0 else Color(1.0, 0.62, 0.4)
	if lbl == null:
		lbl = Label3D.new()
		lbl.name = "KPI_" + dept
		if _font:
			lbl.font = _font
		lbl.font_size = 40
		lbl.pixel_size = 0.0024
		lbl.outline_size = 6
		lbl.shaded = false
		lbl.double_sided = true
		lbl.no_depth_test = false
		lbl.fixed_size = false
		lbl.alpha_cut = Label3D.ALPHA_CUT_DISABLED
		lbl.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
		lbl.position = Vector3(door.x, 2.62, door.z + corr * 0.22)
		lbl.rotation.y = 0.0 if not north else PI
		add_child(lbl)
		_holo[dept] = lbl
		# thin emissive projector bar under the hologram
		var bar := MeshInstance3D.new()
		var bm := BoxMesh.new()
		bm.size = Vector3(1.1, 0.012, 0.03)
		bar.mesh = bm
		var m := StandardMaterial3D.new()
		m.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
		m.albedo_color = col
		m.emission_enabled = true
		m.emission = col
		m.emission_energy_multiplier = 2.2
		bar.material_override = m
		bar.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		bar.position = Vector3(door.x, 2.42, door.z + corr * 0.2)
		add_child(bar)
		_holo_bar[dept] = bar
	var arrow := "▲" if trend >= 0 else "▼"
	lbl.text = "%s\n%s %s   %s%d%%" % [str(k.get("label", dept)), _fmt(k.get("value", 0)), str(k.get("unit", "")), arrow, absi(trend)]
	lbl.modulate = Color(col, 0.82)
	lbl.outline_modulate = Color(col.darkened(0.7), 0.35)
	var bar2: MeshInstance3D = _holo_bar.get(dept)
	if bar2:
		var bm2 := bar2.material_override as StandardMaterial3D
		bm2.albedo_color = col
		bm2.emission = col

func _lane(p: Vector3) -> Vector3:
	return Vector3(p.x, 2.35, signf(p.z) * 0.9 if absf(p.z) > 0.5 else 0.0)

func _spawn_trail(e: Dictionary) -> void:
	var pts: Array = []
	for d in FLOW:
		var dp: Variant = _door(d)
		if dp == null:
			continue
		var p: Vector3 = dp
		var l := _lane(p)
		if pts.is_empty():
			pts.append(Vector3(p.x, 1.4, p.z + (2.0 if p.z > 0 else -2.0)))   # rises from inside sales
		pts.append(Vector3(p.x, 1.9, p.z))
		pts.append(l)
	if pts.size() < 3:
		return
	pts.append(Vector3((pts[-1] as Vector3).x, 1.6, (pts[-2] as Vector3).z + (1.6 if (pts[-2] as Vector3).z > 0 else -1.6)))
	var data: Variant = e.get("data", {})
	var st := str(data.get("status", "")) if data is Dictionary else ""
	var ty := str(e.get("type", ""))
	var outcome := "normal"
	if st == "delivered" or st.contains("تسليم") or st.contains("مسلّم") or ty.ends_with("delivered"):
		outcome = "delivered"
	elif st.contains("cancel") or st.contains("ملغ") or st.contains("رفض") or ty.ends_with("cancelled"):
		outcome = "cancelled"
	var col := Color(1.0, 0.76, 0.32)
	if ty.ends_with("paid"):
		col = Color(0.55, 0.85, 1.0)
	var tr := TrailScript.new()
	_trails.add_child(tr)
	tr.start(pts, col, outcome, _quality)

# ───────────────────────── celebration ─────────────────────────
func _start_celebration() -> void:
	_celebrating = true
	var spots: Array = []
	var sd: Variant = _door("sales")
	if sd != null:
		spots.append(_lane(sd))
	var ex: Variant = _door("executive")
	if ex != null:
		spots.append(_lane(ex))
	if spots.is_empty():
		spots.append(Vector3(0, 2.3, 0))
	var amount := 40 if _quality == "low" else 120 if _quality == "high" else 220
	for sp in spots:
		var gp := GPUParticles3D.new()
		gp.amount = amount
		gp.lifetime = 4.0
		gp.preprocess = 2.0
		var pm := ParticleProcessMaterial.new()
		pm.emission_shape = ParticleProcessMaterial.EMISSION_SHAPE_BOX
		pm.emission_box_extents = Vector3(3.0, 0.2, 1.2)
		pm.direction = Vector3(0, 1, 0)
		pm.spread = 35.0
		pm.initial_velocity_min = 0.4
		pm.initial_velocity_max = 1.6
		pm.gravity = Vector3(0, -0.9, 0)
		pm.angular_velocity_min = -360.0
		pm.angular_velocity_max = 360.0
		pm.turbulence_enabled = _quality != "low"
		pm.turbulence_noise_strength = 0.4
		pm.scale_min = 0.6
		pm.scale_max = 1.2
		var grad := Gradient.new()
		grad.offsets = PackedFloat32Array([0.0, 0.33, 0.66, 1.0])
		grad.colors = PackedColorArray([Color(1, 0.82, 0.3), Color(0.35, 0.95, 0.6), Color(0.45, 0.75, 1), Color(1, 0.45, 0.55)])
		var gt := GradientTexture1D.new()
		gt.gradient = grad
		pm.color_initial_ramp = gt
		gp.process_material = pm
		var qm := QuadMesh.new()
		qm.size = Vector2(0.035, 0.018)
		var m := StandardMaterial3D.new()
		m.vertex_color_use_as_albedo = true
		m.emission_enabled = true
		m.emission = Color(1, 0.9, 0.6)
		m.emission_energy_multiplier = 0.6
		m.metallic = 0.6
		m.roughness = 0.3
		m.cull_mode = BaseMaterial3D.CULL_DISABLED
		qm.material = m
		gp.draw_pass_1 = qm
		gp.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		gp.position = sp + Vector3(0, 0.4, 0)
		gp.visibility_aabb = AABB(Vector3(-6, -4, -4), Vector3(12, 8, 8))
		add_child(gp)
		gp.emitting = true
		_confetti.append(gp)
		if _quality != "low":
			var l := OmniLight3D.new()
			l.light_color = Color(1, 0.85, 0.5)
			l.light_energy = 1.2
			l.omni_range = 5.0
			l.position = sp
			add_child(l)
			_confetti.append(l)
	var hud: Object = world.get_meta("hud") if world and world.has_meta("hud") else null
	if hud and hud.has_method("toast"):
		hud.toast("🎉 حققنا هدف مبيعات اليوم!", 4.0)

func _stop_celebration() -> void:
	_celebrating = false
	for n in _confetti:
		if is_instance_valid(n):
			n.queue_free()
	_confetti.clear()

# ───────────────────────── tick ─────────────────────────
func tick(delta: float) -> void:
	_t += delta
	_poll_left -= delta
	if _poll_left <= 0.0:
		_poll_left = POLL
		_poll()
	_spawn_gap -= delta
	if not _queue.is_empty() and _spawn_gap <= 0.0 and _trails.get_child_count() < int(MAX_TRAILS.get(_quality, 4)):
		_spawn_trail(_queue.pop_front())
		_spawn_gap = 1.6
	# gentle hologram float / flicker
	var i := 0
	for dept in _holo:
		var l: Label3D = _holo[dept]
		if is_instance_valid(l):
			l.position.y = 2.62 + sin(_t * 1.3 + i) * 0.015
			l.modulate.a = 0.78 + 0.06 * sin(_t * 7.0 + i * 2.1) * (1.0 if randf() > 0.02 else 3.0)
		i += 1
