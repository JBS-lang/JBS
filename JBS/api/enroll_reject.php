<?php
// api/enroll_reject.php
require __DIR__ . "/config.php";

$admin = require_role("admin");

$raw = file_get_contents("php://input");
$body = json_decode($raw ?: "{}", true);

$ref = trim((string)($body["ref"] ?? ""));
$reason = trim((string)($body["reason"] ?? ""));

if ($ref === "" || $reason === "") {
  json_out(["ok" => false, "error" => "Missing reference or reason"], 400);
}

$db = db();
$db->beginTransaction();

try {
  $stmt = $db->prepare("SELECT data_json FROM enrollments WHERE reference=? LIMIT 1");
  $stmt->execute([$ref]);
  $row = $stmt->fetch();

  if (!$row) {
    $db->rollBack();
    json_out(["ok" => false, "error" => "Enrollment not found"], 404);
  }

  $payload = json_decode($row["data_json"] ?? "{}", true);
  if (!is_array($payload)) $payload = [];

  $email = trim((string)($payload["email"] ?? ""));
  $emailLower = strtolower($email);
  $isGmail = strlen($emailLower) > 10 && substr($emailLower, -10) === "@gmail.com";
  if ($email === "" || !filter_var($email, FILTER_VALIDATE_EMAIL) || !$isGmail) {
    $db->rollBack();
    json_out(["ok" => false, "error" => "Missing or invalid Gmail address"], 400);
  }

  $docsStmt = $db->prepare("SELECT stored_path FROM enrollment_documents WHERE enrollment_reference=?");
  $docsStmt->execute([$ref]);
  $docRows = $docsStmt->fetchAll();

  $delDocs = $db->prepare("DELETE FROM enrollment_documents WHERE enrollment_reference=?");
  $delDocs->execute([$ref]);

  $delHistory = $db->prepare("DELETE FROM enrollment_history WHERE enrollment_reference=?");
  $delHistory->execute([$ref]);

  $delEnroll = $db->prepare("DELETE FROM enrollments WHERE reference=?");
  $delEnroll->execute([$ref]);

  $db->commit();

  // Delete files from disk after committing DB changes.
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

  $fullName = trim((string)($payload["firstName"] ?? "") . " " . (string)($payload["lastName"] ?? ""));
  $subject = "Enrollment Rejected - JBS SIS";
  $bodyText = "Hello" . ($fullName ? " {$fullName}" : "") . ",\n\n";
  $bodyText .= "Your enrollment application (Reference: {$ref}) has been rejected.\n\n";
  $bodyText .= "Reason:\n{$reason}\n\n";
  $bodyText .= "If you have questions, please contact the registrar.\n\n";
  $bodyText .= "- JBS SIS";

  $emailSent = send_email($email, $subject, $bodyText);

  json_out([
    "ok" => true,
    "emailSent" => $emailSent,
    "email" => $email,
  ]);
} catch (Throwable $e) {
  $db->rollBack();
  json_out(["ok" => false, "error" => "Server error"], 500);
}
