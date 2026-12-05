class_name Materials
extends RefCounted
## PBR material factory for the HQ.
## Textures are looked up (in order) in:
##   res://assets/ph/<slug>/<slug>_<map>_2k.(jpg|png)   (Poly Haven CC0, tools/assets_building.txt)
##   res://assets/ph/<slug>_<map>_2k.(jpg|png)
##   res://assets/owner/t-<key>-<map>.jpg              (owner textures, copied from public/hq-assets)
##   <project>/../public/hq-assets/t-<key>-<map>.jpg   (dev fallback when running from source)
## All large surfaces use world-space triplanar mapping so the texture keeps a real-world scale
## (tile = metres covered by one texture repeat).

const OWNER_DIR := "res://assets/owner/"
const PH_DIR := "res://assets/ph/"

## name -> spec. ph: Poly Haven slug, owner: owner texture key, tile: metres per repeat,
## rough: roughness multiplier/fallback, color: fallback albedo, metal: metallic.
const SPECS := {
	"marble": {"ph": "marble_01", "owner": "marble01", "tile": 1.8, "rough": 0.35, "color": Color(0.92, 0.91, 0.89), "clearcoat": 0.3, "cc_rough": 0.05},
	"marble_dark": {"ph": "", "owner": "darkstone", "tile": 1.4, "rough": 0.5, "color": Color(0.12, 0.12, 0.13), "clearcoat": 0.5},
	"travertine": {"ph": "", "owner": "travertine009", "tile": 1.6, "rough": 0.35, "color": Color(0.85, 0.8, 0.72), "clearcoat": 0.3, "cc_rough": 0.05},
	"floor_tile": {"ph": "large_grey_tiles", "owner": "tiles012", "tile": 1.2, "rough": 0.7, "color": Color(0.7, 0.7, 0.68)},
	"wood_floor": {"ph": "wood_floor", "owner": "woodfloor051", "tile": 2.2, "rough": 0.45, "color": Color(0.55, 0.38, 0.24), "clearcoat": 0.35, "cc_rough": 0.2},
	"oak": {"ph": "oak_veneer_01", "owner": "naturalwalnut", "tile": 1.2, "rough": 0.7, "color": Color(0.65, 0.48, 0.32)},
	"walnut": {"ph": "walnut_veneer", "owner": "walnut066", "tile": 1.0, "rough": 0.65, "color": Color(0.36, 0.23, 0.15)},
	"walnut_dark": {"ph": "black_walnut_veneer_01", "owner": "blackwalnut01", "tile": 1.0, "rough": 0.6, "color": Color(0.22, 0.14, 0.09)},
	"walnut_slat": {"ph": "", "owner": "walnutslat", "tile": 1.2, "rough": 0.7, "color": Color(0.35, 0.22, 0.14)},
	"plaster": {"ph": "white_plaster_02", "owner": "ivoryplaster", "tile": 3.0, "rough": 0.92, "color": Color(0.9, 0.89, 0.86), "nor": 0.25, "no_ao": true, "no_diff": true},
	"wall_beige": {"ph": "", "owner": "beigewall001", "tile": 3.0, "rough": 0.92, "color": Color(0.82, 0.76, 0.66), "nor": 0.25, "no_ao": true, "no_diff": true},
	"carpet": {"ph": "", "owner": "carpet016", "tile": 1.6, "rough": 1.0, "color": Color(0.35, 0.35, 0.37)},
	"carpet_navy": {"ph": "", "owner": "navycarpet", "tile": 1.6, "rough": 1.0, "color": Color(0.16, 0.18, 0.26), "tint": Color(0.82, 0.84, 0.9), "nor": 0.35},
	"leather": {"ph": "brown_leather", "owner": "brownleather", "tile": 0.6, "rough": 0.6, "clearcoat": 0.15, "color": Color(0.3, 0.17, 0.1), "sheen": 0.0},
	"leather_black": {"ph": "", "owner": "leather031", "tile": 0.5, "rough": 0.72, "color": Color(0.07, 0.07, 0.07), "tint": Color(0.13, 0.13, 0.13)},
	"fabric": {"ph": "fabric_pattern_07", "owner": "scubasuede", "tile": 0.5, "rough": 1.0, "color": Color(0.45, 0.45, 0.47), "sheen": 0.4},
	"velvet": {"ph": "velour_velvet", "owner": "scubasuede", "tile": 0.5, "rough": 1.0, "color": Color(0.2, 0.25, 0.35), "sheen": 0.6},
	"ceiling": {"ph": "", "owner": "", "tile": 2.4, "rough": 0.95, "color": Color(0.93, 0.93, 0.92)},
	"concrete": {"ph": "concrete_floor_02", "owner": "", "tile": 3.0, "rough": 0.85, "color": Color(0.55, 0.55, 0.53)},
	"concrete_smooth": {"ph": "smooth_concrete_floor", "owner": "", "tile": 3.0, "rough": 0.6, "color": Color(0.6, 0.6, 0.6), "clearcoat": 0.3},
	"metal_brushed": {"ph": "", "owner": "", "tile": 0.8, "rough": 0.35, "color": Color(0.78, 0.78, 0.8), "metal": 1.0},
	"metal_dark": {"ph": "", "owner": "", "tile": 1.0, "rough": 0.45, "color": Color(0.15, 0.15, 0.16), "metal": 1.0},
	"plastic": {"ph": "", "owner": "plastic003", "tile": 0.6, "rough": 0.5, "color": Color(0.2, 0.2, 0.2)},
	"facade": {"ph": "", "owner": "facade018a", "tile": 12.0, "rough": 0.4, "color": Color(0.3, 0.35, 0.4), "metal": 0.3},
	"terracotta": {"ph": "", "owner": "glazedterracotta001", "tile": 0.6, "rough": 0.4, "color": Color(0.7, 0.4, 0.3)},
	"road": {"ph": "", "owner": "road007", "tile": 8.0, "rough": 0.9, "color": Color(0.2, 0.2, 0.2)},
	"granite": {"ph": "granite_tile", "owner": "darkstone", "tile": 1.2, "rough": 0.35, "color": Color(0.2, 0.2, 0.2), "clearcoat": 0.6},
	"terrazzo": {"ph": "terrazzo_tiles", "owner": "travertine009", "tile": 1.5, "rough": 0.45, "color": Color(0.8, 0.8, 0.78), "clearcoat": 0.4},
}

static var _cache: Dictionary = {}
static var _tex_cache: Dictionary = {}

static func _dev_dir() -> String:
	return ProjectSettings.globalize_path("res://").path_join("../public/hq-assets/").simplify_path() + "/"

static func load_texture(path: String) -> Texture2D:
	if _tex_cache.has(path):
		return _tex_cache[path]
	var t: Texture2D = null
	if path.begins_with("res://") and ResourceLoader.exists(path):
		t = load(path) as Texture2D
	if t == null and FileAccess.file_exists(path):
		var img := Image.load_from_file(path if not path.begins_with("res://") else ProjectSettings.globalize_path(path))
		if img != null and not img.is_empty():
			img.generate_mipmaps()
			t = ImageTexture.create_from_image(img)
	_tex_cache[path] = t
	return t

static func _first(paths: Array) -> Texture2D:
	for p in paths:
		var t := load_texture(p)
		if t != null:
			return t
	return null

## map: diff | nor | rough | ao | metal
static func find_map(ph: String, owner: String, map: String) -> Texture2D:
	var paths: Array = []
	if ph != "":
		var phmap: String = {"diff": "diff", "nor": "nor_gl", "rough": "rough", "ao": "ao", "metal": "metal"}[map]
		for ext in ["jpg", "png"]:
			paths.append("%s%s/%s_%s_2k.%s" % [PH_DIR, ph, ph, phmap, ext])
			paths.append("%s%s_%s_2k.%s" % [PH_DIR, ph, phmap, ext])
			paths.append("%s%s/textures/%s_%s_2k.%s" % [PH_DIR, ph, ph, phmap, ext])
	if owner != "":
		paths.append("%st-%s-%s.jpg" % [OWNER_DIR, owner, map])
		paths.append("%st-%s-%s.jpg" % [_dev_dir(), owner, map])
	return _first(paths)

## Main entry: textured PBR material by name (see SPECS). tint multiplies albedo.
static func get_mat(name: String, tint: Color = Color.WHITE, tile_mul: float = 1.0) -> StandardMaterial3D:
	var key := "%s|%s|%s" % [name, tint.to_html(), tile_mul]
	if _cache.has(key):
		return _cache[key]
	var spec: Dictionary = SPECS.get(name, SPECS["plaster"])
	var m := StandardMaterial3D.new()
	m.resource_name = name
	var ph: String = spec.get("ph", "")
	var ow: String = spec.get("owner", "")
	var diff := find_map(ph, ow, "diff")
	var nor := find_map(ph, ow, "nor")
	var rough := find_map(ph, ow, "rough")
	var ao := find_map(ph, ow, "ao")
	var metal_t := find_map(ph, ow, "metal")
	if spec.get("no_diff", false):
		diff = null
	if diff != null:
		m.albedo_texture = diff
		m.albedo_color = tint * (spec.get("tint", Color.WHITE) as Color)
	else:
		m.albedo_color = (spec.get("color", Color.GRAY) as Color) * tint
	if nor != null:
		m.normal_enabled = true
		m.normal_texture = nor
		m.normal_scale = float(spec.get("nor", 0.6))
	if rough != null:
		m.roughness_texture = rough
		m.roughness_texture_channel = BaseMaterial3D.TEXTURE_CHANNEL_RED
		m.roughness = clampf(float(spec.get("rough", 0.8)), 0.0, 1.0)
	else:
		m.roughness = float(spec.get("rough", 0.8))
	if ao != null and not spec.get("no_ao", false):
		m.ao_enabled = true
		m.ao_texture = ao
		m.ao_light_affect = 0.3
	var metal := float(spec.get("metal", 0.0))
	m.metallic = metal
	if metal_t != null and metal > 0.0:
		m.metallic_texture = metal_t
	m.metallic_specular = 0.5
	if metal > 0.5 and metal_t == null:
		m.anisotropy_enabled = true
		m.anisotropy = 0.6
	if spec.has("clearcoat"):
		m.clearcoat_enabled = true
		m.clearcoat = float(spec["clearcoat"])
		m.clearcoat_roughness = float(spec.get("cc_rough", 0.15))
	if spec.has("sheen") and float(spec["sheen"]) > 0.0:
		m.rim_enabled = true
		m.rim = float(spec["sheen"]) * 0.5
		m.rim_tint = 0.6
	var tile := float(spec.get("tile", 1.0)) * tile_mul
	m.uv1_triplanar = true
	m.uv1_world_triplanar = true
	m.uv1_triplanar_sharpness = 8.0
	m.uv1_scale = Vector3.ONE / tile
	m.texture_filter = BaseMaterial3D.TEXTURE_FILTER_LINEAR_WITH_MIPMAPS_ANISOTROPIC
	_cache[key] = m
	return m

## Same as get_mat but object-space triplanar (texture moves with the object; use for props that animate).
static func get_local(name: String, tint: Color = Color.WHITE, tile_mul: float = 1.0) -> StandardMaterial3D:
	var key := "local|%s|%s|%s" % [name, tint.to_html(), tile_mul]
	if _cache.has(key):
		return _cache[key]
	var m := get_mat(name, tint, tile_mul).duplicate() as StandardMaterial3D
	m.uv1_world_triplanar = false
	_cache[key] = m
	return m

static func color(c: Color, rough: float = 0.6, metal: float = 0.0) -> StandardMaterial3D:
	var key := "col|%s|%s|%s" % [c.to_html(), rough, metal]
	if _cache.has(key):
		return _cache[key]
	var m := StandardMaterial3D.new()
	m.albedo_color = c
	m.roughness = rough
	m.metallic = metal
	_cache[key] = m
	return m

static func glass(tint: Color = Color(0.85, 0.92, 0.95, 0.12), frosted: bool = false) -> StandardMaterial3D:
	var key := "glass|%s|%s" % [tint.to_html(), frosted]
	if _cache.has(key):
		return _cache[key]
	var m := StandardMaterial3D.new()
	m.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA_DEPTH_PRE_PASS if frosted else BaseMaterial3D.TRANSPARENCY_ALPHA
	m.albedo_color = Color(tint.r * 0.08, tint.g * 0.08, tint.b * 0.08, tint.a) if not frosted else Color(0.95, 0.96, 0.97, 0.75)
	m.roughness = 0.03 if not frosted else 0.45
	m.metallic = 0.0
	m.metallic_specular = 0.5
	m.cull_mode = BaseMaterial3D.CULL_DISABLED
	m.refraction_enabled = false
	if not frosted:
		m.roughness = 0.0
		m.next_pass = glass_reflection()
	_cache[key] = m
	return m

## Fresnel reflection layer for clear glass: weak head-on, strong at grazing angles.
static func glass_reflection() -> ShaderMaterial:
	if _cache.has("glass_refl"):
		return _cache["glass_refl"]
	var sh := Shader.new()
	sh.code = """shader_type spatial;
render_mode blend_mix, depth_draw_never, cull_disabled, specular_schlick_ggx;
void fragment() {
	float f = pow(1.0 - clamp(abs(dot(NORMAL, VIEW)), 0.0, 1.0), 5.0);
	ALBEDO = vec3(0.0);
	ROUGHNESS = 0.0;
	METALLIC = 0.0;
	SPECULAR = 0.5;
	ALPHA = mix(0.04, 0.6, f) * 0.6;
}
"""
	var m := ShaderMaterial.new()
	m.shader = sh
	m.render_priority = 1
	_cache["glass_refl"] = m
	return m

static func aluminium() -> StandardMaterial3D:
	var m := get_mat("metal_brushed", Color(1.0, 1.0, 1.02))
	return m

static func chrome() -> StandardMaterial3D:
	return color(Color(0.95, 0.95, 0.96), 0.08, 1.0)

static func gold() -> StandardMaterial3D:
	return color(Color(0.95, 0.75, 0.42), 0.25, 1.0)

static func emissive(c: Color, energy: float = 3.0) -> StandardMaterial3D:
	var key := "emi|%s|%s" % [c.to_html(), energy]
	if _cache.has(key):
		return _cache[key]
	var m := StandardMaterial3D.new()
	m.albedo_color = c
	m.emission_enabled = true
	m.emission = c
	m.emission_energy_multiplier = energy
	m.roughness = 0.4
	_cache[key] = m
	return m

## Monitor / TV screen with a subtle UI-like gradient picture.
static func screen(accent: Color = Color(0.2, 0.5, 0.9), energy: float = 1.2) -> StandardMaterial3D:
	var key := "scr|%s|%s" % [accent.to_html(), energy]
	if _cache.has(key):
		return _cache[key]
	var img := Image.create(256, 160, false, Image.FORMAT_RGB8)
	var rng := RandomNumberGenerator.new()
	rng.seed = hash(key)
	img.fill(Color(0.1, 0.1, 0.11) * 0.5)
	img.fill_rect(Rect2i(0, 0, 256, 14), Color(0.13, 0.14, 0.17))
	img.fill_rect(Rect2i(0, 14, 40, 146), Color(0.09, 0.1, 0.12))
	for i in 6:
		img.fill_rect(Rect2i(8, 24 + i * 18, 24, 6), Color(0.3, 0.32, 0.36))
	for i in 4:
		img.fill_rect(Rect2i(52 + i * 50, 22, 44, 30), Color(0.12, 0.13, 0.16))
		img.fill_rect(Rect2i(56 + i * 50, 28, 20, 6), accent.lerp(Color.WHITE, 0.3))
		img.fill_rect(Rect2i(56 + i * 50, 40, 32, 4), Color(0.5, 0.52, 0.56))
	for i in 18:
		var bh := rng.randi_range(10, 60)
		img.fill_rect(Rect2i(56 + i * 10, 150 - bh, 7, bh), accent * (0.7 + rng.randf() * 0.3))
	for i in 5:
		img.fill_rect(Rect2i(52, 60 + i * 0, 0, 0), accent)
	img.generate_mipmaps()
	var t := ImageTexture.create_from_image(img)
	var m := StandardMaterial3D.new()
	m.albedo_color = Color.BLACK
	m.emission_enabled = true
	m.emission_texture = t
	m.emission_energy_multiplier = maxf(energy, 1.8)
	m.roughness = 0.15
	m.metallic_specular = 0.5
	m.clearcoat_enabled = true
	m.clearcoat = 0.5
	m.clearcoat_roughness = 0.05
	_cache[key] = m
	return m

## Printed photo / painting using an owner sky texture as artwork.
static func artwork(variant: int = 0) -> StandardMaterial3D:
	var key := "art|%d" % variant
	if _cache.has(key):
		return _cache[key]
	var keys := ["skyday", "skyshanghai", "marble01", "travertine009"]
	var t := find_map("", keys[variant % keys.size()], "diff")
	var m := StandardMaterial3D.new()
	if t != null:
		m.albedo_texture = t
		m.uv1_scale = Vector3(1, 1, 1)
	else:
		m.albedo_color = Color(0.3, 0.4, 0.5)
	m.roughness = 0.35
	_cache[key] = m
	return m

static func felt() -> StandardMaterial3D:
	var m := color(Color(0.04, 0.3, 0.16), 0.95)
	m.rim_enabled = true
	m.rim = 0.3
	return m
