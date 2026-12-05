class_name Furniture
extends RefCounted
## Procedural, PBR-textured furniture + loader for owner kit-*.glb and Poly Haven models.
## Every builder returns a Node3D whose origin is on the floor at the item's centre; -Z is the
## item's "front" (the side a person sits/stands at) unless stated otherwise.

const Mat := preload("res://scripts/materials.gd")
const OWNER_DIR := "res://assets/owner/"
const PH_DIR := "res://assets/ph/"

static var _model_cache: Dictionary = {}
static var rng := RandomNumberGenerator.new()

# ---------------------------------------------------------------- primitives
static func box(parent: Node3D, size: Vector3, pos: Vector3, mat: Material, collide: bool = false, rot_y: float = 0.0) -> MeshInstance3D:
	var mi := MeshInstance3D.new()
	var bm := BoxMesh.new()
	bm.size = size
	mi.mesh = bm
	mi.material_override = mat
	mi.position = pos
	mi.rotation.y = rot_y
	parent.add_child(mi)
	if collide:
		add_collider(parent, size, pos, rot_y)
	return mi

static func cyl(parent: Node3D, r_top: float, r_bot: float, h: float, pos: Vector3, mat: Material, segs: int = 24) -> MeshInstance3D:
	var mi := MeshInstance3D.new()
	var cm := CylinderMesh.new()
	cm.top_radius = r_top
	cm.bottom_radius = r_bot
	cm.height = h
	cm.radial_segments = segs
	cm.rings = 1
	mi.mesh = cm
	mi.material_override = mat
	mi.position = pos
	parent.add_child(mi)
	return mi

static func sphere(parent: Node3D, r: float, pos: Vector3, mat: Material, scale: Vector3 = Vector3.ONE) -> MeshInstance3D:
	var mi := MeshInstance3D.new()
	var sm := SphereMesh.new()
	sm.radius = r
	sm.height = r * 2.0
	sm.radial_segments = 16
	sm.rings = 8
	mi.mesh = sm
	mi.material_override = mat
	mi.position = pos
	mi.scale = scale
	parent.add_child(mi)
	return mi

## Rounded "pillow" box (capsule-ish) for cushions: a box with a slightly smaller sphere-scaled cap.
static func cushion(parent: Node3D, size: Vector3, pos: Vector3, mat: Material, rot_x: float = 0.0) -> Node3D:
	var n := Node3D.new()
	n.position = pos
	n.rotation.x = rot_x
	parent.add_child(n)
	box(n, size - Vector3(0.04, 0.04, 0.04), Vector3.ZERO, mat)
	var s := sphere(n, 0.5, Vector3.ZERO, mat, size)
	s.scale = Vector3(size.x * 1.02, size.y, size.z * 1.02)
	return n

static func add_collider(parent: Node3D, size: Vector3, pos: Vector3, rot_y: float = 0.0) -> StaticBody3D:
	var sb := StaticBody3D.new()
	var cs := CollisionShape3D.new()
	var bs := BoxShape3D.new()
	bs.size = size
	cs.shape = bs
	sb.add_child(cs)
	sb.position = pos
	sb.rotation.y = rot_y
	parent.add_child(sb)
	return sb

static func _root(parent: Node3D, pos: Vector3, rot_y: float, nm: String) -> Node3D:
	var n := Node3D.new()
	n.name = nm
	n.position = pos
	n.rotation.y = rot_y
	parent.add_child(n)
	return n

# ---------------------------------------------------------------- model loading
static func _dev_dir() -> String:
	return ProjectSettings.globalize_path("res://").path_join("../public/hq-assets/").simplify_path() + "/"

static func _model_paths(name: String) -> Array:
	var a: Array = []
	if name.begins_with("kit-") or name.ends_with(".glb"):
		var f := name if name.ends_with(".glb") else name + ".glb"
		a.append(OWNER_DIR + f)
		a.append(_dev_dir() + f)
	else:
		for ext in ["gltf", "glb"]:
			a.append("%s%s/%s_2k.%s" % [PH_DIR, name, name, ext])
			a.append("%s%s/%s.%s" % [PH_DIR, name, name, ext])
			a.append("%s%s_2k.%s" % [PH_DIR, name, ext])
	return a

## Returns a fresh instance of the model or null.
static func load_model(name: String) -> Node3D:
	if OS.get_environment("HQ_NO_MODELS") == "1":
		return null
	if _model_cache.has(name):
		var c = _model_cache[name]
		if c == null:
			return null
		if c is PackedScene:
			return (c as PackedScene).instantiate() as Node3D
		return (c as Node3D).duplicate() as Node3D
	var result = null
	for p in _model_paths(name):
		if p.begins_with("res://") and ResourceLoader.exists(p):
			var ps = load(p)
			if ps is PackedScene:
				result = ps
				break
		if FileAccess.file_exists(p):
			var doc := GLTFDocument.new()
			var st := GLTFState.new()
			var gp: String = p if not p.begins_with("res://") else ProjectSettings.globalize_path(p)
			if doc.append_from_file(gp, st) == OK:
				var node := doc.generate_scene(st)
				if node is Node3D:
					result = node
					break
	_model_cache[name] = result
	if result == null:
		return null
	if result is PackedScene:
		return (result as PackedScene).instantiate() as Node3D
	return (result as Node3D).duplicate() as Node3D

static func _collect_aabb(n: Node, xf: Transform3D, acc: Array) -> void:
	var t := xf
	if n is Node3D:
		t = xf * (n as Node3D).transform
	if n is MeshInstance3D and (n as MeshInstance3D).mesh != null:
		var bb := t * (n as MeshInstance3D).mesh.get_aabb()
		if acc.is_empty():
			acc.append(bb)
		else:
			acc[0] = (acc[0] as AABB).merge(bb)
	for c in n.get_children():
		_collect_aabb(c, t, acc)

static func model_aabb(n: Node3D) -> AABB:
	var acc: Array = []
	_collect_aabb(n, Transform3D.IDENTITY, acc)
	# the root transform is included by _collect_aabb; strip it
	if acc.is_empty():
		return AABB()
	return n.transform.affine_inverse() * (acc[0] as AABB)

static func _shadows(n: Node) -> void:
	if n is GeometryInstance3D:
		(n as GeometryInstance3D).cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON
	for c in n.get_children():
		_shadows(c)

## Place a model fitted to `fit` (metres; components <= 0 are ignored, uniform scale so it fits
## inside every given dimension). Origin of the result: floor-centre. Returns null if missing.
static func model(parent: Node3D, names: Array, pos: Vector3, rot_y: float, fit: Vector3, collide: bool = true, model_yaw: float = PI) -> Node3D:
	for nm in names:
		var m := load_model(String(nm))
		if m == null:
			continue
		var holder := _root(parent, pos, rot_y, String(nm).replace("-", "_"))
		var inner := Node3D.new()
		holder.add_child(inner)
		inner.add_child(m)
		inner.rotation.y = model_yaw
		m.transform = Transform3D.IDENTITY
		var bb := model_aabb(m)
		if bb.size.length() < 0.0001:
			holder.queue_free()
			continue
		var s := 1e9
		if fit.x > 0.0: s = minf(s, fit.x / maxf(bb.size.x, 0.001))
		if fit.y > 0.0: s = minf(s, fit.y / maxf(bb.size.y, 0.001))
		if fit.z > 0.0: s = minf(s, fit.z / maxf(bb.size.z, 0.001))
		if s > 1e8: s = 1.0
		m.scale = Vector3.ONE * s
		var c := bb.get_center() * s
		m.position = Vector3(-c.x, -bb.position.y * s, -c.z)
		_shadows(m)
		if collide:
			var sz := bb.size * s
			var rs := Vector3(sz.x, sz.y, sz.z)
			if absf(sin(model_yaw)) > 0.7:
				rs = Vector3(sz.z, sz.y, sz.x)
			add_collider(holder, rs, Vector3(0, sz.y * 0.5, 0))
		return holder
	return null

# ---------------------------------------------------------------- furniture
static func office_desk(parent: Node3D, pos: Vector3, rot_y: float, w: float = 1.6, d: float = 0.8, top_mat: Material = null, accent: Color = Color(0.2, 0.5, 0.9), with_pc: bool = true) -> Node3D:
	var n := _root(parent, pos, rot_y, "Desk")
	var top := top_mat if top_mat != null else Mat.get_mat("oak")
	var frame := Mat.color(Color(0.12, 0.12, 0.13), 0.4, 0.8)
	box(n, Vector3(w, 0.035, d), Vector3(0, 0.735, 0), top)
	# sled legs (steel)
	for sx in [-1.0, 1.0]:
		var x: float = sx * (w * 0.5 - 0.06)
		box(n, Vector3(0.05, 0.7, 0.05), Vector3(x, 0.37, -d * 0.38), frame)
		box(n, Vector3(0.05, 0.7, 0.05), Vector3(x, 0.37, d * 0.38), frame)
		box(n, Vector3(0.05, 0.03, d * 0.85), Vector3(x, 0.015, 0), frame)
		box(n, Vector3(0.05, 0.04, d * 0.8), Vector3(x, 0.70, 0), frame)
	# modesty panel + drawer pedestal
	box(n, Vector3(w - 0.2, 0.35, 0.018), Vector3(0, 0.5, d * 0.45), Mat.get_mat("metal_dark"))
	box(n, Vector3(0.42, 0.6, d * 0.75), Vector3(w * 0.5 - 0.35, 0.31, 0.02), Mat.color(Color(0.82, 0.82, 0.83), 0.45))
	for i in 3:
		box(n, Vector3(0.18, 0.012, 0.012), Vector3(w * 0.5 - 0.35, 0.18 + i * 0.18, -d * 0.36), Mat.chrome())
	add_collider(n, Vector3(w, 0.76, d), Vector3(0, 0.38, 0))
	if with_pc:
		monitor(n, Vector3(-0.1 if w > 1.3 else 0.0, 0.755, d * 0.22), 0.0, accent)
		if w > 1.5:
			monitor(n, Vector3(0.48, 0.755, d * 0.18), -0.35, accent.lerp(Color(0.9, 0.5, 0.2), 0.5))
		box(n, Vector3(0.44, 0.018, 0.14), Vector3(-0.1, 0.762, -d * 0.18), Mat.color(Color(0.1, 0.1, 0.11), 0.5))
		box(n, Vector3(0.06, 0.02, 0.1), Vector3(0.25, 0.762, -d * 0.18), Mat.color(Color(0.1, 0.1, 0.11), 0.4))
		box(n, Vector3(0.24, 0.003, 0.2), Vector3(0.25, 0.754, -d * 0.18), Mat.get_mat("leather_black"))
		# papers + mug
		box(n, Vector3(0.21, 0.006, 0.297), Vector3(-w * 0.5 + 0.25, 0.756, -0.05), Mat.color(Color(0.95, 0.95, 0.93), 0.9), false, 0.2)
		cyl(n, 0.04, 0.036, 0.1, Vector3(-w * 0.5 + 0.5, 0.803, 0.15), Mat.color(Color(0.95, 0.95, 0.95), 0.25))
	return n

static func monitor(parent: Node3D, pos: Vector3, rot_y: float, accent: Color) -> Node3D:
	var n := _root(parent, pos, rot_y, "Monitor")
	var dark := Mat.color(Color(0.05, 0.05, 0.055), 0.35, 0.3)
	box(n, Vector3(0.22, 0.012, 0.18), Vector3(0, 0.006, 0.02), Mat.get_mat("metal_brushed"))
	box(n, Vector3(0.04, 0.32, 0.03), Vector3(0, 0.17, 0.06), Mat.get_mat("metal_brushed"))
	box(n, Vector3(0.62, 0.37, 0.025), Vector3(0, 0.38, 0.03), dark)
	box(n, Vector3(0.60, 0.345, 0.002), Vector3(0, 0.385, 0.0165), Mat.screen(accent))
	return n

static func office_chair(parent: Node3D, pos: Vector3, rot_y: float, fabric: Material = null) -> Node3D:
	var n := _root(parent, pos, rot_y, "Chair")
	var fab := fabric if fabric != null else Mat.get_mat("fabric", Color(0.35, 0.35, 0.38))
	var black := Mat.color(Color(0.06, 0.06, 0.06), 0.45)
	# 5 star base
	for i in 5:
		var a := TAU * i / 5.0
		var leg := box(n, Vector3(0.03, 0.03, 0.3), Vector3(sin(a) * 0.15, 0.07, cos(a) * 0.15), Mat.chrome(), false, a)
		cyl(n, 0.025, 0.025, 0.04, Vector3(sin(a) * 0.3, 0.025, cos(a) * 0.3), black, 10)
	cyl(n, 0.025, 0.025, 0.36, Vector3(0, 0.26, 0), Mat.chrome(), 12)
	cushion(n, Vector3(0.5, 0.08, 0.48), Vector3(0, 0.47, 0), fab)
	box(n, Vector3(0.36, 0.03, 0.2), Vector3(0, 0.42, 0.05), black)
	cushion(n, Vector3(0.46, 0.58, 0.07), Vector3(0, 0.82, 0.26), fab, -0.12)
	for sx in [-1.0, 1.0]:
		box(n, Vector3(0.03, 0.2, 0.03), Vector3(sx * 0.26, 0.57, 0.02), black)
		box(n, Vector3(0.06, 0.025, 0.24), Vector3(sx * 0.26, 0.67, 0.0), black)
	add_collider(n, Vector3(0.6, 1.1, 0.6), Vector3(0, 0.55, 0))
	return n

static func exec_chair(parent: Node3D, pos: Vector3, rot_y: float) -> Node3D:
	var n := _root(parent, pos, rot_y, "ExecChair")
	var lea := Mat.get_mat("leather_black")
	for i in 5:
		var a := TAU * i / 5.0
		box(n, Vector3(0.04, 0.035, 0.34), Vector3(sin(a) * 0.17, 0.07, cos(a) * 0.17), Mat.chrome(), false, a)
	cyl(n, 0.03, 0.03, 0.36, Vector3(0, 0.27, 0), Mat.chrome(), 12)
	cushion(n, Vector3(0.58, 0.12, 0.55), Vector3(0, 0.5, 0), lea)
	cushion(n, Vector3(0.56, 0.85, 0.12), Vector3(0, 1.0, 0.3), lea, -0.1)
	cushion(n, Vector3(0.42, 0.18, 0.1), Vector3(0, 1.38, 0.35), lea, -0.1)
	for sx in [-1.0, 1.0]:
		box(n, Vector3(0.04, 0.22, 0.04), Vector3(sx * 0.31, 0.62, 0.0), Mat.chrome())
		cushion(n, Vector3(0.09, 0.06, 0.34), Vector3(sx * 0.31, 0.74, -0.02), lea)
	add_collider(n, Vector3(0.7, 1.4, 0.7), Vector3(0, 0.7, 0))
	return n

static func sofa(parent: Node3D, pos: Vector3, rot_y: float, w: float = 2.2, fab: Material = null, seats: int = 3) -> Node3D:
	var n := _root(parent, pos, rot_y, "Sofa")
	var f := fab if fab != null else Mat.get_mat("fabric", Color(0.55, 0.53, 0.5))
	var leg := Mat.color(Color(0.08, 0.08, 0.08), 0.3, 0.9)
	var d := 0.92
	box(n, Vector3(w, 0.22, d), Vector3(0, 0.23, 0), f)
	var sw := (w - 0.36) / seats
	for i in seats:
		var x := -w * 0.5 + 0.18 + sw * (i + 0.5)
		cushion(n, Vector3(sw - 0.02, 0.14, d - 0.25), Vector3(x, 0.41, -0.08), f)
		cushion(n, Vector3(sw - 0.04, 0.42, 0.16), Vector3(x, 0.66, d * 0.5 - 0.2), f, -0.18)
	box(n, Vector3(w, 0.62, 0.16), Vector3(0, 0.5, d * 0.5 - 0.08), f)
	for sx in [-1.0, 1.0]:
		cushion(n, Vector3(0.18, 0.5, d), Vector3(sx * (w * 0.5 - 0.09), 0.42, 0), f)
		for sz in [-1.0, 1.0]:
			cyl(n, 0.018, 0.012, 0.12, Vector3(sx * (w * 0.5 - 0.1), 0.06, sz * (d * 0.5 - 0.1)), leg, 8)
	add_collider(n, Vector3(w, 0.85, d), Vector3(0, 0.42, 0))
	return n

static func armchair(parent: Node3D, pos: Vector3, rot_y: float, fab: Material = null) -> Node3D:
	return sofa(parent, pos, rot_y, 0.95, fab, 1)

static func coffee_table(parent: Node3D, pos: Vector3, rot_y: float, size: Vector2 = Vector2(1.2, 0.65), top: Material = null) -> Node3D:
	var n := _root(parent, pos, rot_y, "CoffeeTable")
	var t := top if top != null else Mat.get_mat("marble")
	box(n, Vector3(size.x, 0.03, size.y), Vector3(0, 0.42, 0), t)
	var frame := Mat.gold()
	for sx in [-1.0, 1.0]:
		for sz in [-1.0, 1.0]:
			box(n, Vector3(0.02, 0.41, 0.02), Vector3(sx * (size.x * 0.5 - 0.05), 0.205, sz * (size.y * 0.5 - 0.05)), frame)
	box(n, Vector3(size.x - 0.1, 0.012, size.y - 0.1), Vector3(0, 0.12, 0), Mat.glass(Color(0.2, 0.2, 0.2, 0.5)))
	# books + vase
	box(n, Vector3(0.28, 0.04, 0.2), Vector3(-size.x * 0.25, 0.455, 0), Mat.color(Color(0.6, 0.15, 0.1), 0.7), false, 0.2)
	box(n, Vector3(0.25, 0.03, 0.18), Vector3(-size.x * 0.25, 0.49, 0), Mat.color(Color(0.1, 0.12, 0.15), 0.7), false, 0.1)
	cyl(n, 0.05, 0.07, 0.22, Vector3(size.x * 0.25, 0.545, 0.0), Mat.get_mat("terracotta"), 20)
	add_collider(n, Vector3(size.x, 0.45, size.y), Vector3(0, 0.22, 0))
	return n

static func rug(parent: Node3D, pos: Vector3, rot_y: float, size: Vector2, tint: Color = Color(0.8, 0.78, 0.75), name: String = "carpet") -> MeshInstance3D:
	var mi := box(parent, Vector3(size.x, 0.012, size.y), pos + Vector3(0, 0.006, 0), Mat.get_mat(name, tint, 0.5), false, rot_y)
	mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	return mi

static func book_row(parent: Node3D, from_x: float, to_x: float, y: float, z: float, depth: float) -> void:
	var cols := [Color(0.45, 0.1, 0.08), Color(0.1, 0.18, 0.32), Color(0.12, 0.25, 0.15), Color(0.75, 0.68, 0.55),
		Color(0.08, 0.08, 0.08), Color(0.55, 0.4, 0.2), Color(0.85, 0.85, 0.82), Color(0.3, 0.1, 0.2)]
	var x := from_x
	while x < to_x - 0.05:
		if rng.randf() < 0.12:
			x += rng.randf_range(0.08, 0.25)  # gap / decor
			continue
		var bw := rng.randf_range(0.022, 0.05)
		var bh := rng.randf_range(0.2, 0.3)
		var c: Color = cols[rng.randi() % cols.size()] * rng.randf_range(0.8, 1.1)
		var lean := 0.0 if rng.randf() > 0.06 else 0.2
		var b := box(parent, Vector3(bw, bh, depth * rng.randf_range(0.75, 0.95)), Vector3(x + bw * 0.5, y + bh * 0.5, z), Mat.color(c, 0.75))
		b.rotation.z = lean
		x += bw + 0.002

static func bookcase(parent: Node3D, pos: Vector3, rot_y: float, w: float = 2.0, h: float = 2.4, wood: Material = null, fill: float = 1.0) -> Node3D:
	var n := _root(parent, pos, rot_y, "Bookcase")
	var m := wood if wood != null else Mat.get_mat("walnut")
	var d := 0.38
	box(n, Vector3(w, h, 0.02), Vector3(0, h * 0.5, d * 0.5 - 0.01), m)
	for sx in [-1.0, 1.0]:
		box(n, Vector3(0.03, h, d), Vector3(sx * (w * 0.5 - 0.015), h * 0.5, 0), m)
	var bays := maxi(1, int(round(w / 0.9)))
	for i in range(1, bays):
		box(n, Vector3(0.025, h, d), Vector3(-w * 0.5 + w * i / bays, h * 0.5, 0), m)
	var shelves := int(h / 0.38)
	for s in shelves + 1:
		var y := 0.06 + s * (h - 0.09) / shelves
		box(n, Vector3(w, 0.03, d), Vector3(0, y, 0), m)
		if s < shelves and rng.randf() < fill:
			for b in bays:
				var bx0 := -w * 0.5 + w * b / bays + 0.03
				var bx1 := -w * 0.5 + w * (b + 1) / bays - 0.03
				if rng.randf() < 0.2:
					cyl(n, 0.05, 0.06, 0.18, Vector3((bx0 + bx1) * 0.5, y + 0.105, 0), Mat.get_mat("terracotta", Color(rng.randf(), 0.8, 0.8)), 16)
				else:
					book_row(n, bx0, bx1, y + 0.015, -0.02, d)
	add_collider(n, Vector3(w, h, d), Vector3(0, h * 0.5, 0))
	return n

static func plant(parent: Node3D, pos: Vector3, h: float = 1.4) -> Node3D:
	var choices := ["potted_plant_01", "potted_plant_02", "potted_plant_04"]
	var start := rng.randi() % choices.size()
	var order: Array = []
	for i in choices.size():
		order.append(choices[(start + i) % choices.size()])
	order.append("kit-pottedplant01")
	var m := model(parent, order, pos, rng.randf() * TAU, Vector3(h * 0.8, h, h * 0.8), true)
	if m != null:
		return m
	var n := _root(parent, pos, 0.0, "Plant")
	cyl(n, 0.22, 0.17, 0.45, Vector3(0, 0.225, 0), Mat.get_mat("terracotta", Color(0.25, 0.25, 0.27)), 24)
	cyl(n, 0.2, 0.2, 0.02, Vector3(0, 0.44, 0), Mat.color(Color(0.15, 0.1, 0.07), 1.0), 16)
	var leaf := Mat.color(Color(0.12, 0.3, 0.1), 0.6)
	leaf.cull_mode = BaseMaterial3D.CULL_DISABLED
	for i in 22:
		var a := rng.randf() * TAU
		var r := rng.randf_range(0.05, 0.3)
		var y := rng.randf_range(0.6, h)
		var l := box(n, Vector3(0.12, 0.005, 0.38), Vector3(cos(a) * r, y, sin(a) * r), leaf, false, -a)
		l.rotation.x = rng.randf_range(-0.6, 0.3)
		cyl(n, 0.006, 0.008, y - 0.44, Vector3(cos(a) * r * 0.5, 0.44 + (y - 0.44) * 0.5, sin(a) * r * 0.5), Mat.color(Color(0.2, 0.3, 0.12), 0.8), 4)
	add_collider(n, Vector3(0.45, 0.5, 0.45), Vector3(0, 0.25, 0))
	return n

static func floor_lamp(parent: Node3D, pos: Vector3, light: bool = true) -> Node3D:
	var n := _root(parent, pos, 0.0, "FloorLamp")
	cyl(n, 0.16, 0.16, 0.02, Vector3(0, 0.01, 0), Mat.get_mat("metal_dark"), 24)
	cyl(n, 0.012, 0.012, 1.5, Vector3(0, 0.76, 0), Mat.gold(), 8)
	cyl(n, 0.16, 0.22, 0.3, Vector3(0, 1.55, 0), shade_mat(), 24)
	if light:
		var l := OmniLight3D.new()
		l.position = Vector3(0, 1.5, 0)
		l.light_color = Color(1.0, 0.8, 0.58)
		l.light_energy = 0.8
		l.omni_range = 4.0
		l.omni_attenuation = 1.6
		l.add_to_group("hq_lights")
		n.add_child(l)
	return n

## Translucent fabric/opal diffuser: cream, softly glowing, lit from behind.
static func shade_mat() -> StandardMaterial3D:
	var m := Mat.color(Color(0.95, 0.9, 0.8), 0.9).duplicate() as StandardMaterial3D
	m.emission_enabled = true
	m.emission = Color(1.0, 0.82, 0.6)
	m.emission_energy_multiplier = 0.6
	m.backlight_enabled = true
	m.backlight = Color(0.5, 0.45, 0.38)
	m.cull_mode = BaseMaterial3D.CULL_BACK
	return m

static func pendant(parent: Node3D, pos: Vector3, drop: float = 0.9) -> Node3D:
	var n := _root(parent, pos, 0.0, "Pendant")
	cyl(n, 0.002, 0.002, drop, Vector3(0, -drop * 0.5, 0), Mat.color(Color.BLACK, 0.5), 4)
	cyl(n, 0.05, 0.25, 0.22, Vector3(0, -drop - 0.11, 0), Mat.color(Color(0.42, 0.36, 0.28), 0.45, 0.7), 24)
	# recessed diffuser inside the metal shade (closed cylinder, slightly inset so it is never seen edge-on)
	cyl(n, 0.19, 0.19, 0.02, Vector3(0, -drop - 0.2, 0), shade_mat(), 24)
	return n

static func shelving_rack(parent: Node3D, pos: Vector3, rot_y: float, w: float = 2.7, h: float = 3.0, d: float = 0.9) -> Node3D:
	var n := _root(parent, pos, rot_y, "Rack")
	var orange := Mat.color(Color(0.85, 0.35, 0.08), 0.5, 0.4)
	var blue := Mat.color(Color(0.1, 0.25, 0.55), 0.45, 0.5)
	for sx in [-1.0, 1.0]:
		for sz in [-1.0, 1.0]:
			box(n, Vector3(0.08, h, 0.06), Vector3(sx * (w * 0.5 - 0.04), h * 0.5, sz * (d * 0.5 - 0.03)), blue)
	var levels := 4
	var card_tints := [Color(0.62, 0.45, 0.28), Color(0.7, 0.52, 0.33), Color(0.55, 0.4, 0.25)]
	for l in levels:
		var y := 0.15 + l * (h - 0.3) / (levels - 1)
		for sz in [-1.0, 1.0]:
			box(n, Vector3(w, 0.1, 0.05), Vector3(0, y, sz * (d * 0.5 - 0.03)), orange)
		box(n, Vector3(w - 0.1, 0.02, d - 0.05), Vector3(0, y + 0.06, 0), Mat.color(Color(0.62, 0.63, 0.65), 0.45, 0.8))
		if l == levels - 1:
			continue
		var x := -w * 0.5 + 0.1
		while x < w * 0.5 - 0.35:
			var bw := rng.randf_range(0.3, 0.6)
			if x + bw > w * 0.5 - 0.08:
				break
			var bh := rng.randf_range(0.25, 0.55)
			var bd := rng.randf_range(0.4, d - 0.1)
			if rng.randf() < 0.85:
				var c: Color = card_tints[rng.randi() % 3]
				var b := box(n, Vector3(bw, bh, bd), Vector3(x + bw * 0.5, y + 0.07 + bh * 0.5, 0), Mat.color(c, 0.95), false, rng.randf_range(-0.05, 0.05))
				box(n, Vector3(bw + 0.002, 0.05, bd * 0.3), Vector3(x + bw * 0.5, y + 0.07 + bh, 0), Mat.color(c * 0.8 + Color(0.15, 0.15, 0.15), 0.6))
				# shipping label
				box(n, Vector3(0.12, 0.08, 0.002), Vector3(x + bw * 0.5, y + 0.07 + bh * 0.5, -bd * 0.5 - 0.001), Mat.color(Color(0.95, 0.95, 0.95), 0.8))
			x += bw + rng.randf_range(0.03, 0.1)
	add_collider(n, Vector3(w, h, d), Vector3(0, h * 0.5, 0))
	return n

static func cardboard_stack(parent: Node3D, pos: Vector3, rot_y: float) -> Node3D:
	var n := _root(parent, pos, rot_y, "Boxes")
	# pallet
	var wood := Mat.get_mat("oak", Color(0.95, 0.85, 0.7))
	for i in 5:
		box(n, Vector3(1.2, 0.022, 0.1), Vector3(0, 0.13, -0.4 + i * 0.2), wood)
	for i in 3:
		box(n, Vector3(1.2, 0.1, 0.1), Vector3(0, 0.06, -0.4 + i * 0.4), wood, false)
	var y := 0.145
	for layer in rng.randi_range(2, 4):
		for ix in 2:
			for iz in 2:
				if layer > 1 and rng.randf() < 0.3:
					continue
				var c := Color(0.62, 0.46, 0.3) * rng.randf_range(0.9, 1.05)
				box(n, Vector3(0.58, 0.38, 0.38), Vector3(-0.3 + ix * 0.6, y + 0.19, -0.2 + iz * 0.4), Mat.color(c, 0.95), false, rng.randf_range(-0.03, 0.03))
		y += 0.38
	add_collider(n, Vector3(1.2, y, 0.9), Vector3(0, y * 0.5, 0))
	return n

static func billiards_table(parent: Node3D, pos: Vector3, rot_y: float) -> Node3D:
	var n := _root(parent, pos, rot_y, "Billiards")
	var L := 2.84
	var W := 1.62
	var wood := Mat.get_mat("walnut_dark")
	box(n, Vector3(L - 0.2, 0.18, W - 0.2), Vector3(0, 0.68, 0), wood)
	box(n, Vector3(L - 0.25, 0.04, W - 0.25), Vector3(0, 0.79, 0), Mat.felt())
	for sx in [-1.0, 1.0]:
		box(n, Vector3(L, 0.1, 0.14), Vector3(0, 0.82, sx * (W * 0.5 - 0.07)), wood)
		box(n, Vector3(0.14, 0.1, W), Vector3(sx * (L * 0.5 - 0.07), 0.82, 0), wood)
		box(n, Vector3(L - 0.3, 0.04, 0.04), Vector3(0, 0.83, sx * (W * 0.5 - 0.16)), Mat.felt())
		box(n, Vector3(0.04, 0.04, W - 0.3), Vector3(sx * (L * 0.5 - 0.16), 0.83, 0), Mat.felt())
	for sx in [-1.0, 0.0, 1.0]:
		for sz in [-1.0, 1.0]:
			cyl(n, 0.055, 0.055, 0.02, Vector3(sx * (L * 0.5 - 0.16), 0.815, sz * (W * 0.5 - 0.16)), Mat.color(Color(0.02, 0.02, 0.02), 0.9), 16)
	for sx in [-1.0, 1.0]:
		for sz in [-1.0, 1.0]:
			cyl(n, 0.09, 0.12, 0.6, Vector3(sx * (L * 0.5 - 0.3), 0.3, sz * (W * 0.5 - 0.3)), wood, 16)
	# balls in a rack + cue ball
	var cols := [Color(0.9, 0.75, 0.1), Color(0.1, 0.2, 0.7), Color(0.8, 0.1, 0.1), Color(0.35, 0.1, 0.45), Color(0.9, 0.4, 0.05), Color(0.1, 0.45, 0.2), Color(0.5, 0.1, 0.1), Color(0.02, 0.02, 0.02)]
	var k := 0
	for row in 5:
		for j in row + 1:
			var c: Color = cols[k % cols.size()]
			sphere(n, 0.0286, Vector3(0.55 + row * 0.05, 0.84, (j - row * 0.5) * 0.058), Mat.color(c, 0.08))
			k += 1
	sphere(n, 0.0286, Vector3(-0.7, 0.84, 0.05), Mat.color(Color(0.95, 0.95, 0.92), 0.06))
	# cue
	var cue := cyl(n, 0.006, 0.014, 1.45, Vector3(-0.2, 0.86, 0.3), Mat.get_mat("oak"), 8)
	cue.rotation = Vector3(0, 0.3, PI * 0.5)
	add_collider(n, Vector3(L, 0.87, W), Vector3(0, 0.435, 0))
	return n

static func meeting_table(parent: Node3D, pos: Vector3, rot_y: float, L: float, W: float) -> Node3D:
	var n := _root(parent, pos, rot_y, "MeetingTable")
	box(n, Vector3(L, 0.05, W), Vector3(0, 0.74, 0), Mat.get_mat("walnut"))
	box(n, Vector3(L - 0.04, 0.004, W - 0.04), Vector3(0, 0.767, 0), Mat.glass(Color(0.1, 0.1, 0.1, 0.25)))
	for sx in [-1.0, 1.0]:
		box(n, Vector3(0.1, 0.72, W * 0.6), Vector3(sx * (L * 0.5 - 0.6), 0.36, 0), Mat.get_mat("metal_dark"))
	# cable box
	box(n, Vector3(0.3, 0.01, 0.12), Vector3(0, 0.77, 0), Mat.get_mat("metal_brushed"))
	add_collider(n, Vector3(L, 0.77, W), Vector3(0, 0.385, 0))
	return n

static func meeting_chair(parent: Node3D, pos: Vector3, rot_y: float) -> Node3D:
	return office_chair(parent, pos, rot_y, Mat.get_mat("leather_black"))

static func wall_screen(parent: Node3D, pos: Vector3, rot_y: float, w: float = 2.2, accent: Color = Color(0.2, 0.5, 0.9)) -> Node3D:
	var n := _root(parent, pos, rot_y, "Screen")
	var h := w * 9.0 / 16.0
	box(n, Vector3(w + 0.04, h + 0.04, 0.05), Vector3(0, 0, 0.025), Mat.color(Color(0.03, 0.03, 0.03), 0.3, 0.4))
	box(n, Vector3(w, h, 0.002), Vector3(0, 0, -0.001), Mat.screen(accent, 1.6))
	return n

static func whiteboard(parent: Node3D, pos: Vector3, rot_y: float, w: float = 1.8) -> Node3D:
	var n := _root(parent, pos, rot_y, "Whiteboard")
	box(n, Vector3(w + 0.04, 1.04, 0.03), Vector3(0, 0, 0.015), Mat.aluminium())
	box(n, Vector3(w, 1.0, 0.004), Vector3(0, 0, -0.002), Mat.color(Color(0.96, 0.96, 0.96), 0.15))
	var ink := [Color(0.1, 0.2, 0.7), Color(0.75, 0.1, 0.1), Color(0.05, 0.05, 0.05)]
	for i in 8:
		box(n, Vector3(rng.randf_range(0.2, 0.8), 0.012, 0.001), Vector3(rng.randf_range(-w * 0.3, w * 0.2), 0.35 - i * 0.09, -0.005), Mat.color(ink[i % 3], 0.4))
	box(n, Vector3(w * 0.6, 0.03, 0.06), Vector3(0, -0.52, -0.03), Mat.aluminium())
	return n

static func art_frame(parent: Node3D, pos: Vector3, rot_y: float, size: Vector2, variant: int = 0) -> Node3D:
	var n := _root(parent, pos, rot_y, "Art")
	box(n, Vector3(size.x + 0.08, size.y + 0.08, 0.035), Vector3(0, 0, 0.018), Mat.color(Color(0.05, 0.05, 0.05), 0.4))
	box(n, Vector3(size.x - 0.06, size.y - 0.06, 0.003), Vector3(0, 0, -0.0005), Mat.artwork(variant))
	box(n, Vector3(size.x, size.y, 0.002), Vector3(0, 0, -0.003), Mat.color(Color(0.97, 0.96, 0.94), 0.9))
	return n

static func filing_cabinet(parent: Node3D, pos: Vector3, rot_y: float, w: float = 0.9) -> Node3D:
	var n := _root(parent, pos, rot_y, "Cabinet")
	box(n, Vector3(w, 1.2, 0.5), Vector3(0, 0.6, 0), Mat.color(Color(0.85, 0.85, 0.86), 0.4, 0.3), true)
	for i in 4:
		box(n, Vector3(0.2, 0.015, 0.015), Vector3(0, 0.15 + i * 0.3, -0.26), Mat.chrome())
	return n

static func credenza(parent: Node3D, pos: Vector3, rot_y: float, w: float = 2.0, wood: Material = null) -> Node3D:
	var n := _root(parent, pos, rot_y, "Credenza")
	var m := wood if wood != null else Mat.get_mat("walnut")
	box(n, Vector3(w, 0.65, 0.45), Vector3(0, 0.4, 0), m, true)
	box(n, Vector3(w + 0.02, 0.025, 0.47), Vector3(0, 0.735, 0), Mat.get_mat("marble_dark"))
	for i in int(w / 0.5):
		box(n, Vector3(0.006, 0.55, 0.005), Vector3(-w * 0.5 + 0.5 * (i + 1), 0.4, -0.228), Mat.color(Color(0.05, 0.05, 0.05), 0.5))
	for sx in [-1.0, 1.0]:
		box(n, Vector3(0.03, 0.08, 0.03), Vector3(sx * (w * 0.5 - 0.06), 0.04, 0), Mat.gold())
	return n

static func reception_desk(parent: Node3D, pos: Vector3, rot_y: float, w: float = 4.2) -> Node3D:
	var n := _root(parent, pos, rot_y, "ReceptionDesk")
	var slat := Mat.get_mat("walnut_slat")
	box(n, Vector3(w, 1.08, 0.08), Vector3(0, 0.54, -0.42), slat)
	for sx in [-1.0, 1.0]:
		box(n, Vector3(0.08, 1.08, 0.9), Vector3(sx * (w * 0.5 - 0.04), 0.54, 0), slat)
	box(n, Vector3(w + 0.1, 0.04, 0.42), Vector3(0, 1.1, -0.36), Mat.get_mat("marble"))
	box(n, Vector3(w - 0.1, 0.035, 0.75), Vector3(0, 0.74, 0.02), Mat.get_mat("marble"))
	box(n, Vector3(w - 0.2, 0.012, 0.02), Vector3(0, 0.08, -0.47), Mat.emissive(Color(1.0, 0.85, 0.6), 4.0))
	monitor(n, Vector3(-0.6, 0.76, 0.05), PI, Color(0.2, 0.6, 0.9))
	monitor(n, Vector3(0.7, 0.76, 0.05), PI + 0.2, Color(0.3, 0.7, 0.5))
	add_collider(n, Vector3(w, 1.12, 0.95), Vector3(0, 0.56, 0))
	return n

static func water_cooler(parent: Node3D, pos: Vector3) -> Node3D:
	var n := _root(parent, pos, 0.0, "Cooler")
	box(n, Vector3(0.32, 1.0, 0.32), Vector3(0, 0.5, 0), Mat.color(Color(0.92, 0.92, 0.93), 0.35), true)
	cyl(n, 0.14, 0.14, 0.42, Vector3(0, 1.22, 0), Mat.glass(Color(0.6, 0.8, 1.0, 0.35)), 20)
	return n

static func tv(parent: Node3D, pos: Vector3, rot_y: float, w: float = 1.6) -> Node3D:
	return wall_screen(parent, pos, rot_y, w, Color(0.9, 0.4, 0.2))
