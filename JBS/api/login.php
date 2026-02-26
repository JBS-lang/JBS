<?php
// api/login.php
require __DIR__ . "/config.php";

$raw = file_get_contents("php://input");
$body = json_decode($raw ?: "{}", true);

$username = trim((string)($body["username"] ?? ""));
$password = trim((string)($body["password"] ?? ""));

if ($username === "" || $password === "") {
  json_out(["ok" => false, "error" => "Missing username or password"], 400);
}

$stmt = db()->prepare("SELECT * FROM users WHERE username=? LIMIT 1");
$stmt->execute([$username]);
$user = $stmt->fetch();

if (!$user) {
  json_out(["ok" => false, "error" => "Invalid credentials"], 401);
}

$status = strtoupper((string)($user["status"] ?? "ACTIVE"));
if ($status !== "ACTIVE") {
  json_out(["ok" => false, "error" => "Account is not active"], 403);
}

$stored = (string)($user["password"] ?? "");
$info = password_get_info($stored);
$valid = false;
if (($info["algo"] ?? 0) !== 0) {
  $valid = password_verify($password, $stored);
} else {
  $valid = hash_equals($stored, $password);
}

if (!$valid) {
  json_out(["ok" => false, "error" => "Invalid credentials"], 401);
}

$sessionUser = [
  "username" => $user["username"],
  "displayName" => $user["display_name"],
  "role" => $user["role"],
  "status" => $user["status"],
  "lrn" => $user["lrn"],
  "teacherId" => $user["teacher_id"],
  "adminId" => $user["admin_id"],
  "department" => $user["department"],
  "gradeLevel" => $user["grade_level"],
  "section" => $user["section"],
  "adviser" => $user["adviser"],
  "strand" => $user["strand"],
  "semesterLabel" => $user["semester_label"],
  "schoolYear" => $user["school_year"],
  "contact" => $user["contact"],
  "email" => $user["email"],
  "attendance" => (int)($user["attendance"] ?? 0),
  "units" => (int)($user["units"] ?? 0),
  "curriculum" => $user["curriculum"],
];

$_SESSION["user"] = $sessionUser;

$upd = db()->prepare("UPDATE users SET last_login_at=? WHERE id=?");
$upd->execute([date("Y-m-d H:i:s"), $user["id"]]);

$redirect = "student.php";
if ($sessionUser["role"] === "admin") $redirect = "admin.php";
if ($sessionUser["role"] === "teacher") $redirect = "teacher.php";

json_out(["ok" => true, "user" => $sessionUser, "redirect" => $redirect]);
