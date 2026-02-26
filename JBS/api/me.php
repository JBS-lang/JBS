<?php
// api/me.php
require __DIR__ . "/config.php";

$u = require_login();

try {
  $db = db();
  $stmt = $db->prepare("SELECT * FROM users WHERE username=? LIMIT 1");
  $stmt->execute([(string)($u["username"] ?? "")]);
  $row = $stmt->fetch();

  if ($row) {
    $user = [
      "username" => $row["username"],
      "displayName" => $row["display_name"],
      "role" => $row["role"],
      "status" => $row["status"],
      "lrn" => $row["lrn"],
      "teacherId" => $row["teacher_id"],
      "adminId" => $row["admin_id"],
      "department" => $row["department"],
      "gradeLevel" => $row["grade_level"],
      "section" => $row["section"],
      "adviser" => $row["adviser"],
      "strand" => $row["strand"],
      "semesterLabel" => $row["semester_label"],
      "schoolYear" => $row["school_year"],
      "contact" => $row["contact"],
      "email" => $row["email"],
      "attendance" => (int)($row["attendance"] ?? 0),
      "units" => (int)($row["units"] ?? 0),
      "curriculum" => $row["curriculum"],
    ];

    $_SESSION["user"] = $user;
    json_out(["ok" => true, "user" => $user]);
  }
} catch (Throwable $e) {
  // fall back to session user
}

json_out(["ok" => true, "user" => $u]);
