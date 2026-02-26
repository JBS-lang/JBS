<?php
// api/forgot_password.php
require __DIR__ . "/config.php";

$raw = file_get_contents("php://input");
$body = json_decode($raw ?: "{}", true);

// Validate email format early to avoid unnecessary DB or SMTP work.
$identifier = trim((string)($body["identifier"] ?? ""));
if ($identifier === "") {
  json_out(
    ["success" => false, "message" => "Account not found"],
    400
  );
}

if (!filter_var($identifier, FILTER_VALIDATE_EMAIL)) {
  json_out(
    ["success" => false, "message" => "Account not found"],
    422
  );
}

$db = db();
ensure_password_otps_table($db);

// Check if the email exists in the users table before sending OTP.
$stmt = $db->prepare("SELECT id, username, display_name, email FROM users WHERE email=? LIMIT 1");
$stmt->execute([$identifier]);
$user = $stmt->fetch();

if (!$user || !filter_var((string)($user["email"] ?? ""), FILTER_VALIDATE_EMAIL)) {
  json_out(
    ["success" => false, "message" => "Account not found"],
    404
  );
}

// Generate a secure 6-digit OTP and store only a hash in the database.
$otp = (string)random_int(100000, 999999);
$otpHash = hash("sha256", $otp);
$expiresAt = date("Y-m-d H:i:s", time() + 600);
$now = date("Y-m-d H:i:s");

$del = $db->prepare("DELETE FROM password_otps WHERE user_id=?");
$del->execute([$user["id"]]);

$ins = $db->prepare(
  "INSERT INTO password_otps (user_id, otp_hash, expires_at, created_at)
   VALUES (?, ?, ?, ?)"
);
$ins->execute([$user["id"], $otpHash, $expiresAt, $now]);

$display = trim((string)($user["display_name"] ?? $user["username"] ?? ""));
$subject = "Password Reset OTP - JBS SIS";
$bodyText = "Hello" . ($display ? " {$display}" : "") . ",\n\n";
$bodyText .= "Use the OTP below to reset your password. It expires in 10 minutes.\n\n";
$bodyText .= "OTP: {$otp}\n\n";
$bodyText .= "If you did not request this, please ignore this email.\n\n";
$bodyText .= "- JBS SIS";

$otpCard = '<div style="margin:18px 0;padding:16px 18px;background:#eef2ff;border-radius:12px;text-align:center;">'
  . '<div style="font-size:12px;letter-spacing:1px;text-transform:uppercase;color:#4f46e5;">Your OTP Code</div>'
  . '<div style="font-size:28px;letter-spacing:6px;font-weight:700;color:#1e3a8a;margin-top:6px;">' . htmlspecialchars($otp, ENT_QUOTES) . '</div>'
  . '<div style="font-size:12px;color:#64748b;margin-top:8px;">Expires in 10 minutes</div>'
  . '</div>';

$bodyHtml = '<p style="margin-top:0;">Hello' . ($display ? " <strong>" . htmlspecialchars($display, ENT_QUOTES) . "</strong>" : "") . ',</p>'
  . '<p>Use the OTP below to reset your password.</p>'
  . $otpCard
  . '<p style="color:#475569;">If you did not request this, you can safely ignore this email.</p>';

$logoUrl = "assets/img/school-logo.jpeg";
$emailPayload = build_email_layout_with_logo(
  "Password Reset OTP",
  $bodyHtml,
  "JBS Student Information System",
  $logoUrl
);

// Send OTP via Gmail SMTP; log the exact SMTP error internally if it fails.
$emailSent = send_email_html(
  (string)$user["email"],
  $subject,
  $emailPayload["html"],
  $bodyText,
  $emailPayload["inline"]
);
$forceOtp =
  strtolower(trim((string)(env_value("OTP_FORCE_SCREEN") ?: ""))) === "1";
$includeOtp = $forceOtp || !$emailSent;

if (!$emailSent) {
  log_mail_error("OTP send failed for {$identifier}");
  if ($includeOtp) {
    log_mail_error("OTP fallback used for {$identifier}");
  }
  json_out([
    "success" => true,
    "message" => "Email delivery failed. Use the OTP shown.",
    "emailSent" => false,
    "otp" => $includeOtp ? $otp : null,
  ]);
}

json_out([
  "success" => true,
  "message" => "OTP email sent",
  "emailSent" => true,
  "otp" => $includeOtp ? $otp : null,
]);
