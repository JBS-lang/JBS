<?php
// api/section_delete.php
require __DIR__ . "/config.php";

require_role("admin");

$raw = file_get_contents("php://input");
$body = json_decode($raw ?: "{}", true);

$name = trim((string)($body["name"] ?? ""));
if ($name === "") {
  json_out(["ok" => false, "error" => "Missing section name"], 400);
}

$db = db();

// Prevent deletion when students or class assignments are still tied to the section.
$stmt = $db->prepare("SELECT COUNT(*) AS cnt FROM users WHERE section=?");
$stmt->execute([$name]);
$studentCount = (int)($stmt->fetch()["cnt"] ?? 0);

$stmt = $db->prepare("SELECT COUNT(*) AS cnt FROM class_assignments WHERE section=?");
$stmt->execute([$name]);
$assignmentCount = (int)($stmt->fetch()["cnt"] ?? 0);

if ($studentCount > 0 || $assignmentCount > 0) {
  json_out(
    [
      "ok" => false,
      "error" => "Section has assigned students or class schedules.",
      "students" => $studentCount,
      "assignments" => $assignmentCount,
    ],
    409
  );
}

$del = $db->prepare("DELETE FROM sections WHERE name=? LIMIT 1");
$del->execute([$name]);

json_out(["ok" => true]);
