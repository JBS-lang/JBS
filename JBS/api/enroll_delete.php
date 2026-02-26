<?php
// api/enroll_delete.php
require __DIR__ . "/config.php";

require_role("admin");

$raw = file_get_contents("php://input");
$body = json_decode($raw ?: "{}", true);
$ref = trim((string)($body["ref"] ?? ""));

if ($ref === "") {
  json_out(["ok" => false, "error" => "Missing reference"], 400);
}

$db = db();
$db->beginTransaction();

try {
  $docsStmt = $db->prepare("SELECT stored_path FROM enrollment_documents WHERE enrollment_reference=?");
  $docsStmt->execute([$ref]);
  $docRows = $docsStmt->fetchAll();

  $delDocs = $db->prepare("DELETE FROM enrollment_documents WHERE enrollment_reference=?");
  $delDocs->execute([$ref]);

  $delHistory = $db->prepare("DELETE FROM enrollment_history WHERE enrollment_reference=?");
  $delHistory->execute([$ref]);

  $delEnroll = $db->prepare("DELETE FROM enrollments WHERE reference=?");
  $delEnroll->execute([$ref]);

  if ($delEnroll->rowCount() < 1) {
    $db->rollBack();
    json_out(["ok" => false, "error" => "Enrollment not found"], 404);
  }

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

  json_out(["ok" => true]);
} catch (Throwable $e) {
  $db->rollBack();
  json_out(["ok" => false, "error" => "Server error"], 500);
}
