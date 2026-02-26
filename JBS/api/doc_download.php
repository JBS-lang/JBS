<?php
// api/doc_download.php
require __DIR__ . "/config.php";
$user = require_login();

$ref = trim((string)($_GET["ref"] ?? ""));
$docKey = trim((string)($_GET["docKey"] ?? ""));
$inline = (string)($_GET["inline"] ?? "") === "1";
if ($ref === "" || $docKey === "") { http_response_code(400); exit("Bad request"); }

$db = db();
$stmt = $db->prepare("SELECT filename, mime, size_bytes, stored_path, file_data FROM enrollment_documents WHERE enrollment_reference=? AND doc_key=? LIMIT 1");
$stmt->execute([$ref, $docKey]);
$row = $stmt->fetch();
if (!$row) { http_response_code(404); exit("Not found"); }

$e = $db->prepare("SELECT owner_lrn FROM enrollments WHERE reference=? LIMIT 1");
$e->execute([$ref]);
$enrollment = $e->fetch();
$ownerLrn = $enrollment["owner_lrn"] ?? "";

if (($user["role"] ?? "") !== "admin") {
  if (($user["role"] ?? "") !== "student" || !$ownerLrn || $ownerLrn !== ($user["lrn"] ?? "")) {
    http_response_code(403);
    exit("Forbidden");
  }
}

$filename = basename((string)($row["filename"] ?? "document"));
$mime = (string)($row["mime"] ?? "application/octet-stream");
if ($filename === "") { $filename = "document"; }
header("Content-Type: " . $mime);
$disposition = $inline ? "inline" : "attachment";
$safeFilename = str_replace(["\\", "\"", "\r", "\n"], "", $filename);
header('Content-Disposition: ' . $disposition . '; filename="' . $safeFilename . '"');
header("X-Content-Type-Options: nosniff");

$blob = $row["file_data"] ?? null;
if ($blob !== null) {
  if (is_resource($blob)) {
    fpassthru($blob);
  } else {
    header("Content-Length: " . strlen((string)$blob));
    echo $blob;
  }
  exit;
}

$storedPath = trim((string)($row["stored_path"] ?? ""));
$path = realpath(__DIR__ . "/../" . $storedPath);
if (!$path || !is_file($path)) { http_response_code(404); exit("File missing"); }

readfile($path);
exit;
