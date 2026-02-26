-- MySQL schema for JBS SIS
CREATE DATABASE IF NOT EXISTS jbs_sis
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE jbs_sis;

CREATE TABLE IF NOT EXISTS users (
  id VARCHAR(20) NOT NULL,
  role VARCHAR(20) NOT NULL,
  username VARCHAR(64) NOT NULL,
  password VARCHAR(255) NOT NULL,
  display_name VARCHAR(120) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
  lrn VARCHAR(20) DEFAULT NULL,
  teacher_id VARCHAR(20) DEFAULT NULL,
  admin_id VARCHAR(20) DEFAULT NULL,
  department VARCHAR(60) DEFAULT NULL,
  grade_level VARCHAR(10) DEFAULT NULL,
  section VARCHAR(40) DEFAULT NULL,
  adviser VARCHAR(80) DEFAULT NULL,
  strand VARCHAR(40) DEFAULT NULL,
  semester_label VARCHAR(40) DEFAULT NULL,
  school_year VARCHAR(20) DEFAULT NULL,
  contact VARCHAR(30) DEFAULT NULL,
  email VARCHAR(120) DEFAULT NULL,
  attendance INT DEFAULT 0,
  units INT DEFAULT 0,
  curriculum VARCHAR(80) DEFAULT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  last_login_at DATETIME DEFAULT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uk_users_username (username),
  UNIQUE KEY uk_users_lrn (lrn),
  UNIQUE KEY uk_users_teacher (teacher_id),
  UNIQUE KEY uk_users_admin (admin_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Convenience views to separate accounts by role
CREATE OR REPLACE VIEW admin_accounts AS
  SELECT * FROM users WHERE role='admin';
CREATE OR REPLACE VIEW teacher_accounts AS
  SELECT * FROM users WHERE role='teacher';
CREATE OR REPLACE VIEW student_accounts AS
  SELECT * FROM users WHERE role='student';

CREATE TABLE IF NOT EXISTS sections (
  id INT NOT NULL AUTO_INCREMENT,
  name VARCHAR(40) NOT NULL,
  grade_level VARCHAR(10) DEFAULT NULL,
  strand VARCHAR(40) DEFAULT NULL,
  adviser VARCHAR(80) DEFAULT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_sections_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS class_assignments (
  id VARCHAR(40) NOT NULL,
  teacher_username VARCHAR(64) NOT NULL,
  teacher_id VARCHAR(20) DEFAULT NULL,
  teacher_name VARCHAR(120) DEFAULT NULL,
  subject VARCHAR(120) NOT NULL,
  section VARCHAR(40) NOT NULL,
  schedule_days VARCHAR(40) NOT NULL,
  schedule_time VARCHAR(40) NOT NULL,
  room VARCHAR(40) DEFAULT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_assign_teacher (teacher_username),
  KEY idx_assign_section (section)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS enrollments (
  reference VARCHAR(40) NOT NULL,
  owner_scope VARCHAR(20) NOT NULL,
  owner_username VARCHAR(64) DEFAULT NULL,
  owner_lrn VARCHAR(20) DEFAULT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
  missing_docs_message TEXT,
  data_json JSON,
  submitted_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  approved_at DATETIME DEFAULT NULL,
  linked_account_id VARCHAR(20) DEFAULT NULL,
  PRIMARY KEY (reference),
  KEY idx_enrollments_status (status),
  KEY idx_enrollments_submitted (submitted_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS enrollment_history (
  id INT NOT NULL AUTO_INCREMENT,
  enrollment_reference VARCHAR(40) NOT NULL,
  status VARCHAR(20) NOT NULL,
  note TEXT,
  by_role VARCHAR(20) DEFAULT NULL,
  by_name VARCHAR(120) DEFAULT NULL,
  by_id VARCHAR(40) DEFAULT NULL,
  at DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_history_ref (enrollment_reference)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS enrollment_documents (
  id INT NOT NULL AUTO_INCREMENT,
  enrollment_reference VARCHAR(40) NOT NULL,
  doc_key VARCHAR(40) NOT NULL,
  filename VARCHAR(160) NOT NULL,
  mime VARCHAR(80) NOT NULL,
  size_bytes INT DEFAULT 0,
  stored_path VARCHAR(255) DEFAULT NULL,
  file_data LONGBLOB DEFAULT NULL,
  uploaded_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_docs_ref_key (enrollment_reference, doc_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS upload_temp_documents (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS admin_activity (
  id INT NOT NULL AUTO_INCREMENT,
  action VARCHAR(120) NOT NULL,
  detail TEXT,
  by_name VARCHAR(120) DEFAULT NULL,
  at DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_activity_at (at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS gradebook_entries (
  id INT NOT NULL AUTO_INCREMENT,
  teacher_username VARCHAR(64) DEFAULT NULL,
  class_key VARCHAR(80) NOT NULL,
  class_label VARCHAR(120) DEFAULT NULL,
  subject VARCHAR(120) DEFAULT NULL,
  section VARCHAR(40) DEFAULT NULL,
  quarter VARCHAR(10) NOT NULL,
  student_lrn VARCHAR(20) NOT NULL,
  student_name VARCHAR(120) DEFAULT NULL,
  cs VARCHAR(20) DEFAULT NULL,
  exam VARCHAR(20) DEFAULT NULL,
  final VARCHAR(20) DEFAULT NULL,
  score VARCHAR(20) DEFAULT NULL,
  mark VARCHAR(20) DEFAULT NULL,
  remark VARCHAR(120) DEFAULT NULL,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_gradebook_entry (teacher_username, class_key, quarter, student_lrn),
  KEY idx_gradebook_class (class_key, quarter)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS attendance_entries (
  id INT NOT NULL AUTO_INCREMENT,
  teacher_username VARCHAR(64) DEFAULT NULL,
  class_key VARCHAR(80) NOT NULL,
  class_label VARCHAR(120) DEFAULT NULL,
  subject VARCHAR(120) DEFAULT NULL,
  section VARCHAR(40) DEFAULT NULL,
  date DATE NOT NULL,
  student_lrn VARCHAR(20) NOT NULL,
  student_name VARCHAR(120) DEFAULT NULL,
  status VARCHAR(20) DEFAULT NULL,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_attendance_entry (teacher_username, class_key, date, student_lrn),
  KEY idx_attendance_student (student_lrn, date),
  KEY idx_attendance_class (class_key, date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS password_resets (
  id INT NOT NULL AUTO_INCREMENT,
  user_id VARCHAR(20) NOT NULL,
  token_hash VARCHAR(64) NOT NULL,
  expires_at DATETIME NOT NULL,
  used_at DATETIME DEFAULT NULL,
  created_at DATETIME NOT NULL,
  PRIMARY KEY (id),
  KEY idx_password_resets_user (user_id),
  KEY idx_password_resets_token (token_hash),
  CONSTRAINT fk_password_resets_user
    FOREIGN KEY (user_id) REFERENCES users(id)
    ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS password_otps (
  id INT NOT NULL AUTO_INCREMENT,
  user_id VARCHAR(20) NOT NULL,
  otp_hash VARCHAR(64) NOT NULL,
  expires_at DATETIME NOT NULL,
  used_at DATETIME DEFAULT NULL,
  created_at DATETIME NOT NULL,
  PRIMARY KEY (id),
  KEY idx_password_otps_user (user_id),
  KEY idx_password_otps_hash (otp_hash),
  CONSTRAINT fk_password_otps_user
    FOREIGN KEY (user_id) REFERENCES users(id)
    ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Optional demo accounts (local/dev use)
-- Credentials (demo only): admin / 12345, teacher / 12345, student / 12345
INSERT IGNORE INTO users (
  id, role, username, password, display_name, status,
  lrn, teacher_id, admin_id, department,
  grade_level, section, adviser, strand, semester_label, school_year,
  contact, email
) VALUES
  (
    'A-0001', 'admin', 'admin', '12345', 'Admin Demo', 'ACTIVE',
    NULL, NULL, 'A-0001', 'Administration',
    NULL, NULL, NULL, NULL, NULL, '2025-2026',
    '09170000001', 'admin.demo@salaynhs.local'
  ),
  (
    'T-0001', 'teacher', 'teacher', '12345', 'Teacher Demo', 'ACTIVE',
    NULL, 'T-0001', NULL, 'SHS',
    NULL, NULL, NULL, NULL, NULL, '2025-2026',
    '09170000002', 'teacher.demo@salaynhs.local'
  ),
  (
    'S-0003', 'student', 'student', '12345', 'Student Demo', 'ACTIVE',
    '123456789014', NULL, NULL, NULL,
    '11', '11-HUMSS A', 'M. Cruz', 'HUMSS', '2nd Semester', '2025-2026',
    '09170000003', 'student.demo@salaynhs.local'
  );
