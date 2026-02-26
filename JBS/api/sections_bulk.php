<?php
// api/sections_bulk.php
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
    INSERT INTO sections
      (name, grade_level, strand, adviser, created_at, updated_at)
    VALUES
      (?, ?, ?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE
      grade_level=VALUES(grade_level),
      strand=VALUES(strand),
      adviser=VALUES(adviser),
      updated_at=COALESCE(VALUES(updated_at), updated_at)
  ");

  foreach ($items as $item) {
    if (!is_array($item)) continue;
    $name = trim((string)($item["name"] ?? $item["section"] ?? ""));
    if ($name === "") continue;
    $createdAt = iso_to_db($item["createdAt"] ?? null) ?: date("Y-m-d H:i:s");
    $updatedAt = iso_to_db($item["updatedAt"] ?? null) ?: date("Y-m-d H:i:s");
    $stmt->execute([
      $name,
      (string)($item["gradeLevel"] ?? ""),
      (string)($item["strand"] ?? ""),
      (string)($item["adviser"] ?? ""),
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
