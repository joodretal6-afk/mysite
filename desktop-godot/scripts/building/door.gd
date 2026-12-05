class_name HQDoor
extends Node3D
## Wooden hinged door in an aluminium frame. Opens automatically when the camera (player) or any
## physics body (people) comes near; the leaf is an AnimatableBody3D so it pushes / blocks correctly.
## Local space: door plane is XY, opening width along +X, leaf swings towards -Z (into the room
## when the building places it accordingly).

const Mat := preload("res://scripts/materials.gd")
const Furn := preload("res://scripts/building/furniture.gd")

const W := 1.0
const H := 2.2
const OPEN_ANGLE := deg_to_rad(95.0)
const RADIUS := 2.4

var hinge: Node3D
var _angle := 0.0
var _target := 0.0
var _bodies := 0
var _swing_sign := 1.0

func build(swing_sign: float = 1.0, glass_door: bool = false) -> void:
	_swing_sign = swing_sign
	var frame_mat := Mat.aluminium()
	# frame (jambs + head)
	Furn.box(self, Vector3(0.05, H + 0.05, 0.14), Vector3(-W * 0.5 - 0.025, (H + 0.05) * 0.5, 0), frame_mat)
	Furn.box(self, Vector3(0.05, H + 0.05, 0.14), Vector3(W * 0.5 + 0.025, (H + 0.05) * 0.5, 0), frame_mat)
	Furn.box(self, Vector3(W + 0.1, 0.05, 0.14), Vector3(0, H + 0.025, 0), frame_mat)
	hinge = AnimatableBody3D.new()
	hinge.name = "Leaf"
	(hinge as AnimatableBody3D).sync_to_physics = false
	hinge.position = Vector3(-W * 0.5, 0, 0)
	add_child(hinge)
	var cs := CollisionShape3D.new()
	var bs := BoxShape3D.new()
	bs.size = Vector3(W - 0.01, H - 0.01, 0.045)
	cs.shape = bs
	cs.position = Vector3(W * 0.5, H * 0.5, 0)
	hinge.add_child(cs)
	if glass_door:
		Furn.box(hinge, Vector3(W - 0.01, H - 0.01, 0.012), Vector3(W * 0.5, H * 0.5, 0), Mat.glass())
		Furn.box(hinge, Vector3(W - 0.01, 0.12, 0.03), Vector3(W * 0.5, 0.06, 0), frame_mat)
		Furn.box(hinge, Vector3(W - 0.01, 0.06, 0.03), Vector3(W * 0.5, H - 0.04, 0), frame_mat)
		Furn.box(hinge, Vector3(0.06, H - 0.01, 0.03), Vector3(0.03, H * 0.5, 0), frame_mat)
		Furn.box(hinge, Vector3(0.06, H - 0.01, 0.03), Vector3(W - 0.04, H * 0.5, 0), frame_mat)
	else:
		Furn.box(hinge, Vector3(W - 0.01, H - 0.01, 0.045), Vector3(W * 0.5, H * 0.5, 0), Mat.get_local("walnut"))
		# vision strip
		Furn.box(hinge, Vector3(0.12, 1.2, 0.05), Vector3(W * 0.25, 1.25, 0), Mat.glass(Color(0.8, 0.85, 0.9, 0.2)))
	# lever handles on both faces + escutcheons
	for side in [-1.0, 1.0]:
		var z: float = side * 0.045
		Furn.box(hinge, Vector3(0.05, 0.16, 0.008), Vector3(W - 0.09, 1.02, z * 0.7), Mat.get_mat("metal_brushed"))
		Furn.cyl(hinge, 0.009, 0.009, 0.05, Vector3(W - 0.09, 1.05, z * 1.2), Mat.chrome(), 10).rotation.x = PI * 0.5
		var lever := Furn.box(hinge, Vector3(0.13, 0.018, 0.018), Vector3(W - 0.15, 1.05, z * 1.7), Mat.chrome())
		lever.name = "Lever"
	# hinges
	for y in [0.25, 1.1, 1.95]:
		Furn.cyl(hinge, 0.01, 0.01, 0.1, Vector3(0.0, y, 0.03), Mat.chrome(), 8)
	# sensor
	var area := Area3D.new()
	area.monitoring = true
	area.monitorable = false
	var acs := CollisionShape3D.new()
	var ashape := BoxShape3D.new()
	ashape.size = Vector3(2.4, 2.2, RADIUS * 2.0)
	acs.shape = ashape
	acs.position = Vector3(0, 1.1, 0)
	area.add_child(acs)
	add_child(area)
	area.body_entered.connect(_on_enter)
	area.body_exited.connect(_on_exit)

func _on_enter(b: Node) -> void:
	if b is StaticBody3D or b == hinge:
		return
	_bodies += 1

func _on_exit(b: Node) -> void:
	if b is StaticBody3D or b == hinge:
		return
	_bodies = maxi(0, _bodies - 1)

func _physics_process(delta: float) -> void:
	if hinge == null:
		return
	var near := _bodies > 0
	var cam := get_viewport().get_camera_3d() if get_viewport() != null else null
	if cam != null:
		var lp := to_local(cam.global_position)
		if absf(lp.x) < 1.4 and absf(lp.z) < RADIUS and lp.y < 3.0:
			near = true
	_target = OPEN_ANGLE if near else 0.0
	var speed := 2.2 if near else 1.4
	_angle = move_toward(_angle, _target, delta * speed)
	var eased := smoothstep(0.0, OPEN_ANGLE, _angle) * OPEN_ANGLE
	hinge.rotation.y = eased * _swing_sign
