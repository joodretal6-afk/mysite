extends RefCounted
class_name UiKit
## Shared dark-glass theme + widget helpers for the HQ HUD (RTL, IBM Plex Sans Arabic).

const ACCENT := Color(0.33, 0.78, 0.70)
const ACCENT_2 := Color(0.96, 0.75, 0.36)
const TEXT := Color(0.93, 0.95, 0.97)
const MUTED := Color(0.66, 0.71, 0.77)
const GLASS := Color(0.055, 0.07, 0.095, 0.74)
const GLASS_STRONG := Color(0.045, 0.055, 0.075, 0.90)
const BORDER := Color(1, 1, 1, 0.09)
const DANGER := Color(0.93, 0.36, 0.36)
const OK := Color(0.38, 0.84, 0.52)

const BLUR_SHADER := """
shader_type canvas_item;
uniform sampler2D screen_tex : hint_screen_texture, filter_linear_mipmap;
uniform float lod = 3.0;
uniform vec2 rect_size = vec2(100.0, 100.0);
uniform float radius = 16.0;
void fragment() {
	vec2 p = UV * rect_size;
	vec2 q = abs(p - rect_size * 0.5) - (rect_size * 0.5 - vec2(radius));
	float d = length(max(q, 0.0)) - radius;
	float a = 1.0 - smoothstep(-1.0, 0.5, d);
	vec3 c = textureLod(screen_tex, SCREEN_UV, lod).rgb;
	c = mix(c, vec3(dot(c, vec3(0.299, 0.587, 0.114))), 0.25) * 0.82;
	COLOR = vec4(c, a);
}
"""

static var _theme: Theme
static var _fonts: Dictionary = {}
static var _blur_shader: Shader

static func font(weight: String = "Regular") -> Font:
	if _fonts.has(weight):
		return _fonts[weight]
	var p := "res://fonts/IBMPlexSansArabic-%s.ttf" % weight
	var f: Font = null
	if ResourceLoader.exists(p):
		f = load(p)
	if f == null:
		f = ThemeDB.fallback_font
	else:
		var emoji := SystemFont.new()
		emoji.font_names = PackedStringArray(["Segoe UI Emoji", "Noto Color Emoji", "Apple Color Emoji", "Twemoji"])
		var fb: Array[Font] = [emoji]
		f.fallbacks = fb
	_fonts[weight] = f
	return f

static func box(bg: Color, radius: int = 14, border: Color = BORDER, pad: int = 12) -> StyleBoxFlat:
	var sb := StyleBoxFlat.new()
	sb.bg_color = bg
	sb.set_corner_radius_all(radius)
	sb.border_color = border
	sb.set_border_width_all(1 if border.a > 0.0 else 0)
	sb.content_margin_left = pad
	sb.content_margin_right = pad
	sb.content_margin_top = pad * 0.75
	sb.content_margin_bottom = pad * 0.75
	sb.anti_aliasing = true
	sb.shadow_color = Color(0, 0, 0, 0.28)
	sb.shadow_size = 10 if bg.a > 0.5 else 0
	return sb

static func theme() -> Theme:
	if _theme:
		return _theme
	var t := Theme.new()
	t.default_font = font("Regular")
	t.default_font_size = 17
	t.set_color("font_color", "Label", TEXT)
	t.set_stylebox("panel", "PanelContainer", box(GLASS, 16))
	t.set_stylebox("panel", "Panel", box(GLASS, 16))
	# Buttons
	var nb := box(Color(1, 1, 1, 0.06), 10, Color(1, 1, 1, 0.08), 10)
	var hb := box(Color(1, 1, 1, 0.13), 10, Color(ACCENT, 0.45), 10)
	var pb := box(Color(ACCENT, 0.28), 10, Color(ACCENT, 0.7), 10)
	var db := box(Color(1, 1, 1, 0.03), 10, Color(1, 1, 1, 0.04), 10)
	for cls in ["Button", "OptionButton", "CheckButton", "MenuButton"]:
		t.set_stylebox("normal", cls, nb)
		t.set_stylebox("hover", cls, hb)
		t.set_stylebox("pressed", cls, pb)
		t.set_stylebox("disabled", cls, db)
		t.set_stylebox("focus", cls, StyleBoxEmpty.new())
		t.set_color("font_color", cls, TEXT)
		t.set_color("font_hover_color", cls, Color.WHITE)
		t.set_color("font_pressed_color", cls, Color.WHITE)
		t.set_color("font_disabled_color", cls, MUTED)
	# Inputs
	var le := box(Color(0, 0, 0, 0.35), 10, Color(1, 1, 1, 0.12), 10)
	var lef := box(Color(0, 0, 0, 0.45), 10, Color(ACCENT, 0.7), 10)
	for cls in ["LineEdit", "TextEdit"]:
		t.set_stylebox("normal", cls, le)
		t.set_stylebox("focus", cls, lef)
		t.set_color("font_color", cls, TEXT)
		t.set_color("font_placeholder_color", cls, Color(MUTED, 0.7))
		t.set_color("caret_color", cls, ACCENT)
	# Sliders
	var track := box(Color(1, 1, 1, 0.12), 4, Color(0, 0, 0, 0), 0)
	track.content_margin_top = 3
	track.content_margin_bottom = 3
	var fill := box(Color(ACCENT, 0.8), 4, Color(0, 0, 0, 0), 0)
	fill.content_margin_top = 3
	fill.content_margin_bottom = 3
	t.set_stylebox("slider", "HSlider", track)
	t.set_stylebox("grabber_area", "HSlider", fill)
	t.set_stylebox("grabber_area_highlight", "HSlider", fill)
	# Scrollbars
	var sbg := box(Color(1, 1, 1, 0.03), 4, Color(0, 0, 0, 0), 0)
	var sgr := box(Color(1, 1, 1, 0.22), 4, Color(0, 0, 0, 0), 0)
	t.set_stylebox("scroll", "VScrollBar", sbg)
	t.set_stylebox("grabber", "VScrollBar", sgr)
	t.set_stylebox("grabber_highlight", "VScrollBar", box(Color(1, 1, 1, 0.35), 4, Color(0, 0, 0, 0), 0))
	t.set_stylebox("grabber_pressed", "VScrollBar", box(Color(ACCENT, 0.6), 4, Color(0, 0, 0, 0), 0))
	# Popup menus (OptionButton)
	t.set_stylebox("panel", "PopupMenu", box(GLASS_STRONG, 10))
	t.set_color("font_color", "PopupMenu", TEXT)
	t.set_stylebox("hover", "PopupMenu", box(Color(ACCENT, 0.25), 6, Color(0, 0, 0, 0), 4))
	t.set_stylebox("panel", "TooltipPanel", box(GLASS_STRONG, 8))
	_theme = t
	return t

static func blur_shader() -> Shader:
	if _blur_shader == null:
		_blur_shader = Shader.new()
		_blur_shader.code = BLUR_SHADER
	return _blur_shader

## Glass panel with a real backdrop blur (screen texture) behind a translucent fill.
static func glass(bg: Color = GLASS, radius: int = 16, pad: int = 14) -> PanelContainer:
	var pc := PanelContainer.new()
	pc.add_theme_stylebox_override("panel", box(bg, radius, BORDER, pad))
	if DisplayServer.get_name() != "headless":
		var blur := ColorRect.new()
		blur.name = "Blur"
		blur.mouse_filter = Control.MOUSE_FILTER_IGNORE
		blur.show_behind_parent = true
		var m := ShaderMaterial.new()
		m.shader = blur_shader()
		m.set_shader_parameter("radius", float(radius))
		blur.material = m
		pc.add_child(blur)
		# Blur rect must cover the panel including its content margins.
		blur.set_anchors_preset(Control.PRESET_FULL_RECT)
		pc.resized.connect(func() -> void:
			blur.position = Vector2(-pad, -pad * 0.75)
			blur.size = pc.size
			m.set_shader_parameter("rect_size", pc.size))
		pc.sort_children.connect(func() -> void:
			blur.position = Vector2.ZERO
			blur.size = pc.size
			m.set_shader_parameter("rect_size", pc.size))
	return pc

static func label(text: String, size: int = 17, color: Color = TEXT, weight: String = "Regular", wrap: bool = false) -> Label:
	var l := Label.new()
	l.text = text
	l.add_theme_font_size_override("font_size", size)
	l.add_theme_color_override("font_color", color)
	l.text_direction = Control.TEXT_DIRECTION_RTL
	if weight != "Regular":
		l.add_theme_font_override("font", font(weight))
	if wrap:
		l.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		l.custom_minimum_size.x = 40
	return l

static func button(text: String, cb: Callable, size: int = 16, tooltip: String = "") -> Button:
	var b := Button.new()
	b.text = text
	b.add_theme_font_size_override("font_size", size)
	b.focus_mode = Control.FOCUS_NONE
	b.mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
	if tooltip != "":
		b.tooltip_text = tooltip
	if cb.is_valid():
		b.pressed.connect(cb)
	return b

static func accent_button(text: String, cb: Callable, color: Color = ACCENT) -> Button:
	var b := button(text, cb)
	b.add_theme_stylebox_override("normal", box(Color(color, 0.30), 10, Color(color, 0.65), 10))
	b.add_theme_stylebox_override("hover", box(Color(color, 0.45), 10, Color(color, 0.9), 10))
	b.add_theme_stylebox_override("pressed", box(Color(color, 0.6), 10, Color(color, 1.0), 10))
	return b

static func hsep() -> HSeparator:
	var s := HSeparator.new()
	var sb := StyleBoxLine.new()
	sb.color = Color(1, 1, 1, 0.08)
	sb.thickness = 1
	s.add_theme_stylebox_override("separator", sb)
	return s

static func fmt_num(v: Variant) -> String:
	var f := float(v)
	if absf(f - roundf(f)) < 0.005:
		var i := int(roundf(f))
		var s := str(absi(i))
		var out := ""
		while s.length() > 3:
			out = "," + s.substr(s.length() - 3) + out
			s = s.substr(0, s.length() - 3)
		return ("-" if i < 0 else "") + s + out
	return "%.2f" % f

static func time_ago(ms: Variant) -> String:
	var t := float(ms)
	if t <= 0.0:
		return ""
	var d := Time.get_unix_time_from_system() - t / 1000.0
	if d < 60: return "هلأ"
	if d < 3600: return "قبل %d د" % int(d / 60)
	if d < 86400: return "قبل %d س" % int(d / 3600)
	return "قبل %d يوم" % int(d / 86400)
