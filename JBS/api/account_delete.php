<?php
// api/account_delete.php
require __DIR__ . "/config.php";

$admin = require_role("admin");

$raw = file_get_contents("php://input");
$body = json_decode($raw ?: "{}", true);

$id = trim((string)($body["id"] ?? ""));
$username = trim((string)($body["username"] ?? ""));

if ($id === "" && $username === "") {
  json_out(["ok" => false, "error" => "Missing account id or username"], 400);
}

if ($username !== "" && $username === ($admin["username"] ?? "")) {
  json_out(["ok" => false, "error" => "Cannot delete current account"], 403);
}
if ($id !== "" && $id === ($admin["adminId"] ?? "")) {
  json_out(["ok" => false, "error" => "Cannot delete current account"], 403);
}

$db = db();
try {
  if ($id !== "") {
    $stmt = $db->prepare("DELETE FROM users WHERE id=? LIMIT 1");
    $stmt->execute([$id]);
  } else {
    $stmt = $db->prepare("DELETE FROM users WHERE username=? LIMIT 1");
    $stmt->execute([$username]);
  }

  if ($stmt->rowCount() < 1) {
    json_out(["ok" => false, "error" => "Account not found"], 404);
  }

  json_out(["ok" => true]);
} catch (Throwable $e) {
  json_out(["ok" => false, "error" => "Server error"], 500);
}
