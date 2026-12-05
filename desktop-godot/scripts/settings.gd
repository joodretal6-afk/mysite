extends Node
## Autoload `Settings`: persisted user settings + quality presets (user://settings.cfg).

signal changed

const PATH := "user://settings.cfg"
const DEFAULT_SERVER := "https://ajban-bot.onrender.com"
const QUALITY_NAMES := ["low", "high", "ultra", "cinematic"]
const QUALITY_LABELS := {"low": "منخفضة", "high": "عالية", "ultra": "فائقة", "cinematic": "سينمائية"}

## Each preset drives Environment + Viewport + light shadow settings.
const PRESETS := {
	"low": {"sdfgi": false, "ssr": false, "ssao": true, "ssil": false, "volumetric_fog": false, "glow": true,
		"shadow_atlas": 2048, "dir_shadow": 2048, "shadow_filter": 1, "msaa": 0, "taa": false, "fxaa": true,
		"scale": 0.77, "fsr": true, "lod_threshold": 2.0, "light_shadows": false, "reflection_probes": false,
		"sdfgi_cascades": 2, "ssr_steps": 16, "fog_density": 0.0},
	"high": {"sdfgi": false, "ssr": true, "ssao": true, "ssil": true, "volumetric_fog": true, "glow": true,
		"shadow_atlas": 4096, "dir_shadow": 4096, "shadow_filter": 2, "msaa": 1, "taa": true, "fxaa": false,
		"scale": 1.0, "fsr": false, "lod_threshold": 1.0, "light_shadows": true, "reflection_probes": true,
		"sdfgi_cascades": 4, "ssr_steps": 48, "fog_density": 0.006},
	"ultra": {"sdfgi": true, "ssr": true, "ssao": true, "ssil": true, "volumetric_fog": true, "glow": true,
		"shadow_atlas": 8192, "dir_shadow": 8192, "shadow_filter": 4, "msaa": 2, "taa": true, "fxaa": false,
		"scale": 1.0, "fsr": false, "lod_threshold": 0.5, "light_shadows": true, "reflection_probes": true,
		"sdfgi_cascades": 6, "ssr_steps": 96, "fog_density": 0.008},
	"cinematic": {"sdfgi": true, "ssr": true, "ssao": true, "ssil": true, "volumetric_fog": true, "glow": true,
		"shadow_atlas": 16384, "dir_shadow": 16384, "shadow_filter": 5, "msaa": 3, "taa": true, "fxaa": false,
		"scale": 1.25, "fsr": false, "lod_threshold": 0.0, "light_shadows": true, "reflection_probes": true,
		"sdfgi_cascades": 8, "ssr_steps": 256, "fog_density": 0.01},
}

var quality: String = "ultra"
var mouse_sensitivity: float = 0.0022
var fov: float = 70.0
var server_url: String = DEFAULT_SERVER
var username: String = ""
var remember: bool = false
var master_volume: float = 0.8
var fullscreen: bool = true
var vsync: bool = true
var invert_y: bool = false

var _cfg := ConfigFile.new()

func _ready() -> void:
	load_settings()
	apply_window()

func load_settings() -> void:
	if not FileAccess.file_exists(PATH) or _cfg.load(PATH) != OK:
		_cfg = ConfigFile.new()
	quality = str(_cfg.get_value("graphics", "quality", quality))
	if not PRESETS.has(quality):
		quality = "ultra"
	fov = float(_cfg.get_value("graphics", "fov", fov))
	fullscreen = bool(_cfg.get_value("graphics", "fullscreen", fullscreen))
	vsync = bool(_cfg.get_value("graphics", "vsync", vsync))
	mouse_sensitivity = float(_cfg.get_value("input", "mouse_sensitivity", mouse_sensitivity))
	invert_y = bool(_cfg.get_value("input", "invert_y", invert_y))
	master_volume = float(_cfg.get_value("audio", "master_volume", master_volume))
	server_url = str(_cfg.get_value("account", "server_url", server_url))
	username = str(_cfg.get_value("account", "username", username))
	remember = bool(_cfg.get_value("account", "remember", remember))

func save_settings() -> void:
	# Re-load first so values written by Api (password/cookie) are preserved.
	var c := ConfigFile.new()
	if FileAccess.file_exists(PATH):
		c.load(PATH)
	c.set_value("graphics", "quality", quality)
	c.set_value("graphics", "fov", fov)
	c.set_value("graphics", "fullscreen", fullscreen)
	c.set_value("graphics", "vsync", vsync)
	c.set_value("input", "mouse_sensitivity", mouse_sensitivity)
	c.set_value("input", "invert_y", invert_y)
	c.set_value("audio", "master_volume", master_volume)
	c.set_value("account", "server_url", server_url)
	c.set_value("account", "username", username)
	c.set_value("account", "remember", remember)
	c.save(PATH)
	_cfg = c

func set_value(key: String, value: Variant) -> void:
	if key in self:
		set(key, value)
		save_settings()
		if key in ["fullscreen", "vsync"]:
			apply_window()
		changed.emit()

func set_quality(q: String) -> void:
	if PRESETS.has(q):
		quality = q
		save_settings()
		changed.emit()

func preset() -> Dictionary:
	return PRESETS.get(quality, PRESETS["ultra"])

func is_headless() -> bool:
	return DisplayServer.get_name() == "headless"

func apply_window() -> void:
	if is_headless() or OS.has_feature("editor") or "--screenshot" in " ".join(OS.get_cmdline_user_args()):
		return
	DisplayServer.window_set_mode(DisplayServer.WINDOW_MODE_FULLSCREEN if fullscreen else DisplayServer.WINDOW_MODE_MAXIMIZED)
	DisplayServer.window_set_vsync_mode(DisplayServer.VSYNC_ENABLED if vsync else DisplayServer.VSYNC_DISABLED)

## Apply the current preset to an Environment (call again on `changed`).
func apply_environment(env: Environment) -> void:
	if env == null:
		return
	var p := preset()
	env.sdfgi_enabled = p.sdfgi
	if p.sdfgi:
		env.sdfgi_cascades = p.sdfgi_cascades
		env.sdfgi_use_occlusion = true
	env.ssr_enabled = p.ssr
	env.ssr_max_steps = p.ssr_steps
	env.ssao_enabled = p.ssao
	env.ssil_enabled = p.ssil
	env.volumetric_fog_enabled = p.volumetric_fog
	if p.volumetric_fog and env.volumetric_fog_density <= 0.0:
		env.volumetric_fog_density = p.fog_density
	env.glow_enabled = p.glow

## Apply the current preset to a Viewport + global rendering settings.
func apply_viewport(vp: Viewport) -> void:
	if vp == null:
		return
	var p := preset()
	vp.msaa_3d = p.msaa
	vp.use_taa = p.taa
	vp.screen_space_aa = Viewport.SCREEN_SPACE_AA_FXAA if p.fxaa else Viewport.SCREEN_SPACE_AA_DISABLED
	vp.scaling_3d_scale = p.scale
	vp.scaling_3d_mode = Viewport.SCALING_3D_MODE_FSR2 if p.fsr else Viewport.SCALING_3D_MODE_BILINEAR
	vp.mesh_lod_threshold = p.lod_threshold
	vp.positional_shadow_atlas_size = p.shadow_atlas
	var rs := RenderingServer
	rs.directional_shadow_atlas_set_size(p.dir_shadow, true)
	rs.directional_soft_shadow_filter_set_quality(p.shadow_filter)
	rs.positional_soft_shadow_filter_set_quality(p.shadow_filter)
	if p.sdfgi:
		rs.environment_set_sdfgi_ray_count(RenderingServer.ENV_SDFGI_RAY_COUNT_64 if quality == "ultra" else RenderingServer.ENV_SDFGI_RAY_COUNT_128)
	rs.environment_set_ssao_quality(RenderingServer.ENV_SSAO_QUALITY_ULTRA if quality != "low" else RenderingServer.ENV_SSAO_QUALITY_MEDIUM, true, 0.5, 2, 50, 300)
	rs.environment_set_volumetric_fog_volume_size(160 if quality == "cinematic" else 96 if quality == "ultra" else 64, 96 if quality != "low" else 48)

## Apply to a light: shadows on/off per preset.
func apply_light(light: Light3D) -> void:
	if light == null:
		return
	if light is DirectionalLight3D:
		light.shadow_enabled = true
	else:
		light.shadow_enabled = preset().light_shadows
