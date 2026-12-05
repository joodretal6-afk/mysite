extends SkeletonModifier3D
## Procedural pose layer applied after the AnimationPlayer (Idle/Walk) each frame.
## mode "sit": thighs forward, shins down, arms on the keyboard with subtle typing.
## Always: slow head look-around + breathing in the chest. Directions are in model space
## (Mixamo rig, model faces +Z, character's left = +X).

var mode := "stand"
var typing := true
var t := 0.0
var phase := 0.0
var look_yaw := 0.0
var _look_target := 0.0
var _look_timer := 0.0
var _b: Dictionary = {}
var _model_to_skel := Basis.IDENTITY

func init_rig(sk: Skeleton3D, model: Node3D) -> void:
	for n in ["Hips", "Spine", "Spine1", "Spine2", "Neck", "Head",
			"LeftUpLeg", "LeftLeg", "LeftFoot", "LeftToeBase", "RightUpLeg", "RightLeg", "RightFoot", "RightToeBase",
			"LeftArm", "LeftForeArm", "LeftHand", "LeftHandMiddle1", "RightArm", "RightForeArm", "RightHand", "RightHandMiddle1"]:
		var i := sk.find_bone(n)
		if i < 0:
			i = sk.find_bone("mixamorig:" + n)
		_b[n] = i
	var rel := model.global_transform.affine_inverse() * sk.global_transform
	_model_to_skel = rel.basis.orthonormalized().inverse()
	phase = randf() * 100.0
	_look_timer = randf_range(1.0, 5.0)

func advance(delta: float) -> void:
	t += delta
	_look_timer -= delta
	if _look_timer <= 0.0:
		_look_timer = randf_range(2.5, 7.0)
		_look_target = randf_range(-0.55, 0.55) if randf() < 0.45 else randf_range(-0.12, 0.12)
	look_yaw = lerpf(look_yaw, _look_target, clampf(delta * 1.8, 0.0, 1.0))

func _bone(n: String) -> int:
	return int(_b.get(n, -1))

func _process_modification() -> void:
	var sk := get_skeleton()
	if sk == null or _b.is_empty():
		return
	if mode == "sit":
		var tp := t + phase
		_aim(sk, "LeftUpLeg", "LeftLeg", Vector3(0.1, -0.06, 1.0))
		_aim(sk, "RightUpLeg", "RightLeg", Vector3(-0.1, -0.06, 1.0))
		_aim(sk, "LeftLeg", "LeftFoot", Vector3(0.02, -1.0, 0.18))
		_aim(sk, "RightLeg", "RightFoot", Vector3(-0.02, -1.0, 0.14))
		_aim(sk, "LeftFoot", "LeftToeBase", Vector3(0.05, -0.35, 1.0))
		_aim(sk, "RightFoot", "RightToeBase", Vector3(-0.05, -0.35, 1.0))
		_aim(sk, "Spine", "Spine1", Vector3(0, 1.0, 0.1))
		var ty := 0.0
		if typing:
			ty = 0.025 * sin(tp * 11.0) * maxf(0.0, sin(tp * 0.7))
		_aim(sk, "LeftArm", "LeftForeArm", Vector3(0.18, -0.85, 0.42))
		_aim(sk, "RightArm", "RightForeArm", Vector3(-0.18, -0.85, 0.42))
		_aim(sk, "LeftForeArm", "LeftHand", Vector3(-0.25, 0.12 + ty, 1.0))
		_aim(sk, "RightForeArm", "RightHand", Vector3(0.25, 0.12 - ty, 1.0))
		_aim(sk, "LeftHand", "LeftHandMiddle1", Vector3(-0.05, -0.25, 1.0))
		_aim(sk, "RightHand", "RightHandMiddle1", Vector3(0.05, -0.25, 1.0))
	# breathing + head look
	var h := _bone("Head")
	if h >= 0:
		var br := 0.012 * sin((t + phase) * 1.6)
		_rot_global(sk, _bone("Spine2"), Quaternion(_model_to_skel * Vector3.RIGHT, -br))
		var pitch := 0.12 if mode == "sit" else 0.0
		_rot_global(sk, h, Quaternion(_model_to_skel * Vector3.UP, look_yaw) * Quaternion(_model_to_skel * Vector3.RIGHT, pitch))

func _rot_global(sk: Skeleton3D, b: int, q: Quaternion) -> void:
	if b < 0:
		return
	var gp := sk.get_bone_global_pose(b)
	var par := sk.get_bone_parent(b)
	var pg := sk.get_bone_global_pose(par) if par >= 0 else Transform3D.IDENTITY
	var ng := Basis(q) * gp.basis
	var local := (pg.basis.inverse() * ng).orthonormalized()
	sk.set_bone_pose_rotation(b, local.get_rotation_quaternion())

func _aim(sk: Skeleton3D, bone: String, child: String, dir_model: Vector3) -> void:
	var b := _bone(bone)
	var c := _bone(child)
	if b < 0 or c < 0:
		return
	var gp := sk.get_bone_global_pose(b)
	var cp := sk.get_bone_global_pose(c)
	var cur := cp.origin - gp.origin
	if cur.length() < 0.0001:
		return
	var want := (_model_to_skel * dir_model).normalized()
	cur = cur.normalized()
	if cur.dot(want) > 0.99999:
		return
	var axis := cur.cross(want)
	if axis.length() < 0.00001:
		return
	_rot_global(sk, b, Quaternion(axis.normalized(), cur.angle_to(want)))
