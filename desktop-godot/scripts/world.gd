extends Node3D
## World orchestrator: loads registry (live or offline), builds modules in contract order,
## ticks them, applies quality settings, and supports --screenshot/--shot-cam renders.

const OfflineDataScript := preload("res://scripts/offline_data.gd")
const MODULES := [
	["Building", "res://scripts/building/building.gd"],
	["Lighting", "res://scripts/lighting.gd"],
	["Player", "res://scripts/player.gd"],
	["People", "res://scripts/people.gd"],
	["Live", "res://scripts/live.gd"],
	["Hud", "res://scripts/ui/hud.gd"],
]
const SHOT_CAMS := ["reception", "corridor", "gm_office", "sales", "warehouse", "roof_view", "aerial", "night_gm"]

var registry: Dictionary = {}
var offline: bool = false
var modules: Dictionary = {}          # name -> Object
var _tickers: Array = []
var _shot_path: String = ""
var _shot_cam: String = ""
var _shot_frames: int = 60
var _loading: CanvasLayer
var _ready_done := false

func _ready() -> void:
	set_meta("world", self)
	_parse_args()
	var api := get_node_or_null("/root/Api")
	offline = (api == null) or bool(api.offline)
	if _shot_path == "":
		_show_loading("جاري تجهيز المقر…")
	await get_tree().process_frame
	await _load_registry()
	set_meta("registry", registry)
	set_meta("offline", offline)
	for m in MODULES:
		await _setup_module(m[0], m[1])
	_ensure_environment()
	_apply_settings()
	var s := get_node_or_null("/root/Settings")
	if s and s.has_signal("changed"):
		s.changed.connect(_apply_settings)
	_ready_done = true
	_hide_loading()
	if _shot_path != "":
		_do_screenshot()

func _parse_args() -> void:
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--screenshot="):
			_shot_path = a.substr(13)
		elif a.begins_with("--shot-cam="):
			_shot_cam = a.substr(11)
		elif a.begins_with("--shot-frames="):
			_shot_frames = maxi(1, a.substr(14).to_int())
	if _shot_path != "" and _shot_cam == "":
		_shot_cam = "gm_office"

func _load_registry() -> void:
	var api := get_node_or_null("/root/Api")
	if not offline and api:
		var r: Dictionary = await api.get_json("/admin/f-api/hq/registry")
		if r.has("departments") and r.departments is Array and not r.departments.is_empty():
			registry = r
			if not registry.has("employees") or not (registry.employees is Array) or registry.employees.is_empty():
				var e: Dictionary = await api.get_json("/admin/f-api/hq/employees")
				if e.get("employees") is Array:
					registry["employees"] = e.employees
			return
		push_warning("World: live registry unavailable, using built-in data")
	registry = OfflineDataScript.registry()

## Find a module script: exact path, else (for Building) any script in scripts/building/.
func _resolve(name: String, path: String) -> String:
	if ResourceLoader.exists(path):
		return path
	if name == "Building":
		var dir := DirAccess.open("res://scripts/building")
		if dir:
			for f in dir.get_files():
				var fn := f.trim_suffix(".remap")
				if fn.ends_with(".gd") and (fn.begins_with("building") or fn.begins_with("main")):
					return "res://scripts/building/" + fn
	return ""

func _setup_module(name: String, path: String) -> void:
	var p := _resolve(name, path)
	if p == "":
		push_warning("World: module %s missing (%s)" % [name, path])
		return
	var scr: Variant = load(p)
	if not (scr is Script) or not scr.can_instantiate():
		push_warning("World: cannot instantiate " + p)
		return
	var obj: Object = scr.new()
	if obj is Node:
		obj.name = name
		add_child(obj)
	modules[name] = obj
	set_meta(name.to_lower(), obj)
	if obj.has_method("setup"):
		await obj.setup(self, registry)
	if obj.has_method("tick"):
		_tickers.append(obj)
	if name == "Building" and not has_meta("rooms"):
		if "rooms" in obj:
			set_meta("rooms", obj.rooms)

func get_module(name: String) -> Object:
	return modules.get(name)

func get_rooms() -> Array:
	return get_meta("rooms", []) if has_meta("rooms") else []

func find_room(id: String) -> Dictionary:
	for r in get_rooms():
		if r is Dictionary and str(r.get("id", "")) == id:
			return r
	return {}

func _process(delta: float) -> void:
	if not _ready_done:
		return
	for t in _tickers:
		if is_instance_valid(t):
			t.tick(delta)

func _apply_settings() -> void:
	var s := get_node_or_null("/root/Settings")
	if s == null:
		return
	if s.has_method("apply_viewport"):
		s.apply_viewport(get_viewport())
	# Single application path: Lighting owns the Environment and reads Settings.PRESETS.
	var lighting := get_module("Lighting")
	if lighting and lighting.has_method("apply_quality"):
		lighting.apply_quality(str(s.quality))
	else:
		var we := _find_world_env(self)
		if we and we.environment and s.has_method("apply_environment"):
			s.apply_environment(we.environment)

	var cam := get_viewport().get_camera_3d()
	if cam and "fov" in s:
		cam.fov = s.fov

func _find_world_env(n: Node) -> WorldEnvironment:
	if n is WorldEnvironment:
		return n
	for c in n.get_children():
		var r := _find_world_env(c)
		if r:
			return r
	return null

## Fallback sky/sun if Lighting module is absent, so the world never renders black.
func _ensure_environment() -> void:
	if _find_world_env(self) != null:
		return
	var we := WorldEnvironment.new()
	we.name = "FallbackEnvironment"
	var env := Environment.new()
	var sky := Sky.new()
	var hdri_path := ""
	for p in ["res://assets/ph/potsdamer_platz/potsdamer_platz_4k.hdr", "res://assets/owner/sky-sunset.hdr"]:
		if ResourceLoader.exists(p):
			hdri_path = p
			break
	if hdri_path != "":
		var pm := PanoramaSkyMaterial.new()
		pm.panorama = load(hdri_path)
		sky.sky_material = pm
	else:
		sky.sky_material = ProceduralSkyMaterial.new()
	env.background_mode = Environment.BG_SKY
	env.sky = sky
	env.tonemap_mode = Environment.TONE_MAPPER_ACES
	env.ambient_light_source = Environment.AMBIENT_SOURCE_SKY
	we.environment = env
	add_child(we)
	var sun := DirectionalLight3D.new()
	sun.name = "FallbackSun"
	sun.rotation_degrees = Vector3(-35, 140, 0)
	sun.shadow_enabled = true
	add_child(sun)

# ───────────────────────── loading overlay ─────────────────────────
func _show_loading(text: String) -> void:
	_loading = CanvasLayer.new()
	_loading.layer = 100
	var bg := ColorRect.new()
	bg.color = Color(0.03, 0.04, 0.06, 1)
	bg.set_anchors_preset(Control.PRESET_FULL_RECT)
	_loading.add_child(bg)
	var l := Label.new()
	l.text = text
	l.set_anchors_preset(Control.PRESET_FULL_RECT)
	l.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	l.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	l.add_theme_font_size_override("font_size", 26)
	l.add_theme_color_override("font_color", Color(1, 1, 1, 0.75))
	bg.add_child(l)
	add_child(_loading)

func _hide_loading() -> void:
	if _loading == null:
		return
	var bg: ColorRect = _loading.get_child(0)
	var tw := create_tween()
	tw.tween_property(bg, "modulate:a", 0.0, 0.8)
	tw.tween_callback(_loading.queue_free)

# ───────────────────────── screenshots ─────────────────────────
func _room_or_default(id: String, fallback: Dictionary) -> Dictionary:
	var r := find_room(id)
	return r if not r.is_empty() else fallback

func _bounds() -> Rect2:
	var rooms := get_rooms()
	if rooms.is_empty():
		return Rect2(-24, -11.2, 160, 22.4)
	var x0 := INF; var x1 := -INF; var z0 := INF; var z1 := -INF
	for r in rooms:
		x0 = minf(x0, float(r.get("x0", 0))); x1 = maxf(x1, float(r.get("x1", 0)))
		z0 = minf(z0, float(r.get("z0", 0))); z1 = maxf(z1, float(r.get("z1", 0)))
	return Rect2(x0, z0, x1 - x0, z1 - z0)

## Returns [eye, target] for a preset.
func shot_transform(preset: String) -> Array:
	var b := _bounds()
	var cz := 2.2
	match preset:
		"reception":
			var r := _room_or_default("reception", {"x0": b.position.x, "x1": -12.0, "z0": -cz - 6.0, "z1": cz + 6.0})
			var rx0 := float(r.x0); var rx1 := float(r.x1)
			return [Vector3(rx0 + 1.2, 1.65, float(r.z0) * 0.55 + float(r.z1) * 0.45 - 2.0), Vector3(rx1, 1.3, 0.0)]
		"corridor":
			return [Vector3(-11.0, 1.65, -0.9), Vector3(-11.0 + 30.0, 1.5, 0.35)]
		"gm_office", "sales", "warehouse", "night_gm":
			var id := "executive" if preset in ["gm_office", "night_gm"] else preset
			var r := _room_or_default(id, {"x0": 80.0, "x1": 92.0, "z0": cz, "z1": cz + 9.0})
			var x0 := float(r.x0); var x1 := float(r.x1); var z0 := float(r.z0); var z1 := float(r.z1)
			var north := z1 > 0.0 and z0 >= 0.0
			var door_z := z0 if north else z1
			var far_z := z1 if north else z0
			var inward := 1.0 if north else -1.0
			var eye := Vector3(x0 + 0.8, 1.7, door_z + inward * 0.8)
			var tgt := Vector3(x1 - (x1 - x0) * 0.35, 1.1, lerpf(door_z, far_z, 0.7))
			return [eye, tgt]
		"roof_view":
			var r := _room_or_default("executive", {"x0": 80.0, "x1": 92.0, "z0": cz, "z1": cz + 9.0})
			var cx := (float(r.x0) + float(r.x1)) * 0.5
			var far_z := float(r.z1) if float(r.z1) > 0.0 else float(r.z0)
			var s := signf(far_z) if far_z != 0.0 else 1.0
			return [Vector3(cx, 1.6, far_z - s * 1.2), Vector3(cx + 6.0, 0.2, far_z + s * 40.0)]
		"aerial":
			var c := b.get_center()
			return [Vector3(c.x - b.size.x * 0.25, 38.0, c.y - b.size.y * 2.2 - 10.0), Vector3(c.x, 0.0, c.y)]
	return shot_transform("gm_office")

func _do_screenshot() -> void:
	var cam := Camera3D.new()
	cam.name = "ShotCamera"
	var s := get_node_or_null("/root/Settings")
	cam.fov = float(s.fov) if s and "fov" in s else 70.0
	if _shot_cam == "aerial":
		cam.fov = 50.0
	cam.near = 0.05
	cam.far = 4000.0
	add_child(cam)
	var t: Array = shot_transform(_shot_cam if _shot_cam in SHOT_CAMS else "gm_office")
	cam.look_at_from_position(t[0], t[1], Vector3.UP)
	if _shot_cam == "night_gm":
		var lt := get_module("Lighting")
		if lt and lt.has_method("set_hour"):
			lt.set_hour(22.0)
	cam.make_current()
	var pl := get_module("Player")
	if pl is Node:
		(pl as Node).process_mode = Node.PROCESS_MODE_DISABLED
	print("World: screenshot cam=%s eye=%s" % [_shot_cam, t[0]])
	for i in _shot_frames:
		await get_tree().process_frame
	await RenderingServer.frame_post_draw
	var img := get_viewport().get_texture().get_image()
	var err := img.save_png(_shot_path)
	print("World: saved screenshot %s (%s)" % [_shot_path, error_string(err)])
	get_tree().quit()
