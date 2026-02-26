<?php
// api/enroll_clear.php
require __DIR__ . "/config.php";

require_role("admin");

$raw = file_get_contents("php://input");
$body = json_decode($raw ?: "{}", true);
$statuses = $body["statuses"] ?? ["PENDING"];

if (!is_array($statuses) || empty($statuses)) {
  json_out(["ok" => false, "error" => "Invalid statuses"], 400);
}

$allowed = ["PENDING","IN_REVIEW","MISSING_DOCS","APPROVED","REJECTED"];
$clean = [];
foreach ($statuses as $s) {
  $token = strtoupper(trim((string)$s));
  if (in_array($token, $allowed, true)) {
    $clean[] = $token;
  }
}
$clean = array_values(array_unique($clean));
if (empty($clean)) {
  json_out(["ok" => false, "error" => "No valid statuses supplied"], 400);
}

$db = db();
$db->beginTransaction();

try {
  $placeholders = implode(",", array_fill(0, count($clean), "?"));
  $refStmt = $db->prepare("SELECT reference FROM enrollments WHERE status IN ($placeholders)");
  $refStmt->execute($clean);
  $refs = array_map(fn($r) => $r["reference"], $refStmt->fetchAll());

  if (empty($refs)) {
    $db->commit();
    json_out(["ok" => true, "cleared" => 0]);
  }

  $refPlaceholders = implode(",", array_fill(0, count($refs), "?"));
  $docStmt = $db->prepare("SELECT stored_path FROM enrollment_documents WHERE enrollment_reference IN ($refPlaceholders)");
  $docStmt->execute($refs);
  $docRows = $docStmt->fetchAll();

  $delDocs = $db->prepare("DELETE FROM enrollment_documents WHERE enrollment_reference IN ($refPlaceholders)");
  $delDocs->execute($refs);

  $delHistory = $db->prepare("DELETE FROM enrollment_history WHERE enrollment_reference IN ($refPlaceholders)");
  $delHistory->execute($refs);

  $delEnroll = $db->prepare("DELETE FROM enrollments WHERE reference IN ($refPlaceholders)");
  $delEnroll->execute($refs);

  $db->commit();

  $baseUploads = realpath(__DIR__ . "/../uploads");
  if ($baseUploads && is_array($docRows)) {
    foreach ($docRows as $row) {
      $stored = trim((string)($row["stored_path"] ?? ""));
      if ($stored === "") continue;
      $full = realpath(__DIR__ . "/../" . $stored);
      if ($full && strncmp($full, $baseUploads, strlen($baseUploads)) === 0) {
        if (is_file($full)) {
          @unlink($full);
        }
      }
    }
  }

  json_out(["ok" => true, "cleared" => count($refs)]);
} catch (Throwable $e) {
  $db->rollBack();
  json_out(["ok" => false, "error" => "Server error"], 500);
}
