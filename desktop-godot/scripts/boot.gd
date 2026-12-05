extends Control
## Login screen: dark glass card (RTL Arabic) over a blurred skyline render.

const WORLD := "res://scenes/world.tscn"
const BG_CANDIDATES := ["res://assets/owner/t-skyshanghai-diff.jpg", "res://assets/owner/t-skyday-diff.jpg"]
const F_REG := "res://fonts/IBMPlexSansArabic-Regular.ttf"
const F_MED := "res://fonts/IBMPlexSansArabic-Medium.ttf"
const F_BOLD := "res://fonts/IBMPlexSansArabic-Bold.ttf"
const GOLD := Color("e9c46a")

var _server: LineEdit
var _user: LineEdit
var _pass: LineEdit
var _remember: CheckBox
var _btn: Button
var _offline_btn: Button
var _err: Label
var _spinner: Label
var _card: PanelContainer
var _busy := false
var _t := 0.0
var _bg: TextureRect

func _ready() -> void:
	var args := OS.get_cmdline_user_args()
	var direct := "--screenshot" in " ".join(args) or "--offline" in args
	if "--offline" in args:
		var api := get_node_or_null("/root/Api")
		if api:
			api.offline = true
	if direct and not "--shot-boot" in args:
		# Skip the login UI when rendering screenshots / offline demo.
		call_deferred("_go_world")
		return
	_build_ui()
	_prefill()
	if "--shot-boot" in args:
		_shot_boot()

func _font(path: String) -> Font:
	return load(path) if ResourceLoader.exists(path) else ThemeDB.fallback_font

func _build_ui() -> void:
	layout_direction = Control.LAYOUT_DIRECTION_RTL
	var th := Theme.new()
	th.default_font = _font(F_REG)
	th.default_font_size = 18
	theme = th

	# Background: blurred skyline + dusk grade
	_bg = TextureRect.new()
	_bg.set_anchors_preset(Control.PRESET_FULL_RECT)
	_bg.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	_bg.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_COVERED
	for p in BG_CANDIDATES:
		if ResourceLoader.exists(p):
			var tex: Texture2D = load(p)
			var img := tex.get_image()
			if img:
				if img.is_compressed():
					img.decompress()
				img.resize(240, int(240.0 * img.get_height() / maxf(1.0, img.get_width())), Image.INTERPOLATE_CUBIC)
				_bg.texture = ImageTexture.create_from_image(img)
			else:
				_bg.texture = tex
			break
	var bm := ShaderMaterial.new()
	bm.shader = Shader.new()
	bm.shader.code = """
shader_type canvas_item;
uniform float blur = 3.2;
uniform float t = 0.0;
void fragment() {
	vec2 uv = UV + vec2(sin(t * 0.05) * 0.01, 0.0);
	vec4 c = vec4(0.0); float w = 0.0;
	for (int x = -3; x <= 3; x++) for (int y = -3; y <= 3; y++) {
		float k = exp(-float(x*x + y*y) / 8.0);
		c += texture(TEXTURE, uv + vec2(float(x), float(y)) * 0.0035 * blur / 3.2) * k; w += k;
	}
	c /= w;
	float lum = dot(c.rgb, vec3(0.299, 0.587, 0.114));
	vec3 graded = mix(vec3(lum), c.rgb, 0.75) * vec3(0.78, 0.84, 1.0);
	float vig = smoothstep(1.15, 0.25, length(UV - vec2(0.5, 0.45)) * 1.4);
	vec3 col = graded * mix(0.18, 0.62, vig);
	col += vec3(0.95, 0.65, 0.3) * 0.08 * smoothstep(0.55, 1.0, UV.y);
	COLOR = vec4(col, 1.0);
}
"""
	_bg.material = bm
	add_child(_bg)
	if _bg.texture == null:
		var fallback := ColorRect.new()
		fallback.color = Color("0d1117")
		fallback.set_anchors_preset(Control.PRESET_FULL_RECT)
		add_child(fallback)

	# Card (frosted dark glass using screen texture)
	var center := CenterContainer.new()
	center.set_anchors_preset(Control.PRESET_FULL_RECT)
	add_child(center)
	_card = PanelContainer.new()
	_card.custom_minimum_size = Vector2(460, 0)
	var sb := StyleBoxFlat.new()
	sb.bg_color = Color(0.06, 0.08, 0.11, 0.62)
	sb.set_corner_radius_all(22)
	sb.border_color = Color(1, 1, 1, 0.10)
	sb.set_border_width_all(1)
	sb.shadow_color = Color(0, 0, 0, 0.45)
	sb.shadow_size = 40
	sb.content_margin_left = 40; sb.content_margin_right = 40
	sb.content_margin_top = 36; sb.content_margin_bottom = 32
	_card.add_theme_stylebox_override("panel", sb)
	var glass := ShaderMaterial.new()
	glass.shader = Shader.new()
	glass.shader.code = """
shader_type canvas_item;
uniform sampler2D screen_tex : hint_screen_texture, filter_linear_mipmap;
void fragment() {
	vec4 base = COLOR;
	if (base.a < 0.5) { COLOR = base; } else {
	vec3 b = textureLod(screen_tex, SCREEN_UV, 3.5).rgb;
	COLOR = vec4(mix(b * 0.55, base.rgb, base.a * 0.85), 1.0);
	}
}
"""
	_card.material = glass
	center.add_child(_card)

	var v := VBoxContainer.new()
	v.add_theme_constant_override("separation", 14)
	_card.add_child(v)

	var logo := Label.new()
	logo.text = "◆"
	logo.add_theme_color_override("font_color", GOLD)
	logo.add_theme_font_size_override("font_size", 34)
	logo.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	v.add_child(logo)
	var title := Label.new()
	title.text = "مقر الشركة"
	title.add_theme_font_override("font", _font(F_BOLD))
	title.add_theme_font_size_override("font_size", 36)
	title.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	v.add_child(title)
	var sub := Label.new()
	sub.text = "أجبان غزة — المقر الرئيسي، الطابق الأعلى"
	sub.add_theme_color_override("font_color", Color(1, 1, 1, 0.55))
	sub.add_theme_font_size_override("font_size", 16)
	sub.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	v.add_child(sub)
	v.add_child(_spacer(8))

	_server = _field(v, "عنوان السيرفر", "https://…", false)
	_user = _field(v, "اسم المستخدم", "admin", false)
	_pass = _field(v, "كلمة المرور", "••••••••", true)
	_pass.text_submitted.connect(func(_t2): _on_login())
	_user.text_submitted.connect(func(_t2): _pass.grab_focus())

	_remember = CheckBox.new()
	_remember.text = "تذكّرني على هذا الجهاز"
	_remember.add_theme_color_override("font_color", Color(1, 1, 1, 0.75))
	v.add_child(_remember)

	_err = Label.new()
	_err.add_theme_color_override("font_color", Color("ff7b72"))
	_err.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_err.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_err.visible = false
	v.add_child(_err)

	_btn = Button.new()
	_btn.text = "دخول"
	_btn.custom_minimum_size = Vector2(0, 52)
	_btn.add_theme_font_override("font", _font(F_BOLD))
	_btn.add_theme_font_size_override("font_size", 20)
	_style_button(_btn, GOLD, Color("1a1306"))
	_btn.pressed.connect(_on_login)
	v.add_child(_btn)

	_offline_btn = Button.new()
	_offline_btn.text = "تجربة بدون اتصال"
	_offline_btn.flat = true
	_offline_btn.add_theme_color_override("font_color", Color(1, 1, 1, 0.55))
	_offline_btn.add_theme_color_override("font_hover_color", Color(1, 1, 1, 0.9))
	_offline_btn.pressed.connect(_on_offline)
	v.add_child(_offline_btn)

	_spinner = Label.new()
	_spinner.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_spinner.add_theme_color_override("font_color", Color(1, 1, 1, 0.6))
	_spinner.visible = false
	v.add_child(_spinner)

	var foot := Label.new()
	foot.text = "v1.0  •  Godot 4.3"
	foot.add_theme_color_override("font_color", Color(1, 1, 1, 0.25))
	foot.add_theme_font_size_override("font_size", 13)
	foot.set_anchors_preset(Control.PRESET_BOTTOM_LEFT)
	foot.position = Vector2(24, -40)
	foot.layout_direction = Control.LAYOUT_DIRECTION_LTR
	add_child(foot)

	_card.modulate.a = 0.0
	create_tween().tween_property(_card, "modulate:a", 1.0, 0.6).set_trans(Tween.TRANS_CUBIC)

func _spacer(h: float) -> Control:
	var c := Control.new()
	c.custom_minimum_size = Vector2(0, h)
	return c

func _field(parent: Node, label: String, ph: String, secret: bool) -> LineEdit:
	var l := Label.new()
	l.text = label
	l.add_theme_font_override("font", _font(F_MED))
	l.add_theme_font_size_override("font_size", 15)
	l.add_theme_color_override("font_color", Color(1, 1, 1, 0.7))
	parent.add_child(l)
	var e := LineEdit.new()
	e.placeholder_text = ph
	e.secret = secret
	e.custom_minimum_size = Vector2(0, 48)
	var n := StyleBoxFlat.new()
	n.bg_color = Color(1, 1, 1, 0.06)
	n.set_corner_radius_all(12)
	n.border_color = Color(1, 1, 1, 0.12)
	n.set_border_width_all(1)
	n.content_margin_left = 14; n.content_margin_right = 14
	var f := n.duplicate() as StyleBoxFlat
	f.border_color = GOLD
	f.bg_color = Color(1, 1, 1, 0.09)
	e.add_theme_stylebox_override("normal", n)
	e.add_theme_stylebox_override("focus", f)
	e.add_theme_color_override("font_placeholder_color", Color(1, 1, 1, 0.25))
	if label == "عنوان السيرفر":
		e.layout_direction = Control.LAYOUT_DIRECTION_LTR
	parent.add_child(e)
	return e

func _style_button(b: Button, bg: Color, fg: Color) -> void:
	for st in ["normal", "hover", "pressed", "disabled", "focus"]:
		var s := StyleBoxFlat.new()
		s.set_corner_radius_all(14)
		s.bg_color = bg.lightened(0.12) if st == "hover" else bg.darkened(0.15) if st == "pressed" else bg.darkened(0.4) if st == "disabled" else bg
		if st == "focus":
			s.draw_center = false
			s.border_color = Color(1, 1, 1, 0.6)
			s.set_border_width_all(2)
		b.add_theme_stylebox_override(st, s)
	b.add_theme_color_override("font_color", fg)
	b.add_theme_color_override("font_hover_color", fg)
	b.add_theme_color_override("font_pressed_color", fg)

func _prefill() -> void:
	var s := get_node_or_null("/root/Settings")
	var api := get_node_or_null("/root/Api")
	_server.text = s.server_url if s else "https://ajban-bot.onrender.com"
	_user.text = s.username if s else ""
	_remember.button_pressed = s.remember if s else false
	if api and _remember.button_pressed:
		_pass.text = api.saved_password()
	if api and str(api.last_error).begins_with("انتهت"):
		_err.text = str(api.last_error)
		_err.visible = true
	if _user.text == "":
		_user.grab_focus()
	elif _pass.text == "":
		_pass.grab_focus()
	else:
		_btn.grab_focus()

func _process(delta: float) -> void:
	_t += delta
	if _bg and _bg.material:
		(_bg.material as ShaderMaterial).set_shader_parameter("t", _t)
	if _busy and _spinner:
		_spinner.text = "جاري الدخول" + ".".repeat(int(_t * 3.0) % 4)

func _show_error(msg: String) -> void:
	_err.text = msg
	_err.visible = true
	var tw := create_tween()
	var x := _card.position.x
	for i in 4:
		tw.tween_property(_card, "position:x", x + (8.0 if i % 2 == 0 else -8.0), 0.04)
	tw.tween_property(_card, "position:x", x, 0.04)

func _set_busy(b: bool) -> void:
	_busy = b
	_btn.disabled = b
	_offline_btn.disabled = b
	_spinner.visible = b

func _on_login() -> void:
	if _busy:
		return
	_err.visible = false
	if _user.text.strip_edges() == "" or _pass.text == "":
		_show_error("اكتب اسم المستخدم وكلمة المرور")
		return
	var api := get_node_or_null("/root/Api")
	if api == null:
		_show_error("خطأ داخلي: وحدة الاتصال غير موجودة")
		return
	_set_busy(true)
	var ok: bool = await api.login(_server.text, _user.text.strip_edges(), _pass.text, _remember.button_pressed)
	_set_busy(false)
	if ok:
		_fade_to_world()
	else:
		_show_error(str(api.last_error) if str(api.last_error) != "" else "فشل تسجيل الدخول")

func _on_offline() -> void:
	var api := get_node_or_null("/root/Api")
	if api:
		api.go_offline()
	_fade_to_world()

func _fade_to_world() -> void:
	var cover := ColorRect.new()
	cover.color = Color(0, 0, 0, 0)
	cover.set_anchors_preset(Control.PRESET_FULL_RECT)
	add_child(cover)
	var tw := create_tween()
	tw.tween_property(cover, "color:a", 1.0, 0.45)
	tw.tween_callback(_go_world)

func _go_world() -> void:
	get_tree().change_scene_to_file(WORLD)

func _shot_boot() -> void:
	var path := ""
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--screenshot="):
			path = a.substr(13)
	for i in 30:
		await get_tree().process_frame
	if path != "":
		get_viewport().get_texture().get_image().save_png(path)
	get_tree().quit()
