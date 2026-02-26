<?php
// api/class_delete.php
require __DIR__ . "/config.php";
require_role("admin");

$raw = file_get_contents("php://input");
$body = json_decode($raw ?: "{}", true);

$id = trim((string)($body["id"] ?? ""));
if ($id === "") {
  json_out(["ok" => false, "error" => "Missing assignment id"], 400);
}

$db = db();
try {
  $stmt = $db->prepare("DELETE FROM class_assignments WHERE id=? LIMIT 1");
  $stmt->execute([$id]);
  if ($stmt->rowCount() < 1) {
    json_out(["ok" => false, "error" => "Assignment not found"], 404);
  }
  json_out(["ok" => true]);
} catch (Throwable $e) {
  json_out(["ok" => false, "error" => "Server error"], 500);
}
