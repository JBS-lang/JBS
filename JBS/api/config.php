<?php
// api/config.php
declare(strict_types=1);

session_start();

header("Access-Control-Allow-Origin: *"); // ok for localhost demo; tighten later
header("Access-Control-Allow-Headers: Content-Type");
header("Access-Control-Allow-Methods: GET,POST,OPTIONS");

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
  exit;
}

date_default_timezone_set("Asia/Manila");

function load_env_file(string $path, bool $override = false): void {
  if (!is_file($path)) return;
  $lines = file($path, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES);
  if (!$lines) return;
  foreach ($lines as $line) {
    $line = trim($line);
    if ($line === "" || $line[0] === "#") continue;
    $parts = explode("=", $line, 2);
    if (count($parts) !== 2) continue;
    $key = trim($parts[0]);
    $val = trim($parts[1]);
    if ($key === "") continue;
    $val = trim($val, " \t\n\r\0\x0B\"'");
    if ($override || getenv($key) === false) {
      putenv("{$key}={$val}");
      $_ENV[$key] = $val;
    }
  }
}

$rootEnv = realpath(__DIR__ . "/../.env");
if ($rootEnv) load_env_file($rootEnv, false);
load_env_file(__DIR__ . "/.env", true);

function env_value(string $key, ?string $fallback = null): string {
  $val = getenv($key);
  if ($val === false || $val === "") {
    if ($fallback) {
      $val = getenv($fallback);
    }
  }
  if ($val === false || $val === null) return "";
  return (string)$val;
}

function log_mail_error(string $message): void {
  error_log("[MAIL] " . $message);
  $logDir = __DIR__ . "/logs";
  if (!is_dir($logDir)) {
    @mkdir($logDir, 0775, true);
  }
  $line = date("Y-m-d H:i:s") . " " . $message . PHP_EOL;
  @file_put_contents($logDir . "/mail.log", $line, FILE_APPEND);
}

function db(): PDO {
  static $pdo = null;
  if ($pdo) return $pdo;

  $host = env_value("DB_HOST") ?: "127.0.0.1";
  $dbname = env_value("DB_NAME") ?: "jbs_sis";
  $user = env_value("DB_USER") ?: "root";
  $pass = env_value("DB_PASS") ?: ""; // default XAMPP

  $dsn = "mysql:host={$host};dbname={$dbname};charset=utf8mb4";
  $pdo = new PDO($dsn, $user, $pass, [
    PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
    PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
  ]);

  ensure_enrollment_document_storage_schema($pdo);
  ensure_demo_login_accounts($pdo);

  return $pdo;
}

function table_exists(PDO $db, string $table): bool {
  $stmt = $db->prepare("SHOW TABLES LIKE ?");
  $stmt->execute([$table]);
  return (bool)$stmt->fetchColumn();
}

function column_info(PDO $db, string $table, string $column): ?array {
  $safeTable = str_replace("`", "``", $table);
  $stmt = $db->prepare("SHOW COLUMNS FROM `{$safeTable}` LIKE ?");
  $stmt->execute([$column]);
  $row = $stmt->fetch();
  return $row ?: null;
}

function ensure_enrollment_document_storage_schema(PDO $db): void {
  // Enrollment tables come from schema.sql. If they do not exist yet, skip migration.
  if (!table_exists($db, "enrollment_documents")) {
    return;
  }

  $db->exec(
    "CREATE TABLE IF NOT EXISTS upload_temp_documents (
      token VARCHAR(64) NOT NULL,
      doc_key VARCHAR(40) NOT NULL,
      filename VARCHAR(160) NOT NULL,
      mime VARCHAR(80) NOT NULL,
      size_bytes INT DEFAULT 0,
      file_data LONGBLOB NOT NULL,
      owner_scope VARCHAR(20) DEFAULT NULL,
      owner_id VARCHAR(80) DEFAULT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (token),
      KEY idx_upload_temp_created_at (created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"
  );

  if (!column_info($db, "enrollment_documents", "file_data")) {
    $db->exec("ALTER TABLE enrollment_documents ADD COLUMN file_data LONGBLOB NULL AFTER stored_path");
  }

  $storedPathCol = column_info($db, "enrollment_documents", "stored_path");
  if ($storedPathCol && strtoupper((string)($storedPathCol["Null"] ?? "NO")) !== "YES") {
    $db->exec("ALTER TABLE enrollment_documents MODIFY stored_path VARCHAR(255) NULL");
  }
}

function ensure_demo_login_accounts(PDO $db): void {
  // Ensure basic demo logins exist for local/demo use without overwriting real accounts.
  if (!table_exists($db, "users")) return;

  try {
    $existsStmt = $db->prepare("SELECT 1 FROM users WHERE username=? OR id=? LIMIT 1");
    $stmt = $db->prepare(
      "INSERT INTO users (
        id, role, username, password, display_name, status,
        lrn, teacher_id, admin_id, department,
        grade_level, section, adviser, strand, semester_label, school_year,
        contact, email, created_at, last_login_at
      ) VALUES (
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?
      )"
    );

    $now = date("Y-m-d H:i:s");
    $demoPassword = password_hash("12345", PASSWORD_DEFAULT);

    $rows = [
      [
        "A-0001", "admin", "admin", $demoPassword, "Admin Demo", "ACTIVE",
        null, null, "A-0001", "Administration",
        null, null, null, null, null, "2025-2026",
        "09170000001", "admin.demo@salaynhs.local", $now, null,
      ],
      [
        "T-0001", "teacher", "teacher", $demoPassword, "Teacher Demo", "ACTIVE",
        null, "T-0001", null, "SHS",
        null, null, null, null, null, "2025-2026",
        "09170000002", "teacher.demo@salaynhs.local", $now, null,
      ],
      [
        "S-0003", "student", "student", $demoPassword, "Student Demo", "ACTIVE",
        "123456789014", null, null, null,
        "11", "11-HUMSS A", "M. Cruz", "HUMSS", "2nd Semester", "2025-2026",
        "09170000003", "student.demo@salaynhs.local", $now, null,
      ],
    ];

    foreach ($rows as $row) {
      $existsStmt->execute([(string)$row[2], (string)$row[0]]);
      if ($existsStmt->fetchColumn()) {
        continue;
      }
      $stmt->execute($row);
    }
  } catch (Throwable $e) {
    error_log("[DEMO SEED] " . $e->getMessage());
  }
}

function json_out($data, int $code = 200): void {
  http_response_code($code);
  header("Content-Type: application/json; charset=utf-8");
  echo json_encode($data);
  exit;
}

function require_login(): array {
  if (!isset($_SESSION["user"])) {
    json_out(["ok" => false, "error" => "Not authenticated"], 401);
  }
  return $_SESSION["user"];
}

function require_role(string $role): array {
  $u = require_login();
  if (($u["role"] ?? "") !== $role) {
    json_out(["ok" => false, "error" => "Forbidden"], 403);
  }
  return $u;
}

function smtp_send(string $to, string $subject, string $body, string $from, string $fromName, ?string &$error = null): bool {
  $error = null;
  $mailer = strtolower(trim(env_value("MAIL_MAILER")));
  $host = env_value("SMTP_HOST", "MAIL_HOST");
  if ($host === "" && $mailer !== "smtp") return false;
  if ($host === "") return false;

  $port = (int)(env_value("SMTP_PORT", "MAIL_PORT") ?: 587);
  $secure = strtolower(trim(env_value("SMTP_SECURE", "MAIL_ENCRYPTION") ?: "tls"));
  $user = env_value("SMTP_USER", "MAIL_USERNAME");
  $pass = env_value("SMTP_PASS", "MAIL_PASSWORD");

  $target = ($secure === "ssl") ? "ssl://{$host}:{$port}" : "{$host}:{$port}";
  $fp = @stream_socket_client($target, $errno, $errstr, 10);
  if (!$fp) {
    $error = "SMTP connect failed ({$errno}): {$errstr}";
    return false;
  }
  stream_set_timeout($fp, 10);

  $read = static function () use ($fp): string {
    $data = "";
    while (!feof($fp)) {
      $line = fgets($fp, 515);
      if ($line === false) break;
      $data .= $line;
      if (preg_match("/^\\d{3} /", $line)) break;
    }
    return $data;
  };

  $send = static function (string $line) use ($fp): void {
    fwrite($fp, $line . "\r\n");
  };

  $lastResponse = "";
  $expect = static function (array $codes) use ($read, &$lastResponse): bool {
    $lastResponse = $read();
    if ($lastResponse === "") return false;
    $code = (int)substr($lastResponse, 0, 3);
    return in_array($code, $codes, true);
  };

  $fail = static function (string $stage) use (&$error, &$lastResponse): void {
    $trimmed = trim($lastResponse);
    $error = $trimmed ? "SMTP {$stage} failed: {$trimmed}" : "SMTP {$stage} failed.";
  };

  if (!$expect([220])) {
    $fail("greeting");
    return false;
  }

  $send("EHLO localhost");
  if (!$expect([250])) {
    $fail("EHLO");
    return false;
  }

  if ($secure === "tls") {
    $send("STARTTLS");
    if (!$expect([220])) {
      $fail("STARTTLS");
      return false;
    }
    $cryptoMethod = null;
    if (defined("STREAM_CRYPTO_METHOD_TLS_CLIENT")) {
      $cryptoMethod = STREAM_CRYPTO_METHOD_TLS_CLIENT;
    } elseif (defined("STREAM_CRYPTO_METHOD_TLSv1_2_CLIENT")) {
      $cryptoMethod = STREAM_CRYPTO_METHOD_TLSv1_2_CLIENT;
    } elseif (defined("STREAM_CRYPTO_METHOD_TLSv1_1_CLIENT")) {
      $cryptoMethod = STREAM_CRYPTO_METHOD_TLSv1_1_CLIENT;
    } elseif (defined("STREAM_CRYPTO_METHOD_TLSv1_0_CLIENT")) {
      $cryptoMethod = STREAM_CRYPTO_METHOD_TLSv1_0_CLIENT;
    }
    if ($cryptoMethod === null) {
      $error = "TLS negotiation failed: crypto method not available.";
      return false;
    }
    $cryptoOk = stream_socket_enable_crypto($fp, true, $cryptoMethod);
    if (!$cryptoOk) {
      $error = "TLS negotiation failed.";
      return false;
    }
    $send("EHLO localhost");
    if (!$expect([250])) {
      $fail("EHLO after TLS");
      return false;
    }
  }

  if ($user !== "" && $pass !== "") {
    $send("AUTH LOGIN");
    if (!$expect([334])) {
      $fail("AUTH LOGIN");
      return false;
    }
    $send(base64_encode($user));
    if (!$expect([334])) {
      $fail("AUTH username");
      return false;
    }
    $send(base64_encode($pass));
    if (!$expect([235])) {
      $fail("AUTH password");
      return false;
    }
  }

  $send("MAIL FROM:<{$from}>");
  if (!$expect([250])) {
    $fail("MAIL FROM");
    return false;
  }
  $send("RCPT TO:<{$to}>");
  if (!$expect([250, 251])) {
    $fail("RCPT TO");
    return false;
  }
  $send("DATA");
  if (!$expect([354])) {
    $fail("DATA");
    return false;
  }

  $headers = [
    "From: {$fromName} <{$from}>",
    "Reply-To: {$from}",
    "To: {$to}",
    "Subject: {$subject}",
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: 8bit",
  ];
  $message = implode("\r\n", $headers) . "\r\n\r\n" . $body;
  $message = preg_replace("/^\\./m", "..", $message);
  fwrite($fp, $message . "\r\n.\r\n");
  if (!$expect([250])) {
    $fail("message");
    return false;
  }
  $send("QUIT");
  fclose($fp);
  return true;
}

function smtp_send_message(string $to, string $from, string $message, ?string &$error = null): bool {
  $error = null;
  $mailer = strtolower(trim(env_value("MAIL_MAILER")));
  $host = env_value("SMTP_HOST", "MAIL_HOST");
  if ($host === "" && $mailer !== "smtp") return false;
  if ($host === "") return false;

  $port = (int)(env_value("SMTP_PORT", "MAIL_PORT") ?: 587);
  $secure = strtolower(trim(env_value("SMTP_SECURE", "MAIL_ENCRYPTION") ?: "tls"));
  $user = env_value("SMTP_USER", "MAIL_USERNAME");
  $pass = env_value("SMTP_PASS", "MAIL_PASSWORD");

  $target = ($secure === "ssl") ? "ssl://{$host}:{$port}" : "{$host}:{$port}";
  $fp = @stream_socket_client($target, $errno, $errstr, 10);
  if (!$fp) {
    $error = "SMTP connect failed ({$errno}): {$errstr}";
    return false;
  }
  stream_set_timeout($fp, 10);

  $read = static function () use ($fp): string {
    $data = "";
    while (!feof($fp)) {
      $line = fgets($fp, 515);
      if ($line === false) break;
      $data .= $line;
      if (preg_match("/^\\d{3} /", $line)) break;
    }
    return $data;
  };

  $send = static function (string $line) use ($fp): void {
    fwrite($fp, $line . "\r\n");
  };

  $lastResponse = "";
  $expect = static function (array $codes) use ($read, &$lastResponse): bool {
    $lastResponse = $read();
    if ($lastResponse === "") return false;
    $code = (int)substr($lastResponse, 0, 3);
    return in_array($code, $codes, true);
  };

  $fail = static function (string $stage) use (&$error, &$lastResponse): void {
    $trimmed = trim($lastResponse);
    $error = $trimmed ? "SMTP {$stage} failed: {$trimmed}" : "SMTP {$stage} failed.";
  };

  if (!$expect([220])) {
    $fail("greeting");
    return false;
  }

  $send("EHLO localhost");
  if (!$expect([250])) {
    $fail("EHLO");
    return false;
  }

  if ($secure === "tls") {
    $send("STARTTLS");
    if (!$expect([220])) {
      $fail("STARTTLS");
      return false;
    }
    $cryptoMethod = null;
    if (defined("STREAM_CRYPTO_METHOD_TLS_CLIENT")) {
      $cryptoMethod = STREAM_CRYPTO_METHOD_TLS_CLIENT;
    } elseif (defined("STREAM_CRYPTO_METHOD_TLSv1_2_CLIENT")) {
      $cryptoMethod = STREAM_CRYPTO_METHOD_TLSv1_2_CLIENT;
    } elseif (defined("STREAM_CRYPTO_METHOD_TLSv1_1_CLIENT")) {
      $cryptoMethod = STREAM_CRYPTO_METHOD_TLSv1_1_CLIENT;
    } elseif (defined("STREAM_CRYPTO_METHOD_TLSv1_0_CLIENT")) {
      $cryptoMethod = STREAM_CRYPTO_METHOD_TLSv1_0_CLIENT;
    }
    if ($cryptoMethod === null) {
      $error = "TLS negotiation failed: crypto method not available.";
      return false;
    }
    $cryptoOk = stream_socket_enable_crypto($fp, true, $cryptoMethod);
    if (!$cryptoOk) {
      $error = "TLS negotiation failed.";
      return false;
    }
    $send("EHLO localhost");
    if (!$expect([250])) {
      $fail("EHLO after TLS");
      return false;
    }
  }

  if ($user !== "" && $pass !== "") {
    $send("AUTH LOGIN");
    if (!$expect([334])) {
      $fail("AUTH LOGIN");
      return false;
    }
    $send(base64_encode($user));
    if (!$expect([334])) {
      $fail("AUTH username");
      return false;
    }
    $send(base64_encode($pass));
    if (!$expect([235])) {
      $fail("AUTH password");
      return false;
    }
  }

  $send("MAIL FROM:<{$from}>");
  if (!$expect([250])) {
    $fail("MAIL FROM");
    return false;
  }
  $send("RCPT TO:<{$to}>");
  if (!$expect([250, 251])) {
    $fail("RCPT TO");
    return false;
  }
  $send("DATA");
  if (!$expect([354])) {
    $fail("DATA");
    return false;
  }

  $message = preg_replace("/^\\./m", "..", $message);
  fwrite($fp, $message . "\r\n.\r\n");
  if (!$expect([250])) {
    $fail("message");
    return false;
  }
  $send("QUIT");
  fclose($fp);
  return true;
}

function send_email(string $to, string $subject, string $body): bool {
  $from = env_value("MAIL_FROM", "MAIL_FROM_ADDRESS") ?: (env_value("SMTP_USER", "MAIL_USERNAME") ?: "no-reply@jbs.local");
  $fromName = env_value("MAIL_FROM_NAME") ?: "JBS SIS";
  $smtpError = "";
  $host = env_value("SMTP_HOST", "MAIL_HOST");
  $user = env_value("SMTP_USER", "MAIL_USERNAME");
  $pass = env_value("SMTP_PASS", "MAIL_PASSWORD");
  $useSmtp = $host !== "" || strtolower(trim(env_value("MAIL_MAILER"))) === "smtp";
  if ($useSmtp) {
    if ($host === "") {
      log_mail_error("SMTP host not configured. Set MAIL_HOST or SMTP_HOST.");
    }
    if ($user === "" || $pass === "") {
      log_mail_error("SMTP credentials missing. Set MAIL_USERNAME/MAIL_PASSWORD.");
    }
    $sent = smtp_send($to, $subject, $body, $from, $fromName, $smtpError);
    if ($sent) return true;
    if ($smtpError) {
      log_mail_error($smtpError);
    }
  }
  $headers = "From: {$fromName} <{$from}>\r\n";
  $headers .= "Reply-To: {$from}\r\n";
  $headers .= "Content-Type: text/plain; charset=UTF-8\r\n";
  $mailOk = @mail($to, $subject, $body, $headers);
  if (!$mailOk) {
    log_mail_error("PHP mail() failed.");
  }
  return $mailOk;
}

function build_email_layout(string $title, string $bodyHtml, string $footerText = "", string $logoUrl = ""): string {
  $safeTitle = htmlspecialchars($title, ENT_QUOTES);
  $safeFooter = htmlspecialchars($footerText ?: "JBS SIS", ENT_QUOTES);
  $logo = "";
  if ($logoUrl !== "") {
    $safeLogo = htmlspecialchars($logoUrl, ENT_QUOTES);
    $logo = '<div style="text-align:right;">'
      . '<div style="display:inline-block;width:46px;height:46px;border-radius:50%;overflow:hidden;background:#ffffff;box-shadow:0 4px 10px rgba(15,23,42,.18);">'
      . '<img src="' . $safeLogo . '" alt="School logo" style="width:100%;height:100%;object-fit:cover;display:block;" />'
      . '</div>'
      . '</div>';
  }
  return '<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;padding:0;background:#f4f6fb;font-family:Arial,sans-serif;">'
    . '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4f6fb;padding:24px 0;">'
    . '<tr><td align="center">'
    . '<table role="presentation" width="600" cellspacing="0" cellpadding="0" style="background:#ffffff;border-radius:14px;overflow:hidden;box-shadow:0 10px 30px rgba(15,23,42,.08);">'
    . '<tr><td style="background:linear-gradient(90deg,#1e3a8a,#2563eb);padding:18px 24px;color:#fff;">'
    . '<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>'
    . '<td style="vertical-align:middle;"><h1 style="margin:0;font-size:20px;font-weight:600;">' . $safeTitle . '</h1></td>'
    . '<td style="vertical-align:middle;text-align:right;">' . $logo . '</td>'
    . '</tr></table>'
    . '</td></tr>'
    . '<tr><td style="padding:28px;color:#0f172a;font-size:14px;line-height:1.6;">'
    . $bodyHtml
    . '</td></tr>'
    . '<tr><td style="padding:16px 28px;background:#f8fafc;color:#64748b;font-size:12px;text-align:center;">'
    . $safeFooter
    . '</td></tr>'
    . '</table>'
    . '</td></tr>'
    . '</table>'
    . '</body></html>';
}

function build_email_layout_with_logo(string $title, string $bodyHtml, string $footerText = "", string $logoPath = ""): array {
  $inline = [];
  $logoSrc = "";
  $trimmed = trim($logoPath);
  if ($trimmed !== "") {
    if (stripos($trimmed, "data:") === 0 || preg_match("/^https?:\\/\\//i", $trimmed)) {
      $logoSrc = $trimmed;
    } else {
      $rel = ltrim($trimmed, "/\\");
      $path = realpath(__DIR__ . "/../" . $rel);
      if ($path && is_file($path)) {
        $logoSrc = "cid:logo";
        $mime = function_exists("mime_content_type") ? mime_content_type($path) : "";
        if (!$mime) {
          $ext = strtolower(pathinfo($path, PATHINFO_EXTENSION));
          if ($ext === "jpg" || $ext === "jpeg") $mime = "image/jpeg";
          elseif ($ext === "png") $mime = "image/png";
          elseif ($ext === "gif") $mime = "image/gif";
          else $mime = "application/octet-stream";
        }
        $inline[] = [
          "path" => $path,
          "cid" => "logo",
          "name" => basename($path),
          "mime" => $mime,
        ];
      }
    }
  }

  $logoHtml = "";
  if ($logoSrc !== "") {
    $safeLogo = htmlspecialchars($logoSrc, ENT_QUOTES);
    $logoHtml = '<div style="text-align:right;">'
      . '<div style="display:inline-block;width:46px;height:46px;border-radius:50%;overflow:hidden;background:#ffffff;box-shadow:0 4px 10px rgba(15,23,42,.18);">'
      . '<img src="' . $safeLogo . '" alt="School logo" style="width:100%;height:100%;object-fit:cover;display:block;" />'
      . '</div>'
      . '</div>';
  }

  $safeTitle = htmlspecialchars($title, ENT_QUOTES);
  $safeFooter = htmlspecialchars($footerText ?: "JBS SIS", ENT_QUOTES);
  $html = '<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;padding:0;background:#f4f6fb;font-family:Arial,sans-serif;">'
    . '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4f6fb;padding:24px 0;">'
    . '<tr><td align="center">'
    . '<table role="presentation" width="600" cellspacing="0" cellpadding="0" style="background:#ffffff;border-radius:14px;overflow:hidden;box-shadow:0 10px 30px rgba(15,23,42,.08);">'
    . '<tr><td style="background:linear-gradient(90deg,#1e3a8a,#2563eb);padding:18px 24px;color:#fff;">'
    . '<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>'
    . '<td style="vertical-align:middle;"><h1 style="margin:0;font-size:20px;font-weight:600;">' . $safeTitle . '</h1></td>'
    . '<td style="vertical-align:middle;text-align:right;">' . $logoHtml . '</td>'
    . '</tr></table>'
    . '</td></tr>'
    . '<tr><td style="padding:28px;color:#0f172a;font-size:14px;line-height:1.6;">'
    . $bodyHtml
    . '</td></tr>'
    . '<tr><td style="padding:16px 28px;background:#f8fafc;color:#64748b;font-size:12px;text-align:center;">'
    . $safeFooter
    . '</td></tr>'
    . '</table>'
    . '</td></tr>'
    . '</table>'
    . '</body></html>';

  return ["html" => $html, "inline" => $inline];
}

function send_email_html(string $to, string $subject, string $html, string $text = "", array $inline = []): bool {
  $from = env_value("MAIL_FROM", "MAIL_FROM_ADDRESS") ?: (env_value("SMTP_USER", "MAIL_USERNAME") ?: "no-reply@jbs.local");
  $fromName = env_value("MAIL_FROM_NAME") ?: "JBS SIS";
  $smtpError = "";
  $host = env_value("SMTP_HOST", "MAIL_HOST");
  $user = env_value("SMTP_USER", "MAIL_USERNAME");
  $pass = env_value("SMTP_PASS", "MAIL_PASSWORD");
  $useSmtp = $host !== "" || strtolower(trim(env_value("MAIL_MAILER"))) === "smtp";

  $plainText = trim($text);
  if ($plainText === "") {
    $plainText = trim(strip_tags(str_replace(["<br>", "<br/>", "<br />"], "\n", $html)));
  }

  $boundaryAlt = "alt_" . bin2hex(random_bytes(10));
  $boundaryRel = "rel_" . bin2hex(random_bytes(10));
  $useRelated = !empty($inline);

  $headers = [
    "From: {$fromName} <{$from}>",
    "Reply-To: {$from}",
    "To: {$to}",
    "Subject: {$subject}",
    "MIME-Version: 1.0",
    $useRelated
      ? "Content-Type: multipart/related; boundary=\"{$boundaryRel}\""
      : "Content-Type: multipart/alternative; boundary=\"{$boundaryAlt}\"",
  ];

  $altPart = "--{$boundaryAlt}\r\n"
    . "Content-Type: text/plain; charset=UTF-8\r\n"
    . "Content-Transfer-Encoding: 8bit\r\n\r\n"
    . $plainText . "\r\n\r\n"
    . "--{$boundaryAlt}\r\n"
    . "Content-Type: text/html; charset=UTF-8\r\n"
    . "Content-Transfer-Encoding: 8bit\r\n\r\n"
    . $html . "\r\n\r\n"
    . "--{$boundaryAlt}--\r\n";

  if ($useRelated) {
    $body = "--{$boundaryRel}\r\n"
      . "Content-Type: multipart/alternative; boundary=\"{$boundaryAlt}\"\r\n\r\n"
      . $altPart;

    foreach ($inline as $item) {
      $path = $item["path"] ?? "";
      if (!$path || !is_file($path)) continue;
      $cid = $item["cid"] ?? "inline";
      $name = $item["name"] ?? basename($path);
      $mime = $item["mime"] ?? "application/octet-stream";
      $data = chunk_split(base64_encode((string)file_get_contents($path)));
      $body .= "--{$boundaryRel}\r\n"
        . "Content-Type: {$mime}; name=\"{$name}\"\r\n"
        . "Content-Transfer-Encoding: base64\r\n"
        . "Content-ID: <{$cid}>\r\n"
        . "Content-Disposition: inline; filename=\"{$name}\"\r\n\r\n"
        . $data . "\r\n";
    }

    $body .= "--{$boundaryRel}--";
  } else {
    $body = $altPart;
  }

  if ($useSmtp) {
    if ($host === "") {
      log_mail_error("SMTP host not configured. Set MAIL_HOST or SMTP_HOST.");
    }
    if ($user === "" || $pass === "") {
      log_mail_error("SMTP credentials missing. Set MAIL_USERNAME/MAIL_PASSWORD.");
    }
    $message = implode("\r\n", $headers) . "\r\n\r\n" . $body;
    $sent = smtp_send_message($to, $from, $message, $smtpError);
    if ($sent) return true;
    if ($smtpError) {
      log_mail_error($smtpError);
    }
  }

  $headersMail = "From: {$fromName} <{$from}>\r\n";
  $headersMail .= "Reply-To: {$from}\r\n";
  $headersMail .= "MIME-Version: 1.0\r\n";
  $headersMail .= $useRelated
    ? "Content-Type: multipart/related; boundary=\"{$boundaryRel}\"\r\n"
    : "Content-Type: multipart/alternative; boundary=\"{$boundaryAlt}\"\r\n";
  $mailOk = @mail($to, $subject, $body, $headersMail);
  if (!$mailOk) {
    log_mail_error("PHP mail() failed.");
  }
  return $mailOk;
}

function app_base_url(): string {
  $env = trim((string)(getenv("APP_URL") ?: ""));
  if ($env !== "") return rtrim($env, "/");
  $scheme = (!empty($_SERVER["HTTPS"]) && $_SERVER["HTTPS"] !== "off") ? "https" : "http";
  $host = $_SERVER["HTTP_HOST"] ?? "localhost";
  $script = $_SERVER["SCRIPT_NAME"] ?? "/";
  $dir = rtrim(str_replace("\\", "/", dirname($script)), "/");
  if (substr($dir, -4) === "/api") {
    $dir = substr($dir, 0, -4);
  }
  return rtrim("{$scheme}://{$host}{$dir}", "/");
}

function ensure_password_resets_table(PDO $db): void {
  $db->exec(
    "CREATE TABLE IF NOT EXISTS password_resets (
      id INT AUTO_INCREMENT PRIMARY KEY,
      user_id VARCHAR(20) NOT NULL,
      token_hash VARCHAR(64) NOT NULL,
      expires_at DATETIME NOT NULL,
      used_at DATETIME DEFAULT NULL,
      created_at DATETIME NOT NULL,
      KEY idx_password_resets_user (user_id),
      KEY idx_password_resets_token (token_hash),
      CONSTRAINT fk_password_resets_user
        FOREIGN KEY (user_id) REFERENCES users(id)
        ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"
  );
}

function ensure_password_otps_table(PDO $db): void {
  $db->exec(
    "CREATE TABLE IF NOT EXISTS password_otps (
      id INT AUTO_INCREMENT PRIMARY KEY,
      user_id VARCHAR(20) NOT NULL,
      otp_hash VARCHAR(64) NOT NULL,
      expires_at DATETIME NOT NULL,
      used_at DATETIME DEFAULT NULL,
      created_at DATETIME NOT NULL,
      KEY idx_password_otps_user (user_id),
      KEY idx_password_otps_hash (otp_hash),
      CONSTRAINT fk_password_otps_user
        FOREIGN KEY (user_id) REFERENCES users(id)
        ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"
  );
}
