<?php
// api/activity_list.php
require __DIR__ . "/config.php";
require_role("admin");

$rows = db()->query("SELECT action, detail, by_name, at FROM admin_activity ORDER BY at DESC LIMIT 100")->fetchAll();
$toIso = function ($value) {
  if (!$value) return "";
  $ts = strtotime($value);
  if ($ts === false) return "";
  return date("c", $ts);
};
$items = [];
foreach ($rows as $r) {
  $items[] = [
    "action" => $r["action"],
    "detail" => $r["detail"],
    "by" => $r["by_name"],
    "at" => $toIso($r["at"]),
  ];
}

json_out(["ok" => true, "items" => $items]);
