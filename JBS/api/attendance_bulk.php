<?php
// api/attendance_bulk.php
require __DIR__ . "/config.php";

$user = require_login();
$role = (string)($user["role"] ?? "");
if ($role !== "teacher" && $role !== "admin") {
  json_out(["ok" => false, "error" => "Forbidden"], 403);
}

$raw = file_get_contents("php://input");
$body = json_decode($raw ?: "{}", true);
$entries = $body["entries"] ?? null;

if (!is_array($entries)) {
  json_out(["ok" => false, "error" => "Invalid payload"], 400);
}

function iso_to_db_date($iso) {
  if (!$iso) return null;
  $ts = strtotime($iso);
  if ($ts === false) return null;
  return date("Y-m-d", $ts);
}

$db = db();
$db->beginTransaction();

try {
  $deleteStmt = $db->prepare(
    "DELETE FROM attendance_entries WHERE teacher_username=? AND class_key=? AND date=?"
  );
  $insertStmt = $db->prepare("
    INSERT INTO attendance_entries
      (teacher_username, class_key, class_label, subject, section, date, student_lrn, student_name, status, updated_at)
    VALUES
      (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE
      class_label=VALUES(class_label),
      subject=VALUES(subject),
      section=VALUES(section),
      student_name=VALUES(student_name),
      status=VALUES(status),
      updated_at=COALESCE(VALUES(updated_at), updated_at)
  ");

  foreach ($entries as $entry) {
    if (!is_array($entry)) continue;
    $classKey = (string)($entry["classKey"] ?? "");
    $date = iso_to_db_date($entry["date"] ?? "") ?: date("Y-m-d");
    if ($classKey === "") continue;

    $teacherUsername =
      (string)($entry["teacherUsername"] ?? $user["username"] ?? "");
    $classLabel = (string)($entry["classLabel"] ?? $classKey);
    $subject = (string)($entry["subject"] ?? "");
    $section = (string)($entry["section"] ?? "");
    $updatedAt =
      iso_to_db_date($entry["updatedAt"] ?? null) ?: date("Y-m-d");
    $updatedAt = date("Y-m-d H:i:s");

    $deleteStmt->execute([$teacherUsername, $classKey, $date]);

    $items = $entry["items"] ?? [];
    if (!is_array($items)) $items = [];
    foreach ($items as $lrn => $item) {
      if (!is_array($item)) continue;
      $insertStmt->execute([
        $teacherUsername,
        $classKey,
        $classLabel,
        $subject,
        $section,
        $date,
        (string)$lrn,
        (string)($item["student"] ?? ""),
        (string)($item["status"] ?? ""),
        $updatedAt,
      ]);
    }
  }

  $db->commit();
  json_out(["ok" => true]);
} catch (Throwable $e) {
  $db->rollBack();
  json_out(["ok" => false, "error" => "Server error"], 500);
}
