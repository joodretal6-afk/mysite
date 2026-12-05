extends Node3D
## One employee: owner Mixamo FBX model (Idle/Walk clips), procedural sit/typing/head-look layer,
## Arabic name tag (fades in when the player is near), interaction collider (meta "employee"
## → Player.interact → Hud.open_chat), optional corridor walking along a waypoint path.

const PoseMod := preload("res://scripts/people/pose_modifier.gd")
const FONT_PATH := "res://fonts/IBMPlexSansArabic-SemiBold.ttf"
const TAG_RANGE := 7.0

var emp: Dictionary = {}
var model: Node3D
var skel: Skeleton3D
var anim: AnimationPlayer
var mod: SkeletonModifier3D
var tag: Label3D
var body: CollisionObject3D
var state := "stand"          # sit | stand | walk | wait
var walker := false
var path: Array = []
var speed := 1.15
var wait_left := 0.0
var on_arrive: Callable
var _hips_y := 0.95
var _yaw_target := 0.0
var _tag_h := 2.0

func build(e: Dictionary, scene: PackedScene, female: bool, is_walker: bool, quality: String) -> void:
	emp = e
	walker = is_walker
	name = "Emp_" + str(e.get("id", "x")).validate_node_name()
	model = scene.instantiate() as Node3D
	model.name = "Model"
	add_child(model)
	if female:
		model.scale = Vector3(0.9, 0.95, 0.9)
	for c in model.find_children("*", "", true, false):
		if c is Skeleton3D and skel == null:
			skel = c
		elif c is AnimationPlayer and anim == null:
			anim = c
		elif c is GeometryInstance3D:
			(c as GeometryInstance3D).cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF if quality == "low" else GeometryInstance3D.SHADOW_CASTING_SETTING_ON
			(c as GeometryInstance3D).lod_bias = 0.6 if quality == "low" else 1.0
			if c is MeshInstance3D:
				_fix_materials(c as MeshInstance3D, quality)
	if skel:
		var hi := skel.find_bone("Hips")
		if hi < 0:
			hi = skel.find_bone("mixamorig:Hips")
		if hi >= 0:
			var g := skel.global_transform * skel.get_bone_global_rest(hi)
			_hips_y = (model.global_transform.affine_inverse() * g.origin).y
		mod = PoseMod.new()
		mod.name = "PoseLayer"
		skel.add_child(mod)
		mod.init_rig(skel, model)
		if female:
			_add_hijab(e)
	if anim:
		anim.playback_default_blend_time = 0.35
		_play("Idle")
		if anim.is_playing():
			anim.seek(randf() * anim.current_animation_length, true)
		anim.speed_scale = randf_range(0.85, 1.1)
	_make_tag(e)
	_make_body()

func _play(clip: String) -> void:
	if anim == null:
		return
	var pick := ""
	for a in anim.get_animation_list():
		if str(a).to_lower().ends_with(clip.to_lower()):
			pick = a
			break
	if pick != "" and anim.current_animation != pick:
		var lib_anim := anim.get_animation(pick)
		if lib_anim:
			lib_anim.loop_mode = Animation.LOOP_LINEAR
		anim.play(pick)

func _make_tag(e: Dictionary) -> void:
	tag = Label3D.new()
	tag.name = "NameTag"
	var f: Variant = load(FONT_PATH) if ResourceLoader.exists(FONT_PATH) else null
	if f is Font:
		tag.font = f
	tag.text = "%s\n%s" % [str(e.get("name", "")), str(e.get("role", ""))]
	tag.font_size = 44
	tag.outline_size = 10
	tag.outline_modulate = Color(0, 0, 0, 0.75)
	tag.modulate = Color(1, 0.97, 0.9, 0.0)
	tag.pixel_size = 0.0021
	tag.billboard = BaseMaterial3D.BILLBOARD_ENABLED
	tag.double_sided = false
	tag.shaded = false
	tag.alpha_cut = Label3D.ALPHA_CUT_DISABLED
	tag.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	tag.line_spacing = -4
	tag.visible = false
	add_child(tag)

func _make_body() -> void:
	var cs := CollisionShape3D.new()
	var cap := CapsuleShape3D.new()
	cap.radius = 0.28
	cap.height = 1.75
	cs.shape = cap
	if walker:
		var ab := AnimatableBody3D.new()
		ab.sync_to_physics = false
		body = ab
	else:
		body = StaticBody3D.new()
	body.name = "Body"
	body.set_meta("employee", emp)
	body.add_child(cs)
	add_child(body)
	cs.position = Vector3(0, 0.88, 0)

## Skin gets subsurface scattering; dark clothing is lifted a little so it never reads as a black silhouette.
func _fix_materials(mi: MeshInstance3D, quality: String) -> void:
	if mi.mesh == null:
		return
	for k in mi.mesh.get_surface_count():
		var m := mi.get_active_material(k) as StandardMaterial3D
		if m == null:
			continue
		var n := m.resource_name.to_lower()
		var dm := m.duplicate() as StandardMaterial3D
		if n == "skin" or n == "mouth":
			dm.subsurf_scatter_enabled = quality != "low"
			dm.subsurf_scatter_strength = 0.3
			dm.roughness = 0.55
		elif n.contains("suit") or n.contains("outfit") or n.contains("shirt") or n.contains("trousers") or n.contains("gele"):
			dm.roughness = 0.9
			dm.rim_enabled = true
			dm.rim = 0.2
			dm.rim_tint = 0.7
			if dm.albedo_texture == null and dm.albedo_color.get_luminance() < 0.12:
				dm.albedo_color = dm.albedo_color.lerp(Color(0.25, 0.25, 0.28), 0.5)
			else:
				dm.albedo_color = Color(1.25, 1.25, 1.25)
		elif n.contains("leather"):
			dm.roughness = 0.45
		mi.set_surface_override_material(k, dm)

## Hijab: soft fabric shell around the head + drape over the shoulders, follows the Head bone.
func _add_hijab(e: Dictionary) -> void:
	var head := skel.find_bone("Head")
	var top := skel.find_bone("HeadTop_End")
	if head < 0:
		return
	var palette := [Color(0.3, 0.3, 0.34), Color(0.5, 0.38, 0.33), Color(0.68, 0.6, 0.54), Color(0.32, 0.4, 0.5),
		Color(0.58, 0.42, 0.48), Color(0.78, 0.76, 0.72), Color(0.4, 0.47, 0.41)]
	var col: Color = palette[abs(str(e.get("id", "")).hash()) % palette.size()]
	var m := StandardMaterial3D.new()
	m.albedo_color = col
	m.roughness = 0.88
	m.rim_enabled = true
	m.rim = 0.25
	m.rim_tint = 0.6
	var tex_path := "res://assets/ph/velour_velvet"
	if DirAccess.dir_exists_absolute(tex_path):
		for f in DirAccess.get_files_at(tex_path):
			if f.ends_with(".jpg") and f.contains("nor"):
				m.normal_enabled = true
				m.normal_texture = load(tex_path + "/" + f)
				m.uv1_scale = Vector3(3, 3, 3)
				break
	var att := BoneAttachment3D.new()
	att.bone_name = skel.get_bone_name(head)
	skel.add_child(att)
	# compute in model space at rest, then express in attachment space
	var to_model := model.global_transform.affine_inverse() * skel.global_transform
	var head_rest := skel.get_bone_global_rest(head)
	var hp := to_model * head_rest.origin
	var tp := to_model * skel.get_bone_global_rest(top).origin if top >= 0 else hp + Vector3(0, 0.2, 0)
	var center := hp.lerp(tp, 0.42) + Vector3(0, 0, -0.012)
	var hl := hp.distance_to(tp)
	var att_model := to_model * head_rest   # attachment frame in model space at rest
	var shell := MeshInstance3D.new()
	var sm := SphereMesh.new()
	sm.radius = hl * 0.6
	sm.height = hl * 1.32
	sm.radial_segments = 24
	sm.rings = 14
	shell.mesh = sm
	shell.material_override = m
	att.add_child(shell)
	shell.transform = att_model.affine_inverse() * Transform3D(Basis.from_scale(Vector3(0.98, 1.0, 1.06)), center)
	# face opening: a slightly darker inner cut is implied by pushing the shell back; add the drape
	var drape := MeshInstance3D.new()
	var cm := CylinderMesh.new()
	cm.top_radius = hl * 0.5
	cm.bottom_radius = hl * 1.2
	cm.height = hl * 1.1
	cm.radial_segments = 24
	drape.mesh = cm
	drape.material_override = m
	att.add_child(drape)
	drape.transform = att_model.affine_inverse() * Transform3D(Basis.from_scale(Vector3(1.0, 1.0, 0.85)), hp + Vector3(0, -hl * 0.25, -0.03))

func _rel(a: Node3D, b: Node3D) -> Transform3D:
	# transform of b expressed in a's space by walking parents (works before entering tree)
	var tb := Transform3D.IDENTITY
	var n: Node = b
	while n and n != a:
		if n is Node3D:
			tb = (n as Node3D).transform * tb
		n = n.get_parent()
	return tb

func sit_at(p: Vector3, yaw: float) -> void:
	state = "sit"
	rotation.y = yaw + PI
	var fwd := Vector3(sin(rotation.y), 0, cos(rotation.y))
	position = p + fwd * 0.04
	model.position.y = 0.56 - _hips_y * model.scale.y
	if mod:
		mod.mode = "sit"
	_tag_h = 1.62
	if body:
		(body.get_child(0) as CollisionShape3D).position = Vector3(0, 0.75, 0.1)

func stand_at(p: Vector3, yaw: float) -> void:
	state = "stand"
	rotation.y = yaw
	position = p
	model.position.y = 0.0
	if mod:
		mod.mode = "stand"
		mod.typing = false
	_tag_h = 2.05 * model.scale.y

func walk(points: Array, done: Callable = Callable()) -> void:
	path = points.duplicate()
	on_arrive = done
	state = "walk"
	model.position.y = 0.0
	if mod:
		mod.mode = "stand"
	_tag_h = 2.05 * model.scale.y
	_play("Walk")

func tick(delta: float, cam: Vector3) -> void:
	if mod:
		mod.advance(delta)
	var d := global_position.distance_to(cam)
	# look at the player when close
	if mod and d < 3.2 and state != "walk":
		var local := global_transform.affine_inverse() * cam
		var a := atan2(local.x, local.z)
		if absf(a) < 1.4:
			mod._look_target = clampf(a, -0.8, 0.8)
	if tag:
		var want := 1.0 if d < TAG_RANGE else 0.0
		var a2 := move_toward(tag.modulate.a, want * clampf((TAG_RANGE - d) / 2.0, 0.0, 1.0), delta * 3.0)
		tag.modulate.a = a2
		tag.visible = a2 > 0.01
		tag.position = Vector3(0, _tag_h, 0)
	if state == "walk":
		_walk_step(delta)
	elif state == "wait":
		wait_left -= delta
		if wait_left <= 0.0 and on_arrive.is_valid():
			state = "stand"
			on_arrive.call(self)

func _walk_step(delta: float) -> void:
	if path.is_empty():
		state = "wait"
		wait_left = randf_range(4.0, 10.0)
		_play("Idle")
		return
	var target: Vector3 = path[0]
	var to := target - position
	to.y = 0.0
	var dist := to.length()
	if dist < 0.12:
		path.pop_front()
		return
	var dir := to / dist
	_yaw_target = atan2(dir.x, dir.z)
	rotation.y = lerp_angle(rotation.y, _yaw_target, clampf(delta * 6.0, 0.0, 1.0))
	var facing := absf(angle_difference(rotation.y, _yaw_target))
	var sp := speed * clampf(1.2 - facing, 0.15, 1.0)
	position += dir * minf(sp * delta, dist)
