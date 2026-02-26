<?php
// api/reset_password.php
require __DIR__ . "/config.php";

$raw = file_get_contents("php://input");
$body = json_decode($raw ?: "{}", true);

$token = trim((string)($body["token"] ?? ""));
$password = (string)($body["password"] ?? "");

if ($token === "" || $password === "") {
  json_out(["ok" => false, "error" => "Missing token or password"], 400);
}

if (strlen($password) < 8) {
  json_out(["ok" => false, "error" => "Password must be at least 8 characters"], 400);
}

$db = db();
ensure_password_resets_table($db);

$tokenHash = hash("sha256", $token);
$stmt = $db->prepare("SELECT id, user_id, expires_at, used_at FROM password_resets WHERE token_hash=? LIMIT 1");
$stmt->execute([$tokenHash]);
$row = $stmt->fetch();

if (!$row) {
  json_out(["ok" => false, "error" => "Invalid or expired reset token"], 400);
}

if (!empty($row["used_at"])) {
  json_out(["ok" => false, "error" => "Reset token already used"], 400);
}

$expiresAt = strtotime((string)$row["expires_at"]);
if ($expiresAt !== false && $expiresAt < time()) {
  json_out(["ok" => false, "error" => "Reset token expired"], 400);
}

$hash = password_hash($password, PASSWORD_DEFAULT);
$now = date("Y-m-d H:i:s");

$db->beginTransaction();
try {
  $upd = $db->prepare("UPDATE users SET password=? WHERE id=?");
  $upd->execute([$hash, $row["user_id"]]);

  $mark = $db->prepare("UPDATE password_resets SET used_at=? WHERE id=?");
  $mark->execute([$now, $row["id"]]);

  $db->commit();
} catch (Throwable $e) {
  $db->rollBack();
  json_out(["ok" => false, "error" => "Server error"], 500);
}

json_out(["ok" => true]);
