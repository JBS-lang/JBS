<?php
// api/verify_otp.php
require __DIR__ . "/config.php";

$raw = file_get_contents("php://input");
$body = json_decode($raw ?: "{}", true);

$identifier = trim((string)($body["identifier"] ?? ""));
$otp = trim((string)($body["otp"] ?? ""));

if ($identifier === "" || $otp === "") {
  json_out(["ok" => false, "error" => "Missing email or OTP"], 400);
}

if (!filter_var($identifier, FILTER_VALIDATE_EMAIL)) {
  json_out(["ok" => false, "error" => "Invalid OTP"], 400);
}

$db = db();
ensure_password_otps_table($db);
ensure_password_resets_table($db);

$stmt = $db->prepare("SELECT id, username, display_name, email FROM users WHERE email=? LIMIT 1");
$stmt->execute([$identifier]);
$user = $stmt->fetch();

if (!$user) {
  json_out(["ok" => false, "error" => "Invalid OTP"], 400);
}

$otpHash = hash("sha256", $otp);
$stmtOtp = $db->prepare("
  SELECT id, expires_at, used_at
  FROM password_otps
  WHERE user_id=? AND otp_hash=?
  LIMIT 1
");
$stmtOtp->execute([$user["id"], $otpHash]);
$row = $stmtOtp->fetch();

if (!$row) {
  json_out(["ok" => false, "error" => "Invalid OTP"], 400);
}

if (!empty($row["used_at"])) {
  json_out(["ok" => false, "error" => "OTP already used"], 400);
}

$expiresAt = strtotime((string)$row["expires_at"]);
if ($expiresAt !== false && $expiresAt < time()) {
  json_out(["ok" => false, "error" => "OTP expired"], 400);
}

$token = bin2hex(random_bytes(16));
$tokenHash = hash("sha256", $token);
$expiresAt = date("Y-m-d H:i:s", time() + 900);
$now = date("Y-m-d H:i:s");

$db->beginTransaction();
try {
  $mark = $db->prepare("UPDATE password_otps SET used_at=? WHERE id=?");
  $mark->execute([$now, $row["id"]]);

  $del = $db->prepare("DELETE FROM password_resets WHERE user_id=?");
  $del->execute([$user["id"]]);

  $ins = $db->prepare(
    "INSERT INTO password_resets (user_id, token_hash, expires_at, created_at)
     VALUES (?, ?, ?, ?)"
  );
  $ins->execute([$user["id"], $tokenHash, $expiresAt, $now]);

  $db->commit();
} catch (Throwable $e) {
  $db->rollBack();
  json_out(["ok" => false, "error" => "Server error"], 500);
}

json_out([
  "ok" => true,
  "success" => true,
  "token" => $token,
]);
