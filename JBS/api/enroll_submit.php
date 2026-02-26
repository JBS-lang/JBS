<?php
// api/enroll_submit.php
require __DIR__ . "/config.php";

// This endpoint supports:
// - public enrollment (no session): owner_scope=public
// - student enrollment (session required): owner_scope=student

$raw = file_get_contents("php://input");
$body = json_decode($raw ?: "{}", true);

$data = $body["data"] ?? null;
$docs = $body["documents"] ?? null; // {form138:{...}, birthCert:{...}, photoId:{...}}
// Optional client-provided status for missing docs only
$status = strtoupper(trim((string)($body["status"] ?? "PENDING")));
$missingDocsMessage = trim((string)($body["missingDocsMessage"] ?? ""));

if ($status !== "PENDING" && $status !== "MISSING_DOCS") {
  $status = "PENDING";
}
if ($status !== "MISSING_DOCS") {
  $missingDocsMessage = "";
}

if (!is_array($data) || !is_array($docs)) {
  json_out(["ok" => false, "error" => "Invalid payload"], 400);
}

// Determine owner
$ownerScope = (string)($body["ownerScope"] ?? "public");

$ownerUsername = null;
$u = null;
$ownerLrn = trim((string)($data["lrn"] ?? ""));

if ($ownerScope === "student") {
  $u = require_role("student");
  $ownerUsername = $u["username"];
  $ownerLrn = $u["lrn"] ?: $ownerLrn;
} else {
  // public
  $ownerScope = "public";
  $ownerUsername = null;
}

$email = trim((string)($data["email"] ?? ""));
if ($email === "" && $ownerScope === "student" && is_array($u) && !empty($u["email"])) {
  $email = trim((string)$u["email"]);
  $data["email"] = $email;
}
$emailLower = strtolower($email);
$isGmail = strlen($emailLower) > 10 && substr($emailLower, -10) === "@gmail.com";
if ($email === "" || !filter_var($email, FILTER_VALIDATE_EMAIL) || !$isGmail) {
  json_out(["ok" => false, "error" => "Valid Gmail is required"], 400);
}

$reference = "ENR-" . (string)round(microtime(true) * 1000);
$submittedAt = date("Y-m-d H:i:s");

$db = db();
$db->beginTransaction();

try {
  $stmt = $db->prepare("
    INSERT INTO enrollments
      (reference, owner_scope, owner_username, owner_lrn, status, missing_docs_message, data_json, submitted_at)
    VALUES
      (?, ?, ?, ?, ?, ?, ?, ?)
  ");
  $stmt->execute([
    $reference,
    $ownerScope,
    $ownerUsername,
    $ownerLrn,
    $status,
    $missingDocsMessage,
    json_encode($data, JSON_UNESCAPED_UNICODE),
    $submittedAt
  ]);

  // history
  $byRole = ($ownerScope === "student") ? "student" : "public";
  $byName = ($ownerScope === "student") ? ($ownerUsername ?: "Student") : (trim(($data["firstName"] ?? "")." ".($data["lastName"] ?? "")) ?: "Applicant");

  $note = $status === "MISSING_DOCS" ? "Submitted (missing documents)" : "Submitted";
  $h = $db->prepare("
    INSERT INTO enrollment_history
      (enrollment_reference, status, note, by_role, by_name, by_id, at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  ");
  $h->execute([
    $reference,
    $status,
    $note,
    $byRole,
    $byName,
    ($ownerScope === "student" ? $ownerLrn : null),
    $submittedAt
  ]);

  $tmpSelect = $db->prepare("
    SELECT token, doc_key, filename, mime, size_bytes, file_data
    FROM upload_temp_documents
    WHERE token=?
    LIMIT 1
    FOR UPDATE
  ");
  $tmpDelete = $db->prepare("DELETE FROM upload_temp_documents WHERE token=?");
  $docInsert = $db->prepare("
    INSERT INTO enrollment_documents
      (enrollment_reference, doc_key, filename, mime, size_bytes, stored_path, file_data, uploaded_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE
      filename=VALUES(filename),
      mime=VALUES(mime),
      size_bytes=VALUES(size_bytes),
      stored_path=VALUES(stored_path),
      file_data=VALUES(file_data),
      uploaded_at=VALUES(uploaded_at)
  ");

  // documents: save doc records (supports legacy disk path and new DB temp token)
  foreach ($docs as $docKey => $meta) {
    if (!is_array($meta)) continue;
    if (empty($meta["storedPath"])) continue;

    $storedPath = (string)$meta["storedPath"];
    $filename = (string)($meta["filename"] ?? "document");
    $mime = (string)($meta["mime"] ?? "application/octet-stream");
    $size = (int)($meta["size"] ?? 0);
    $fileData = null;
    $finalStoredPath = $storedPath;

    if (preg_match('/^dbtmp:(TMP-[A-Fa-f0-9]+)$/', $storedPath, $m)) {
      $token = $m[1];
      $tmpSelect->execute([$token]);
      $tmp = $tmpSelect->fetch();
      if (!$tmp) {
        throw new RuntimeException("Temporary document upload not found");
      }
      if (($tmp["doc_key"] ?? "") !== "" && (string)$tmp["doc_key"] !== (string)$docKey) {
        throw new RuntimeException("Document upload mismatch");
      }

      $filename = (string)($tmp["filename"] ?? $filename);
      $mime = (string)($tmp["mime"] ?? $mime);
      $size = (int)($tmp["size_bytes"] ?? $size);
      $fileData = $tmp["file_data"] ?? null;
      $finalStoredPath = null;

      $tmpDelete->execute([$token]);
    }

    $docInsert->execute([
      $reference,
      (string)$docKey,
      $filename,
      $mime,
      $size,
      $finalStoredPath,
      $fileData,
      $submittedAt,
    ]);
  }

  $db->commit();
  json_out(["ok" => true, "reference" => $reference]);
} catch (Throwable $e) {
  $db->rollBack();
  $msg = $e->getMessage();
  if (
    stripos($msg, "Temporary document upload") !== false ||
    stripos($msg, "Document upload mismatch") !== false
  ) {
    json_out([
      "ok" => false,
      "error" => "Uploaded document session expired or is invalid. Please re-upload your documents and submit again."
    ], 400);
  }
  json_out(["ok" => false, "error" => "Server error"], 500);
}
