<?php
// api/logout.php
require __DIR__ . "/config.php";
session_destroy();
json_out(["ok" => true]);
