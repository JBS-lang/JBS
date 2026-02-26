<?php
// api/bootstrap.php
require __DIR__ . "/config.php";

$user = require_login();
$role = (string)($user["role"] ?? "");
$db = db();

function to_iso($value): string {
  if (!$value) return "";
  $ts = strtotime($value);
  if ($ts === false) return "";
  return date("c", $ts);
}

function map_user(array $row): array {
  return [
    "id" => $row["id"],
    "role" => $row["role"],
    "username" => $row["username"],
    "password" => $row["password"],
    "displayName" => $row["display_name"],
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
    "attendance" => $row["attendance"],
    "units" => $row["units"],
    "curriculum" => $row["curriculum"],
    "createdAt" => to_iso($row["created_at"]),
    "lastLoginAt" => to_iso($row["last_login_at"]),
  ];
}

function map_student(array $row): array {
  return [
    "id" => $row["id"],
    "role" => $row["role"],
    "username" => $row["username"],
    "displayName" => $row["display_name"],
    "status" => $row["status"],
    "lrn" => $row["lrn"],
    "gradeLevel" => $row["grade_level"],
    "section" => $row["section"],
    "adviser" => $row["adviser"],
    "strand" => $row["strand"],
    "semesterLabel" => $row["semester_label"],
    "schoolYear" => $row["school_year"],
    "contact" => $row["contact"],
    "email" => $row["email"],
  ];
}

function fetch_sections(PDO $db): array {
  $rows = $db->query("SELECT * FROM sections ORDER BY grade_level, name")->fetchAll();
  return array_map(function ($r) {
    return [
      "id" => $r["id"],
      "name" => $r["name"],
      "gradeLevel" => $r["grade_level"],
      "strand" => $r["strand"],
      "adviser" => $r["adviser"],
      "createdAt" => to_iso($r["created_at"]),
      "updatedAt" => to_iso($r["updated_at"]),
    ];
  }, $rows);
}

function fetch_assignments(PDO $db, ?array $user = null): array {
  if ($user) {
    $stmt = $db->prepare("
      SELECT * FROM class_assignments
      WHERE teacher_username=? OR (teacher_id <> '' AND teacher_id=?)
      ORDER BY schedule_days, schedule_time, subject
    ");
    $stmt->execute([(string)($user["username"] ?? ""), (string)($user["teacherId"] ?? "")]);
    $rows = $stmt->fetchAll();
  } else {
    $rows = $db->query("SELECT * FROM class_assignments ORDER BY teacher_username, schedule_days, schedule_time, subject")->fetchAll();
  }

  return array_map(function ($r) {
    return [
      "id" => $r["id"],
      "teacherUsername" => $r["teacher_username"],
      "teacherId" => $r["teacher_id"],
      "teacherName" => $r["teacher_name"],
      "subject" => $r["subject"],
      "section" => $r["section"],
      "days" => $r["schedule_days"],
      "time" => $r["schedule_time"],
      "room" => $r["room"],
      "createdAt" => to_iso($r["created_at"]),
      "updatedAt" => to_iso($r["updated_at"]),
    ];
  }, $rows);
}

function fetch_assignments_for_section(PDO $db, string $section): array {
  if ($section === "") return [];
  $stmt = $db->prepare("
    SELECT * FROM class_assignments
    WHERE section=?
    ORDER BY schedule_days, schedule_time, subject
  ");
  $stmt->execute([$section]);
  $rows = $stmt->fetchAll();

  return array_map(function ($r) {
    return [
      "id" => $r["id"],
      "teacherUsername" => $r["teacher_username"],
      "teacherId" => $r["teacher_id"],
      "teacherName" => $r["teacher_name"],
      "subject" => $r["subject"],
      "section" => $r["section"],
      "days" => $r["schedule_days"],
      "time" => $r["schedule_time"],
      "room" => $r["room"],
      "createdAt" => to_iso($r["created_at"]),
      "updatedAt" => to_iso($r["updated_at"]),
    ];
  }, $rows);
}

function fetch_teacher_sections(PDO $db, array $user): array {
  $stmt = $db->prepare("
    SELECT DISTINCT section
    FROM class_assignments
    WHERE teacher_username=? OR (teacher_id <> '' AND teacher_id=?)
  ");
  $stmt->execute([(string)($user["username"] ?? ""), (string)($user["teacherId"] ?? "")]);
  $rows = $stmt->fetchAll();
  $sections = [];
  foreach ($rows as $r) {
    $name = trim((string)($r["section"] ?? ""));
    if ($name !== "") $sections[] = $name;
  }
  $advisory = trim((string)($user["section"] ?? ""));
  if ($advisory !== "") $sections[] = $advisory;

  $seen = [];
  $unique = [];
  foreach ($sections as $name) {
    $key = strtolower(trim((string)$name));
    if ($key === "" || isset($seen[$key])) continue;
    $seen[$key] = true;
    $unique[] = trim((string)$name);
  }
  return $unique;
}

function fetch_students_for_sections(PDO $db, array $sections): array {
  if (empty($sections)) return [];
  $clauses = [];
  $params = [];
  foreach ($sections as $section) {
    $section = trim((string)$section);
    if ($section === "") continue;
    $clauses[] = "(section = ? OR section LIKE ? OR section LIKE ? OR section LIKE ?)";
    $params[] = $section;
    $params[] = $section . " %";
    $params[] = $section . "-%";
    $params[] = $section . "/%";
  }
  if (empty($clauses)) return [];
  $sql = "SELECT * FROM users WHERE role='student' AND (" . implode(" OR ", $clauses) . ") ORDER BY display_name";
  $stmt = $db->prepare($sql);
  $stmt->execute($params);
  $rows = $stmt->fetchAll();
  return array_map("map_student", $rows);
}

function fetch_activity(PDO $db): array {
  $rows = $db->query("SELECT action, detail, by_name, at FROM admin_activity ORDER BY at DESC LIMIT 100")->fetchAll();
  return array_map(function ($r) {
    return [
      "action" => $r["action"],
      "detail" => $r["detail"],
      "by" => $r["by_name"],
      "at" => to_iso($r["at"]),
    ];
  }, $rows);
}

function fetch_enrollments(PDO $db, ?string $lrn = null): array {
  if ($lrn) {
    $stmt = $db->prepare("SELECT * FROM enrollments WHERE owner_lrn=? ORDER BY submitted_at DESC LIMIT 500");
    $stmt->execute([$lrn]);
    $rows = $stmt->fetchAll();
  } else {
    $rows = $db->query("SELECT * FROM enrollments ORDER BY submitted_at DESC LIMIT 500")->fetchAll();
  }

  $docsStmt = $db->prepare("SELECT doc_key, filename, mime, size_bytes, stored_path, (file_data IS NOT NULL) AS has_blob, uploaded_at FROM enrollment_documents WHERE enrollment_reference=?");
  $histStmt = $db->prepare("SELECT status, note, by_role, by_name, by_id, at FROM enrollment_history WHERE enrollment_reference=? ORDER BY at ASC");

  $out = [];
  foreach ($rows as $r) {
    $data = json_decode($r["data_json"] ?: "{}", true);

    $docsStmt->execute([$r["reference"]]);
    $docs = [];
    foreach ($docsStmt->fetchAll() as $d) {
      $storedPath = $d["stored_path"];
      if (($storedPath === null || $storedPath === "") && !empty($d["has_blob"])) {
        $storedPath = "dbblob:" . $d["doc_key"];
      }
      $docs[$d["doc_key"]] = [
        "filename" => $d["filename"],
        "mime" => $d["mime"],
        "size" => (int)$d["size_bytes"],
        "storedPath" => $storedPath,
        "uploadedAt" => to_iso($d["uploaded_at"]),
      ];
    }

    $histStmt->execute([$r["reference"]]);
    $history = [];
    foreach ($histStmt->fetchAll() as $h) {
      $history[] = [
        "status" => $h["status"],
        "note" => $h["note"],
        "by" => ["role" => $h["by_role"], "name" => $h["by_name"], "id" => $h["by_id"]],
        "at" => to_iso($h["at"]),
      ];
    }

    $out[] = [
      "id" => $r["reference"],
      "status" => $r["status"],
      "submittedAt" => to_iso($r["submitted_at"]),
      "updatedAt" => to_iso($r["updated_at"]),
      "approvedAt" => to_iso($r["approved_at"]),
      "owner" => [
        "scope" => $r["owner_scope"],
        "lrn" => $r["owner_lrn"],
        "username" => $r["owner_username"],
      ],
      "data" => $data,
      "documents" => $docs,
      "missingDocsMessage" => $r["missing_docs_message"],
      "history" => $history,
      "linkedAccountId" => $r["linked_account_id"],
    ];
  }
  return $out;
}

function fetch_gradebook(PDO $db, ?string $teacher = null): array {
  if ($teacher) {
    $stmt = $db->prepare("SELECT * FROM gradebook_entries WHERE teacher_username=? ORDER BY updated_at DESC");
    $stmt->execute([$teacher]);
    $rows = $stmt->fetchAll();
  } else {
    $rows = $db->query("SELECT * FROM gradebook_entries ORDER BY updated_at DESC")->fetchAll();
  }

  $map = [];
  foreach ($rows as $r) {
    $key = ($r["teacher_username"] ?? "") . "|" . $r["class_key"] . "|" . $r["quarter"];
    if (!isset($map[$key])) {
      $map[$key] = [
        "teacherUsername" => $r["teacher_username"],
        "classKey" => $r["class_key"],
        "classLabel" => $r["class_label"] ?: $r["class_key"],
        "subject" => $r["subject"],
        "section" => $r["section"],
        "quarter" => $r["quarter"],
        "updatedAt" => to_iso($r["updated_at"]),
        "items" => [],
      ];
    }
    $map[$key]["items"][$r["student_lrn"]] = [
      "student" => $r["student_name"],
      "cs" => $r["cs"],
      "exam" => $r["exam"],
      "final" => $r["final"],
      "score" => $r["score"],
      "mark" => $r["mark"],
      "remark" => $r["remark"],
    ];
    $rowTime = to_iso($r["updated_at"]);
    if ($rowTime && $rowTime > $map[$key]["updatedAt"]) {
      $map[$key]["updatedAt"] = $rowTime;
    }
  }

  return ["entries" => array_values($map)];
}

function fetch_gradebook_for_student(PDO $db, string $lrn): array {
  $lrn = trim($lrn);
  if ($lrn === "") return ["entries" => []];

  $stmt = $db->prepare("SELECT * FROM gradebook_entries WHERE student_lrn=? ORDER BY updated_at DESC");
  $stmt->execute([$lrn]);
  $rows = $stmt->fetchAll();

  $map = [];
  foreach ($rows as $r) {
    $key = ($r["teacher_username"] ?? "") . "|" . $r["class_key"] . "|" . $r["quarter"];
    if (!isset($map[$key])) {
      $map[$key] = [
        "teacherUsername" => $r["teacher_username"],
        "classKey" => $r["class_key"],
        "classLabel" => $r["class_label"] ?: $r["class_key"],
        "subject" => $r["subject"],
        "section" => $r["section"],
        "quarter" => $r["quarter"],
        "updatedAt" => to_iso($r["updated_at"]),
        "items" => [],
      ];
    }
    $map[$key]["items"][$r["student_lrn"]] = [
      "student" => $r["student_name"],
      "cs" => $r["cs"],
      "exam" => $r["exam"],
      "final" => $r["final"],
      "score" => $r["score"],
      "mark" => $r["mark"],
      "remark" => $r["remark"],
    ];
    $rowTime = to_iso($r["updated_at"]);
    if ($rowTime && $rowTime > $map[$key]["updatedAt"]) {
      $map[$key]["updatedAt"] = $rowTime;
    }
  }

  return ["entries" => array_values($map)];
}

function fetch_attendance(PDO $db, ?string $teacher = null, ?string $student = null): array {
  if ($teacher) {
    $stmt = $db->prepare("SELECT * FROM attendance_entries WHERE teacher_username=? ORDER BY date DESC, class_key");
    $stmt->execute([$teacher]);
    $rows = $stmt->fetchAll();
  } elseif ($student) {
    $stmt = $db->prepare("SELECT * FROM attendance_entries WHERE student_lrn=? ORDER BY date DESC, class_key");
    $stmt->execute([$student]);
    $rows = $stmt->fetchAll();
  } else {
    $rows = $db->query("SELECT * FROM attendance_entries ORDER BY date DESC, class_key")->fetchAll();
  }

  $map = [];
  foreach ($rows as $r) {
    $key = ($r["teacher_username"] ?? "") . "|" . $r["class_key"] . "|" . $r["date"];
    if (!isset($map[$key])) {
      $map[$key] = [
        "teacherUsername" => $r["teacher_username"],
        "classKey" => $r["class_key"],
        "classLabel" => $r["class_label"] ?: $r["class_key"],
        "subject" => $r["subject"],
        "section" => $r["section"],
        "date" => $r["date"],
        "updatedAt" => to_iso($r["updated_at"]),
        "items" => [],
      ];
    }
    $map[$key]["items"][$r["student_lrn"]] = [
      "student" => $r["student_name"],
      "status" => $r["status"],
    ];
    $rowTime = to_iso($r["updated_at"]);
    if ($rowTime && $rowTime > $map[$key]["updatedAt"]) {
      $map[$key]["updatedAt"] = $rowTime;
    }
  }

  return ["entries" => array_values($map)];
}

$out = ["ok" => true, "user" => $user];

if ($role === "admin") {
  $users = $db->query("SELECT * FROM users ORDER BY role, display_name")->fetchAll();
  $out["accounts"] = array_map("map_user", $users);
  $out["sections"] = fetch_sections($db);
  $out["assignments"] = fetch_assignments($db, null);
  $out["enrollments"] = fetch_enrollments($db, null);
  $out["activity"] = fetch_activity($db);
  $out["gradebook"] = fetch_gradebook($db, null);
} elseif ($role === "teacher") {
  $out["gradebook"] = fetch_gradebook($db, (string)$user["username"]);
  $out["attendance"] = fetch_attendance($db, (string)$user["username"]);
  $out["sections"] = fetch_sections($db);
  $out["assignments"] = fetch_assignments($db, $user);
  $teacherSections = fetch_teacher_sections($db, $user);
  $out["students"] = fetch_students_for_sections($db, $teacherSections);
} elseif ($role === "student") {
  $out["gradebook"] = fetch_gradebook_for_student($db, (string)($user["lrn"] ?? ""));
  $out["attendance"] = fetch_attendance($db, null, (string)($user["lrn"] ?? ""));
  $out["assignments"] = fetch_assignments_for_section(
    $db,
    (string)($user["section"] ?? "")
  );
  $out["enrollments"] = fetch_enrollments($db, (string)($user["lrn"] ?? ""));
}

json_out($out);
