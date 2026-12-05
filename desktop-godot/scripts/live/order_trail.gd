extends Node3D
## A glowing orb that carries one order through the departments (sales → warehouse →
## shipping → accounting doors) leaving a light trail. Ends with a green burst (delivered),
## a red fade (cancelled) or a soft white pulse.

var points: Array = []
var speed := 7.0
var outcome := "normal"   # delivered | cancelled | normal
var quality := "ultra"
var _orb: MeshInstance3D
var _mat: StandardMaterial3D
var _light: OmniLight3D
var _trail: GPUParticles3D
var _seg := 0
var _dying := -1.0
var _col := Color(1.0, 0.78, 0.35)
var _t := 0.0

func start(pts: Array, col: Color, result: String, q: String) -> void:
	points = pts
	_col = col
	outcome = result
	quality = q
	position = pts[0]
	_mat = StandardMaterial3D.new()
	_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	_mat.albedo_color = col
	_mat.emission_enabled = true
	_mat.emission = col
	_mat.emission_energy_multiplier = 6.0
	_mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	_orb = MeshInstance3D.new()
	var sm := SphereMesh.new()
	sm.radius = 0.07
	sm.height = 0.14
	_orb.mesh = sm
	_orb.material_override = _mat
	_orb.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(_orb)
	if quality != "low":
		_light = OmniLight3D.new()
		_light.light_color = col
		_light.light_energy = 0.9
		_light.omni_range = 2.2
		_light.shadow_enabled = false
		add_child(_light)
	_trail = _particles(col, 90 if quality == "cinematic" else 60 if quality == "ultra" else 30 if quality == "high" else 14, 0.9, 0.035, 0.05)
	_trail.emitting = true

func _particles(col: Color, amount: int, life: float, size: float, vel: float) -> GPUParticles3D:
	var gp := GPUParticles3D.new()
	gp.amount = amount
	gp.lifetime = life
	gp.local_coords = false
	gp.fixed_fps = 0
	var pm := ParticleProcessMaterial.new()
	pm.direction = Vector3(0, 1, 0)
	pm.spread = 180.0
	pm.initial_velocity_min = vel * 0.2
	pm.initial_velocity_max = vel
	pm.gravity = Vector3.ZERO
	pm.damping_min = 1.0
	pm.damping_max = 2.0
	pm.scale_min = 0.6
	pm.scale_max = 1.0
	var curve := Curve.new()
	curve.add_point(Vector2(0, 1))
	curve.add_point(Vector2(1, 0))
	var ct := CurveTexture.new()
	ct.curve = curve
	pm.scale_curve = ct
	var grad := Gradient.new()
	grad.set_color(0, Color(col, 0.9))
	grad.set_color(1, Color(col, 0.0))
	var gt := GradientTexture1D.new()
	gt.gradient = grad
	pm.color_ramp = gt
	gp.process_material = pm
	var qm := QuadMesh.new()
	qm.size = Vector2(size, size)
	var m := StandardMaterial3D.new()
	m.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	m.billboard_mode = BaseMaterial3D.BILLBOARD_PARTICLES
	m.vertex_color_use_as_albedo = true
	m.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	m.blend_mode = BaseMaterial3D.BLEND_MODE_ADD
	m.albedo_texture = _soft_dot()
	qm.material = m
	gp.draw_pass_1 = qm
	gp.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	gp.visibility_aabb = AABB(Vector3(-60, -10, -60), Vector3(120, 20, 120))
	add_child(gp)
	return gp

static var _dot: Texture2D
static func _soft_dot() -> Texture2D:
	if _dot == null:
		var g := Gradient.new()
		g.set_color(0, Color(1, 1, 1, 1))
		g.set_color(1, Color(1, 1, 1, 0))
		var gt := GradientTexture2D.new()
		gt.gradient = g
		gt.fill = GradientTexture2D.FILL_RADIAL
		gt.fill_from = Vector2(0.5, 0.5)
		gt.fill_to = Vector2(1.0, 0.5)
		gt.width = 64
		gt.height = 64
		_dot = gt
	return _dot

func _process(delta: float) -> void:
	_t += delta
	if _dying >= 0.0:
		_dying += delta
		var k := clampf(1.0 - _dying / 1.6, 0.0, 1.0)
		_mat.albedo_color.a = k
		_mat.emission_energy_multiplier = 6.0 * k
		if _light:
			_light.light_energy = (2.5 if outcome == "delivered" else 0.9) * k
		if _dying > 3.0:
			queue_free()
		return
	_orb.position.y = sin(_t * 6.0) * 0.03
	if _seg >= points.size():
		_finish()
		return
	var tgt: Vector3 = points[_seg]
	var to := tgt - position
	var d := to.length()
	var step := speed * delta
	if d <= step:
		position = tgt
		_seg += 1
	else:
		position += to / d * step

func _finish() -> void:
	_dying = 0.0
	_trail.emitting = false
	var c := _col
	if outcome == "delivered":
		c = Color(0.25, 1.0, 0.45)
	elif outcome == "cancelled":
		c = Color(1.0, 0.2, 0.18)
	_mat.albedo_color = c
	_mat.emission = c
	if _light:
		_light.light_color = c
	if outcome != "cancelled":
		var burst := _particles(c, 70 if quality != "low" else 24, 1.2, 0.05, 2.2)
		burst.one_shot = true
		burst.explosiveness = 0.95
		burst.emitting = true
	else:
		_orb.scale = Vector3.ONE * 1.6
