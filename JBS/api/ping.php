<?php
// api/ping.php
require __DIR__ . "/config.php";

try {
  $db = db();
  $check = $db->query("SHOW TABLES LIKE 'users'")->fetch();
  if (!$check) {
    json_out(["ok" => false, "error" => "Schema not initialized"], 500);
  }
  json_out(["ok" => true, "time" => date("c"), "db" => true]);
} catch (Throwable $e) {
  json_out(["ok" => false, "error" => "DB unavailable"], 500);
}
