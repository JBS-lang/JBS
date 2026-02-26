<?php
// api/accounts_bulk.php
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
    INSERT INTO users
      (id, role, username, password, display_name, status, lrn, teacher_id, admin_id, department, grade_level, section, adviser, strand, semester_label, school_year, contact, email, attendance, units, curriculum, created_at, last_login_at)
    VALUES
      (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE
      id=VALUES(id),
      role=VALUES(role),
      username=VALUES(username),
      password=IF(VALUES(password) = '' OR VALUES(password) IS NULL, password, VALUES(password)),
      display_name=VALUES(display_name),
      status=VALUES(status),
      lrn=VALUES(lrn),
      teacher_id=VALUES(teacher_id),
      admin_id=VALUES(admin_id),
      department=VALUES(department),
      grade_level=VALUES(grade_level),
      section=VALUES(section),
      adviser=VALUES(adviser),
      strand=VALUES(strand),
      semester_label=VALUES(semester_label),
      school_year=VALUES(school_year),
      contact=VALUES(contact),
      email=VALUES(email),
      attendance=VALUES(attendance),
      units=VALUES(units),
      curriculum=VALUES(curriculum),
      created_at=COALESCE(VALUES(created_at), created_at),
      last_login_at=COALESCE(VALUES(last_login_at), last_login_at)
  ");

  foreach ($items as $item) {
    if (!is_array($item)) continue;
    $id = trim((string)($item["id"] ?? ""));
    $username = trim((string)($item["username"] ?? ""));
    if ($id === "" || $username === "") continue;

    $createdAt = iso_to_db($item["createdAt"] ?? null) ?: date("Y-m-d H:i:s");
    $lastLoginAt = iso_to_db($item["lastLoginAt"] ?? null);
    $lrn = trim((string)($item["lrn"] ?? ""));
    $teacherId = trim((string)($item["teacherId"] ?? ""));
    $adminId = trim((string)($item["adminId"] ?? ""));
    if ($lrn === "") $lrn = null;
    if ($teacherId === "") $teacherId = null;
    if ($adminId === "") $adminId = null;

    $stmt->execute([
      $id,
      strtolower((string)($item["role"] ?? "student")),
      $username,
      (string)($item["password"] ?? ""),
      (string)($item["displayName"] ?? $username),
      strtoupper((string)($item["status"] ?? "ACTIVE")),
      $lrn,
      $teacherId,
      $adminId,
      (string)($item["department"] ?? ""),
      (string)($item["gradeLevel"] ?? ""),
      (string)($item["section"] ?? ""),
      (string)($item["adviser"] ?? ""),
      (string)($item["strand"] ?? ""),
      (string)($item["semesterLabel"] ?? ""),
      (string)($item["schoolYear"] ?? ""),
      (string)($item["contact"] ?? ""),
      (string)($item["email"] ?? ""),
      (int)($item["attendance"] ?? 0),
      (int)($item["units"] ?? 0),
      (string)($item["curriculum"] ?? ""),
      $createdAt,
      $lastLoginAt,
    ]);
  }

  $db->commit();
  json_out(["ok" => true]);
} catch (Throwable $e) {
  $db->rollBack();
  json_out(["ok" => false, "error" => "Server error"], 500);
}
