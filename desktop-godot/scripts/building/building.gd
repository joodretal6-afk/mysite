class_name Building
extends Node3D
## Procedural HQ floor (skyscraper top floor). See CONTRACT.md "Layout".
## setup(world, registry) builds everything and publishes:
##   world.set_meta("rooms", Array[Dictionary])   {id,name,icon,side,kind,x0,x1,z0,z1,door,desk_spots,desk_yaws,center}
##   world.set_meta("spawn", Vector3) / ("spawn_yaw", float)   (GM office)
##   world.set_meta("corridor", {x0,x1,cz,height})
##   world.set_meta("camera_presets", {name: [pos: Vector3, target: Vector3]})
##   world.set_meta("light_fixtures", Array[Vector3])  ceiling panel centres

const Mat := preload("res://scripts/materials.gd")
const Furn := preload("res://scripts/building/furniture.gd")
const Inter := preload("res://scripts/building/interiors.gd")
const DoorScript := preload("res://scripts/building/door.gd")

const CZ := 2.2
const DEPTH := 9.0
const ROOM_W := 11.0
const H := 3.2
const WALL_T := 0.15
const LOBBY_X0 := -22.0
const LOBBY_X1 := 0.0
const FLOOR_Y_GROUND := -240.0  # street level far below (skyscraper top floor)

const NORTH := ["marketing", "ads", "sales", "service", "crm", "export", "staff", "meeting", "executive"]
const SOUTH := ["warehouse", "procurement", "shipping", "accounting", "operations", "hr", "tech", "botlab", "development", "games"]
const WIDTHS := {"executive": 16.0, "meeting": 14.0, "warehouse": 13.0, "games": 13.0}
const NAMES := {
	"reception": "الاستقبال", "executive": "مكتب المدير العام", "staff": "السكرتارية والمستشارين",
	"meeting": "قاعة الاجتماعات", "sales": "المبيعات والطلبات", "export": "تصدير الطلبات",
	"service": "خدمة العملاء والمحادثات", "crm": "علاقات العملاء", "accounting": "المحاسبة والمالية",
	"warehouse": "المستودع والمخزون", "shipping": "الشحن والتوصيل", "procurement": "المشتريات والموردين",
	"operations": "التشغيل والجودة", "marketing": "التسويق والنمو", "ads": "الإعلانات والأداء",
	"hr": "الموارد البشرية", "tech": "التقنية والذكاء الاصطناعي", "botlab": "غرفة تعليم البوت",
	"development": "تطوير الأعمال والأرشيف", "games": "غرفة الألعاب", "pantry": "الاستراحة والمطبخ",
}
const ICONS := {
	"reception": "🛎", "executive": "👔", "staff": "🗂", "meeting": "🤝", "sales": "🛒", "export": "📤",
	"service": "💬", "crm": "❤", "accounting": "💰", "warehouse": "📦", "shipping": "🚚", "procurement": "🧾",
	"operations": "⚙", "marketing": "📣", "ads": "🎯", "hr": "👥", "tech": "🤖", "botlab": "🎓",
	"development": "📚", "games": "🎱", "pantry": "☕",
}

var world: Node3D
var rooms: Array[Dictionary] = []
var x_end := 110.0
var light_fixtures: Array[Vector3] = []
var _font: Font
var _quality := "ultra"
var _shadow_budget := 10

func setup(p_world: Node3D, registry: Dictionary) -> void:
	world = p_world
	name = "Building"
	var t0 := Time.get_ticks_msec()
	var ml := Engine.get_main_loop() as SceneTree
	var s = ml.root.get_node_or_null("Settings") if ml != null else null
	if s != null and "quality" in s:
		_quality = str(s.quality)
	_shadow_budget = {"low": 0, "high": 6, "ultra": 12, "cinematic": 24}.get(_quality, 10)
	_font = _load_font()
	var depts := _departments(registry)
	_layout(depts)
	_build_structure()
	_build_lobby()
	_build_corridor()
	for r in rooms:
		if r["id"] != "reception":
			_build_room(r)
	_build_exterior()
	_publish()
	print("[Building] built %d rooms in %d ms" % [rooms.size(), Time.get_ticks_msec() - t0])

func tick(_delta: float) -> void:
	pass

# ------------------------------------------------------------------ data
func _departments(registry: Dictionary) -> Dictionary:
	var by_id := {}
	var list = registry.get("departments", [])
	if list is Array:
		for d in list:
			if d is Dictionary and d.has("id"):
				by_id[str(d["id"])] = d
	return by_id

func _info(id: String, by_id: Dictionary) -> Dictionary:
	var d: Dictionary = by_id.get(id, {})
	var emps = d.get("employees", [])
	var n := 3
	if emps is Array and emps.size() > 0:
		n = emps.size()
	var nm := str(d.get("name", NAMES.get(id, id)))
	return {"id": id, "name": nm, "icon": str(d.get("icon", ICONS.get(id, "🏢"))), "kind": str(d.get("kind", "office")), "emp_count": n}

func _layout(by_id: Dictionary) -> void:
	var north: Array = NORTH.duplicate()
	var south: Array = SOUTH.duplicate()
	for id in by_id.keys():
		if id in north or id in south or id == "reception":
			continue
		var wn := 0.0
		for i in north: wn += WIDTHS.get(i, ROOM_W)
		var ws := 0.0
		for i in south: ws += WIDTHS.get(i, ROOM_W)
		if wn <= ws:
			north.insert(north.size() - 1, id)  # keep GM office at the far end
		else:
			south.append(id)
	var wn2 := 0.0
	for i in north: wn2 += WIDTHS.get(i, ROOM_W)
	var ws2 := 0.0
	for i in south: ws2 += WIDTHS.get(i, ROOM_W)
	x_end = maxf(wn2, ws2)
	# lobby
	var rec := _info("reception", by_id)
	rec.merge({"side": "reception", "x0": LOBBY_X0, "x1": LOBBY_X1, "z0": -(CZ + DEPTH), "z1": CZ + DEPTH,
		"door": Vector3(LOBBY_X1 - 1.0, 0, 0), "desk_spots": [], "desk_yaws": []}, true)
	rooms.append(rec)
	for side in ["north", "south"]:
		var ids: Array = north if side == "north" else south
		var x := 0.0
		for id in ids:
			var w: float = WIDTHS.get(id, ROOM_W)
			_add_room(_info(id, by_id), side, x, x + w)
			x += w
		if x < x_end - 0.5:
			var p := {"id": "pantry", "name": NAMES["pantry"], "icon": ICONS["pantry"], "kind": "pantry", "emp_count": 0}
			if side == "south":
				p["id"] = "pantry_s"
			_add_room(p, side, x, x_end)

func _add_room(info: Dictionary, side: String, x0: float, x1: float) -> void:
	var z0 := CZ if side == "north" else -(CZ + DEPTH)
	var z1 := CZ + DEPTH if side == "north" else -CZ
	var cz := (z0 + z1) * 0.5
	var r := info.duplicate()
	r.merge({"side": side, "x0": x0, "x1": x1, "z0": z0, "z1": z1,
		"door": Vector3((x0 + x1) * 0.5, 0, CZ if side == "north" else -CZ),
		"center": Vector3((x0 + x1) * 0.5, 0, cz), "desk_spots": [], "desk_yaws": []}, true)
	rooms.append(r)

# ------------------------------------------------------------------ helpers
func _load_font() -> Font:
	for p in ["res://fonts/IBMPlexSansArabic-SemiBold.ttf", "res://fonts/IBMPlexSansArabic-Medium.ttf", "res://fonts/IBMPlexSansArabic-Regular.ttf"]:
		if ResourceLoader.exists(p):
			return load(p)
	var sf := SystemFont.new()
	sf.font_names = PackedStringArray(["IBM Plex Sans Arabic", "Noto Sans Arabic", "Noto Naskh Arabic", "DejaVu Sans", "Arial"])
	return sf

func _label(parent: Node3D, text: String, pos: Vector3, rot_y: float, size: int = 48, col: Color = Color(0.1, 0.1, 0.1), px: float = 0.004) -> Label3D:
	var l := Label3D.new()
	l.text = text
	l.font = _font
	l.font_size = size
	l.pixel_size = px
	l.modulate = col
	l.outline_size = 0
	l.position = pos
	l.rotation.y = rot_y
	l.double_sided = false
	l.shaded = true
	l.texture_filter = BaseMaterial3D.TEXTURE_FILTER_LINEAR_WITH_MIPMAPS_ANISOTROPIC
	parent.add_child(l)
	return l

func _group(nm: String) -> Node3D:
	var n := Node3D.new()
	n.name = nm
	add_child(n)
	return n

## Floor finish (thin slab whose top is exactly y=0).
func _floor(parent: Node3D, x0: float, x1: float, z0: float, z1: float, mat: Material) -> void:
	var mi := Furn.box(parent, Vector3(x1 - x0, 0.02, z1 - z0), Vector3((x0 + x1) * 0.5, -0.01, (z0 + z1) * 0.5), mat)
	mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF

## Ceiling with recessed LED panels + real lights.
func _ceiling(parent: Node3D, x0: float, x1: float, z0: float, z1: float, spacing: float, shadows: bool, warm: bool = false, panel_size := Vector2(0.6, 0.6)) -> void:
	var mi := Furn.box(parent, Vector3(x1 - x0, 0.08, z1 - z0), Vector3((x0 + x1) * 0.5, H + 0.04, (z0 + z1) * 0.5), Mat.get_mat("ceiling"))
	mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON
	var nx := maxi(1, int(round((x1 - x0) / spacing)))
	var nz := maxi(1, int(round((z1 - z0) / spacing)))
	var col := Color(1.0, 0.88, 0.74) if warm else Color(1.0, 0.95, 0.9)
	var panel_mat := Mat.emissive(col, 1.0)
	var frame := Mat.aluminium()
	var light_every := 1
	if nx * nz > 6:
		light_every = 2
	var k := 0
	for ix in nx:
		for iz in nz:
			var p := Vector3(x0 + (x1 - x0) * (ix + 0.5) / nx, H, z0 + (z1 - z0) * (iz + 0.5) / nz)
			Furn.box(parent, Vector3(panel_size.x + 0.04, 0.012, panel_size.y + 0.04), p + Vector3(0, -0.006, 0), frame)
			var pm := Furn.box(parent, Vector3(panel_size.x, 0.004, panel_size.y), p + Vector3(0, -0.014, 0), panel_mat)
			pm.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
			light_fixtures.append(p)
			k += 1
			if (ix + iz) % light_every != 0 and nx * nz > 1:
				continue
			var l := SpotLight3D.new()
			l.position = p + Vector3(0, -0.05, 0)
			l.rotation.x = -PI * 0.5
			l.light_color = col
			l.light_energy = 2.6 if light_every == 1 else 4.0
			l.spot_range = 6.5
			l.spot_angle = 70.0
			l.spot_angle_attenuation = 0.9
			l.spot_attenuation = 1.2
			l.light_size = maxf(panel_size.x, panel_size.y)
			l.light_specular = 0.5
			if shadows and _shadow_budget > 0:
				l.shadow_enabled = true
				l.shadow_blur = 1.5
				l.shadow_bias = 0.04
				_shadow_budget -= 1
			l.add_to_group("hq_lights")
			l.set_meta("fixture", "panel")
			parent.add_child(l)
			# weak upward bounce so the ceiling isn't a dark lid (one per 2 fixtures)
			if k % 2 == 0:
				var b := OmniLight3D.new()
				b.position = Vector3(p.x, H - 0.6, p.z)
				b.light_color = col
				b.light_energy = 0.35
				b.omni_range = 3.5
				b.light_specular = 0.0
				b.shadow_enabled = false
				b.add_to_group("hq_lights")
				b.set_meta("fixture", "bounce")
				parent.add_child(b)

func _baseboard(parent: Node3D, from: Vector3, to: Vector3, normal_off: Vector3) -> void:
	var len := from.distance_to(to)
	if len < 0.05:
		return
	var mid := (from + to) * 0.5 + normal_off
	var along_x := absf(to.x - from.x) > absf(to.z - from.z)
	var size := Vector3(len, 0.09, 0.015) if along_x else Vector3(0.015, 0.09, len)
	Furn.box(parent, size, mid + Vector3(0, 0.045, 0), Mat.color(Color(0.93, 0.93, 0.92), 0.35))

## Solid plaster wall between two XZ points (axis aligned) with baseboards on both faces.
func _solid_wall(parent: Node3D, a: Vector3, b: Vector3, mat: Material = null, thick: float = WALL_T) -> void:
	var m := mat if mat != null else Mat.get_mat("plaster")
	var along_x := absf(b.x - a.x) > absf(b.z - a.z)
	var len := a.distance_to(b)
	var size := Vector3(len, H, thick) if along_x else Vector3(thick, H, len)
	var mid := (a + b) * 0.5 + Vector3(0, H * 0.5, 0)
	Furn.box(parent, size, mid, m, true)
	var off := Vector3(0, 0, thick * 0.5 + 0.008) if along_x else Vector3(thick * 0.5 + 0.008, 0, 0)
	_baseboard(parent, a, b, off)
	_baseboard(parent, a, b, -off)

## Glass office partition with thin aluminium frame (axis aligned along X at given z).
func _glass_partition(parent: Node3D, xa: float, xb: float, z: float) -> void:
	if xb - xa < 0.05:
		return
	var al := Mat.aluminium()
	var gl := Mat.glass(Color(0.82, 0.9, 0.92, 0.1))
	var frost := Mat.glass(Color.WHITE, true)
	var len := xb - xa
	var cx := (xa + xb) * 0.5
	Furn.box(parent, Vector3(len, H - 0.1, 0.012), Vector3(cx, H * 0.5, z), gl)
	Furn.box(parent, Vector3(len, 0.07, 0.016), Vector3(cx, 1.05, z), frost)
	Furn.box(parent, Vector3(len, 0.03, 0.016), Vector3(cx, 1.15, z), frost)
	Furn.box(parent, Vector3(len, 0.05, 0.08), Vector3(cx, 0.025, z), al)
	Furn.box(parent, Vector3(len, 0.05, 0.08), Vector3(cx, H - 0.025, z), al)
	var n := maxi(1, int(round(len / 1.2)))
	for i in n + 1:
		var x := xa + len * i / n
		Furn.box(parent, Vector3(0.035, H, 0.06), Vector3(x, H * 0.5, z), al)
	Furn.add_collider(parent, Vector3(len, H, 0.1), Vector3(cx, H * 0.5, z))

## Floor-to-ceiling exterior curtain wall.
func _curtain_wall(parent: Node3D, a: Vector3, b: Vector3) -> void:
	var along_x := absf(b.x - a.x) > absf(b.z - a.z)
	var len := a.distance_to(b)
	var mid := (a + b) * 0.5
	var mull := Mat.get_mat("metal_dark")
	var gl := Mat.glass(Color(0.6, 0.7, 0.75, 0.08))
	var sz := func(l: float, h: float, t: float) -> Vector3: return Vector3(l, h, t) if along_x else Vector3(t, h, l)
	Furn.box(parent, sz.call(len, H, 0.024), mid + Vector3(0, H * 0.5, 0), gl)
	Furn.box(parent, sz.call(len, 0.1, 0.25), mid + Vector3(0, 0.05, 0), mull)
	Furn.box(parent, sz.call(len, 0.14, 0.2), mid + Vector3(0, H - 0.07, 0), mull)
	var n := maxi(1, int(round(len / 1.5)))
	var dir := (b - a).normalized()
	for i in n + 1:
		var p := a + dir * (len * i / n)
		Furn.box(parent, sz.call(0.06, H, 0.18), p + Vector3(0, H * 0.5, 0), mull)
	Furn.add_collider(parent, sz.call(len, H, 0.3), mid + Vector3(0, H * 0.5, 0))
	# roller-blind cassette at the head (realistic detail)
	Furn.box(parent, sz.call(len, 0.1, 0.12), mid + Vector3(0, H - 0.18, 0) + (Vector3(0, 0, 0)), Mat.color(Color(0.85, 0.85, 0.85), 0.5))

# ------------------------------------------------------------------ structure
func _build_structure() -> void:
	var g := _group("Structure")
	var x0 := LOBBY_X0
	var x1 := x_end
	var z := CZ + DEPTH
	# structural slab (walkable collision top at y=0)
	var slab := Furn.box(g, Vector3(x1 - x0 + 0.6, 0.4, 2 * z + 0.6), Vector3((x0 + x1) * 0.5, -0.22, 0), Mat.get_mat("concrete"))
	slab.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	Furn.add_collider(g, Vector3(x1 - x0 + 4, 0.4, 2 * z + 4), Vector3((x0 + x1) * 0.5, -0.2, 0))
	# roof slab
	Furn.box(g, Vector3(x1 - x0 + 0.6, 0.5, 2 * z + 0.6), Vector3((x0 + x1) * 0.5, H + 0.33, 0), Mat.get_mat("concrete"))
	# exterior curtain walls (north / south / east) + solid core wall west (elevators)
	_curtain_wall(g, Vector3(x0, 0, z), Vector3(x1, 0, z))
	_curtain_wall(g, Vector3(x0, 0, -z), Vector3(x1, 0, -z))
	_curtain_wall(g, Vector3(x1, 0, -z), Vector3(x1, 0, z))
	# structural columns on the facade every ~room boundary
	var col := Mat.get_mat("plaster")
	for side in [-1.0, 1.0]:
		var xx := x0
		while xx <= x1 + 0.01:
			Furn.box(g, Vector3(0.6, H, 0.5), Vector3(xx, H * 0.5, side * (z - 0.35)), col, true)
			xx += 9.0

func _build_lobby() -> void:
	var g := _group("Reception")
	var x0 := LOBBY_X0
	var x1 := LOBBY_X1
	var z := CZ + DEPTH
	_floor(g, x0, x1, -z, z, Mat.get_mat("marble"))
	# inlaid dark marble border
	var dark := Mat.get_mat("marble_dark")
	for s in [-1.0, 1.0]:
		Furn.box(g, Vector3(x1 - x0 - 3, 0.004, 0.25), Vector3((x0 + x1) * 0.5, 0.002, s * 5.5), dark)
	_ceiling(g, x0, x1, -z, z, 3.6, true, true, Vector2(0.9, 0.9))
	# west core wall: stone cladding with elevators
	var core := Mat.get_mat("travertine")
	_solid_wall(g, Vector3(x0, 0, -z), Vector3(x0, 0, z), core, 0.4)
	for ez in [-7.0, 7.0]:
		var e := Node3D.new()
		e.position = Vector3(x0 + 0.21, 0, ez)
		e.rotation.y = PI * 0.5
		g.add_child(e)
		Furn.box(e, Vector3(1.5, 2.5, 0.04), Vector3(0, 1.25, 0.0), Mat.get_mat("metal_dark"))
		Furn.box(e, Vector3(0.7, 2.3, 0.02), Vector3(-0.36, 1.15, 0.03), Mat.get_mat("metal_brushed"))
		Furn.box(e, Vector3(0.7, 2.3, 0.02), Vector3(0.36, 1.15, 0.03), Mat.get_mat("metal_brushed"))
		Furn.box(e, Vector3(0.1, 0.18, 0.02), Vector3(1.0, 1.2, 0.03), Mat.get_mat("metal_brushed"))
		Furn.box(e, Vector3(0.03, 0.03, 0.01), Vector3(1.0, 1.24, 0.045), Mat.emissive(Color(1, 0.9, 0.7), 4))
		Furn.box(e, Vector3(0.4, 0.12, 0.01), Vector3(0, 2.62, 0.025), Mat.emissive(Color(1.0, 0.55, 0.2), 2.0))
	# logo wall (walnut slat) behind the reception desk
	var lw := Node3D.new()
	lw.position = Vector3(x0 + 0.24, 0, 0)
	lw.rotation.y = PI * 0.5  # faces +X
	g.add_child(lw)
	Furn.box(lw, Vector3(8.0, H, 0.06), Vector3(0, H * 0.5, -0.03), Mat.get_mat("walnut_slat"))
	Furn.box(lw, Vector3(8.0, 0.02, 0.05), Vector3(0, 0.15, 0.02), Mat.emissive(Color(1.0, 0.8, 0.55), 3.0))
	var logo := _label(lw, "أجبان غزة", Vector3(0, 2.1, 0.01), 0.0, 160, Color(0.95, 0.78, 0.45), 0.006)
	logo.shaded = true
	logo.outline_size = 4
	logo.outline_modulate = Color(0.35, 0.25, 0.12)
	_label(lw, "AJBAN GAZA HQ", Vector3(0, 1.55, 0.01), 0.0, 64, Color(0.85, 0.85, 0.85), 0.004)
	var wash := SpotLight3D.new()
	wash.position = Vector3(x0 + 1.2, H - 0.1, 0)
	wash.rotation = Vector3(-1.15, -PI * 0.5, 0)
	wash.light_color = Color(1.0, 0.85, 0.65)
	wash.light_energy = 6.0
	wash.spot_range = 5.0
	wash.spot_angle = 55.0
	wash.add_to_group("hq_lights")
	g.add_child(wash)
	# reception desk (receptionist behind it, facing +X towards the lobby)
	var dx := x0 + 4.2
	Furn.reception_desk(g, Vector3(dx, 0, 0), -PI * 0.5, 4.6)
	var rspot := Vector3(dx - 0.75, 0, 0)
	Furn.office_chair(g, rspot, -PI * 0.5, Mat.get_mat("leather_black"))
	rooms[0]["desk_spots"] = [rspot]
	rooms[0]["desk_yaws"] = [-PI * 0.5]
	rooms[0]["center"] = Vector3((x0 + x1) * 0.5, 0, 0)
	for sz in [-1.6, 1.6]:
		Furn.pendant(g, Vector3(dx, H, sz), 1.2)
	Furn.plant(g, Vector3(dx + 0.3, 0, 3.0), 1.6)
	Furn.plant(g, Vector3(dx + 0.3, 0, -3.0), 1.6)
	# waiting lounges by the windows (north + south)
	for s in [-1.0, 1.0]:
		var lc := Vector3(-9.0, 0, s * 7.6)
		Furn.rug(g, lc, 0.0, Vector2(5.2, 3.2), Color(0.8, 0.76, 0.7), "carpet")
		var yaw: float = 0.0 if s > 0 else PI
		if Furn.model(g, ["kit-sofa01"], lc + Vector3(0, 0, -s * 1.0), yaw, Vector3(2.6, 0.9, 1.0), true) == null:
			Furn.sofa(g, lc + Vector3(0, 0, -s * 1.0), yaw, 2.6, Mat.get_mat("leather"))
		for sx in [-1.0, 1.0]:
			var ap := lc + Vector3(sx * 2.0, 0, s * 0.3)
			if Furn.model(g, ["kit-armchair01", "modern_arm_chair_01"], ap, yaw + PI + sx * 0.9 * s, Vector3(0.8, 0.95, 0.85), true) == null:
				Furn.armchair(g, ap, yaw - sx * PI * 0.5, Mat.get_mat("fabric", Color(0.6, 0.58, 0.55)))
		Furn.coffee_table(g, lc + Vector3(0, 0, s * 0.1), 0.0, Vector2(1.3, 0.7))
		Furn.floor_lamp(g, lc + Vector3(-2.7, 0, -s * 1.0))
		Furn.plant(g, lc + Vector3(2.8, 0, -s * 1.0), 1.7)
		Furn.plant(g, Vector3(-1.2, 0, s * 10.3), 1.8)
		Furn.plant(g, Vector3(x0 + 1.2, 0, s * 10.3), 1.8)
		Furn.art_frame(g, Vector3(-14.5, 1.7, s * 10.85), PI if s > 0 else 0.0, Vector2(2.0, 1.2), 0)
	# security gates towards the corridor
	Furn.model(g, ["kit-chandelier02"], Vector3(-9.0, H - 0.05 - 1.0, 0), 0.0, Vector3(1.6, 1.0, 1.6), false)
	# lobby / room walls at x=0 on both sides of the corridor
	for s in [-1.0, 1.0]:
		_solid_wall(g, Vector3(0, 0, s * CZ), Vector3(0, 0, s * (CZ + DEPTH)))
	_probe(g, Vector3((x0 + x1) * 0.5, H * 0.5, 0), Vector3(x1 - x0, H, 2 * z))

func _build_corridor() -> void:
	var g := _group("Corridor")
	_floor(g, 0, x_end, -CZ, CZ, Mat.get_mat("travertine"))
	# darker stone border strips along the partitions
	for s in [-1.0, 1.0]:
		Furn.box(g, Vector3(x_end, 0.004, 0.3), Vector3(x_end * 0.5, 0.002, s * (CZ - 0.15)), Mat.get_mat("granite"))
	# ceiling with linear light slots
	Furn.box(g, Vector3(x_end, 0.08, 2 * CZ), Vector3(x_end * 0.5, H + 0.04, 0), Mat.get_mat("ceiling"))
	var slot := Mat.emissive(Color(1.0, 0.95, 0.88), 2.5)
	var x := 2.0
	var i := 0
	while x < x_end - 1.0:
		Furn.box(g, Vector3(1.6, 0.01, 0.12), Vector3(x, H - 0.005, 0), slot)
		light_fixtures.append(Vector3(x, H, 0))
		if i % 2 == 0:
			var l := OmniLight3D.new()
			l.position = Vector3(x, H - 0.3, 0)
			l.light_color = Color(1.0, 0.93, 0.85)
			l.light_energy = 2.6
			l.omni_range = 6.0
			l.omni_attenuation = 1.3
			l.light_size = 0.4
			l.add_to_group("hq_lights")
			g.add_child(l)
		x += 4.0
		i += 1
	# corridor decor: plants and art on the wall segments between doors
	for r in rooms:
		if r["id"] == "reception":
			continue
		var s := 1.0 if r["side"] == "north" else -1.0
		var x0: float = r["x0"]
		if (r["x1"] as float) - x0 > 10.0:
			Furn.plant(g, Vector3(x0 + 0.9, 0, s * (CZ - 0.45)), 1.3)
	_probe(g, Vector3(x_end * 0.5, H * 0.5, 0), Vector3(x_end, H, 2 * CZ))

func _build_room(r: Dictionary) -> void:
	var id: String = r["id"]
	var x0: float = r["x0"]
	var x1: float = r["x1"]
	var z0: float = r["z0"]
	var z1: float = r["z1"]
	var north: bool = r["side"] == "north"
	var s := 1.0 if north else -1.0
	var w := x1 - x0
	var g := _group("Room_" + id)
	var st := Inter.style_for(id.trim_suffix("_s"), str(r.get("kind", "office")))
	_floor(g, x0, x1, z0, z1, Mat.get_mat(st.get("floor", "carpet")))
	var important := id in ["executive", "meeting", "games", "marketing", "staff"]
	_ceiling(g, x0, x1, z0, z1, 2.6 if id != "executive" else 3.2, important, id in ["executive", "games", "pantry", "pantry_s", "staff"])
	# divider walls (plaster) to neighbours, at x1 (x0 shared with previous room / lobby)
	if x1 < x_end - 0.01:
		_solid_wall(g, Vector3(x1, 0, s * CZ), Vector3(x1, 0, s * (CZ + DEPTH)))
	# corridor wall with door
	var cz := s * CZ
	var door_x: float = (r["door"] as Vector3).x
	var gap := 0.58
	if id in ["warehouse", "shipping"]:
		_solid_wall(g, Vector3(x0, 0, cz), Vector3(door_x - gap, 0, cz))
		_solid_wall(g, Vector3(door_x + gap, 0, cz), Vector3(x1, 0, cz))
		Furn.box(g, Vector3(2 * gap, H - 2.25, WALL_T), Vector3(door_x, 2.25 + (H - 2.25) * 0.5, cz), Mat.get_mat("plaster"))
	elif id.begins_with("pantry"):
		pass  # open lounge, no corridor wall
	else:
		_glass_partition(g, x0, door_x - gap, cz)
		_glass_partition(g, door_x + gap, x1, cz)
		Furn.box(g, Vector3(2 * gap, H - 2.25, 0.08), Vector3(door_x, 2.25 + (H - 2.25) * 0.5, cz), Mat.aluminium())
	if not id.begins_with("pantry"):
		var door := DoorScript.new()
		door.name = "Door_" + id
		door.position = Vector3(door_x, 0, cz)
		door.rotation.y = 0.0 if north else PI
		g.add_child(door)
		door.build(-1.0, id == "meeting")
		# name plate (corridor side, right of the door)
		var plate := Node3D.new()
		plate.position = Vector3(door_x + s * -0.0 + 1.05 * s, 1.55, cz - s * 0.07)
		plate.rotation.y = PI if north else 0.0
		g.add_child(plate)
		Furn.box(plate, Vector3(0.62, 0.2, 0.012), Vector3(0, 0, 0), Mat.get_mat("metal_brushed"))
		_label(plate, str(r.get("name", id)), Vector3(0, 0.02, 0.008), 0.0, 40, Color(0.08, 0.08, 0.09), 0.0028)
		_label(plate, ("N-%02d" if north else "S-%02d") % [rooms.find(r)], Vector3(0, -0.065, 0.008), 0.0, 22, Color(0.3, 0.3, 0.32), 0.0028)
	# interior
	var room := Node3D.new()
	room.name = "Interior"
	room.position = Vector3((x0 + x1) * 0.5, 0, (z0 + z1) * 0.5)
	room.rotation.y = 0.0 if north else PI
	g.add_child(room)
	var info := r.duplicate()
	if id.begins_with("pantry"):
		info["id"] = "pantry"
	var res := Inter.furnish(room, info, w, DEPTH)
	var spots: Array = []
	var yaws: Array = []
	var xf := room.transform
	for i in (res["spots"] as Array).size():
		spots.append(xf * (res["spots"][i] as Vector3))
		yaws.append(wrapf(float(res["yaws"][i]) + room.rotation.y, -PI, PI))
	r["desk_spots"] = spots
	r["desk_yaws"] = yaws
	_probe(g, Vector3((x0 + x1) * 0.5, H * 0.5, (z0 + z1) * 0.5), Vector3(w, H, DEPTH))

func _probe(parent: Node3D, center: Vector3, size: Vector3) -> void:
	if _quality == "low":
		return
	var p := ReflectionProbe.new()
	p.position = center
	p.size = size + Vector3(0.2, 0.2, 0.2)
	p.box_projection = true
	p.interior = false
	p.update_mode = ReflectionProbe.UPDATE_ONCE
	p.enable_shadows = false
	p.max_distance = 0.0
	p.mesh_lod_threshold = 4.0
	p.add_to_group("hq_probes")
	parent.add_child(p)

# ------------------------------------------------------------------ exterior: city far below
func _build_exterior() -> void:
	var g := _group("Exterior")
	var cx := (LOBBY_X0 + x_end) * 0.5
	var z := CZ + DEPTH
	# our own tower below the floor (seen when looking down through the glass)
	var tower := Furn.box(g, Vector3(x_end - LOBBY_X0 + 1.0, -FLOOR_Y_GROUND - 0.5, 2 * z + 1.0), Vector3(cx, FLOOR_Y_GROUND * 0.5 - 0.45, 0), Mat.get_mat("facade"))
	tower.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	# street level ground
	var ground := MeshInstance3D.new()
	var pm := PlaneMesh.new()
	pm.size = Vector2(6000, 6000)
	ground.mesh = pm
	ground.position = Vector3(cx, FLOOR_Y_GROUND, 0)
	ground.material_override = Mat.get_mat("road", Color(0.8, 0.8, 0.8), 2.0)
	ground.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	g.add_child(ground)
	# owner's city model, if present
	var city := Furn.model(g, ["city-night.glb"], Vector3(cx, FLOOR_Y_GROUND, 0), 0.0, Vector3(2400, 170, 2400), false)
	if city != null:
		_no_shadows(city)
	# procedural skyline (MultiMesh towers) so the view always has a real city
	var mm := MultiMesh.new()
	mm.transform_format = MultiMesh.TRANSFORM_3D
	var bm := BoxMesh.new()
	bm.size = Vector3.ONE
	mm.mesh = bm
	var rng := RandomNumberGenerator.new()
	rng.seed = 4242
	var xforms: Array[Transform3D] = []
	var tries := 0
	while xforms.size() < 420 and tries < 5000:
		tries += 1
		var ang := rng.randf() * TAU
		var dist := rng.randf_range(90.0, 1600.0)
		var p := Vector3(cx + cos(ang) * dist, FLOOR_Y_GROUND, sin(ang) * dist * 0.9)
		var hgt := rng.randf_range(30.0, 190.0)
		if rng.randf() < 0.12:
			hgt = rng.randf_range(200.0, 300.0)  # a few neighbouring skyscrapers
		var fw := rng.randf_range(18.0, 55.0)
		var fd := rng.randf_range(18.0, 55.0)
		var t := Transform3D(Basis().scaled(Vector3(fw, hgt, fd)).rotated(Vector3.UP, rng.randf_range(-0.2, 0.2)), p + Vector3(0, hgt * 0.5, 0))
		xforms.append(t)
	mm.instance_count = xforms.size()
	for i in xforms.size():
		mm.set_instance_transform(i, xforms[i])
	var mmi := MultiMeshInstance3D.new()
	mmi.multimesh = mm
	var fm := Mat.get_mat("facade", Color(0.9, 0.95, 1.0), 1.0).duplicate() as StandardMaterial3D
	fm.uv1_scale = Vector3.ONE / 14.0
	# lit office windows at night (~30%, mixed 3000K/4500K); energy driven by Lighting
	fm.emission_enabled = true
	fm.emission = Color.WHITE
	fm.emission_texture = _city_window_tex()
	fm.emission_energy_multiplier = 0.0
	mmi.material_override = fm
	mmi.add_to_group("city_windows")
	mmi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	mmi.name = "Skyline"
	g.add_child(mmi)
	# sodium street lights far below (night only)
	var sm := MultiMesh.new()
	sm.transform_format = MultiMesh.TRANSFORM_3D
	var sph := SphereMesh.new()
	sph.radius = 1.0
	sph.height = 2.0
	sph.radial_segments = 6
	sph.rings = 3
	sm.mesh = sph
	sm.instance_count = 900
	for i in 900:
		var ang := rng.randf() * TAU
		var dist := rng.randf_range(60.0, 1500.0)
		var sp := Vector3(cx + cos(ang) * dist, FLOOR_Y_GROUND + 6.0, sin(ang) * dist * 0.9)
		sm.set_instance_transform(i, Transform3D(Basis.from_scale(Vector3.ONE * rng.randf_range(1.2, 2.2)), sp))
	var smi := MultiMeshInstance3D.new()
	smi.multimesh = sm
	var sodium := StandardMaterial3D.new()
	sodium.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	sodium.albedo_color = Color(1.0, 0.55, 0.18)
	smi.material_override = sodium
	smi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	smi.name = "StreetLights"
	smi.add_to_group("night_only")
	smi.visible = false
	g.add_child(smi)

static func _city_window_tex() -> ImageTexture:
	var img := Image.create(64, 64, false, Image.FORMAT_RGB8)
	img.fill(Color.BLACK)
	var rng := RandomNumberGenerator.new()
	rng.seed = 777
	var warm := Color(1.0, 0.72, 0.42)
	var cool := Color(1.0, 0.9, 0.78)
	for cy in 16:
		for cx in 16:
			if rng.randf() < 0.3:
				var c := (warm if rng.randf() < 0.55 else cool) * rng.randf_range(0.6, 1.0)
				img.fill_rect(Rect2i(cx * 4, cy * 4, 3, 2), c)
	img.generate_mipmaps()
	return ImageTexture.create_from_image(img)

func _no_shadows(n: Node) -> void:
	if n is GeometryInstance3D:
		(n as GeometryInstance3D).cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	for c in n.get_children():
		_no_shadows(c)

# ------------------------------------------------------------------ publish
func _publish() -> void:
	var exec: Dictionary = {}
	for r in rooms:
		if r["id"] == "executive":
			exec = r
	var spawn := Vector3(-8, 0, 0)
	var spawn_yaw := 0.0
	if not exec.is_empty():
		var c: Vector3 = exec["center"]
		spawn = c + Vector3(-2.0, 0, -1.6 if exec["side"] == "north" else 1.6)
		spawn_yaw = PI * 0.5 + 0.4
	world.set_meta("rooms", rooms)
	world.set_meta("spawn", spawn)
	world.set_meta("spawn_yaw", spawn_yaw)
	world.set_meta("corridor", {"x0": 0.0, "x1": x_end, "cz": CZ, "height": H, "lobby_x0": LOBBY_X0})
	world.set_meta("light_fixtures", light_fixtures)
	var presets := {
		"reception": [Vector3(-3.0, 1.65, 6.0), Vector3(-18.0, 1.4, -0.5)],
		"lobby": [Vector3(-3.0, 1.65, 6.0), Vector3(-18.0, 1.4, -0.5)],
		"corridor": [Vector3(1.0, 1.65, 0.6), Vector3(40.0, 1.2, -0.3)],
		"exterior": [Vector3(x_end - 5.0, 1.7, 6.5), Vector3(x_end + 300.0, -140.0, 260.0)],
		"city": [Vector3(x_end - 5.0, 1.7, 6.5), Vector3(x_end + 300.0, -140.0, 260.0)],
	}
	for r in rooms:
		if r["id"] == "reception":
			continue
		var c: Vector3 = r["center"]
		var s := 1.0 if r["side"] == "north" else -1.0
		var w: float = (r["x1"] as float) - (r["x0"] as float)
		presets[r["id"]] = [Vector3(c.x - w * 0.42, 1.7, c.z - s * 3.9), Vector3(c.x + w * 0.2, 0.9, c.z + s * 2.0)]
	if presets.has("executive"):
		presets["gm"] = presets["executive"]
		presets["spawn"] = presets["executive"]
	world.set_meta("camera_presets", presets)
