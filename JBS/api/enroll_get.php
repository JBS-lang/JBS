<?php
// api/enroll_get.php
require __DIR__ . "/config.php";
require_role("admin");

$ref = trim((string)($_GET["ref"] ?? ""));
if ($ref === "") json_out(["ok" => false, "error" => "Missing ref"], 400);

$db = db();
$toIso = function ($value) {
  if (!$value) return "";
  $ts = strtotime($value);
  if ($ts === false) return "";
  return date("c", $ts);
};

$e = $db->prepare("SELECT * FROM enrollments WHERE reference=? LIMIT 1");
$e->execute([$ref]);
$row = $e->fetch();
if (!$row) json_out(["ok" => false, "error" => "Not found"], 404);

$data = json_decode($row["data_json"] ?: "{}", true);

$docsStmt = $db->prepare("SELECT doc_key, filename, mime, size_bytes, stored_path, (file_data IS NOT NULL) AS has_blob, uploaded_at FROM enrollment_documents WHERE enrollment_reference=?");
$docsStmt->execute([$ref]);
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
    "uploadedAt" => $toIso($d["uploaded_at"]),
  ];
}

$h = $db->prepare("SELECT status, note, by_role, by_name, by_id, at FROM enrollment_history WHERE enrollment_reference=? ORDER BY at ASC");
$h->execute([$ref]);
$history = [];
foreach ($h->fetchAll() as $x) {
  $history[] = [
    "status" => $x["status"],
    "note" => $x["note"],
    "by" => ["role" => $x["by_role"], "name" => $x["by_name"], "id" => $x["by_id"]],
    "at" => $toIso($x["at"]),
  ];
}

json_out([
  "ok" => true,
  "item" => [
    "id" => $row["reference"],
    "status" => $row["status"],
    "missingDocsMessage" => $row["missing_docs_message"],
    "submittedAt" => $toIso($row["submitted_at"]),
    "updatedAt" => $toIso($row["updated_at"]),
    "approvedAt" => $toIso($row["approved_at"]),
    "owner" => [
      "scope" => $row["owner_scope"],
      "lrn" => $row["owner_lrn"],
      "username" => $row["owner_username"],
    ],
    "data" => $data,
    "documents" => $docs,
    "history" => $history,
    "linkedAccountId" => $row["linked_account_id"],
  ]
]);
