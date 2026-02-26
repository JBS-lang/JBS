<?php
// api/classes_bulk.php
require __DIR__ . "/config.php";
require_role("admin");

$raw = file_get_contents("php://input");
$body = json_decode($raw ?: "{}", true);
$items = $body["items"] ?? null;

if (!is_array($items)) {
  json_out(["ok" => false, "error" => "Invalid payload"], 400);
}

function iso_to_db($iso) {
  if (!$iso) return null;
  $ts = strtotime($iso);
  if ($ts === false) return null;
  return date("Y-m-d H:i:s", $ts);
}

$db = db();
$db->beginTransaction();

try {
  $stmt = $db->prepare("
    INSERT INTO class_assignments
      (id, teacher_username, teacher_id, teacher_name, subject, section, schedule_days, schedule_time, room, created_at, updated_at)
    VALUES
      (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE
      teacher_username=VALUES(teacher_username),
      teacher_id=VALUES(teacher_id),
      teacher_name=VALUES(teacher_name),
      subject=VALUES(subject),
      section=VALUES(section),
      schedule_days=VALUES(schedule_days),
      schedule_time=VALUES(schedule_time),
      room=VALUES(room),
      updated_at=COALESCE(VALUES(updated_at), updated_at)
  ");

  foreach ($items as $item) {
    if (!is_array($item)) continue;
    $id = trim((string)($item["id"] ?? ""));
    $teacherUsername = trim((string)($item["teacherUsername"] ?? ""));
    $subject = trim((string)($item["subject"] ?? ""));
    $section = trim((string)($item["section"] ?? ""));
    $days = trim((string)($item["days"] ?? ""));
    $time = trim((string)($item["time"] ?? ""));

    if ($id === "" || $teacherUsername === "" || $subject === "" || $section === "" || $days === "" || $time === "") {
      continue;
    }

    $createdAt = iso_to_db($item["createdAt"] ?? null) ?: date("Y-m-d H:i:s");
    $updatedAt = iso_to_db($item["updatedAt"] ?? null) ?: date("Y-m-d H:i:s");

    $stmt->execute([
      $id,
      $teacherUsername,
      (string)($item["teacherId"] ?? ""),
      (string)($item["teacherName"] ?? ""),
      $subject,
      $section,
      $days,
      $time,
      (string)($item["room"] ?? ""),
      $createdAt,
      $updatedAt,
    ]);
  }

  $db->commit();
  json_out(["ok" => true]);
} catch (Throwable $e) {
  $db->rollBack();
  json_out(["ok" => false, "error" => "Server error"], 500);
}
