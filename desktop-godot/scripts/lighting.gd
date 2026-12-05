extends Node3D
## Lighting & look for the desktop HQ.
## WorldEnvironment (HDRI sky, ACES filmic tonemap, auto exposure, SDFGI, SSR, SSAO, SSIL, glow,
## volumetric fog with sun shafts, colour grading), sun/moon DirectionalLight with soft shadows,
## real-time day/night by Amman time (solar position), desk-lamp lights, extra reflection probes,
## quality presets via apply_quality(name). Creates PostFX (scripts/postfx.gd) as a child.
##
## CLI overrides (user args after `--`): --hour=HH[.H] (Amman local time), --time=day|sunset|night|dawn.

const LAT := 31.95
const LON := 35.93
const AMMAN_UTC_OFFSET := 3.0   # Jordan: permanent UTC+3 since 2022
const PH := "res://assets/ph/"
const SKIES := {
	"day": ["kloofendal_43d_clear_puresky", "kloofendal_48d_partly_cloudy_puresky", "potsdamer_platz"],
	"low_sun": ["qwantani_puresky", "kloofendal_48d_partly_cloudy_puresky"],
	"dawn": ["qwantani_dawn_puresky", "industrial_sunset_puresky"],
	"sunset": ["qwantani_sunset_puresky", "industrial_sunset_puresky"],
	"dusk": ["qwantani_dusk_2_puresky", "qwantani_sunset_puresky"],
	"night": [],  # procedural dark sky: city light pollution at the horizon, no ground objects
}

var world: Node3D
var env: Environment
var world_env: WorldEnvironment
var cam_attr: CameraAttributesPractical
var sun: DirectionalLight3D
var city_glow: DirectionalLight3D
var sky_mat: PanoramaSkyMaterial
var postfx: Node
var quality: String = "ultra"

var _sky_key: String = ""
var _hour_override: float = -1.0
var _accum: float = 999.0
var _elev: float = 45.0
var _night_f: float = 0.0       # 0 = full day, 1 = full night
var _lamp_lights: Array[OmniLight3D] = []
var _extra_probes: Array[ReflectionProbe] = []
var _base_energy: Dictionary = {}  # instance_id -> original light energy
var _sky_cache: Dictionary = {}
var _fog_day: float = 0.008
## Auto-exposure ranges: (min ISO, max ISO, target scale)
const EXPO_DAY := Vector3(60.0, 1600.0, 0.22)
const EXPO_NIGHT := Vector3(45.0, 600.0, 0.24)
const NIGHT_AMBIENT := 0.5
const NIGHT_FIXTURE_BOOST := 1.2

func setup(w: Node3D, _registry: Dictionary) -> void:
	world = w
	name = "Lighting"
	_parse_args()
	var s := _settings()
	if s and "quality" in s:
		quality = str(s.quality)
	_build_environment()
	_build_sun()
	_add_lamp_lights()
	_add_extra_probes()
	_build_postfx()
	update_time_of_day(true)
	# Quality is applied by World._apply_settings (Settings is the single source of truth).
	world.set_meta("lighting", self)
	world.set_meta("camera_attributes", cam_attr)

func _settings() -> Node:
	return get_tree().root.get_node_or_null("Settings") if is_inside_tree() else null

func _parse_args() -> void:
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--hour="):
			_hour_override = clampf(a.substr(7).to_float(), 0.0, 23.99)
		elif a.begins_with("--time="):
			match a.substr(7):
				"day": _hour_override = 12.5
				"dawn": _hour_override = 6.2
				"sunset": _hour_override = 17.6
				"night": _hour_override = 22.0
				var v:
					if str(v).is_valid_float():
						_hour_override = clampf(str(v).to_float(), 0.0, 23.99)
	if _hour_override < 0.0 and world and world.has_meta("force_hour"):
		_hour_override = float(world.get_meta("force_hour"))

# ───────────────────────── environment ─────────────────────────
func _build_environment() -> void:
	# Replace any fallback environment so ours is the only one.
	for c in world.get_children():
		if c is WorldEnvironment:
			c.queue_free()
	world_env = WorldEnvironment.new()
	world_env.name = "WorldEnvironment"
	env = Environment.new()
	var sky := Sky.new()
	sky_mat = PanoramaSkyMaterial.new()
	sky.sky_material = sky_mat
	sky.radiance_size = Sky.RADIANCE_SIZE_512
	sky.process_mode = Sky.PROCESS_MODE_AUTOMATIC
	env.background_mode = Environment.BG_SKY
	env.sky = sky
	env.ambient_light_source = Environment.AMBIENT_SOURCE_SKY
	env.ambient_light_sky_contribution = 1.0
	env.reflected_light_source = Environment.REFLECTION_SOURCE_SKY
	# Filmic tonemap (AgX arrives in 4.4; ACES is the filmic curve in 4.3).
	env.tonemap_mode = Environment.TONE_MAPPER_ACES
	env.tonemap_white = 10.0
	env.tonemap_exposure = 1.0
	# SSR
	env.ssr_fade_in = 0.15
	env.ssr_fade_out = 2.0
	env.ssr_depth_tolerance = 0.1
	# SSAO (contact shadows under furniture, corners)
	env.ssao_radius = 0.6
	env.ssao_intensity = 1.6
	env.ssao_power = 1.5
	env.ssao_detail = 1.0
	env.ssao_horizon = 0.06
	env.ssao_sharpness = 0.98
	env.ssao_light_affect = 0.2
	env.ssao_ao_channel_affect = 0.6
	# SSIL (colour bleeding)
	env.ssil_radius = 4.0
	env.ssil_intensity = 0.9
	env.ssil_sharpness = 0.98
	env.ssil_normal_rejection = 1.0
	# SDFGI tuned for interior scale
	env.sdfgi_use_occlusion = true
	env.sdfgi_read_sky_light = true
	env.sdfgi_bounce_feedback = 0.7
	env.sdfgi_min_cell_size = 0.12
	env.sdfgi_energy = 1.3
	env.sdfgi_normal_bias = 1.1
	env.sdfgi_probe_bias = 1.1
	env.sdfgi_y_scale = Environment.SDFGI_Y_SCALE_75_PERCENT
	# Glow: subtle, only real highlights (lamps, sun on chrome)
	env.glow_enabled = true
	env.glow_normalized = true
	env.glow_intensity = 0.3
	env.glow_strength = 0.9
	env.glow_bloom = 0.02
	env.glow_hdr_threshold = 1.3
	env.glow_hdr_scale = 2.0
	env.glow_blend_mode = Environment.GLOW_BLEND_MODE_SOFTLIGHT
	for i in 7:
		env.set_glow_level(i, 1.0 if i in [2, 3, 4, 5] else 0.0)
	# Volumetric fog: very thin air so the sun draws shafts through the glass
	env.volumetric_fog_enabled = true
	env.volumetric_fog_density = 0.008
	env.volumetric_fog_albedo = Color(0.92, 0.94, 1.0)
	env.volumetric_fog_anisotropy = 0.65
	env.volumetric_fog_length = 48.0
	env.volumetric_fog_detail_spread = 2.0
	env.volumetric_fog_gi_inject = 0.6
	env.volumetric_fog_ambient_inject = 0.0
	env.volumetric_fog_sky_affect = 0.0
	env.volumetric_fog_temporal_reprojection_enabled = true
	env.volumetric_fog_temporal_reprojection_amount = 0.9
	# Distance haze for the city far below (aerial perspective, cool)
	env.fog_enabled = true
	env.fog_mode = Environment.FOG_MODE_EXPONENTIAL
	env.fog_light_color = Color(0.62, 0.7, 0.82)
	env.fog_light_energy = 1.0
	env.fog_sun_scatter = 0.25
	env.fog_density = 0.0002
	env.fog_aerial_perspective = 0.85
	env.fog_sky_affect = 0.0
	# Colour grading: slightly warm interior, gentle contrast
	env.adjustment_enabled = true
	env.adjustment_brightness = 1.0
	env.adjustment_contrast = 1.1
	env.adjustment_saturation = 0.96
	env.adjustment_color_correction = _grade_lut()
	world_env.environment = env
	# Physical-ish camera exposure with auto exposure (eye adaptation)
	cam_attr = CameraAttributesPractical.new()
	cam_attr.auto_exposure_enabled = true
	cam_attr.auto_exposure_scale = 0.5
	cam_attr.auto_exposure_speed = 0.9
	cam_attr.auto_exposure_min_sensitivity = 60.0
	cam_attr.auto_exposure_max_sensitivity = 420.0
	cam_attr.exposure_multiplier = 1.0
	cam_attr.dof_blur_far_enabled = false
	cam_attr.dof_blur_near_enabled = false
	if _is_screenshot():
		cam_attr.auto_exposure_speed = 6.0
	world_env.camera_attributes = cam_attr
	world.add_child(world_env)

## Warm-shadows / neutral-highlights grade (split toning), very gentle.
func _grade_lut() -> GradientTexture1D:
	var g := Gradient.new()
	g.set_color(0, Color(0.0, 0.0, 0.01))
	g.set_color(1, Color(1.0, 0.995, 0.985))
	g.add_point(0.25, Color(0.262, 0.245, 0.235))
	g.add_point(0.5, Color(0.512, 0.497, 0.48))
	g.add_point(0.75, Color(0.758, 0.748, 0.733))
	var t := GradientTexture1D.new()
	t.gradient = g
	t.width = 256
	return t

func _is_screenshot() -> bool:
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--screenshot="):
			return true
	return false

# ───────────────────────── sun / moon ─────────────────────────
func _build_sun() -> void:
	for c in world.get_children():
		if c is DirectionalLight3D and str(c.name).begins_with("Fallback"):
			c.queue_free()
	sun = DirectionalLight3D.new()
	sun.name = "Sun"
	sun.shadow_enabled = true
	sun.directional_shadow_mode = DirectionalLight3D.SHADOW_PARALLEL_4_SPLITS
	sun.directional_shadow_max_distance = 140.0
	sun.directional_shadow_split_1 = 0.06
	sun.directional_shadow_split_2 = 0.18
	sun.directional_shadow_split_3 = 0.45
	sun.directional_shadow_blend_splits = true
	sun.directional_shadow_fade_start = 0.85
	sun.shadow_bias = 0.03
	sun.shadow_normal_bias = 1.2
	sun.shadow_blur = 1.0
	# Real sun is 0.53 deg wide → PCSS-style contact-hardening soft shadows.
	sun.light_angular_distance = 0.53
	sun.light_volumetric_fog_energy = 2.2
	sun.light_specular = 1.0
	sun.sky_mode = DirectionalLight3D.SKY_MODE_LIGHT_ONLY  # HDRI already contains the sun disc
	sun.light_bake_mode = Light3D.BAKE_DYNAMIC
	world.add_child(sun)
	# Faint warm uplight at night: sodium/LED glow of the city below bouncing off the ceiling.
	city_glow = DirectionalLight3D.new()
	city_glow.name = "CityGlow"
	city_glow.shadow_enabled = false
	city_glow.light_color = Color(1.0, 0.68, 0.42)
	city_glow.light_energy = 0.0
	city_glow.light_specular = 0.0
	city_glow.sky_mode = DirectionalLight3D.SKY_MODE_LIGHT_ONLY
	city_glow.light_volumetric_fog_energy = 0.0
	world.add_child(city_glow)
	city_glow.look_at_from_position(Vector3.ZERO, Vector3(0.2, 1.0, 0.35), Vector3.FORWARD)

## Hour (0..24) in Amman right now, or the override.
func amman_hour() -> float:
	if _hour_override >= 0.0:
		return _hour_override
	var u := Time.get_datetime_dict_from_system(true)
	var h := float(u.hour) + float(u.minute) / 60.0 + float(u.second) / 3600.0 + AMMAN_UTC_OFFSET
	return fposmod(h, 24.0)

func _day_of_year() -> int:
	var d := Time.get_datetime_dict_from_system(true)
	var cum := [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334]
	var n: int = cum[int(d.month) - 1] + int(d.day)
	var y := int(d.year)
	if int(d.month) > 2 and (y % 4 == 0 and (y % 100 != 0 or y % 400 == 0)):
		n += 1
	return n

## Returns Vector2(elevation_deg, azimuth_deg from north, clockwise) for Amman at local hour.
func solar_position(local_hour: float) -> Vector2:
	var n := float(_day_of_year())
	var b := deg_to_rad(360.0 / 365.0 * (n - 81.0))
	var decl := deg_to_rad(23.44) * sin(b)
	var eot := 9.87 * sin(2.0 * b) - 7.53 * cos(b) - 1.5 * sin(b)  # minutes
	var utc := local_hour - AMMAN_UTC_OFFSET
	var solar_time := utc + LON / 15.0 + eot / 60.0
	var ha := deg_to_rad(15.0 * (solar_time - 12.0))
	var lat := deg_to_rad(LAT)
	var sin_el := sin(lat) * sin(decl) + cos(lat) * cos(decl) * cos(ha)
	var el := asin(clampf(sin_el, -1.0, 1.0))
	var az := atan2(sin(ha), cos(ha) * sin(lat) - tan(decl) * cos(lat)) + PI
	return Vector2(rad_to_deg(el), fposmod(rad_to_deg(az), 360.0))

## World direction TOWARD a body (contract: +Z north, Y up → east = -X).
func _dir_from(el_deg: float, az_deg: float) -> Vector3:
	var el := deg_to_rad(el_deg)
	var az := deg_to_rad(az_deg)
	return Vector3(-sin(az) * cos(el), sin(el), cos(az) * cos(el)).normalized()

func _kelvin(k: float) -> Color:
	# Tanner Helland approximation, normalised.
	var t := k / 100.0
	var r := 255.0 if t <= 66.0 else 329.698727446 * pow(t - 60.0, -0.1332047592)
	var g := 99.4708025861 * log(t) - 161.1195681661 if t <= 66.0 else 288.1221695283 * pow(t - 60.0, -0.0755148492)
	var bl := 255.0 if t >= 66.0 else (0.0 if t <= 19.0 else 138.5177312231 * log(t - 10.0) - 305.0447927307)
	return Color(clampf(r, 0, 255) / 255.0, clampf(g, 0, 255) / 255.0, clampf(bl, 0, 255) / 255.0)

func update_time_of_day(instant: bool = false) -> void:
	var hour := amman_hour()
	var sp := solar_position(hour)
	_elev = sp.x
	# 1 at night, 0 in day, smooth through civil twilight (-6..+4 deg).
	_night_f = 1.0 - smoothstep(-6.0, 4.0, _elev)
	var day_f := 1.0 - _night_f
	var dir: Vector3
	if _elev > -2.0:
		dir = _dir_from(maxf(_elev, 1.5), sp.y)
		var warm := smoothstep(0.0, 35.0, _elev)
		sun.light_color = _kelvin(lerpf(2600.0, 5800.0, warm))
		sun.light_energy = lerpf(0.0, 1.0, smoothstep(-2.0, 8.0, _elev)) * lerpf(1.3, 1.8, warm)
		sun.light_angular_distance = 0.53
		sun.light_volumetric_fog_energy = lerpf(3.5, 1.6, warm)
	else:
		# Moonlight: cool, dim, high in the opposite sky.
		dir = _dir_from(38.0, fposmod(sp.y + 180.0, 360.0))
		sun.light_color = Color(0.62, 0.72, 1.0)
		sun.light_energy = 0.07 * smoothstep(-2.0, -10.0, _elev)
		sun.light_angular_distance = 1.5
		sun.light_volumetric_fog_energy = 0.6
	sun.look_at_from_position(Vector3.ZERO, -dir, Vector3.UP if absf(dir.y) < 0.99 else Vector3.FORWARD)
	city_glow.light_energy = 0.06 * _night_f
	# Sky selection by sun elevation (swap only on change to avoid radiance hitches)
	var key := "day"
	if _elev < -11.0:
		key = "night"
	elif _elev < -3.0:
		key = "dusk"
	elif _elev < 6.0:
		key = "dawn" if hour < 12.0 else "sunset"
	elif _elev < 22.0:
		key = "low_sun"
	_set_sky(key)
	sky_mat.energy_multiplier = lerpf(0.08, 1.0, smoothstep(-11.0, 0.0, _elev)) if key == "dusk" else lerpf(0.6, 1.0, smoothstep(0.0, 20.0, _elev))
	# Rotate the panorama so the HDRI's bright side roughly follows the sun azimuth.
	env.sky_rotation = Vector3(0, deg_to_rad(-sp.y), 0)
	env.fog_light_color = Color(0.62, 0.7, 0.82).lerp(Color(0.12, 0.11, 0.13), _night_f)
	env.fog_light_energy = lerpf(1.0, 0.6, _night_f)
	env.volumetric_fog_albedo = Color(0.92, 0.94, 1.0).lerp(Color(0.6, 0.55, 0.5), _night_f)
	# Exposure range: allow the eye to open up at night so interior lights read naturally.
	# Godot's auto-exposure clamps the *measured luminance* to [min,max] sensitivity:
	# a high max lets the camera stop down for bright daylight (no blow-out); a low min
	# lets it open up at night so lamp-lit interiors read naturally (not crushed).
	cam_attr.auto_exposure_min_sensitivity = lerpf(EXPO_DAY.x, EXPO_NIGHT.x, _night_f)
	cam_attr.auto_exposure_max_sensitivity = lerpf(EXPO_DAY.y, EXPO_NIGHT.y, _night_f)
	cam_attr.auto_exposure_scale = lerpf(EXPO_DAY.z, EXPO_NIGHT.z, _night_f)
	# Night: warm low ambient (light bouncing off ceilings) instead of a near-black sky.
	env.ambient_light_source = Environment.AMBIENT_SOURCE_SKY if _night_f < 0.5 else Environment.AMBIENT_SOURCE_COLOR
	env.ambient_light_color = _kelvin(3200.0)
	env.ambient_light_energy = lerpf(1.0, NIGHT_AMBIENT, _night_f)
	env.volumetric_fog_density = lerpf(_fog_day * 0.5, _fog_day * 0.3, _night_f)
	_apply_night_lights()
	world.set_meta("is_night", _night_f > 0.5)
	world.set_meta("amman_hour", hour)
	for n in get_tree().get_nodes_in_group("city_windows"):
		if n is GeometryInstance3D and (n as GeometryInstance3D).material_override is StandardMaterial3D:
			((n as GeometryInstance3D).material_override as StandardMaterial3D).emission_energy_multiplier = 0.3 * _night_f
	for n in get_tree().get_nodes_in_group("night_only"):
		if n is Node3D:
			(n as Node3D).visible = _night_f > 0.5
	for n in get_tree().get_nodes_in_group("day_only"):
		if n is Node3D:
			(n as Node3D).visible = _night_f <= 0.5

func _set_sky(key: String) -> void:
	if key == _sky_key:
		return
	if key == "night":
		env.sky.sky_material = _night_sky()
		_sky_key = key
		return
	env.sky.sky_material = sky_mat
	var tex: Texture2D = _sky_cache.get(key)
	if tex == null:
		for slug in SKIES[key]:
			var p := "%s%s/%s_4k.hdr" % [PH, slug, slug]
			if ResourceLoader.exists(p):
				tex = load(p)
				break
		if tex == null:
			for p in ["res://assets/owner/sky-sunset.hdr", PH + "potsdamer_platz/potsdamer_platz_4k.hdr"]:
				if ResourceLoader.exists(p):
					tex = load(p)
					break
		if tex != null:
			_sky_cache[key] = tex
	if tex == null:
		if not (env.sky.sky_material is ProceduralSkyMaterial):
			env.sky.sky_material = ProceduralSkyMaterial.new()
		_sky_key = key
		return
	sky_mat.panorama = tex
	_sky_key = key

## Interior fixtures: always on, slightly brighter feel at night; lamps on more at night.
func _apply_night_lights() -> void:
	for l in get_tree().get_nodes_in_group("hq_lights"):
		if not (l is Light3D):
			continue
		var id := (l as Object).get_instance_id()
		if not _base_energy.has(id):
			_base_energy[id] = (l as Light3D).light_energy
		(l as Light3D).light_energy = float(_base_energy[id]) * lerpf(1.0, NIGHT_FIXTURE_BOOST, _night_f)
	for l in _lamp_lights:
		if is_instance_valid(l):
			l.light_energy = lerpf(0.5, 1.6, _night_f)

## Moonless city night: deep blue zenith, warm sodium/LED light-pollution band at the horizon.
func _night_sky() -> ProceduralSkyMaterial:
	var m := ProceduralSkyMaterial.new()
	m.sky_top_color = Color(0.008, 0.012, 0.03)
	m.sky_horizon_color = Color(0.22, 0.15, 0.1)
	m.sky_curve = 0.06
	m.sky_energy_multiplier = 0.75
	m.ground_bottom_color = Color(0.02, 0.015, 0.012)
	m.ground_horizon_color = Color(0.16, 0.11, 0.08)
	m.ground_curve = 0.04
	m.ground_energy_multiplier = 0.6
	m.sun_angle_max = 2.0
	m.sun_curve = 0.2
	return m

# ───────────────────────── lamps & probes ─────────────────────────
func _add_lamp_lights() -> void:
	var found: Array[Node3D] = []
	_find_lamps(world, found)
	for n in found:
		if _lamp_lights.size() >= 80:
			break
		var l := OmniLight3D.new()
		l.name = "LampLight"
		l.light_color = _kelvin(2900.0)
		l.light_energy = 0.45
		l.omni_range = 2.6
		l.omni_attenuation = 1.8
		l.light_size = 0.06
		l.light_specular = 0.4
		l.shadow_enabled = false
		l.distance_fade_enabled = true
		l.distance_fade_begin = 22.0
		l.distance_fade_length = 8.0
		l.position = Vector3(0, 1.5 if str(n.name).to_lower().contains("floor") else 0.38, 0)
		if str(n.name).to_lower().contains("floor"):
			l.omni_range = 4.0
		n.add_child(l)
		_lamp_lights.append(l)

func _find_lamps(n: Node, out: Array[Node3D]) -> void:
	for c in n.get_children():
		var nm := str(c.name).to_lower()
		if c is Node3D and nm.contains("lamp") and not nm.contains("light"):
			var has_light := false
			for cc in c.get_children():
				if cc is Light3D:
					has_light = true
			if not has_light:
				out.append(c)
			continue
		if c is Light3D or c is MeshInstance3D:
			continue
		_find_lamps(c, out)

func _rooms() -> Array:
	return world.get_meta("rooms", []) if world.has_meta("rooms") else []

## Building already gives each room one probe; add what it lacks (corridor, reception,
## missing rooms) plus split probes for wide rooms on cinematic.
func _add_extra_probes() -> void:
	var existing := get_tree().get_nodes_in_group("hq_probes")
	var rooms := _rooms()
	var h := 3.2
	var x0 := INF
	var x1 := -INF
	for r in rooms:
		if not (r is Dictionary):
			continue
		var rx0 := float(r.get("x0", 0.0)); var rx1 := float(r.get("x1", 0.0))
		var rz0 := float(r.get("z0", 0.0)); var rz1 := float(r.get("z1", 0.0))
		x0 = minf(x0, rx0); x1 = maxf(x1, rx1)
		var c := Vector3((rx0 + rx1) * 0.5, h * 0.5, (rz0 + rz1) * 0.5)
		var covered := false
		for p in existing:
			if p is ReflectionProbe and (p as ReflectionProbe).global_position.distance_to(c) < 1.5:
				covered = true
		if not covered:
			_make_probe(c, Vector3(rx1 - rx0, h, rz1 - rz0), false)
		var w := rx1 - rx0
		if w > 12.0:
			# two half-room probes (cinematic only) for sharper parallax on long glass walls
			_make_probe(Vector3(rx0 + w * 0.25, h * 0.5, c.z), Vector3(w * 0.5, h, rz1 - rz0), true)
			_make_probe(Vector3(rx0 + w * 0.75, h * 0.5, c.z), Vector3(w * 0.5, h, rz1 - rz0), true)
	if x0 == INF:
		return
	# corridor probes every ~16 m
	var x := x0
	while x < x1:
		var seg := minf(16.0, x1 - x)
		_make_probe(Vector3(x + seg * 0.5, h * 0.5, 0.0), Vector3(seg, h, 4.4), false)
		x += seg

func _make_probe(center: Vector3, size: Vector3, cinematic_only: bool) -> void:
	var p := ReflectionProbe.new()
	p.name = "LightingProbe"
	p.position = center
	p.size = size + Vector3(0.2, 0.2, 0.2)
	p.box_projection = true
	p.update_mode = ReflectionProbe.UPDATE_ONCE
	p.intensity = 1.0
	p.enable_shadows = cinematic_only
	p.set_meta("cinematic_only", cinematic_only)
	add_child(p)
	_extra_probes.append(p)

func _build_postfx() -> void:
	var path := "res://scripts/postfx.gd"
	if not ResourceLoader.exists(path):
		return
	var scr: Variant = load(path)
	if scr is Script and scr.can_instantiate():
		postfx = scr.new()
		postfx.name = "PostFX"
		add_child(postfx)
		if postfx.has_method("setup"):
			postfx.setup(world, self)

# ───────────────────────── quality ─────────────────────────
func apply_quality(qname: String) -> void:
	var s := _settings()
	var p: Dictionary = {}
	if s and "PRESETS" in s and s.PRESETS.has(qname):
		p = s.PRESETS[qname]
	else:
		qname = "ultra" if qname not in ["low", "high", "ultra", "cinematic"] else qname
	quality = qname
	var low := qname == "low"
	var cine := qname == "cinematic"
	env.sdfgi_enabled = bool(p.get("sdfgi", qname in ["ultra", "cinematic"]))
	env.sdfgi_cascades = int(p.get("sdfgi_cascades", 8 if cine else 6))
	env.sdfgi_min_cell_size = 0.08 if cine else 0.12
	env.ssr_enabled = bool(p.get("ssr", not low))
	env.ssr_max_steps = maxi(int(p.get("ssr_steps", 96)), 128)
	env.ssao_enabled = bool(p.get("ssao", true))
	env.ssil_enabled = bool(p.get("ssil", not low))
	env.volumetric_fog_enabled = bool(p.get("volumetric_fog", not low))
	_fog_day = 0.0 if low else float(p.get("fog_density", 0.008))
	env.volumetric_fog_density = lerpf(_fog_day * 0.5, _fog_day * 0.3, _night_f)
	env.glow_enabled = true
	# Without SDFGI, lift ambient so rooms aren't dark; with it let GI do the work.
	env.ambient_light_sky_contribution = 1.0 if not env.sdfgi_enabled else 0.75
	# Sun shadow quality
	sun.directional_shadow_mode = DirectionalLight3D.SHADOW_PARALLEL_2_SPLITS if low else DirectionalLight3D.SHADOW_PARALLEL_4_SPLITS
	sun.directional_shadow_max_distance = 60.0 if low else (220.0 if cine else 140.0)
	sun.shadow_blur = 1.5 if low else 1.0
	var rs := RenderingServer
	if qname in ["ultra", "cinematic"]:
		rs.environment_set_sdfgi_frames_to_converge(RenderingServer.ENV_SDFGI_CONVERGE_IN_30_FRAMES if cine else RenderingServer.ENV_SDFGI_CONVERGE_IN_15_FRAMES)
		rs.environment_set_sdfgi_frames_to_update_light(RenderingServer.ENV_SDFGI_UPDATE_LIGHT_IN_4_FRAMES if cine else RenderingServer.ENV_SDFGI_UPDATE_LIGHT_IN_8_FRAMES)
	rs.environment_set_ssil_quality(RenderingServer.ENV_SSIL_QUALITY_ULTRA if qname in ["ultra", "cinematic"] else RenderingServer.ENV_SSIL_QUALITY_MEDIUM, true, 0.5, 4, 50, 300)
	rs.environment_set_ssr_roughness_quality(RenderingServer.ENV_SSR_ROUGHNESS_QUALITY_HIGH if cine else (RenderingServer.ENV_SSR_ROUGHNESS_QUALITY_MEDIUM if not low else RenderingServer.ENV_SSR_ROUGHNESS_QUALITY_DISABLED))
	rs.environment_set_ssao_quality(RenderingServer.ENV_SSAO_QUALITY_ULTRA if qname in ["ultra", "cinematic"] else RenderingServer.ENV_SSAO_QUALITY_MEDIUM, true, 0.5, 2, 50, 300)
	rs.sub_surface_scattering_set_quality(RenderingServer.SUB_SURFACE_SCATTERING_QUALITY_MEDIUM)
	rs.environment_glow_set_use_bicubic_upscale(not low)
	# Interior fixtures: shadows per preset, distance fade for perf
	var light_shadows := bool(p.get("light_shadows", not low))
	for l in get_tree().get_nodes_in_group("hq_lights"):
		if l is Light3D:
			var ll := l as Light3D
			if ll is DirectionalLight3D:
				continue
			if not ll.has_meta("_orig_shadow"):
				ll.set_meta("_orig_shadow", ll.shadow_enabled)
			# keep the building's shadow budget; cinematic adds shadows to every ceiling fixture
			ll.shadow_enabled = light_shadows and (bool(ll.get_meta("_orig_shadow")) or (cine and ll is SpotLight3D))
			ll.distance_fade_enabled = not cine
			ll.distance_fade_begin = 40.0 if not low else 24.0
			ll.distance_fade_length = 10.0
			ll.distance_fade_shadow = 18.0 if not low else 10.0
	for l in _lamp_lights:
		if is_instance_valid(l):
			l.visible = not low
			l.shadow_enabled = qname in ["ultra", "cinematic"]
	# Probes
	var probes_on := bool(p.get("reflection_probes", not low))
	for pr in _extra_probes:
		if is_instance_valid(pr):
			pr.visible = probes_on and (cine or not bool(pr.get_meta("cinematic_only", false)))
	for pr in get_tree().get_nodes_in_group("hq_probes"):
		if pr is ReflectionProbe:
			(pr as ReflectionProbe).visible = probes_on
			(pr as ReflectionProbe).enable_shadows = cine
	if env.sky:
		env.sky.radiance_size = Sky.RADIANCE_SIZE_256 if low else (Sky.RADIANCE_SIZE_1024 if cine else Sky.RADIANCE_SIZE_512)
	if postfx and postfx.has_method("apply_quality"):
		postfx.apply_quality(qname)

# ───────────────────────── per frame ─────────────────────────
func tick(delta: float) -> void:
	_accum += delta
	if _accum >= 30.0:
		_accum = 0.0
		update_time_of_day()
	if postfx and postfx.has_method("tick"):
		postfx.tick(delta)

func is_night() -> bool:
	return _night_f > 0.5

func set_hour(h: float) -> void:
	_hour_override = h
	update_time_of_day(true)

func clear_hour_override() -> void:
	_hour_override = -1.0
	update_time_of_day(true)
