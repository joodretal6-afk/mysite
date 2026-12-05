extends Node
## Camera post effects: depth-of-field (photo mode / cinematic), very subtle film grain, vignette,
## faint chromatic aberration at the frame edges. Created by Lighting; API:
##   setup(world, lighting), apply_quality(name), set_photo_mode(on, focus_distance=-1),
##   set_focus(distance), set_grain(amount), set_vignette(amount), tick(delta)

const SHADER := """
shader_type canvas_item;
render_mode unshaded, blend_mix;
uniform sampler2D screen_tex : hint_screen_texture, filter_linear_mipmap;
uniform float grain = 0.018;
uniform float vignette = 0.22;
uniform float aberration = 0.0012;
uniform float time_seed = 0.0;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233)) + time_seed) * 43758.5453); }
void fragment() {
	vec2 uv = SCREEN_UV;
	vec2 d = uv - 0.5;
	float r2 = dot(d, d);
	vec3 c;
	c.r = texture(screen_tex, uv + d * aberration * r2 * 4.0).r;
	c.g = texture(screen_tex, uv).g;
	c.b = texture(screen_tex, uv - d * aberration * r2 * 4.0).b;
	// natural lens falloff (cos^4-like), keeps centre untouched
	float v = 1.0 - vignette * smoothstep(0.08, 0.62, r2 * 1.6);
	c *= v;
	// luminance-weighted grain: strongest in mid-tones like film
	float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
	float n = hash(floor(FRAGCOORD.xy)) - 0.5;
	c += n * grain * (1.0 - abs(l - 0.5) * 1.4);
	COLOR = vec4(c, 1.0);
}
"""

var world: Node3D
var lighting: Node
var layer: CanvasLayer
var rect: ColorRect
var mat: ShaderMaterial
var photo_mode := false
var quality := "ultra"
var _focus := 3.0
var _t := 0.0

func setup(w: Node3D, l: Node) -> void:
	world = w
	lighting = l
	layer = CanvasLayer.new()
	layer.name = "PostFXLayer"
	layer.layer = 0  # below HUD layers (>=1)
	rect = ColorRect.new()
	rect.set_anchors_preset(Control.PRESET_FULL_RECT)
	rect.mouse_filter = Control.MOUSE_FILTER_IGNORE
	var sh := Shader.new()
	sh.code = SHADER
	mat = ShaderMaterial.new()
	mat.shader = sh
	rect.material = mat
	layer.add_child(rect)
	add_child(layer)
	world.set_meta("postfx", self)

func _attrs() -> Array:
	var out: Array = []
	if lighting and "cam_attr" in lighting and lighting.cam_attr:
		out.append(lighting.cam_attr)
	var vp := get_viewport()
	var cam := vp.get_camera_3d() if vp else null
	if cam and cam.attributes and cam.attributes is CameraAttributesPractical and not out.has(cam.attributes):
		out.append(cam.attributes)
	return out

func apply_quality(q: String) -> void:
	quality = q
	if rect == null:
		return
	rect.visible = q != "low"
	mat.set_shader_parameter("grain", 0.022 if q == "cinematic" else 0.014)
	mat.set_shader_parameter("vignette", 0.26 if q == "cinematic" else 0.18)
	mat.set_shader_parameter("aberration", 0.0018 if q == "cinematic" else 0.0008)
	_apply_dof()

func _apply_dof() -> void:
	var cine := quality == "cinematic"
	for a in _attrs():
		var ca := a as CameraAttributesPractical
		if photo_mode:
			ca.dof_blur_far_enabled = true
			ca.dof_blur_far_distance = _focus + 0.6
			ca.dof_blur_far_transition = maxf(1.5, _focus * 0.8)
			ca.dof_blur_near_enabled = true
			ca.dof_blur_near_distance = maxf(0.2, _focus * 0.5)
			ca.dof_blur_near_transition = maxf(0.2, _focus * 0.3)
			ca.dof_blur_amount = 0.12
		elif cine:
			# gentle background softening like a 35mm lens at f/2.8
			ca.dof_blur_far_enabled = true
			ca.dof_blur_far_distance = maxf(8.0, _focus * 2.5)
			ca.dof_blur_far_transition = 12.0
			ca.dof_blur_near_enabled = false
			ca.dof_blur_amount = 0.05
		else:
			ca.dof_blur_far_enabled = false
			ca.dof_blur_near_enabled = false
	RenderingServer.camera_attributes_set_dof_blur_quality(
		RenderingServer.DOF_BLUR_QUALITY_HIGH if (cine or photo_mode) else RenderingServer.DOF_BLUR_QUALITY_MEDIUM, true)
	RenderingServer.camera_attributes_set_dof_blur_bokeh_shape(RenderingServer.DOF_BOKEH_CIRCLE)

func set_photo_mode(on: bool, focus_distance: float = -1.0) -> void:
	photo_mode = on
	if focus_distance > 0.0:
		_focus = focus_distance
	_apply_dof()

func set_focus(distance: float) -> void:
	_focus = maxf(0.2, distance)
	_apply_dof()

func set_grain(amount: float) -> void:
	if mat:
		mat.set_shader_parameter("grain", clampf(amount, 0.0, 0.1))

func set_vignette(amount: float) -> void:
	if mat:
		mat.set_shader_parameter("vignette", clampf(amount, 0.0, 0.8))

## Autofocus: ray from screen centre (photo mode / cinematic), smoothed.
func tick(delta: float) -> void:
	_t += delta
	if mat:
		mat.set_shader_parameter("time_seed", fmod(_t * 37.0, 100.0))
	if not (photo_mode or quality == "cinematic"):
		return
	var vp := get_viewport()
	var cam := vp.get_camera_3d() if vp else null
	if cam == null or world == null:
		return
	var space := world.get_world_3d().direct_space_state if world.get_world_3d() else null
	if space == null:
		return
	var from := cam.global_position
	var to := from - cam.global_transform.basis.z * 60.0
	var hit := space.intersect_ray(PhysicsRayQueryParameters3D.create(from, to))
	var d := 60.0 if hit.is_empty() else from.distance_to(hit.position)
	var nf := lerpf(_focus, d, clampf(delta * 3.0, 0.0, 1.0))
	if absf(nf - _focus) > 0.05:
		_focus = nf
		_apply_dof()
