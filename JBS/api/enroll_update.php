<?php
// api/enroll_update.php
require __DIR__ . "/config.php";
$admin = require_role("admin");

function normalize_lrn($value): string {
  return trim((string)$value);
}

function lrn_exists(PDO $db, string $lrn, string $excludeRef = ""): bool {
  if ($lrn === "") return false;

  $u = $db->prepare("SELECT 1 FROM users WHERE lrn=? LIMIT 1");
  $u->execute([$lrn]);
  if ($u->fetchColumn()) return true;

  if ($excludeRef !== "") {
    $e = $db->prepare("SELECT 1 FROM enrollments WHERE owner_lrn=? AND reference<>? LIMIT 1");
    $e->execute([$lrn, $excludeRef]);
  } else {
    $e = $db->prepare("SELECT 1 FROM enrollments WHERE owner_lrn=? LIMIT 1");
    $e->execute([$lrn]);
  }
  return (bool)$e->fetchColumn();
}

function generate_lrn(PDO $db, string $excludeRef = ""): string {
  $yearPrefix = (int)date("Y");
  $seed = ((int)$yearPrefix) * 100000000; // e.g. 202600000000

  $sql = "
    SELECT MAX(CAST(lrn AS UNSIGNED)) AS max_lrn
    FROM (
      SELECT lrn FROM users WHERE lrn REGEXP '^[0-9]{12}$'
      UNION ALL
      SELECT owner_lrn AS lrn FROM enrollments WHERE owner_lrn REGEXP '^[0-9]{12}$'
    ) t
  ";
  $row = $db->query($sql)->fetch();
  $maxLrn = (int)($row["max_lrn"] ?? 0);
  $next = max($seed, $maxLrn);

  for ($i = 0; $i < 2000; $i++) {
    $next++;
    $candidate = str_pad((string)$next, 12, "0", STR_PAD_LEFT);
    if (!lrn_exists($db, $candidate, $excludeRef)) {
      return $candidate;
    }
  }

  for ($i = 0; $i < 2000; $i++) {
    $candidate = (string)random_int(100000000000, 999999999999);
    if (!lrn_exists($db, $candidate, $excludeRef)) {
      return $candidate;
    }
  }

  throw new RuntimeException("Unable to generate unique LRN");
}

function ensure_approved_enrollment_lrn(PDO $db, string $ref): array {
  $stmt = $db->prepare("
    SELECT reference, owner_lrn, data_json, linked_account_id
    FROM enrollments
    WHERE reference=?
    LIMIT 1
    FOR UPDATE
  ");
  $stmt->execute([$ref]);
  $enrollment = $stmt->fetch();
  if (!$enrollment) {
    throw new RuntimeException("Enrollment not found");
  }

  $payload = json_decode((string)($enrollment["data_json"] ?? "{}"), true);
  if (!is_array($payload)) $payload = [];

  $ownerLrn = normalize_lrn($enrollment["owner_lrn"] ?? "");
  $dataLrn = normalize_lrn($payload["lrn"] ?? "");
  $linkedAccountId = trim((string)($enrollment["linked_account_id"] ?? ""));

  $linkedAccountLrn = "";
  if ($linkedAccountId !== "") {
    $acc = $db->prepare("SELECT id, lrn FROM users WHERE id=? LIMIT 1 FOR UPDATE");
    $acc->execute([$linkedAccountId]);
    $accRow = $acc->fetch();
    if ($accRow) {
      $linkedAccountLrn = normalize_lrn($accRow["lrn"] ?? "");
    }
  }

  $resolvedLrn = $dataLrn !== "" ? $dataLrn : ($ownerLrn !== "" ? $ownerLrn : "");
  $generated = false;
  if ($resolvedLrn === "") {
    if ($linkedAccountLrn !== "") {
      $resolvedLrn = $linkedAccountLrn;
    } else {
      $resolvedLrn = generate_lrn($db, $ref);
      $generated = true;
    }
  }

  if ($resolvedLrn !== "") {
    $needsEnrollUpdate = ($ownerLrn !== $resolvedLrn) || ($dataLrn !== $resolvedLrn);
    if ($needsEnrollUpdate) {
      $payload["lrn"] = $resolvedLrn;
      $upd = $db->prepare("UPDATE enrollments SET owner_lrn=?, data_json=?, updated_at=? WHERE reference=?");
      $upd->execute([
        $resolvedLrn,
        json_encode($payload, JSON_UNESCAPED_UNICODE),
        date("Y-m-d H:i:s"),
        $ref,
      ]);
    }

    if ($linkedAccountId !== "" && $linkedAccountLrn === "") {
      $updAcc = $db->prepare("UPDATE users SET lrn=? WHERE id=?");
      $updAcc->execute([$resolvedLrn, $linkedAccountId]);
    }
  }

  return [
    "lrn" => $resolvedLrn,
    "generated" => $generated,
  ];
}

$raw = file_get_contents("php://input");
$body = json_decode($raw ?: "{}", true);

$ref = trim((string)($body["ref"] ?? ""));
$status = isset($body["status"]) ? trim((string)$body["status"]) : "";
$note = trim((string)($body["note"] ?? ""));
$missingMsg = isset($body["missingDocsMessage"]) ? (string)$body["missingDocsMessage"] : null;
$dataPatch = $body["dataPatch"] ?? null;
$linkedAccountId = isset($body["linkedAccountId"]) ? (string)$body["linkedAccountId"] : null;

$allowed = ["PENDING","IN_REVIEW","MISSING_DOCS","APPROVED","REJECTED"];
if ($ref === "" || ($status !== "" && !in_array($status, $allowed, true))) {
  json_out(["ok" => false, "error" => "Invalid input"], 400);
}

$db = db();
$db->beginTransaction();
$resolvedLrn = "";
$generatedLrn = false;

try {
  $existsStmt = $db->prepare("SELECT reference FROM enrollments WHERE reference=? LIMIT 1");
  $existsStmt->execute([$ref]);
  if (!$existsStmt->fetch()) {
    throw new RuntimeException("Enrollment not found");
  }

  if (is_array($dataPatch) && !empty($dataPatch)) {
    $cur = $db->prepare("SELECT data_json FROM enrollments WHERE reference=? LIMIT 1");
    $cur->execute([$ref]);
    $row = $cur->fetch();
    $payload = json_decode($row["data_json"] ?? "{}", true);
    if (!is_array($payload)) $payload = [];
    foreach ($dataPatch as $k => $v) {
      $payload[$k] = $v;
    }
    $patchedLrn = normalize_lrn($payload["lrn"] ?? "");
    $updData = $db->prepare("UPDATE enrollments SET data_json=?, updated_at=? WHERE reference=?");
    $updData->execute([
      json_encode($payload, JSON_UNESCAPED_UNICODE),
      date("Y-m-d H:i:s"),
      $ref
    ]);
    if ($patchedLrn !== "") {
      $updOwner = $db->prepare("UPDATE enrollments SET owner_lrn=?, updated_at=? WHERE reference=?");
      $updOwner->execute([$patchedLrn, date("Y-m-d H:i:s"), $ref]);
    }
  }

  if ($linkedAccountId !== null) {
    $linkStmt = $db->prepare("UPDATE enrollments SET linked_account_id=?, updated_at=? WHERE reference=?");
    $linkStmt->execute([$linkedAccountId, date("Y-m-d H:i:s"), $ref]);
  }

  if ($status !== "") {
    $approvedAt = ($status === "APPROVED") ? date("Y-m-d H:i:s") : null;
    $upd = $db->prepare("UPDATE enrollments SET status=?, missing_docs_message=?, updated_at=?, approved_at=? WHERE reference=?");
    $upd->execute([
      $status,
      ($missingMsg ?? ""),
      date("Y-m-d H:i:s"),
      $approvedAt,
      $ref
    ]);

    $ins = $db->prepare("
      INSERT INTO enrollment_history
        (enrollment_reference, status, note, by_role, by_name, by_id, at)
      VALUES (?, ?, ?, 'admin', ?, ?, ?)
    ");
    $ins->execute([
      $ref,
      $status,
      $note,
      $admin["displayName"] ?? "Admin",
      $admin["adminId"] ?? "A-0001",
      date("Y-m-d H:i:s")
    ]);
  }

  if ($status === "APPROVED") {
    $lrnInfo = ensure_approved_enrollment_lrn($db, $ref);
    $resolvedLrn = (string)($lrnInfo["lrn"] ?? "");
    $generatedLrn = !empty($lrnInfo["generated"]);
  }

  $db->commit();
  json_out([
    "ok" => true,
    "lrn" => $resolvedLrn,
    "generatedLrn" => $generatedLrn,
  ]);
} catch (Throwable $e) {
  $db->rollBack();
  $msg = $e->getMessage();
  $code = stripos($msg, "not found") !== false ? 404 : 500;
  json_out(["ok" => false, "error" => $code === 404 ? "Enrollment not found" : "Server error"], $code);
}
