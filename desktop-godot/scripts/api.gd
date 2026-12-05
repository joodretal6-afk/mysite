extends Node
## Autoload `Api`: HTTP JSON client with session cookie. Offline mode answers from OfflineData.

signal logged_in
signal request_failed(path: String, message: String)
signal session_expired

const CRED_PATH := "user://cred.bin"
const LOGIN_TIMEOUT := 75.0   # Render free tier cold start can take ~60 s
const LOGIN_RETRIES := 3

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

func _cred_key() -> String:
	return (OS.get_unique_id() + "|hq-desktop").sha256_text()

func saved_password() -> String:
	var c := ConfigFile.new()
	if not (FileAccess.file_exists(CFG_PATH) and c.load(CFG_PATH) == OK and bool(c.get_value("account", "remember", false))):
		return ""
	if not FileAccess.file_exists(CRED_PATH):
		return ""
	var f := FileAccess.open_encrypted_with_pass(CRED_PATH, FileAccess.READ, _cred_key())
	if f == null:
		return ""
	var pw := f.get_pascal_string()
	f.close()
	return pw

func _clear_password() -> void:
	if FileAccess.file_exists(CRED_PATH):
		DirAccess.remove_absolute(ProjectSettings.globalize_path(CRED_PATH))

func _persist(user: String, password: String, remember: bool) -> void:
	var c := ConfigFile.new()
	if FileAccess.file_exists(CFG_PATH):
		c.load(CFG_PATH)
	c.set_value("account", "server_url", base_url)
	c.set_value("account", "username", user)
	c.set_value("account", "remember", remember)
	if c.has_section_key("account", "secret"):
		c.erase_section_key("account", "secret")   # legacy plain/base64 storage
	if remember:
		var f := FileAccess.open_encrypted_with_pass(CRED_PATH, FileAccess.WRITE, _cred_key())
		if f:
			f.store_pascal_string(password)
			f.close()
	else:
		_clear_password()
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
	var r: Dictionary = {}
	var code := 0
	for attempt in LOGIN_RETRIES:
		r = await _request("/admin/login", HTTPClient.METHOD_POST, {"username": user, "password": password}, true, LOGIN_TIMEOUT)
		code = int(r.get("code", 0))
		# 0 = timeout/no connection, 502/503/504 = Render still waking up → retry
		if code != 0 and code not in [502, 503, 504]:
			break
		if attempt < LOGIN_RETRIES - 1:
			await get_tree().create_timer(3.0).timeout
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
	# GETs are idempotent: retry transient failures (no connection / Render waking up)
	for attempt in 2:
		var c := int(r.get("code", 0))
		if c != 0 and c not in [502, 503, 504]:
			break
		await get_tree().create_timer(1.5 * (attempt + 1)).timeout
		r = await _request(path, HTTPClient.METHOD_GET, null)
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
	if int(r.get("code", 0)) == 401:
		_on_unauthorized()
	return PackedByteArray()

## POST JSON, return raw bytes (e.g. /tts audio). Empty on error.
func post_bytes(path: String, body: Dictionary) -> PackedByteArray:
	if offline:
		return PackedByteArray()
	var r := await _request(path, HTTPClient.METHOD_POST, body)
	var code := int(r.get("code", 0))
	if code == 401:
		_on_unauthorized()
	if code >= 200 and code < 300 and not r.has("json"):
		return r.get("bytes", PackedByteArray())
	return PackedByteArray()

## POST raw bytes with a content type (e.g. /stt audio upload); returns parsed JSON result.
func post_raw(path: String, data: PackedByteArray, ctype: String) -> Dictionary:
	if offline:
		await get_tree().process_frame
		return {"ok": false, "offline": true}
	var http := HTTPRequest.new()
	http.timeout = maxf(timeout_sec, 60.0)
	add_child(http)
	var headers := PackedStringArray(["Accept: application/json", "User-Agent: HQ-Desktop/1.0", "Content-Type: " + ctype])
	if cookie != "":
		headers.append("Cookie: " + cookie)
	if http.request_raw(url(path), headers, HTTPClient.METHOD_POST, data) != OK:
		http.queue_free()
		return {}
	var res: Array = await http.request_completed
	http.queue_free()
	var out := {"code": res[1] if res[0] == HTTPRequest.RESULT_SUCCESS else 0, "result": res[0]}
	var txt := (res[3] as PackedByteArray).get_string_from_utf8().strip_edges()
	if txt.begins_with("{"):
		out["json"] = JSON.parse_string(txt)
	return _result(path, out)

func _result(path: String, r: Dictionary) -> Dictionary:
	var code: int = r.get("code", 0)
	var j: Variant = r.get("json")
	if code >= 200 and code < 300 and j is Dictionary:
		return j
	if code >= 200 and code < 300 and j is Array:
		return {"ok": true, "items": j}
	if code == 401 and not offline:
		_on_unauthorized()
		return {}
	last_error = "HTTP %d %s" % [code, path]
	if code == 0 and int(r.get("result", 0)) in [HTTPRequest.RESULT_TLS_HANDSHAKE_ERROR, HTTPRequest.RESULT_CANT_CONNECT, HTTPRequest.RESULT_CANT_RESOLVE]:
		last_error = "تعذّر الاتصال الآمن بالسيرفر (شهادة/بروكسي)" if int(r.get("result", 0)) == HTTPRequest.RESULT_TLS_HANDSHAKE_ERROR else "تعذّر الوصول للسيرفر"
	push_warning("Api: " + last_error)
	request_failed.emit(path, last_error)
	# keep the server's own error message (e.g. {ok:false,error:"..."} with 400/404)
	if j is Dictionary and code != 0:
		return {"ok": false, "error": (j as Dictionary).get("error", last_error), "__status": code}
	return {}

## Session expired: drop the cookie and return to the login screen.
func _on_unauthorized() -> void:
	if cookie == "" and get_tree().current_scene and get_tree().current_scene.scene_file_path.ends_with("boot.tscn"):
		return
	cookie = ""
	last_error = "انتهت الجلسة — سجّل الدخول مرة ثانية"
	push_warning("Api: 401, session expired")
	session_expired.emit()
	var tree := get_tree()
	if tree.current_scene == null or not tree.current_scene.scene_file_path.ends_with("boot.tscn"):
		tree.call_deferred("change_scene_to_file", "res://scenes/boot.tscn")

func _request(path: String, method: int, body: Variant, capture_cookie: bool = true, tmo: float = -1.0) -> Dictionary:
	var http := HTTPRequest.new()
	http.timeout = tmo if tmo > 0.0 else timeout_sec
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
		return {"code": 0, "result": result}
	if capture_cookie:
		_store_cookies(rh)
	var out := {"code": code, "bytes": bytes}
	var txt := bytes.get_string_from_utf8().strip_edges().trim_prefix("\ufeff")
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
			var attrs := h.substr(11).strip_edges().split(";")
			var pair := attrs[0].strip_edges()
			var i := pair.find("=")
			if i > 0:
				var cname := pair.substr(0, i)
				var cval := pair.substr(i + 1)
				var expired := cval == ""
				for at in attrs:
					var a := (at as String).strip_edges().to_lower()
					if a.begins_with("max-age=") and a.substr(8).to_int() <= 0:
						expired = true
					elif a.begins_with("expires=") and a.contains("1970"):
						expired = true
				if expired:
					jar.erase(cname)
				else:
					jar[cname] = cval
				changed = true
	if changed:
		var parts: Array = []
		for k in jar:
			parts.append("%s=%s" % [k, jar[k]])
		cookie = "; ".join(parts)
