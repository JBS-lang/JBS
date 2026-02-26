<?php
// api/send_credentials.php
require __DIR__ . "/config.php";

require_role("admin");

$raw = file_get_contents("php://input");
$body = json_decode($raw ?: "{}", true);

$ref = trim((string)($body["ref"] ?? ""));
$accountId = trim((string)($body["accountId"] ?? ""));
$allowPending = !empty($body["allowPending"]);

if ($ref === "" || $accountId === "") {
  json_out(["ok" => false, "error" => "Missing reference or accountId"], 400);
}

$db = db();

$enrollStmt = $db->prepare("SELECT reference, data_json, status FROM enrollments WHERE reference=? LIMIT 1");
$enrollStmt->execute([$ref]);
$enrollment = $enrollStmt->fetch();

if (!$enrollment) {
  json_out(["ok" => false, "error" => "Enrollment not found"], 404);
}

$status = strtoupper((string)($enrollment["status"] ?? ""));
if ($status !== "APPROVED" && !$allowPending) {
  json_out(["ok" => false, "error" => "Enrollment is not approved"], 400);
}

$payload = json_decode($enrollment["data_json"] ?: "{}", true);
if (!is_array($payload)) $payload = [];

$email = trim((string)($payload["email"] ?? ""));
if ($email === "" || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
  json_out(["ok" => false, "error" => "Invalid enrollment email"], 400);
}

$acctStmt = $db->prepare("SELECT id, username, password, display_name FROM users WHERE id=? LIMIT 1");
$acctStmt->execute([$accountId]);
$account = $acctStmt->fetch();

if (!$account) {
  json_out(["ok" => false, "error" => "Account not found"], 404);
}

$stored = (string)($account["password"] ?? "");
$info = password_get_info($stored);
if (($info["algo"] ?? 0) !== 0) {
  json_out(["ok" => false, "error" => "Account password is hashed. Reset required."], 400);
}

$fullName = trim((string)($payload["firstName"] ?? "") . " " . (string)($payload["lastName"] ?? ""));
$displayName = trim((string)($account["display_name"] ?? "")) ?: $fullName ?: "Student";
$loginUrl = app_base_url() . "/index.html";

$subject = "Your JBS SIS Student Account";
$bodyText = "Hello {$displayName},\n\n";
$bodyText .= "Your enrollment has been approved and your account is ready.\n\n";
$bodyText .= "Username: {$account["username"]}\n";
$bodyText .= "Password: {$stored}\n\n";
$bodyText .= "Login here: {$loginUrl}\n\n";
$bodyText .= "For security, please change your password after logging in.\n\n";
$bodyText .= "- JBS SIS";

$credBox = '<div style="margin:18px 0;padding:16px 18px;background:#eff6ff;border-radius:12px;">'
  . '<div style="font-size:12px;letter-spacing:1px;text-transform:uppercase;color:#2563eb;">Login Credentials</div>'
  . '<div style="margin-top:8px;font-size:14px;"><strong>Username:</strong> ' . htmlspecialchars((string)$account["username"], ENT_QUOTES) . '</div>'
  . '<div style="margin-top:6px;font-size:14px;"><strong>Password:</strong> ' . htmlspecialchars($stored, ENT_QUOTES) . '</div>'
  . '</div>';

$bodyHtml = '<p style="margin-top:0;">Hello <strong>' . htmlspecialchars($displayName, ENT_QUOTES) . '</strong>,</p>'
  . '<p>Your enrollment has been approved and your account is ready.</p>'
  . $credBox
  . '<p style="margin:14px 0;">Login here: <a href="' . htmlspecialchars($loginUrl, ENT_QUOTES) . '">' . htmlspecialchars($loginUrl, ENT_QUOTES) . '</a></p>'
  . '<p style="color:#475569;">For security, please change your password after logging in.</p>';

$logoUrl = "assets/img/school-logo.jpeg";
$emailPayload = build_email_layout_with_logo(
  "Student Account Approved",
  $bodyHtml,
  "JBS Student Information System",
  $logoUrl
);

$emailSent = send_email_html(
  $email,
  $subject,
  $emailPayload["html"],
  $bodyText,
  $emailPayload["inline"]
);
if (!$emailSent) {
  log_mail_error("Credentials email failed for {$email} ({$ref})");
}

json_out([
  "ok" => true,
  "emailSent" => $emailSent,
  "email" => $email,
]);
