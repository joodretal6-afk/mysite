extends CharacterBody3D
## First-person player: WASD + mouse look, sprint, subtle head bob, procedural footsteps,
## E-interact focus ray, smooth glide/teleport to rooms, free-cam (photo mode / tour).
## Contract: setup(world, registry) + tick(delta). Exposed to Hud via world.get_meta("player").

signal room_changed(room: Dictionary)
signal focus_changed(prompt: String)

const EYE_HEIGHT := 1.68
const WALK_SPEED := 2.6          # m/s — realistic indoor walking pace
const SPRINT_SPEED := 5.2
const ACCEL := 9.0
const DECEL := 12.0
const GRAVITY := 9.81
const RADIUS := 0.28
const INTERACT_RANGE := 3.2
const BOB_FREQ := 1.85           # steps per second-ish (scaled by speed)
const BOB_AMP := 0.022

var world: Node3D
var registry: Dictionary = {}
var head: Node3D
var camera: Camera3D
var input_enabled := true
var free_cam := false            # photo mode / tour flying camera
var yaw := 0.0
var pitch := 0.0
var current_room: Dictionary = {}
var focus_node: Node = null
var focus_prompt := ""

var _ray: RayCast3D
var _bob_t := 0.0
var _bob_amount := 0.0
var _step_phase := 0.0
var _foot: AudioStreamPlayer
var _foot_streams: Array[AudioStreamWAV] = []
var _glide_tween: Tween
var _gliding := false
var _room_check_t := 0.0
var _rng := RandomNumberGenerator.new()

func setup(w: Node3D, reg: Dictionary) -> void:
	world = w
	registry = reg
	world.set_meta("player", self)
	collision_layer = 2
	collision_mask = 1
	floor_snap_length = 0.3
	floor_max_angle = deg_to_rad(50)
	var shape := CollisionShape3D.new()
	var cap := CapsuleShape3D.new()
	cap.radius = RADIUS
	cap.height = 1.8
	shape.shape = cap
	shape.position.y = 0.9
	add_child(shape)
	head = Node3D.new()
	head.name = "Head"
	head.position.y = EYE_HEIGHT
	add_child(head)
	camera = Camera3D.new()
	camera.name = "Camera"
	camera.near = 0.05
	camera.far = 3000.0
	var s := _settings()
	camera.fov = float(s.fov) if s and "fov" in s else 70.0
	if world.has_meta("camera_attributes"):
		var ca: Variant = world.get_meta("camera_attributes")
		if ca is CameraAttributes:
			camera.attributes = ca
	head.add_child(camera)
	_ray = RayCast3D.new()
	_ray.target_position = Vector3(0, 0, -INTERACT_RANGE)
	_ray.collision_mask = 0xFFFFFFFF & ~2
	_ray.collide_with_areas = true
	_ray.add_exception(self)
	camera.add_child(_ray)
	_build_footsteps()
	if s and s.has_signal("changed"):
		s.changed.connect(_on_settings)
	_spawn()
	if not _is_screenshot():
		camera.make_current()
		capture_mouse(true)

func _settings() -> Node:
	return get_node_or_null("/root/Settings")

func _is_screenshot() -> bool:
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--screenshot"):
			return true
	return false

func _on_settings() -> void:
	var s := _settings()
	if s and "fov" in s and camera:
		camera.fov = float(s.fov)
	if s and "master_volume" in s and _foot:
		_foot.volume_db = linear_to_db(maxf(0.001, float(s.master_volume))) - 14.0

func _spawn() -> void:
	var pos := Vector3(85, 0, 6)
	var y := PI
	if world.has_meta("spawn"):
		pos = world.get_meta("spawn")
		y = float(world.get_meta("spawn_yaw", PI))
	else:
		var r := _room("executive")
		if not r.is_empty():
			pos = _room_center(r)
	global_position = Vector3(pos.x, maxf(pos.y, 0.0) + 0.05, pos.z)
	yaw = y
	pitch = 0.0
	_apply_look()

# ───────────────────────── input ─────────────────────────
func capture_mouse(on: bool) -> void:
	if DisplayServer.get_name() == "headless":
		return
	Input.mouse_mode = Input.MOUSE_MODE_CAPTURED if on else Input.MOUSE_MODE_VISIBLE

func set_input_enabled(on: bool) -> void:
	input_enabled = on
	capture_mouse(on)
	if not on:
		velocity.x = 0.0
		velocity.z = 0.0

func _notification(what: int) -> void:
	# After Alt-Tab: never re-capture over an open panel; otherwise wait for a click.
	if what == NOTIFICATION_APPLICATION_FOCUS_IN or what == NOTIFICATION_APPLICATION_FOCUS_OUT:
		if DisplayServer.get_name() != "headless" and (not input_enabled or what == NOTIFICATION_APPLICATION_FOCUS_OUT):
			Input.mouse_mode = Input.MOUSE_MODE_VISIBLE

func _unhandled_input(event: InputEvent) -> void:
	if not input_enabled:
		return
	if event is InputEventMouseMotion and Input.mouse_mode == Input.MOUSE_MODE_CAPTURED:
		var s := _settings()
		var sens := float(s.mouse_sensitivity) if s and "mouse_sensitivity" in s else 0.0022
		var inv := -1.0 if (s and "invert_y" in s and s.invert_y) else 1.0
		yaw -= event.relative.x * sens
		pitch = clampf(pitch - event.relative.y * sens * inv, deg_to_rad(-85), deg_to_rad(85))
		_apply_look()
	elif event is InputEventMouseButton and event.pressed and Input.mouse_mode != Input.MOUSE_MODE_CAPTURED:
		if event.button_index == MOUSE_BUTTON_LEFT:
			capture_mouse(true)
	elif event is InputEventKey and event.pressed and not event.echo:
		if event.physical_keycode == KEY_E:
			interact()
			get_viewport().set_input_as_handled()

func _apply_look() -> void:
	rotation = Vector3(0, yaw, 0)
	if head:
		head.rotation = Vector3(pitch, 0, 0)

# ───────────────────────── movement ─────────────────────────
func _physics_process(delta: float) -> void:
	if world == null or _gliding:
		return
	if free_cam:
		_fly(delta)
		return
	var dir := Vector3.ZERO
	var sprint := false
	if input_enabled:
		var iv := Vector2(
			float(Input.is_physical_key_pressed(KEY_D)) - float(Input.is_physical_key_pressed(KEY_A)),
			float(Input.is_physical_key_pressed(KEY_S)) - float(Input.is_physical_key_pressed(KEY_W)))
		if Input.is_key_pressed(KEY_RIGHT): iv.x += 1
		if Input.is_key_pressed(KEY_LEFT): iv.x -= 1
		if Input.is_key_pressed(KEY_DOWN): iv.y += 1
		if Input.is_key_pressed(KEY_UP): iv.y -= 1
		iv = iv.limit_length(1.0)
		dir = (transform.basis * Vector3(iv.x, 0, iv.y))
		dir.y = 0
		sprint = Input.is_physical_key_pressed(KEY_SHIFT)
	var target := dir * (SPRINT_SPEED if sprint else WALK_SPEED)
	var hv := Vector3(velocity.x, 0, velocity.z)
	hv = hv.move_toward(target, (ACCEL if dir.length() > 0.01 else DECEL) * delta * maxf(1.0, hv.length()))
	velocity.x = hv.x
	velocity.z = hv.z
	if is_on_floor():
		velocity.y = -0.5
	else:
		velocity.y -= GRAVITY * delta
	move_and_slide()
	# Safety net: never fall through a missing floor (top-floor plate at y=0).
	if global_position.y < -0.5:
		global_position.y = 0.05
		velocity.y = 0.0
	_head_bob(delta, hv.length(), sprint)

func _head_bob(delta: float, speed: float, sprint: bool) -> void:
	var moving := speed > 0.4 and (is_on_floor() or global_position.y < 0.1)
	_bob_amount = lerpf(_bob_amount, 1.0 if moving else 0.0, clampf(delta * 6.0, 0, 1))
	if moving:
		var f := BOB_FREQ * (speed / WALK_SPEED) * 0.5
		_bob_t += delta * f * TAU
		var prev := _step_phase
		_step_phase = fmod(_bob_t / PI, 1.0)
		if _step_phase < prev:
			_play_step(sprint)
	var amp := BOB_AMP * _bob_amount * (1.4 if sprint else 1.0)
	head.position = Vector3(cos(_bob_t * 0.5) * amp * 0.5, EYE_HEIGHT + absf(sin(_bob_t)) * amp - amp * 0.5, 0)

func _fly(delta: float) -> void:
	var iv := Vector3(
		float(Input.is_physical_key_pressed(KEY_D)) - float(Input.is_physical_key_pressed(KEY_A)),
		float(Input.is_physical_key_pressed(KEY_E) or Input.is_physical_key_pressed(KEY_SPACE)) - float(Input.is_physical_key_pressed(KEY_Q) or Input.is_physical_key_pressed(KEY_CTRL)),
		float(Input.is_physical_key_pressed(KEY_S)) - float(Input.is_physical_key_pressed(KEY_W)))
	var sp := 6.0 if Input.is_physical_key_pressed(KEY_SHIFT) else 1.8
	var b := camera.global_transform.basis
	var move := b.x * iv.x + Vector3.UP * iv.y + b.z * iv.z
	global_position += move * sp * delta
	head.position = Vector3(0, EYE_HEIGHT, 0)

# ───────────────────────── tick: focus ray + room tracking ─────────────────────────
func tick(delta: float) -> void:
	if world == null:
		return
	_update_focus()
	_room_check_t -= delta
	if _room_check_t <= 0.0:
		_room_check_t = 0.25
		var r := room_at(global_position)
		if str(r.get("id", "")) != str(current_room.get("id", "")):
			current_room = r
			room_changed.emit(r)

func _update_focus() -> void:
	var node: Node = null
	var prompt := ""
	if _ray and input_enabled and not free_cam:
		_ray.force_raycast_update()
		if _ray.is_colliding():
			node = _interactive_of(_ray.get_collider() as Node)
			if node:
				prompt = _prompt_of(node)
	if node != focus_node or prompt != focus_prompt:
		focus_node = node
		focus_prompt = prompt
		focus_changed.emit(prompt)

## Walk up from a collider to the first node that is interactive.
func _interactive_of(n: Node) -> Node:
	var depth := 0
	while n and depth < 8:
		if n.has_method("interact") or n.has_meta("interact") or n.has_meta("employee") or n.has_meta("page"):
			return n
		n = n.get_parent()
		depth += 1
	return null

func _prompt_of(n: Node) -> String:
	if n.has_method("get_prompt"):
		return str(n.get_prompt())
	if n.has_meta("prompt"):
		return str(n.get_meta("prompt"))
	if n.has_meta("employee"):
		var e: Variant = n.get_meta("employee")
		if e is Dictionary:
			return "تكلّم مع %s — %s" % [e.get("name", ""), e.get("role", "")]
	if n.has_meta("page"):
		return "افتح الصفحة"
	return "تفاعل"

func interact() -> void:
	var n := focus_node
	if n == null or not is_instance_valid(n):
		return
	if n.has_method("interact"):
		n.interact(self)
		return
	var hud: Object = world.get_meta("hud") if world.has_meta("hud") else null
	if n.has_meta("employee") and hud and hud.has_method("open_chat"):
		hud.open_chat(n.get_meta("employee"))
	elif n.has_meta("page"):
		var api := get_node_or_null("/root/Api")
		if api:
			api.open_page(str(n.get_meta("page")))
	elif n.has_meta("interact"):
		var c: Variant = n.get_meta("interact")
		if c is Callable:
			(c as Callable).call()

# ───────────────────────── rooms + glide ─────────────────────────
func _rooms() -> Array:
	return world.get_meta("rooms", []) if world and world.has_meta("rooms") else []

func _room(id: String) -> Dictionary:
	for r in _rooms():
		if r is Dictionary and str(r.get("id", "")) == id:
			return r
	return {}

func _room_center(r: Dictionary) -> Vector3:
	if r.get("center") is Vector3:
		return r.center
	return Vector3((float(r.get("x0", 0)) + float(r.get("x1", 0))) * 0.5, 0, (float(r.get("z0", 0)) + float(r.get("z1", 0))) * 0.5)

func room_at(p: Vector3) -> Dictionary:
	for r in _rooms():
		if r is Dictionary and p.x >= float(r.get("x0", 0)) and p.x <= float(r.get("x1", 0)) and p.z >= float(r.get("z0", 0)) and p.z <= float(r.get("z1", 0)):
			return r
	return {}

func current_room_id() -> String:
	return str(current_room.get("id", ""))

## Glide into a room: walk-like path through its door, ending inside looking at the room.
func glide_to_room(id: String, duration: float = -1.0) -> void:
	var r := _room(id)
	if r.is_empty():
		return
	var center := _room_center(r)
	var door: Vector3 = r.get("door", center) if r.get("door") is Vector3 else center
	var z0 := float(r.get("z0", 0)); var z1 := float(r.get("z1", 0))
	var inward := 0.0
	if z0 >= 0.0: inward = 1.0
	elif z1 <= 0.0: inward = -1.0
	var inside := Vector3(door.x, 0, door.z + inward * 2.2) if inward != 0.0 else center
	var corridor_pt := Vector3(door.x, 0, door.z - inward * 1.0) if inward != 0.0 else center
	var look := Vector3(center.x, 1.2, center.z + inward * 1.5)
	glide_path([corridor_pt, door, inside], look, duration)

func glide_to(pos: Vector3, look_target: Vector3, duration: float = -1.0) -> void:
	glide_path([pos], look_target, duration)

func glide_path(points: Array, look_target: Vector3, duration: float = -1.0) -> void:
	if points.is_empty():
		return
	if _glide_tween and _glide_tween.is_valid():
		_glide_tween.kill()
	_gliding = true
	velocity = Vector3.ZERO
	var start := global_position
	var pts: Array = [start]
	# Route via the corridor centre line so we don't clip through walls.
	var first: Vector3 = points[0]
	var in_room := not room_at(start).is_empty() and absf(start.z) > 2.2
	if in_room:
		var r := room_at(start)
		var d: Vector3 = r.get("door", start) if r.get("door") is Vector3 else start
		pts.append(Vector3(d.x, 0, d.z * 0.5 + signf(start.z) * 1.0))
		pts.append(Vector3(d.x, 0, 0))
	if absf(first.z) <= 2.2 or in_room or absf(start.z) <= 2.2:
		pts.append(Vector3(first.x, 0, 0))
	for p in points:
		pts.append(p)
	var length := 0.0
	for i in range(1, pts.size()):
		length += (pts[i] as Vector3).distance_to(pts[i - 1])
	var dur := duration if duration > 0.0 else clampf(length / 9.0, 1.2, 9.0)
	var end_dir := look_target - (pts[-1] as Vector3)
	var end_yaw := atan2(-end_dir.x, -end_dir.z)
	var end_pitch := clampf(atan2(look_target.y - EYE_HEIGHT, Vector2(end_dir.x, end_dir.z).length()), -0.6, 0.4)
	var start_yaw := yaw
	var dyaw := wrapf(end_yaw - start_yaw, -PI, PI)
	var start_pitch := pitch
	_g = {"pts": pts, "len": length, "start_yaw": start_yaw, "dyaw": dyaw, "start_pitch": start_pitch,
		"end_yaw": end_yaw, "end_pitch": end_pitch}
	_glide_tween = create_tween()
	_glide_tween.set_trans(Tween.TRANS_SINE).set_ease(Tween.EASE_IN_OUT)
	_glide_tween.tween_method(_glide_step, 0.0, 1.0, dur)
	_glide_tween.tween_callback(_glide_done)

var _g: Dictionary = {}

func _glide_step(t: float) -> void:
	var pts: Array = _g.pts
	var p := _along(pts, t)
	global_position = Vector3(p.x, global_position.y, p.z)
	var ahead := _along(pts, minf(1.0, t + 0.04))
	var mv := ahead - p
	var k := smoothstep(0.55, 1.0, t)
	var sy: float = _g.start_yaw
	var ey: float = sy + float(_g.dyaw)
	if mv.length() > 0.05 and t < 0.92:
		var path_yaw := atan2(-mv.x, -mv.z)
		yaw = lerp_angle(lerp_angle(sy, path_yaw, smoothstep(0.0, 0.15, t)), ey, k)
	else:
		yaw = lerp_angle(yaw, ey, 0.2)
	if k > 0.0:
		pitch = lerpf(float(_g.start_pitch), float(_g.end_pitch), k)
	else:
		pitch = lerpf(float(_g.start_pitch), 0.0, smoothstep(0.0, 0.2, t))
	_apply_look()
	head.position = Vector3(0, EYE_HEIGHT + sin(t * float(_g.len) * 2.2) * 0.008, 0)

func _glide_done() -> void:
	_gliding = false
	yaw = float(_g.end_yaw)
	pitch = float(_g.end_pitch)
	_apply_look()

func is_gliding() -> bool:
	return _gliding

func _along(pts: Array, t: float) -> Vector3:
	var total := 0.0
	var segs: Array[float] = []
	for i in range(1, pts.size()):
		var l := (pts[i] as Vector3).distance_to(pts[i - 1])
		segs.append(l)
		total += l
	if total <= 0.0001:
		return pts[-1]
	var d := t * total
	for i in segs.size():
		if d <= segs[i] or i == segs.size() - 1:
			return (pts[i] as Vector3).lerp(pts[i + 1], clampf(d / maxf(segs[i], 0.0001), 0.0, 1.0))
		d -= segs[i]
	return pts[-1]

# ───────────────────────── free cam (photo mode / tour) ─────────────────────────
func set_free_cam(on: bool) -> void:
	free_cam = on
	collision_mask = 0 if on else 1
	if not on:
		# drop back to the floor
		global_position.y = 0.05
		velocity = Vector3.ZERO

func set_fov(f: float) -> void:
	if camera:
		camera.fov = clampf(f, 15.0, 110.0)

# ───────────────────────── footsteps (procedural, soft) ─────────────────────────
func _build_footsteps() -> void:
	_foot = AudioStreamPlayer.new()
	_foot.name = "Footsteps"
	var s := _settings()
	var vol := float(s.master_volume) if s and "master_volume" in s else 0.8
	_foot.volume_db = linear_to_db(maxf(0.001, vol)) - 14.0
	add_child(_foot)
	_rng.seed = 1337
	var rate := 22050
	for v in 4:
		var n := int(rate * 0.16)
		var data := PackedByteArray()
		data.resize(n * 2)
		var lp := 0.0
		var lp2 := 0.0
		var cutoff := 0.10 + 0.03 * v
		for i in n:
			var t := float(i) / rate
			var env := (1.0 - exp(-t * 900.0)) * exp(-t * (38.0 + v * 4.0))
			var heel := exp(-t * 160.0) * sin(TAU * (70.0 + v * 8.0) * t) * 0.6
			var noise := _rng.randf_range(-1.0, 1.0)
			lp += (noise - lp) * cutoff
			lp2 += (lp - lp2) * cutoff
			var smp := clampf((lp2 * 2.6 + heel) * env, -1.0, 1.0)
			data.encode_s16(i * 2, int(smp * 30000.0))
		var w := AudioStreamWAV.new()
		w.format = AudioStreamWAV.FORMAT_16_BITS
		w.mix_rate = rate
		w.stereo = false
		w.data = data
		_foot_streams.append(w)

func _play_step(sprint: bool) -> void:
	if _foot == null or _foot_streams.is_empty() or DisplayServer.get_name() == "headless":
		return
	_foot.stream = _foot_streams[_rng.randi() % _foot_streams.size()]
	_foot.pitch_scale = _rng.randf_range(0.92, 1.08) * (1.06 if sprint else 1.0)
	_foot.play()
