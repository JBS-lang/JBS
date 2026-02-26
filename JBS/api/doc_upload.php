<?php
// api/doc_upload.php
require __DIR__ . "/config.php";

$ownerScope = trim((string)($_POST["ownerScope"] ?? "student"));
$sessionUser = null;
if ($ownerScope !== "public") {
  $sessionUser = require_login(); // student/admin
}

$docKey = trim((string)($_POST["docKey"] ?? ""));
if ($docKey === "") json_out(["ok" => false, "error" => "Missing docKey"], 400);

if (!isset($_FILES["file"])) json_out(["ok" => false, "error" => "No file uploaded"], 400);

$f = $_FILES["file"];
if ($f["error"] !== UPLOAD_ERR_OK) json_out(["ok" => false, "error" => "Upload error"], 400);

$allowed = ["application/pdf", "image/jpeg", "image/png"];
$mime = mime_content_type($f["tmp_name"]);
if (!in_array($mime, $allowed, true)) {
  json_out(["ok" => false, "error" => "Invalid file type. Only PDF/JPG/PNG."], 400);
}

$max = 8 * 1024 * 1024;
if ((int)$f["size"] > $max) json_out(["ok" => false, "error" => "File too large (max 8MB)."], 400);

$origName = basename((string)$f["name"]);
$clean = preg_replace('/[^A-Za-z0-9._-]/', '_', $origName);
$token = "TMP-" . bin2hex(random_bytes(10));
$storedRef = "dbtmp:" . $token;

$bytes = @file_get_contents((string)$f["tmp_name"]);
if ($bytes === false) {
  json_out(["ok" => false, "error" => "Failed to read uploaded file"], 500);
}

$db = db();

// Best-effort temp cleanup so the table does not grow forever from abandoned uploads.
try {
  $db->exec("DELETE FROM upload_temp_documents WHERE created_at < DATE_SUB(NOW(), INTERVAL 2 DAY)");
} catch (Throwable $e) {
  // ignore cleanup errors; do not fail user upload for housekeeping
}

try {
  $ownerId = null;
  if (is_array($sessionUser)) {
    $ownerId = (string)($sessionUser["id"] ?? $sessionUser["lrn"] ?? $sessionUser["username"] ?? "");
  }

  $stmt = $db->prepare("
    INSERT INTO upload_temp_documents
      (token, doc_key, filename, mime, size_bytes, file_data, owner_scope, owner_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  ");
  $stmt->execute([
    $token,
    $docKey,
    $clean,
    $mime,
    (int)$f["size"],
    $bytes,
    $ownerScope,
    $ownerId ?: null,
    date("Y-m-d H:i:s"),
  ]);
} catch (Throwable $e) {
  json_out(["ok" => false, "error" => "Failed to store file"], 500);
}

json_out([
  "ok" => true,
  "token" => $token,
  "filename" => $clean,
  "mime" => $mime,
  "size" => (int)$f["size"],
  "storedPath" => $storedRef,
  "uploadedAt" => date("c"),
]);
