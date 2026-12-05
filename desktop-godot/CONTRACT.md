# Desktop HQ (Godot 4.3, Forward+) — shared contract for all engineers

Goal: a **very realistic** desktop version of the company HQ (same company, same departments/systems as the web HQ at public/features-hq.html), connected live to the real site API. Target PC: RTX 5070, i7-14700F, 32GB — default quality "ultra"; presets low/high/ultra/cinematic in Settings.

## Layout (every engineer uses these, never re-invent)
- Folder: desktop-godot/ (Godot project root). Scenes are built **procedurally in GDScript** (no hand-written complex .tscn). Minimal .tscn files only to attach root scripts.
- Autoloads: `Api` (scripts/api.gd), `Settings` (scripts/settings.gd).
- Entry: scenes/boot.tscn → scripts/boot.gd: login screen (server URL default https://ajban-bot.onrender.com, username, password, remember) → loads scenes/world.tscn.
- World root script scripts/world.gd creates in order: `Building` (scripts/building/*.gd), `Lighting` (scripts/lighting.gd), `Player` (scripts/player.gd), `People` (scripts/people.gd), `Live` (scripts/live.gd), `Hud` (scripts/ui/hud.gd). Each is a class with `func setup(world: Node3D, registry: Dictionary) -> void` and optional `func tick(delta)`.
- Units: 1 unit = 1 meter, Y up. Building floor at y=0. Corridor along +X. Rooms north (z>0) and south (z<0) of a corridor of half-width CZ=2.2, room depth DEPTH=9, default room width 11 (wider rooms allowed). Reception at x<-12. Department order (same as web):
  NORTH = marketing, ads, sales, service, crm, export, staff, meeting, executive
  SOUTH = warehouse, procurement, shipping, accounting, operations, hr, tech, botlab, development, games
  Unknown departments → shorter side. Player spawns in executive (GM office).
- `Building` exposes `rooms: Array[Dictionary]` {id, name, icon, side, x0, x1, z0, z1, door: Vector3, desk_spots: Array[Vector3]} via `world.get_meta("rooms")`.

## Api (scripts/api.gd) — HTTP with session cookie
- `func login(base_url, user, pass) -> bool` → POST {base}/admin/login JSON {username,password}; store the `Set-Cookie` session cookie; persist base+user (not password unless remember) in user://settings.cfg.
- `func get_json(path) -> Dictionary` / `func post_json(path, body) -> Dictionary` (await-able, return {} + push_warning on error). All paths relative to base, e.g. "/admin/f-api/hq/registry".
- Useful endpoints (all under /admin/f-api/hq): GET /registry (departments, employees, pages), GET /employees, GET /status, GET /magic/feed (events, kpi per dept, today {orders,sales,target}, health, fame), POST /ask {employee, question, history} → {answer, action...}, GET /phone/threads, GET /phone/thread/:id, POST /phone/send, GET /notifications, GET /asset/:name (user assets). Department pages open in the OS browser: OS.shell_open(base + path).
- Assets: copy the owner's assets from ../public/hq-assets into res://assets/owner/ at build (tools/fetch_assets.sh does it) — kit-*.glb furniture, t-*-diff/nor/rough.jpg textures, man-*.fbx people, sky-sunset.hdr.
- CC0 realism assets downloaded by tools/fetch_assets.sh from Poly Haven (api.polyhaven.com) into res://assets/ph/ (2k textures/models, 4k HDRI). Fonts: IBM Plex Sans Arabic (OFL) in res://fonts/.

## Realism rules
- PBR everywhere (albedo+normal+roughness, real scale UVs via triplanar or uv1_scale), no flat colors on large surfaces.
- Lighting: WorldEnvironment with HDRI sky, SDFGI on (ultra), SSR, SSAO, SSIL, glow subtle, volumetric fog light shafts from windows, ACES/AgX tonemap, auto-exposure; ReflectionProbe per room; real light fixtures (OmniLight/SpotLight with soft shadows, IES-like falloff), daylight through floor-to-ceiling windows (skyscraper top floor view).
- Performance guard: quality presets switch SDFGI/SSR/volumetrics/shadow sizes; target 60+ FPS on RTX 5070 at 1440p ultra.
- Arabic UI: RTL layouts, IBM Plex Sans Arabic font, consistent dark glass theme.

## Build
- tools/build.sh: fetch assets, `--headless --import`, export "Windows Desktop" → build/HQ.exe (embed pck). Verify with xvfb + lavapipe: `VK_ICD_FILENAMES=/usr/share/vulkan/icd.d/lvp_icd.json xvfb-run -a -s "-screen 0 1600x900x24" $GODOT --path desktop-godot -- --screenshot=<png> --shot-cam=<preset>` (world.gd must support `--screenshot` + `--shot-cam` user args: render after N frames, save PNG, quit; and `--offline` to run with built-in demo data when no server).
- Godot binary: /home/user/godot-tools/Godot_v4.3-stable_linux.x86_64 (export templates installed).
