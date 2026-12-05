class_name Interiors
extends RefCounted
## Furnishes one room. Works in the room's LOCAL frame:
##   origin = room centre on the floor, local -Z = corridor side (door at x=0, z=-d/2),
##   local +Z = exterior windows, x in [-w/2, w/2].
## Returns {"spots": Array[Vector3] (local), "yaws": Array[float] (local rotation.y, forward = -Z)}.

const F := preload("res://scripts/building/furniture.gd")
const Mat := preload("res://scripts/materials.gd")

## Per-department look. floor: material name; accent: wall-panel material; desk: desk-top material;
## fab: chair fabric tint; ui: screen accent colour.
const STYLES := {
	"marketing": {"floor": "wood_floor", "accent": "walnut_slat", "desk": "oak", "fab": Color(0.85, 0.45, 0.25), "ui": Color(0.95, 0.45, 0.2), "lounge": true, "pendants": true},
	"ads": {"floor": "carpet", "accent": "walnut", "desk": "oak", "fab": Color(0.25, 0.3, 0.45), "ui": Color(0.25, 0.45, 0.95), "lounge": false, "pendants": false},
	"sales": {"floor": "carpet_navy", "accent": "walnut", "desk": "walnut", "fab": Color(0.3, 0.32, 0.36), "ui": Color(0.2, 0.75, 0.45), "lounge": true, "pendants": false},
	"service": {"floor": "carpet", "accent": "wall_beige", "desk": "oak", "fab": Color(0.2, 0.45, 0.45), "ui": Color(0.15, 0.8, 0.7), "lounge": true, "pendants": false},
	"crm": {"floor": "wood_floor", "accent": "walnut_slat", "desk": "oak", "fab": Color(0.45, 0.3, 0.45), "ui": Color(0.7, 0.4, 0.9), "lounge": true, "pendants": true},
	"export": {"floor": "carpet", "accent": "wall_beige", "desk": "oak", "fab": Color(0.4, 0.4, 0.4), "ui": Color(0.3, 0.6, 0.95), "lounge": false, "pendants": false},
	"staff": {"floor": "wood_floor", "accent": "walnut", "desk": "walnut", "fab": Color(0.3, 0.22, 0.18), "ui": Color(0.9, 0.75, 0.4), "lounge": true, "pendants": true},
	"procurement": {"floor": "carpet", "accent": "wall_beige", "desk": "oak", "fab": Color(0.35, 0.4, 0.3), "ui": Color(0.55, 0.8, 0.3), "lounge": false, "pendants": false},
	"accounting": {"floor": "carpet_navy", "accent": "walnut_dark", "desk": "walnut", "fab": Color(0.22, 0.22, 0.25), "ui": Color(0.3, 0.8, 0.5), "lounge": false, "pendants": false},
	"operations": {"floor": "floor_tile", "accent": "wall_beige", "desk": "oak", "fab": Color(0.4, 0.42, 0.45), "ui": Color(0.95, 0.3, 0.3), "lounge": false, "pendants": false},
	"hr": {"floor": "wood_floor", "accent": "wall_beige", "desk": "oak", "fab": Color(0.6, 0.5, 0.4), "ui": Color(0.95, 0.6, 0.4), "lounge": true, "pendants": true},
	"tech": {"floor": "concrete_smooth", "accent": "walnut_dark", "desk": "walnut_dark", "fab": Color(0.12, 0.12, 0.14), "ui": Color(0.2, 0.9, 0.95), "lounge": false, "pendants": true, "dark": true},
	"botlab": {"floor": "concrete_smooth", "accent": "walnut_slat", "desk": "oak", "fab": Color(0.2, 0.25, 0.35), "ui": Color(0.45, 0.4, 1.0), "lounge": true, "pendants": true, "dark": true},
	"development": {"floor": "wood_floor", "accent": "walnut", "desk": "walnut", "fab": Color(0.35, 0.3, 0.25), "ui": Color(0.85, 0.7, 0.35), "lounge": true, "pendants": false},
	"executive": {"floor": "wood_floor", "accent": "walnut_slat", "desk": "walnut_dark", "fab": Color(0.25, 0.15, 0.1), "ui": Color(0.9, 0.75, 0.4)},
	"meeting": {"floor": "carpet", "accent": "walnut_slat", "desk": "walnut", "fab": Color(0.1, 0.1, 0.1), "ui": Color(0.3, 0.6, 1.0)},
	"warehouse": {"floor": "concrete", "accent": "", "desk": "oak", "fab": Color(0.3, 0.3, 0.3), "ui": Color(0.95, 0.6, 0.1)},
	"shipping": {"floor": "concrete", "accent": "", "desk": "oak", "fab": Color(0.3, 0.3, 0.3), "ui": Color(0.95, 0.6, 0.1)},
	"games": {"floor": "wood_floor", "accent": "walnut_slat", "desk": "oak", "fab": Color(0.55, 0.15, 0.12), "ui": Color(0.95, 0.4, 0.2)},
	"pantry": {"floor": "terrazzo", "accent": "walnut_slat", "desk": "oak", "fab": Color(0.6, 0.55, 0.45), "ui": Color(0.9, 0.6, 0.3)},
}

static func style_for(id: String, kind: String) -> Dictionary:
	if STYLES.has(id):
		return STYLES[id]
	if kind == "warehouse":
		return STYLES["warehouse"]
	return STYLES["ads"]

static func furnish(room: Node3D, info: Dictionary, w: float, d: float) -> Dictionary:
	var id: String = info.get("id", "")
	var kind: String = info.get("kind", "office")
	F.rng.seed = hash(id)
	var st := style_for(id, kind)
	var out := {"spots": [], "yaws": []}
	if id == "executive":
		_executive(room, w, d, st, out)
	elif id == "meeting" or kind == "meeting":
		_meeting(room, w, d, st, out)
	elif id == "games":
		_games(room, w, d, st, out)
	elif id == "pantry":
		_pantry(room, w, d, st, out)
	elif kind == "warehouse" or id == "warehouse" or id == "shipping":
		_warehouse(room, w, d, st, out, id == "shipping")
	else:
		_office(room, w, d, st, out, int(info.get("emp_count", 3)))
	return out

static func _accent_wall(room: Node3D, w: float, d: float, st: Dictionary, side: float = -1.0) -> void:
	var a: String = st.get("accent", "")
	if a == "":
		return
	# full-height panel on one side wall (inside face), leaves the window end clear
	var len := d - 0.3
	F.box(room, Vector3(0.025, 3.1, len), Vector3(side * (w * 0.5 - 0.0875), 1.55, -0.0), Mat.get_mat(a))

static func _add_spot(out: Dictionary, p: Vector3, yaw: float) -> void:
	(out["spots"] as Array).append(p)
	(out["yaws"] as Array).append(yaw)

static func _ceiling_pendants(room: Node3D, pts: Array) -> void:
	for p in pts:
		F.pendant(room, Vector3(p.x, 3.2, p.z), 1.1)

# ------------------------------------------------------------------ office
static func _office(room: Node3D, w: float, d: float, st: Dictionary, out: Dictionary, n: int) -> void:
	n = clampi(n, 2, 6)
	_accent_wall(room, w, d, st, -1.0)
	var top := Mat.get_mat(st["desk"])
	var fab := Mat.get_mat("fabric", st["fab"])
	var ui: Color = st["ui"]
	var slots: Array = []
	var cols := 3
	for i in cols:
		slots.append(Vector3(-w * 0.5 + w * (i + 0.5) / cols, 0, 1.7))
	slots.append(Vector3(-w * 0.28, 0, -0.9))
	slots.append(Vector3(w * 0.28, 0, -0.9))
	slots.append(Vector3(0, 0, -0.9))
	var pend: Array = []
	for i in mini(n, slots.size()):
		var p: Vector3 = slots[i]
		F.office_desk(room, p, 0.0, 1.6, 0.8, top, ui)
		var cp := p + Vector3(0, 0, -0.8)
		F.office_chair(room, cp, PI + F.rng.randf_range(-0.25, 0.25), fab)
		_add_spot(out, cp, PI)
		if st.get("pendants", false):
			pend.append(p)
		# desk lamp model or plant on some desks
		if F.rng.randf() < 0.4:
			F.model(room, ["desk_lamp_arm_01"], p + Vector3(0.62, 0.755, 0.25), F.rng.randf() * TAU, Vector3(0.3, 0.45, 0.3), false)
	_ceiling_pendants(room, pend)
	# storage wall (left) and side furniture
	F.bookcase(room, Vector3(-w * 0.5 + 0.3, 0, -2.6), -PI * 0.5, 2.2, 2.2, Mat.get_mat(st["desk"]), 0.85)
	F.filing_cabinet(room, Vector3(-w * 0.5 + 0.45, 0, 3.3), -PI * 0.5, 0.9)
	F.whiteboard(room, Vector3(w * 0.5 - 0.1, 1.45, -1.2), PI * 0.5, 2.0)
	F.art_frame(room, Vector3(w * 0.5 - 0.1, 1.6, 2.4), PI * 0.5, Vector2(1.1, 0.75), hash(st["desk"]) % 4)
	F.plant(room, Vector3(-w * 0.5 + 0.55, 0, d * 0.5 - 0.6), 1.5)
	F.plant(room, Vector3(w * 0.5 - 0.55, 0, d * 0.5 - 0.6), 1.3)
	F.plant(room, Vector3(w * 0.5 - 0.5, 0, -d * 0.5 + 0.6), 1.1)
	if st.get("lounge", false):
		var lp := Vector3(w * 0.5 - 1.9, 0, -3.05)
		F.armchair(room, lp + Vector3(-0.75, 0, 0), PI * 0.5 + 0.3, Mat.get_mat("fabric", st["fab"] * 0.8))
		F.armchair(room, lp + Vector3(0.95, 0, 0.3), -PI * 0.5 - 0.2, Mat.get_mat("fabric", st["fab"] * 0.8))
		F.coffee_table(room, lp + Vector3(0.1, 0, 0.1), 0.0, Vector2(0.7, 0.5))
	if st.get("dark", false):
		# server rack / LED bar for tech rooms
		var rack := F.box(room, Vector3(0.6, 2.0, 1.0), Vector3(w * 0.5 - 0.45, 1.0, 1.0), Mat.color(Color(0.04, 0.04, 0.05), 0.4, 0.6), true)
		for i in 12:
			F.box(room, Vector3(0.002, 0.02, 0.6), Vector3(w * 0.5 - 0.76, 0.3 + i * 0.13, 1.0), Mat.emissive(Color(0.2, 0.9, 1.0) if i % 3 else Color(0.2, 1.0, 0.4), 3.0))
	if st["floor"] == "wood_floor" or st["floor"] == "concrete_smooth":
		F.rug(room, Vector3(0, 0, 0.4), 0.0, Vector2(w - 2.2, 5.2), Color(0.75, 0.75, 0.78), "carpet")

# ------------------------------------------------------------------ executive (GM)
static func _executive(room: Node3D, w: float, d: float, st: Dictionary, out: Dictionary) -> void:
	# walnut slat feature wall + full bookcase wall
	F.box(room, Vector3(0.03, 3.1, d - 0.3), Vector3(-w * 0.5 + 0.09, 1.55, 0), Mat.get_mat("walnut_slat"))
	var bw := d - 2.6
	F.bookcase(room, Vector3(w * 0.5 - 0.3, 0, 0.6), PI * 0.5, bw, 2.9, Mat.get_mat("walnut_dark"), 1.0)
	# executive desk — sits facing the door, back to the panoramic window
	var dp := Vector3(1.2, 0, 1.6)
	var desk := Node3D.new()
	desk.position = dp
	desk.rotation.y = PI
	room.add_child(desk)
	var dark := Mat.get_mat("walnut_dark")
	F.box(desk, Vector3(2.6, 0.06, 1.05), Vector3(0, 0.75, 0), dark)
	F.box(desk, Vector3(2.62, 0.012, 1.07), Vector3(0, 0.785, 0), Mat.glass(Color(0.1, 0.08, 0.06, 0.3)))
	F.box(desk, Vector3(0.08, 0.72, 1.0), Vector3(-1.25, 0.36, 0), Mat.get_mat("marble_dark"))
	F.box(desk, Vector3(0.5, 0.72, 0.95), Vector3(1.05, 0.36, 0), dark)
	F.box(desk, Vector3(1.8, 0.5, 0.03), Vector3(-0.1, 0.45, 0.48), dark)
	F.box(desk, Vector3(2.4, 0.01, 0.015), Vector3(0, 0.715, -0.52), Mat.gold())
	F.box(desk, Vector3(0.7, 0.004, 0.45), Vector3(0, 0.792, -0.15), Mat.get_mat("leather"))
	F.add_collider(desk, Vector3(2.6, 0.8, 1.05), Vector3(0, 0.4, 0))
	F.monitor(desk, Vector3(-0.15, 0.79, 0.22), 0.0, st["ui"])
	F.box(desk, Vector3(0.32, 0.012, 0.22), Vector3(0.6, 0.797, -0.05), Mat.color(Color(0.7, 0.7, 0.72), 0.3, 0.9), false, -0.2)
	F.model(desk, ["desk_lamp_arm_01"], Vector3(-1.0, 0.79, 0.25), 0.4, Vector3(0.35, 0.55, 0.35), false)
	F.model(desk, ["kit-chessset01"], Vector3(1.0, 0.79, -0.25), 0.3, Vector3(0.35, 0.12, 0.35), false)
	var chair := dp + Vector3(0, 0, 0.85)
	F.exec_chair(room, chair, 0.0)
	_add_spot(out, chair, 0.0)
	for sx in [-0.6, 0.6]:
		var gp := dp + Vector3(sx, 0, -1.1)
		if F.model(room, ["kit-armchair01", "modern_arm_chair_01"], gp, PI + sx * 0.25, Vector3(0.75, 0.95, 0.8), true) == null:
			F.armchair(room, gp, PI + sx * 0.25, Mat.get_mat("leather"))
	# credenza along window sill
	F.credenza(room, dp + Vector3(0, 0, 2.05), 0.0, 2.4, dark)
	F.art_frame(room, Vector3(-w * 0.5 + 0.12, 1.7, 0.6), -PI * 0.5, Vector2(1.6, 1.0), 0)
	# lounge zone
	var lz := Vector3(-w * 0.5 + 3.4, 0, -0.6)
	F.rug(room, lz, 0.0, Vector2(4.2, 3.4), Color(0.85, 0.8, 0.72), "carpet")
	var sofa_ok := F.model(room, ["kit-sofa01", "sofa_02"], lz + Vector3(-1.45, 0, 0), -PI * 0.5, Vector3(2.3, 0.9, 0.95), true)
	if sofa_ok == null:
		F.sofa(room, lz + Vector3(-1.45, 0, 0), -PI * 0.5, 2.3, Mat.get_mat("leather"))
	for sz in [-1.0, 1.0]:
		var ap := lz + Vector3(1.4, 0, sz * 0.85)
		if F.model(room, ["kit-loungechair01", "mid_century_lounge_chair"], ap, PI * 0.5 - sz * 0.3, Vector3(0.85, 0.95, 0.9), true) == null:
			F.armchair(room, ap, PI * 0.5 - sz * 0.3, Mat.get_mat("leather"))
	if F.model(room, ["kit-coffeetable01", "modern_coffee_table_01"], lz, 0.0, Vector3(1.3, 0.45, 0.8), true) == null:
		F.coffee_table(room, lz, PI * 0.5, Vector2(1.3, 0.7))
	F.floor_lamp(room, lz + Vector3(-1.6, 0, 1.5))
	F.model(room, ["kit-chandelier02", "kit-ceilinglamp01"], lz + Vector3(0, 2.15, 0), 0.0, Vector3(1.1, 1.0, 1.1), false)
	F.model(room, ["kit-chandelier02", "kit-ceilinglamp01"], dp + Vector3(0, 2.25, 0), 0.0, Vector3(0.9, 0.9, 0.9), false)
	# plants, decor, globe-like sculpture
	F.plant(room, Vector3(-w * 0.5 + 0.6, 0, d * 0.5 - 0.6), 1.8)
	F.plant(room, Vector3(w * 0.5 - 0.6, 0, d * 0.5 - 0.6), 1.7)
	F.plant(room, Vector3(-w * 0.5 + 0.6, 0, -d * 0.5 + 0.6), 1.4)
	F.model(room, ["kit-lionhead01"], Vector3(w * 0.5 - 0.6, 0, -d * 0.5 + 0.6), -PI * 0.75, Vector3(0.5, 1.0, 0.5), true)
	F.wall_screen(room, Vector3(-w * 0.5 + 0.14, 1.7, -2.9), -PI * 0.5, 1.9, st["ui"])
	# bar cart
	var bar := Vector3(w * 0.5 - 1.2, 0, -3.6)
	F.box(room, Vector3(0.9, 0.02, 0.5), bar + Vector3(0, 0.8, 0), Mat.glass(Color(0.2, 0.2, 0.2, 0.4)), true)
	F.box(room, Vector3(0.9, 0.02, 0.5), bar + Vector3(0, 0.35, 0), Mat.glass(Color(0.2, 0.2, 0.2, 0.4)))
	for sx in [-1.0, 1.0]:
		for sz in [-1.0, 1.0]:
			F.box(room, Vector3(0.015, 0.8, 0.015), bar + Vector3(sx * 0.44, 0.4, sz * 0.24), Mat.gold())
	for i in 4:
		F.cyl(room, 0.035, 0.04, 0.28, bar + Vector3(-0.3 + i * 0.2, 0.95, 0), Mat.glass(Color(0.6, 0.35, 0.1, 0.6)), 12)

# ------------------------------------------------------------------ meeting room
static func _meeting(room: Node3D, w: float, d: float, st: Dictionary, out: Dictionary) -> void:
	F.box(room, Vector3(0.03, 3.1, d - 0.3), Vector3(w * 0.5 - 0.09, 1.55, 0), Mat.get_mat("walnut_slat"))
	var L := minf(w - 5.0, 7.2)
	var W := 1.4
	var c := Vector3(-0.6, 0, 0.4)
	F.meeting_table(room, c, 0.0, L, W)
	var n := int(L / 0.9)
	for i in n:
		var x := c.x - L * 0.5 + 0.45 + i * (L - 0.9) / maxf(1.0, n - 1)
		for sz in [-1.0, 1.0]:
			var p := Vector3(x, 0, c.z + sz * (W * 0.5 + 0.45))
			var yaw := 0.0 if sz > 0 else PI
			F.meeting_chair(room, p, yaw + F.rng.randf_range(-0.12, 0.12))
			_add_spot(out, p, yaw)
	# head chair
	var hp := Vector3(c.x - L * 0.5 - 0.6, 0, c.z)
	F.meeting_chair(room, hp, -PI * 0.5)
	_add_spot(out, hp, -PI * 0.5)
	# display wall
	F.wall_screen(room, Vector3(w * 0.5 - 0.13, 1.55, c.z), PI * 0.5, 2.6, st["ui"])
	F.credenza(room, Vector3(w * 0.5 - 0.4, 0, c.z), PI * 0.5, 2.8)
	F.art_frame(room, Vector3(-w * 0.5 + 0.12, 1.65, c.z), -PI * 0.5, Vector2(2.2, 1.3), 1)
	for x in [-L * 0.3, 0.0, L * 0.3]:
		F.pendant(room, Vector3(c.x + x, 3.2, c.z), 1.3)
	F.plant(room, Vector3(-w * 0.5 + 0.6, 0, d * 0.5 - 0.6), 1.6)
	F.plant(room, Vector3(w * 0.5 - 0.6, 0, d * 0.5 - 0.6), 1.6)
	F.water_cooler(room, Vector3(-w * 0.5 + 0.5, 0, -d * 0.5 + 0.6))
	F.whiteboard(room, Vector3(-w * 0.5 + 0.1, 1.45, -2.4), -PI * 0.5, 1.6)

# ------------------------------------------------------------------ warehouse / shipping
static func _warehouse(room: Node3D, w: float, d: float, st: Dictionary, out: Dictionary, shipping: bool) -> void:
	var rows := 2 if shipping else 3
	for r in rows:
		var z := 3.4 - r * 2.3
		var x := -w * 0.5 + 1.6
		while x < w * 0.5 - 1.4:
			F.shelving_rack(room, Vector3(x, 0, z), 0.0, 2.7, 2.9, 0.9)
			x += 2.8
	# yellow floor safety lines
	var yellow := Mat.color(Color(0.95, 0.75, 0.05), 0.6)
	for zz in [-1.6, -d * 0.5 + 0.6]:
		F.box(room, Vector3(w - 0.6, 0.003, 0.08), Vector3(0, 0.002, zz), yellow)
	# pallets & packing station
	F.cardboard_stack(room, Vector3(-w * 0.5 + 1.2, 0, -2.6), 0.2)
	F.cardboard_stack(room, Vector3(w * 0.5 - 1.3, 0, -2.4), -0.1)
	var pt := Vector3(-1.8, 0, -2.8)
	F.box(room, Vector3(2.2, 0.05, 0.9), pt + Vector3(0, 0.9, 0), Mat.get_mat("oak"), false)
	F.box(room, Vector3(2.1, 0.87, 0.85), pt + Vector3(0, 0.44, 0), Mat.get_mat("metal_brushed", Color(0.6, 0.6, 0.6)), true)
	F.monitor(room, pt + Vector3(0.5, 0.925, 0.25), 0.0, st["ui"])
	F.box(room, Vector3(0.5, 0.3, 0.4), pt + Vector3(-0.6, 1.075, 0.05), Mat.color(Color(0.62, 0.46, 0.3), 0.95))
	F.cyl(room, 0.05, 0.05, 0.3, pt + Vector3(-0.1, 1.075, 0.2), Mat.color(Color(0.7, 0.55, 0.3), 0.6), 12).rotation.z = PI * 0.5
	var p1 := pt + Vector3(0, 0, -0.75)
	_add_spot(out, p1, PI)
	_add_spot(out, Vector3(1.5, 0, -1.0), -PI * 0.5)
	if shipping:
		_add_spot(out, Vector3(w * 0.5 - 2.4, 0, -3.3), 0.0)
		F.filing_cabinet(room, Vector3(w * 0.5 - 0.4, 0, 2.4), PI * 0.5, 0.9)
	F.filing_cabinet(room, Vector3(w * 0.5 - 0.4, 0, -0.5), PI * 0.5, 1.2)
	F.model(room, ["kit-clipboard01"], pt + Vector3(0.9, 0.93, -0.1), 0.3, Vector3(0.25, 0.05, 0.35), false)

# ------------------------------------------------------------------ games room
static func _games(room: Node3D, w: float, d: float, st: Dictionary, out: Dictionary) -> void:
	_accent_wall(room, w, d, st, 1.0)
	var bp := Vector3(-1.6, 0, 1.2)
	F.billiards_table(room, bp, 0.0)
	F.model(room, ["kit-ceilinglamp01"], bp + Vector3(0, 2.2, 0), 0.0, Vector3(1.8, 0.5, 0.6), false)
	for x in [-0.8, 0.8]:
		F.pendant(room, Vector3(bp.x + x, 3.2, bp.z), 1.95)
	_add_spot(out, bp + Vector3(-1.9, 0, 0), -PI * 0.5)
	_add_spot(out, bp + Vector3(0.5, 0, 1.3), 0.0)
	# cue rack on wall
	for i in 5:
		var c := F.cyl(room, 0.006, 0.013, 1.45, Vector3(-w * 0.5 + 0.12, 0.95, 2.6 + i * 0.12), Mat.get_mat("oak"), 8)
		c.rotation.z = 0.02
	# TV lounge
	var lz := Vector3(w * 0.5 - 2.6, 0, -1.6)
	F.rug(room, lz, 0.0, Vector2(3.6, 3.0), Color(0.6, 0.55, 0.5), "carpet")
	if F.model(room, ["kit-sofa03", "sofa_03"], lz + Vector3(0, 0, -1.1), PI, Vector3(2.4, 0.9, 1.0), true) == null:
		F.sofa(room, lz + Vector3(0, 0, -1.1), PI, 2.4, Mat.get_mat("velvet", st["fab"]))
	F.coffee_table(room, lz + Vector3(0, 0, 0.1), 0.0, Vector2(1.1, 0.6), Mat.get_mat("walnut"))
	F.credenza(room, lz + Vector3(0, 0, 1.9), 0.0, 2.2)
	F.tv(room, lz + Vector3(0, 1.55, 2.08), 0.0, 1.9)
	_add_spot(out, lz + Vector3(-0.5, 0, -1.1), 0.0)
	_add_spot(out, lz + Vector3(0.5, 0, -1.1), 0.0)
	# bar stools + high table
	var ht := Vector3(w * 0.5 - 1.2, 0, 2.9)
	F.cyl(room, 0.4, 0.4, 0.04, ht + Vector3(0, 1.05, 0), Mat.get_mat("walnut"), 32)
	F.cyl(room, 0.03, 0.03, 1.05, ht + Vector3(0, 0.525, 0), Mat.get_mat("metal_dark"), 12)
	F.cyl(room, 0.22, 0.22, 0.02, ht + Vector3(0, 0.01, 0), Mat.get_mat("metal_dark"), 24)
	F.add_collider(room, Vector3(0.8, 1.1, 0.8), ht + Vector3(0, 0.55, 0))
	for a in [0.0, 2.1, 4.2]:
		var sp := ht + Vector3(cos(a) * 0.7, 0, sin(a) * 0.7)
		if F.model(room, ["kit-barchair01", "bar_chair_round_01"], sp, -a + PI * 0.5, Vector3(0.45, 0.95, 0.45), true) == null:
			F.cyl(room, 0.2, 0.2, 0.06, sp + Vector3(0, 0.75, 0), Mat.get_mat("leather"), 20)
			F.cyl(room, 0.02, 0.02, 0.75, sp + Vector3(0, 0.375, 0), Mat.chrome(), 8)
	F.bookcase(room, Vector3(-w * 0.5 + 0.3, 0, -2.6), -PI * 0.5, 1.8, 1.2, Mat.get_mat("walnut"), 0.8)
	F.model(room, ["kit-chessset01"], lz + Vector3(0.2, 0.45, 0.1), 0.0, Vector3(0.4, 0.12, 0.4), false)
	F.plant(room, Vector3(-w * 0.5 + 0.6, 0, d * 0.5 - 0.6), 1.6)
	F.plant(room, Vector3(0.6, 0, -d * 0.5 + 0.6), 1.2)
	F.art_frame(room, Vector3(-w * 0.5 + 0.1, 1.7, 0.2), -PI * 0.5, Vector2(1.4, 0.9), 1)

# ------------------------------------------------------------------ pantry (filler space)
static func _pantry(room: Node3D, w: float, d: float, st: Dictionary, out: Dictionary) -> void:
	# kitchen counter along the side wall
	var cx := -w * 0.5 + 0.4
	F.box(room, Vector3(0.65, 0.88, d - 2.0), Vector3(cx, 0.44, 0.2), Mat.get_mat("walnut_slat"), true)
	F.box(room, Vector3(0.7, 0.04, d - 1.95), Vector3(cx, 0.9, 0.2), Mat.get_mat("marble"))
	F.box(room, Vector3(0.4, 0.8, d - 2.0), Vector3(cx - 0.12, 2.05, 0.2), Mat.get_mat("oak"))
	F.box(room, Vector3(0.5, 0.012, 0.6), Vector3(cx + 0.02, 0.925, -1.2), Mat.chrome())
	F.box(room, Vector3(0.35, 0.45, 0.35), Vector3(cx, 1.15, 1.4), Mat.color(Color(0.08, 0.08, 0.08), 0.3, 0.7))
	F.water_cooler(room, Vector3(cx + 0.1, 0, -d * 0.5 + 0.6))
	for i in 2:
		var tp := Vector3(0.6, 0, -1.0 + i * 2.6)
		F.cyl(room, 0.45, 0.45, 0.03, tp + Vector3(0, 0.74, 0), Mat.get_mat("marble"), 32)
		F.cyl(room, 0.04, 0.05, 0.73, tp + Vector3(0, 0.365, 0), Mat.get_mat("metal_dark"), 12)
		F.add_collider(room, Vector3(0.9, 0.76, 0.9), tp + Vector3(0, 0.38, 0))
		for a in [0.3, 2.4, 4.4]:
			var sp := tp + Vector3(cos(a) * 0.75, 0, sin(a) * 0.75)
			F.meeting_chair(room, sp, -a - PI * 0.5)
		_add_spot(out, tp + Vector3(cos(0.3) * 0.75, 0, sin(0.3) * 0.75), -0.3 - PI * 0.5)
	F.plant(room, Vector3(w * 0.5 - 0.5, 0, d * 0.5 - 0.6), 1.6)
	F.plant(room, Vector3(w * 0.5 - 0.5, 0, -d * 0.5 + 0.6), 1.2)
