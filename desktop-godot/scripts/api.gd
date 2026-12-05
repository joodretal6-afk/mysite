extends Node
## Autoload `Api`: HTTP JSON client with session cookie. Offline mode answers from OfflineData.

signal logged_in
signal request_failed(path: String, message: String)

const CFG_PATH := "user://settings.cfg"
const OfflineDataScript := preload("res://scripts/offline_data.gd")

var base_url: String = "https://ajban-bot.onrender.com"
var username: String = ""
var cookie: String = ""
var offline: bool = false
var last_error: String = ""
var timeout_sec: float = 20.0

func _ready() -> void:
	if "--offline" in OS.get_cmdline_user_args():
		offline = true
	var c := ConfigFile.new()
	if FileAccess.file_exists(CFG_PATH) and c.load(CFG_PATH) == OK:
		base_url = str(c.get_value("account", "server_url", base_url))
		username = str(c.get_value("account", "username", ""))

func is_logged_in() -> bool:
	return offline or cookie != ""

func saved_password() -> String:
	var c := ConfigFile.new()
	if FileAccess.file_exists(CFG_PATH) and c.load(CFG_PATH) == OK and bool(c.get_value("account", "remember", false)):
		return Marshalls.base64_to_utf8(str(c.get_value("account", "secret", "")))
	return ""

func _persist(user: String, password: String, remember: bool) -> void:
	var c := ConfigFile.new()
	if FileAccess.file_exists(CFG_PATH):
		c.load(CFG_PATH)
	c.set_value("account", "server_url", base_url)
	c.set_value("account", "username", user)
	c.set_value("account", "remember", remember)
	if remember:
		c.set_value("account", "secret", Marshalls.utf8_to_base64(password))
	elif c.has_section_key("account", "secret"):
		c.erase_section_key("account", "secret")
	c.save(CFG_PATH)
	var s := get_node_or_null("/root/Settings")
	if s:
		s.server_url = base_url
		s.username = user
		s.remember = remember

func _norm_base(u: String) -> String:
	u = u.strip_edges()
	if u == "":
		u = "https://ajban-bot.onrender.com"
	if not (u.begins_with("http://") or u.begins_with("https://")):
		u = "https://" + u
	while u.ends_with("/"):
		u = u.substr(0, u.length() - 1)
	return u

## POST {base}/admin/login. Returns true on success. `remember` keeps the password.
func login(base: String, user: String, password: String, remember: bool = false) -> bool:
	offline = false
	base_url = _norm_base(base)
	username = user
	cookie = ""
	var r := await _request("/admin/login", HTTPClient.METHOD_POST, {"username": user, "password": password}, true)
	var code: int = r.get("code", 0)
	if code == 0:
		last_error = "تعذّر الوصول للسيرفر — تأكد من الاتصال بالإنترنت أو من عنوان السيرفر"
		return false
	if code == 401 or code == 403:
		last_error = "اسم المستخدم أو كلمة المرور غير صحيحة"
		return false
	var body: Variant = r.get("json")
	if body is Dictionary and body.has("ok") and not body.ok:
		last_error = str(body.get("error", "اسم المستخدم أو كلمة المرور غير صحيحة"))
		return false
	if code >= 400:
		last_error = "خطأ من السيرفر (%d)" % code
		return false
	if cookie == "":
		last_error = "السيرفر ما رجّع جلسة دخول — جرّب مرة ثانية"
		return false
	_persist(user, password, remember)
	last_error = ""
	logged_in.emit()
	return true

func go_offline() -> void:
	offline = true
	logged_in.emit()

func url(path: String) -> String:
	return base_url + (path if path.begins_with("/") else "/" + path)

## Opens a site page (department page) in the OS browser.
func open_page(path: String) -> void:
	OS.shell_open(url(path))

func get_json(path: String) -> Dictionary:
	if offline:
		await get_tree().process_frame
		return OfflineDataScript.answer_get(path)
	var r := await _request(path, HTTPClient.METHOD_GET, null)
	return _result(path, r)

func post_json(path: String, body: Dictionary = {}) -> Dictionary:
	if offline:
		await get_tree().process_frame
		return OfflineDataScript.answer_post(path, body)
	var r := await _request(path, HTTPClient.METHOD_POST, body)
	return _result(path, r)

## Raw GET returning bytes (for /asset/:name, images, audio). Empty on error.
func get_bytes(path: String) -> PackedByteArray:
	if offline:
		return PackedByteArray()
	var r := await _request(path, HTTPClient.METHOD_GET, null)
	if int(r.get("code", 0)) >= 200 and int(r.get("code", 0)) < 300:
		return r.get("bytes", PackedByteArray())
	return PackedByteArray()

func _result(path: String, r: Dictionary) -> Dictionary:
	var code: int = r.get("code", 0)
	var j: Variant = r.get("json")
	if code >= 200 and code < 300 and j is Dictionary:
		return j
	if code >= 200 and code < 300 and j is Array:
		return {"ok": true, "items": j}
	last_error = "HTTP %d %s" % [code, path]
	push_warning("Api: " + last_error)
	request_failed.emit(path, last_error)
	return {}

func _request(path: String, method: int, body: Variant, capture_cookie: bool = true) -> Dictionary:
	var http := HTTPRequest.new()
	http.timeout = timeout_sec
	http.use_threads = true
	add_child(http)
	var headers := PackedStringArray(["Accept: application/json", "User-Agent: HQ-Desktop/1.0"])
	if cookie != "":
		headers.append("Cookie: " + cookie)
	var data := ""
	if body != null:
		headers.append("Content-Type: application/json")
		data = JSON.stringify(body)
	var err := http.request(url(path), headers, method, data)
	if err != OK:
		http.queue_free()
		return {"code": 0}
	var res: Array = await http.request_completed
	http.queue_free()
	var result: int = res[0]
	var code: int = res[1]
	var rh: PackedStringArray = res[2]
	var bytes: PackedByteArray = res[3]
	if result != HTTPRequest.RESULT_SUCCESS:
		return {"code": 0}
	if capture_cookie:
		_store_cookies(rh)
	var out := {"code": code, "bytes": bytes}
	var txt := bytes.get_string_from_utf8()
	if txt.length() > 0 and (txt[0] == "{" or txt[0] == "["):
		out["json"] = JSON.parse_string(txt)
	return out

func _store_cookies(headers: PackedStringArray) -> void:
	var jar := {}
	for kv in cookie.split("; ", false):
		var i := kv.find("=")
		if i > 0:
			jar[kv.substr(0, i)] = kv.substr(i + 1)
	var changed := false
	for h in headers:
		if h.to_lower().begins_with("set-cookie:"):
			var pair := h.substr(11).strip_edges().split(";")[0]
			var i := pair.find("=")
			if i > 0:
				jar[pair.substr(0, i)] = pair.substr(i + 1)
				changed = true
	if changed:
		var parts: Array = []
		for k in jar:
			parts.append("%s=%s" % [k, jar[k]])
		cookie = "; ".join(parts)
