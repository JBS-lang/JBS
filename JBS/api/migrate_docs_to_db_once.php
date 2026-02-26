<?php
// api/migrate_docs_to_db_once.php
// One-time CLI migration: move legacy uploads/docs files into enrollment_documents.file_data
// and clean up migrated files from disk.
declare(strict_types=1);

if (PHP_SAPI !== "cli") {
  http_response_code(403);
  exit("CLI only.\n");
}

$_SERVER["REQUEST_METHOD"] = $_SERVER["REQUEST_METHOD"] ?? "CLI";
require __DIR__ . "/config.php";

function cli_out(string $message = ""): void {
  fwrite(STDOUT, $message . PHP_EOL);
}

function cli_err(string $message): void {
  fwrite(STDERR, $message . PHP_EOL);
}

function usage_and_exit(int $code = 0): void {
  $usage = <<<TXT
Usage:
  php api/migrate_docs_to_db_once.php [--dry-run] [--keep-files] [--purge-orphans]

Options:
  --dry-run       Show what would be migrated without changing DB/files.
  --keep-files    Migrate DB rows but do not delete migrated files from disk.
  --purge-orphans Delete any remaining files still in uploads/docs after migration.
  --help          Show this help.

What it does:
  - Reads rows from enrollment_documents with stored_path values.
  - Loads file bytes from uploads/docs/* into enrollment_documents.file_data.
  - Sets stored_path = NULL for migrated rows (and for rows already blob-backed).
  - Deletes migrated files from uploads/docs unless --keep-files is used.
  - Optionally deletes leftover orphan files with --purge-orphans.
TXT;
  cli_out($usage);
  exit($code);
}

function normalize_path_for_compare(string $path): string {
  $normalized = str_replace("\\", "/", $path);
  if (DIRECTORY_SEPARATOR === "\\") {
    $normalized = strtolower($normalized);
  }
  return rtrim($normalized, "/");
}

function path_within(string $path, string $base): bool {
  $p = normalize_path_for_compare($path);
  $b = normalize_path_for_compare($base);
  return $p === $b || strncmp($p, $b . "/", strlen($b) + 1) === 0;
}

function list_files_in_dir(string $dirPath): array {
  if (!is_dir($dirPath)) return [];
  $files = [];
  foreach (new DirectoryIterator($dirPath) as $item) {
    if ($item->isDot() || !$item->isFile()) continue;
    $real = $item->getRealPath();
    if (!$real) continue;
    $files[$real] = $real;
  }
  ksort($files, SORT_NATURAL | SORT_FLAG_CASE);
  return array_values($files);
}

$args = array_slice($argv ?? [], 1);
$opts = [
  "dryRun" => false,
  "keepFiles" => false,
  "purgeOrphans" => false,
];

foreach ($args as $arg) {
  if ($arg === "--dry-run") {
    $opts["dryRun"] = true;
    continue;
  }
  if ($arg === "--keep-files") {
    $opts["keepFiles"] = true;
    continue;
  }
  if ($arg === "--purge-orphans") {
    $opts["purgeOrphans"] = true;
    continue;
  }
  if ($arg === "--help" || $arg === "-h") {
    usage_and_exit(0);
  }
  cli_err("Unknown option: {$arg}");
  usage_and_exit(1);
}

$uploadsDir = __DIR__ . "/../uploads";
$docsDir = __DIR__ . "/../uploads/docs";
$uploadsRoot = realpath($uploadsDir);
$docsRoot = realpath($docsDir);

cli_out("Legacy enrollment documents -> DB migration");
cli_out(str_repeat("-", 52));
cli_out("Mode: " . ($opts["dryRun"] ? "DRY RUN" : "LIVE"));
cli_out("Docs folder: " . ($docsRoot ?: $docsDir));
cli_out("");

if (!$uploadsRoot) {
  cli_err("Uploads directory not found: {$uploadsDir}");
  exit(1);
}

if (!$docsRoot) {
  cli_out("No uploads/docs directory found. Nothing to migrate.");
  exit(0);
}

try {
  $db = db();
} catch (Throwable $e) {
  cli_err("DB connection failed.");
  exit(1);
}

$select = $db->query("
  SELECT
    id,
    enrollment_reference,
    doc_key,
    filename,
    size_bytes,
    stored_path,
    (file_data IS NOT NULL) AS has_blob
  FROM enrollment_documents
  ORDER BY id ASC
");
$rows = $select ? $select->fetchAll() : [];

if (!is_array($rows)) {
  cli_err("Unable to read enrollment_documents rows.");
  exit(1);
}

$updateBlob = $db->prepare("
  UPDATE enrollment_documents
  SET file_data=?, size_bytes=?, stored_path=NULL
  WHERE id=?
");
$updateFinalize = $db->prepare("
  UPDATE enrollment_documents
  SET stored_path=NULL
  WHERE id=?
");

$stats = [
  "rowsScanned" => 0,
  "rowsWithPath" => 0,
  "migrated" => 0,
  "finalizedExistingBlob" => 0,
  "skippedNoPath" => 0,
  "skippedOutsideDocs" => 0,
  "missingFiles" => 0,
  "readErrors" => 0,
  "dbErrors" => 0,
  "deletedFiles" => 0,
  "deleteErrors" => 0,
  "orphanDeleted" => 0,
];

$migratedFilePaths = [];

foreach ($rows as $row) {
  $stats["rowsScanned"]++;
  $id = (int)($row["id"] ?? 0);
  $ref = (string)($row["enrollment_reference"] ?? "");
  $docKey = (string)($row["doc_key"] ?? "");
  $storedPath = trim((string)($row["stored_path"] ?? ""));
  $hasBlob = !empty($row["has_blob"]);

  if ($storedPath === "") {
    $stats["skippedNoPath"]++;
    continue;
  }
  $stats["rowsWithPath"]++;

  $candidate = realpath(__DIR__ . "/../" . ltrim($storedPath, "/\\"));
  if (!$candidate || !is_file($candidate)) {
    if ($hasBlob) {
      cli_out("[FINALIZE] #{$id} {$ref} {$docKey} (blob exists, disk file missing) -> clear stored_path");
      if (!$opts["dryRun"]) {
        try {
          $updateFinalize->execute([$id]);
        } catch (Throwable $e) {
          $stats["dbErrors"]++;
          cli_err("  DB error while finalizing row #{$id}");
          continue;
        }
      }
      $stats["finalizedExistingBlob"]++;
    } else {
      $stats["missingFiles"]++;
      cli_err("[MISSING] #{$id} {$ref} {$docKey} -> {$storedPath}");
    }
    continue;
  }

  if (!path_within($candidate, $docsRoot)) {
    $stats["skippedOutsideDocs"]++;
    cli_err("[SKIP] #{$id} {$ref} {$docKey} path is outside uploads/docs: {$candidate}");
    continue;
  }

  if ($hasBlob) {
    cli_out("[FINALIZE] #{$id} {$ref} {$docKey} (blob exists) -> clear stored_path" . ($opts["keepFiles"] ? "" : " + delete file"));
    if (!$opts["dryRun"]) {
      try {
        $updateFinalize->execute([$id]);
      } catch (Throwable $e) {
        $stats["dbErrors"]++;
        cli_err("  DB error while finalizing row #{$id}");
        continue;
      }
    }
    $stats["finalizedExistingBlob"]++;
    $migratedFilePaths[$candidate] = $candidate;
  } else {
    $bytes = @file_get_contents($candidate);
    if ($bytes === false) {
      $stats["readErrors"]++;
      cli_err("[READ ERR] #{$id} {$ref} {$docKey} -> {$candidate}");
      continue;
    }
    $actualSize = filesize($candidate);
    if ($actualSize === false) {
      $actualSize = strlen($bytes);
    }

    cli_out("[MIGRATE] #{$id} {$ref} {$docKey} -> {$storedPath} (" . (int)$actualSize . " bytes)");
    if (!$opts["dryRun"]) {
      try {
        $db->beginTransaction();
        $updateBlob->bindValue(1, $bytes, PDO::PARAM_LOB);
        $updateBlob->bindValue(2, (int)$actualSize, PDO::PARAM_INT);
        $updateBlob->bindValue(3, $id, PDO::PARAM_INT);
        $updateBlob->execute();
        $db->commit();
      } catch (Throwable $e) {
        if ($db->inTransaction()) {
          $db->rollBack();
        }
        $stats["dbErrors"]++;
        cli_err("  DB error while migrating row #{$id}");
        continue;
      }
    }
    $stats["migrated"]++;
    $migratedFilePaths[$candidate] = $candidate;
  }

  if (!$opts["dryRun"] && !$opts["keepFiles"]) {
    if (@unlink($candidate)) {
      $stats["deletedFiles"]++;
    } else {
      $stats["deleteErrors"]++;
      cli_err("  Warning: migrated row updated but file delete failed: {$candidate}");
    }
  }
}

$remainingFiles = list_files_in_dir($docsRoot);
if ($opts["purgeOrphans"] && !$opts["dryRun"] && !$opts["keepFiles"] && !empty($remainingFiles)) {
  cli_out("");
  cli_out("Purging remaining files in uploads/docs (orphans / leftovers)...");
  foreach ($remainingFiles as $filePath) {
    if (@unlink($filePath)) {
      $stats["orphanDeleted"]++;
      cli_out("[PURGE] " . basename($filePath));
    } else {
      $stats["deleteErrors"]++;
      cli_err("[PURGE ERR] " . $filePath);
    }
  }
  $remainingFiles = list_files_in_dir($docsRoot);
}

if (!$opts["dryRun"] && !$opts["keepFiles"] && is_dir($docsRoot)) {
  $postFiles = list_files_in_dir($docsRoot);
  if (count($postFiles) === 0) {
    @rmdir($docsRoot);
  }
}

cli_out("");
cli_out("Summary");
cli_out(str_repeat("-", 52));
cli_out("Rows scanned:                 " . $stats["rowsScanned"]);
cli_out("Rows with stored_path:        " . $stats["rowsWithPath"]);
cli_out("Migrated to DB blob:          " . $stats["migrated"]);
cli_out("Finalized existing blobs:     " . $stats["finalizedExistingBlob"]);
cli_out("Skipped (no path):            " . $stats["skippedNoPath"]);
cli_out("Skipped (outside uploads/docs): " . $stats["skippedOutsideDocs"]);
cli_out("Missing files:                " . $stats["missingFiles"]);
cli_out("Read errors:                  " . $stats["readErrors"]);
cli_out("DB errors:                    " . $stats["dbErrors"]);
cli_out("Deleted migrated files:       " . $stats["deletedFiles"]);
cli_out("Deleted orphan files:         " . $stats["orphanDeleted"]);
cli_out("Delete errors:                " . $stats["deleteErrors"]);

$remainingFiles = is_dir($docsRoot) ? list_files_in_dir($docsRoot) : [];
cli_out("Remaining files in uploads/docs: " . count($remainingFiles));
if (!empty($remainingFiles)) {
  $preview = array_slice($remainingFiles, 0, 10);
  foreach ($preview as $f) {
    cli_out("  - " . basename($f));
  }
  if (count($remainingFiles) > count($preview)) {
    cli_out("  ... +" . (count($remainingFiles) - count($preview)) . " more");
  }
  if (!$opts["purgeOrphans"] && !$opts["keepFiles"]) {
    cli_out("");
    cli_out("Tip: rerun with --purge-orphans to remove remaining files in uploads/docs.");
  }
}

if ($opts["dryRun"]) {
  cli_out("");
  cli_out("Dry run only: no DB rows or files were changed.");
}

exit(($stats["dbErrors"] > 0 || $stats["readErrors"] > 0) ? 2 : 0);

