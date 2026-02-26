<?php
// api/gradebook_bulk.php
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
$sessionUsername = (string)($user["username"] ?? "");

$db = db();
$db->beginTransaction();

try {
  $deleteStmt = $db->prepare("DELETE FROM gradebook_entries WHERE teacher_username=? AND class_key=? AND quarter=?");
  $insertStmt = $db->prepare("
    INSERT INTO gradebook_entries
      (teacher_username, class_key, class_label, subject, section, quarter, student_lrn, student_name, cs, exam, final, score, mark, remark, updated_at)
    VALUES
      (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE
      class_label=VALUES(class_label),
      subject=VALUES(subject),
      section=VALUES(section),
      student_name=VALUES(student_name),
      cs=VALUES(cs),
      exam=VALUES(exam),
      final=VALUES(final),
      score=VALUES(score),
      mark=VALUES(mark),
      remark=VALUES(remark),
      updated_at=COALESCE(VALUES(updated_at), updated_at)
  ");

  foreach ($entries as $entry) {
    if (!is_array($entry)) continue;
    $classKey = (string)($entry["classKey"] ?? "");
    $quarter = (string)($entry["quarter"] ?? "");
    if ($classKey === "" || $quarter === "") continue;
    $teacherUsername = trim((string)($entry["teacherUsername"] ?? $sessionUsername));
    if ($role === "teacher") {
      if ($teacherUsername === "") $teacherUsername = $sessionUsername;
      if ($teacherUsername !== $sessionUsername) {
        $db->rollBack();
        json_out(["ok" => false, "error" => "Forbidden"], 403);
      }
    }
    if ($teacherUsername === "") continue;
    $classLabel = (string)($entry["classLabel"] ?? $classKey);
    $subject = (string)($entry["subject"] ?? "");
    $section = (string)($entry["section"] ?? "");
    $updatedAt = date("Y-m-d H:i:s");

    $deleteStmt->execute([$teacherUsername, $classKey, $quarter]);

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
        $quarter,
        (string)$lrn,
        (string)($item["student"] ?? ""),
        (string)($item["cs"] ?? ""),
        (string)($item["exam"] ?? ""),
        (string)($item["final"] ?? ""),
        (string)($item["score"] ?? ""),
        (string)($item["mark"] ?? ""),
        (string)($item["remark"] ?? ""),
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
