extends Node3D
## People: every employee from the registry, seated at their department's desk spots
## (world.get_meta("rooms")[i].desk_spots/desk_yaws) using the owner's Mixamo models
## (assets/owner/man-*.fbx with Idle/Walk clips). A few employees stroll between rooms along
## the corridor. Contract: setup(world, registry) + tick(delta).

const PersonScript := preload("res://scripts/people/person.gd")
const MODELS := ["res://assets/owner/man-1.fbx", "res://assets/owner/man-2.fbx",
	"res://assets/owner/man-3.fbx", "res://assets/owner/man-4.fbx"]
const WALKERS := {"low": 2, "high": 3, "ultra": 4, "cinematic": 5}
const CZ := 2.2

var world: Node3D
var registry: Dictionary = {}
var people: Array = []
var walkers: Array = []
var by_id: Dictionary = {}
var _scenes: Array = []
var _rooms: Array = []
var _quality := "ultra"
var _rng := RandomNumberGenerator.new()

func setup(w: Node3D, reg: Dictionary) -> void:
	world = w
	registry = reg
	_rng.seed = 7331
	var s := get_node_or_null("/root/Settings")
	if s and "quality" in s:
		_quality = str(s.quality)
	_rooms = w.get_meta("rooms", []) if w.has_meta("rooms") else []
	for p in MODELS:
		if ResourceLoader.exists(p):
			var ps: Variant = load(p)
			if ps is PackedScene:
				_scenes.append(ps)
	if _scenes.is_empty():
		push_warning("People: no character models found")
		return
	_fix_root_motion()
	w.set_meta("people", self)
	_spawn_all()

func _employees() -> Array:
	var out: Array = []
	var e: Variant = registry.get("employees", [])
	if e is Array and not (e as Array).is_empty():
		return e
	for d in registry.get("departments", []):
		if d is Dictionary:
			for x in d.get("employees", []):
				var c: Dictionary = (x as Dictionary).duplicate()
				c["dept"] = d.get("id", "")
				out.append(c)
	return out

func _room(id: String) -> Dictionary:
	for r in _rooms:
		if r is Dictionary and str(r.get("id", "")) == id:
			return r
	return {}

func _center(r: Dictionary) -> Vector3:
	if r.get("center") is Vector3:
		return r.center
	return Vector3((float(r.get("x0", 0)) + float(r.get("x1", 0))) * 0.5, 0, (float(r.get("z0", 0)) + float(r.get("z1", 0))) * 0.5)

func _door(r: Dictionary) -> Vector3:
	return r.door if r.get("door") is Vector3 else _center(r)

## Mixamo Walk clips can carry forward root motion on Hips; strip horizontal drift so walking is in place.
func _fix_root_motion() -> void:
	for ps in _scenes:
		var n: Node = (ps as PackedScene).instantiate()
		for ap in n.find_children("*", "AnimationPlayer", true, false):
			for an in (ap as AnimationPlayer).get_animation_list():
				var a: Animation = (ap as AnimationPlayer).get_animation(an)
				if a == null or a.has_meta("rm_fixed"):
					continue
				a.set_meta("rm_fixed", true)
				for t in a.get_track_count():
					if a.track_get_type(t) != Animation.TYPE_POSITION_3D:
						continue
					if not str(a.track_get_path(t)).ends_with("Hips"):
						continue
					var k := a.track_get_key_count(t)
					if k < 2:
						continue
					var p0: Vector3 = a.track_get_key_value(t, 0)
					var p1: Vector3 = a.track_get_key_value(t, k - 1)
					var drift := p1 - p0
					drift.y = 0.0
					var len := a.length if a.length > 0.0 else 1.0
					for i in k:
						var v: Vector3 = a.track_get_key_value(t, i)
						var f := a.track_get_key_time(t, i) / len
						var nv := v - drift * f
						a.track_set_key_value(t, i, nv)
		n.free()

func _female(e: Dictionary) -> bool:
	return bool(e.get("female", false))

func _scene_for(e: Dictionary) -> PackedScene:
	var h: int = abs(str(e.get("id", "")).hash())
	return _scenes[h % _scenes.size()]

func _spawn_all() -> void:
	var emps := _employees()
	var groups: Dictionary = {}
	for e in emps:
		if e is Dictionary:
			var d := str(e.get("dept", ""))
			if not groups.has(d):
				groups[d] = []
			(groups[d] as Array).append(e)
	# choose walkers: from departments with 2+ people, never secretary/reception
	var cand: Array = []
	for d in groups:
		if (groups[d] as Array).size() >= 2 and d != "reception" and not _room(d).is_empty():
			for e in groups[d]:
				if not e.get("secretary", false):
					cand.append(e)
	var nwalk: int = WALKERS.get(_quality, 3)
	var walk_ids: Dictionary = {}
	cand.sort_custom(func(a, b): return str(a.get("id")).hash() < str(b.get("id")).hash())
	for e in cand:
		if walk_ids.size() >= nwalk:
			break
		if not walk_ids.has(str(e.get("dept"))):
			walk_ids[str(e.get("id"))] = true
	for d in groups:
		var r := _room(d)
		if r.is_empty():
			r = _room("reception")
		if r.is_empty():
			continue
		var spots: Array = r.get("desk_spots", [])
		var yaws: Array = r.get("desk_yaws", [])
		var si := 0
		for e in groups[d]:
			var is_w := walk_ids.has(str(e.get("id")))
			var p := _make(e, is_w)
			if is_w:
				var c := _center(r)
				p.stand_at(c + Vector3(_rng.randf_range(-1.5, 1.5), 0, _rng.randf_range(-1.0, 1.0)), _rng.randf() * TAU)
				walkers.append(p)
				p.wait_left = _rng.randf_range(0.5, 6.0)
				p.state = "wait"
				p.on_arrive = _next_trip
				p.set_meta("room", d)
			elif si < spots.size():
				var yaw: float = float(yaws[si]) if si < yaws.size() else 0.0
				p.sit_at(spots[si], yaw)
				si += 1
			else:
				# standing beside a colleague's desk
				var c2 := _center(r)
				var off := Vector3(_rng.randf_range(-2.0, 2.0), 0, _rng.randf_range(-1.2, 1.2))
				p.stand_at(c2 + off, atan2(-off.x, -off.z) if off.length() > 0.1 else 0.0)

func _make(e: Dictionary, is_walker: bool) -> Node3D:
	var p: Node3D = PersonScript.new()
	add_child(p)
	p.build(e, _scene_for(e), _female(e), is_walker, _quality)
	people.append(p)
	by_id[str(e.get("id", ""))] = p
	return p

## Route between two rooms: inside → door → corridor lane → other door → inside.
func _route(from_id: String, to_id: String) -> Array:
	var a := _room(from_id)
	var b := _room(to_id)
	var pts: Array = []
	if a.is_empty() or b.is_empty():
		return pts
	var da := _door(a)
	var db := _door(b)
	var lane_a := Vector3(da.x, 0, signf(da.z) * 0.75) if absf(da.z) > 0.5 else da + Vector3(1.5, 0, 0)
	var lane_b := Vector3(db.x, 0, signf(db.z) * 0.75) if absf(db.z) > 0.5 else db + Vector3(1.5, 0, 0)
	var in_b := db + (_center(b) - db).normalized() * _rng.randf_range(1.4, 2.4) + Vector3(_rng.randf_range(-0.8, 0.8), 0, 0)
	pts.append(da + (_center(a) - da).normalized() * 0.9)
	pts.append(da)
	pts.append(lane_a)
	pts.append(lane_b)
	pts.append(db)
	pts.append(in_b)
	return pts

func _next_trip(p: Node3D) -> void:
	var from := str(p.get_meta("room", ""))
	var home := str(p.emp.get("dept", ""))
	var to := home
	if from == home:
		var ids: Array = []
		for r in _rooms:
			var id := str(r.get("id", ""))
			if id != home and id != "" and not id.begins_with("pantry") and absf(_door(r).x - _door(_room(home)).x) < 45.0:
				ids.append(id)
		if ids.is_empty():
			return
		to = ids[_rng.randi() % ids.size()]
	p.set_meta("room", to)
	p.walk(_route(from, to), _next_trip)

func tick(delta: float) -> void:
	var cam := get_viewport().get_camera_3d()
	var cp := cam.global_position if cam else Vector3(0, 1000, 0)
	for p in people:
		if is_instance_valid(p):
			p.tick(delta, cp)

## Public helpers for other modules (Hud / quests).
func get_person(emp_id: String) -> Node3D:
	return by_id.get(emp_id)
