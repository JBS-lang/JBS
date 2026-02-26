<?php
// api/enroll_list.php
require __DIR__ . "/config.php";
require_role("admin");

$db = db();
$toIso = function ($value) {
  if (!$value) return "";
  $ts = strtotime($value);
  if ($ts === false) return "";
  return date("c", $ts);
};
$rows = $db->query("SELECT * FROM enrollments ORDER BY submitted_at DESC LIMIT 500")->fetchAll();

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
      "uploadedAt" => $toIso($d["uploaded_at"]),
    ];
  }

  $histStmt->execute([$r["reference"]]);
  $history = [];
  foreach ($histStmt->fetchAll() as $h) {
    $history[] = [
      "status" => $h["status"],
      "note" => $h["note"],
      "by" => ["role" => $h["by_role"], "name" => $h["by_name"], "id" => $h["by_id"]],
      "at" => $toIso($h["at"]),
    ];
  }

  $out[] = [
    "id" => $r["reference"],
    "status" => $r["status"],
    "submittedAt" => $toIso($r["submitted_at"]),
    "updatedAt" => $toIso($r["updated_at"]),
    "approvedAt" => $toIso($r["approved_at"]),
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

json_out(["ok" => true, "items" => $out]);
