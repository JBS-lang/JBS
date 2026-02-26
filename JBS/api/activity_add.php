<?php
// api/activity_add.php
require __DIR__ . "/config.php";
$admin = require_role("admin");

$raw = file_get_contents("php://input");
$body = json_decode($raw ?: "{}", true);
$action = trim((string)($body["action"] ?? "Update"));
$detail = trim((string)($body["detail"] ?? ""));
$by = trim((string)($body["by"] ?? "")) ?: ($admin["displayName"] ?? "Admin");

if ($action === "") $action = "Update";

$stmt = db()->prepare("INSERT INTO admin_activity (action, detail, by_name, at) VALUES (?, ?, ?, ?)");
$stmt->execute([$action, $detail, $by, date("Y-m-d H:i:s")]);

json_out(["ok" => true]);

