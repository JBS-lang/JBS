// assets/js/app.js
(function () {
  "use strict";

  const LS = {
    currentUser: "sisCurrentUser",
    rememberedUser: "sisRememberedUser",
    pendingEnrollments: "sisPendingEnrollments",
    drafts: "sisEnrollmentDrafts",
    gradebook: "sisGradebook",
    attendance: "sisAttendance",

    // NEW: normalized enrollments store (for admin + student tracking)
    enrollmentsAll: "sisEnrollmentsAll",
    accounts: "sisAccounts",
    students: "sisStudents",
    sections: "sisSections",
    classAssignments: "sisClassAssignments",
    adminActivity: "sisAdminActivity",
  };

  const PLATFORM_KEY = "sisPlatform";
  const API_BASE = "api";
  let apiAvailable = false;
  let studentSyncTimer = null;

  // Document requirements (configurable list; lightweight + consistent with current architecture)
  const DOCS = [
    { key: "form138", label: "Form 138 / Report Card", required: true },
    { key: "birthCert", label: "Birth Certificate (PSA/NSO)", required: true },
    { key: "goodMoral", label: "Certificate of Good Moral Character", required: true },
    { key: "photoId", label: "2x2 ID Picture", required: false },
  ];

  const STATUS = {
    PENDING: "PENDING",
    IN_REVIEW: "IN_REVIEW",
    MISSING_DOCS: "MISSING_DOCS",
    APPROVED: "APPROVED",
    REJECTED: "REJECTED",
  };

  const ENABLE_DEMO_DATA = false;
  const DEMO_USERNAMES = new Set(["admin", "teacher", "student", "juan", "maria"]);
  const DEMO_IDS = new Set(["A-0001", "T-0001", "S-0001", "S-0002", "S-0003"]);

  const STRANDS = [
    "STEM",
    "HUMSS",
    "ABM",
    "GAS",
    "TVL",
    "ICT",
    "HE",
    "Industrial Arts",
    "Sports",
    "Arts & Design",
  ];

  function safeParse(raw, fallback) {
    if (raw === null || raw === "") return fallback;
    try {
      const parsed = JSON.parse(raw);
      return parsed === null ? fallback : parsed;
    } catch {
      return fallback;
    }
  }

  function hasRealAccounts() {
    const accounts = getAccounts();
    if (!Array.isArray(accounts) || accounts.length === 0) return false;
    return accounts.some((a) => {
      const uname = String(a.username || "").toLowerCase();
      const id = String(a.id || "");
      return !DEMO_USERNAMES.has(uname) && !DEMO_IDS.has(id);
    });
  }

  function shouldStripDemoUi(user) {
    if (ENABLE_DEMO_DATA) return false;
    if (!user) return true;
    const uname = String(user.username || "").toLowerCase();
    const id =
      String(user.adminId || user.teacherId || user.lrn || user.id || "") || "";
    if (!DEMO_USERNAMES.has(uname) && !DEMO_IDS.has(id)) return true;
    return hasRealAccounts();
  }

  function replaceWithEmpty(root, selector, html) {
    const el = root.querySelector(selector);
    if (!el) return;
    el.innerHTML = html;
  }

  function stripTeacherDemoUi(root) {
    replaceWithEmpty(
      root,
      ".schedule-list",
      '<div class="muted">No schedule available yet.</div>'
    );
    replaceWithEmpty(
      root,
      ".task-list",
      '<div class="muted">No tasks yet.</div>'
    );
    replaceWithEmpty(
      root,
      ".announcement-list",
      '<div class="muted">No announcements yet.</div>'
    );
    replaceWithEmpty(
      root,
      ".insight-list",
      '<div class="muted">No insights yet.</div>'
    );
    replaceWithEmpty(
      root,
      ".alert-list",
      '<div class="muted">No alerts yet.</div>'
    );
    replaceWithEmpty(
      root,
      ".class-cards",
      '<div class="muted">No classes assigned yet.</div>'
    );
    replaceWithEmpty(
      root,
      ".gradebook-table tbody",
      '<tr><td colspan="7" class="muted">No gradebook rows yet.</td></tr>'
    );
    replaceWithEmpty(
      root,
      ".attendance-take-table tbody",
      '<tr><td colspan="3" class="muted">No attendance records yet.</td></tr>'
    );
    replaceWithEmpty(
      root,
      ".advisory-table tbody",
      '<tr><td colspan="6" class="muted">No students yet.</td></tr>'
    );
    replaceWithEmpty(
      root,
      ".note-list",
      '<div class="muted">No notes yet.</div>'
    );

    const gradeSel = root.querySelector("#gradebook-class");
    if (gradeSel) {
      gradeSel.innerHTML = '<option value="">No classes yet</option>';
    }
    const attendanceSel = root.querySelector("#attendance-class");
    if (attendanceSel) {
      attendanceSel.innerHTML = '<option value="">No classes yet</option>';
    }
    const dayChip = root.querySelector(".teacher-day-panel .chip");
    if (dayChip) dayChip.textContent = "N/A";
    const classSub = root.querySelector(".classes-sub");
    if (classSub) classSub.textContent = "No classes yet";
    const classChip = root.querySelector(".classes-panel .chip");
    if (classChip) classChip.textContent = "N/A";
    const attendanceChips = root.querySelectorAll(".teacher-attendance-chips .chip");
    if (attendanceChips.length > 0) {
      attendanceChips.forEach((chip, idx) => {
        chip.textContent = idx === 0 ? "Section: N/A" : "N/A";
      });
    }
  }

  function stripStudentDemoUi(root) {
    replaceWithEmpty(
      root,
      ".notice-list",
      '<div class="muted">No updates yet.</div>'
    );
  }

  function warnIfFileProtocol() {
    if (window.location.protocol !== "file:") return false;
    const msg =
      "This portal is running from a file:// URL. For database-backed features (login, enrollments, admin), open it via http://localhost/JBS instead.";
    try {
      const key = "sisFileProtocolWarned";
      if (!localStorage.getItem(key)) {
        alert(msg);
        localStorage.setItem(key, "1");
      }
    } catch {
      alert(msg);
    }
    return true;
  }

  async function apiRequest(path, options = {}) {
    try {
      const res = await fetch(`${API_BASE}/${path}`, {
        credentials: "include",
        ...options,
      });
      const data = await res.json().catch(() => null);
      if (data && typeof data === "object") {
        data._httpStatus = res.status;
        return data;
      }
      if (!res.ok) {
        return {
          ok: false,
          error: `HTTP ${res.status}`,
          _httpStatus: res.status,
        };
      }
      return { ok: true, _httpStatus: res.status };
    } catch {
      return null;
    }
  }

  function apiGet(path) {
    return apiRequest(path);
  }

  function apiPost(path, payload) {
    return apiRequest(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload || {}),
    });
  }

  function shouldFallbackToLocal(res) {
    if (!res) return true;
    const status = Number(res?._httpStatus);
    if (Number.isFinite(status) && status >= 500) return true;
    const msg = String(res?.error || "").toLowerCase();
    return msg.includes("server") || msg.includes("db");
  }

  async function pingApi() {
    const res = await apiGet("ping.php");
    apiAvailable = !!(res && res.ok);
  }

  async function syncFromServer() {
    const localCurrent = getCurrentUser();
    const localAccountsBeforeSync = getAccounts();

    const me = await apiGet("me.php");
    if (!me?.ok || !me.user) {
      if (shouldFallbackToLocal(me)) apiAvailable = false;
      return false;
    }
    apiAvailable = true;
    let mergedMe = mergeLocalProfileFields(me.user, localCurrent);
    const localMeIdx = findAccountIndex(
      localAccountsBeforeSync,
      accountKey(me.user) ||
        me.user?.username ||
        me.user?.lrn ||
        me.user?.teacherId ||
        me.user?.adminId
    );
    if (localMeIdx >= 0) {
      mergedMe = mergeLocalProfileFields(mergedMe, localAccountsBeforeSync[localMeIdx]);
    }
    setCurrentUser(mergedMe);

    const data = await apiGet("bootstrap.php");
    if (!data?.ok) {
      if (shouldFallbackToLocal(data)) apiAvailable = false;
      return true;
    }

    let mergedAccounts = null;
    if (Array.isArray(data.accounts)) {
      mergedAccounts = mergeServerAccountsWithLocalProfileFields(
        data.accounts,
        localAccountsBeforeSync
      );
      setAccounts(mergedAccounts, { skipSync: true });
    }
    if (Array.isArray(data.students)) {
      setStudents(data.students, { skipSync: true });
    }
    if (Array.isArray(data.sections)) {
      setSections(data.sections, { skipSync: true });
    }
    if (Array.isArray(data.assignments)) {
      setClassAssignments(data.assignments, { skipSync: true });
    }
    if (Array.isArray(data.enrollments)) {
      const local = getAllEnrollments();
      const merged = new Map();
      data.enrollments.forEach((e) => {
        if (e && e.id) merged.set(e.id, e);
      });
      local.forEach((e) => {
        if (e && e.id && !merged.has(e.id)) merged.set(e.id, e);
      });
      setAllEnrollments(Array.from(merged.values()), { skipSync: true });
    }
    if (Array.isArray(data.activity)) {
      setAdminActivity(data.activity, { skipSync: true });
    }
    if (data.gradebook && Array.isArray(data.gradebook.entries)) {
      setGradebook(data.gradebook, { skipSync: true });
    }
    if (data.attendance && Array.isArray(data.attendance.entries)) {
      setAttendance(data.attendance, { skipSync: true });
    }

    if (Array.isArray(mergedAccounts)) {
      const current = getCurrentUser() || {};
      const currentIdx = findAccountIndex(
        mergedAccounts,
        accountKey(current) ||
          current?.username ||
          current?.lrn ||
          current?.teacherId ||
          current?.adminId
      );
      if (currentIdx >= 0) {
        setCurrentUser({
          ...current,
          ...mergedAccounts[currentIdx],
        });
      }
    }
    return true;
  }

  function getCurrentUser() {
    return safeParse(localStorage.getItem(LS.currentUser), null);
  }

  function setCurrentUser(user) {
    localStorage.setItem(LS.currentUser, JSON.stringify(user));
  }

  function clearAuth() {
    localStorage.removeItem(LS.currentUser);
  }

  function handleSignOut(e) {
    if (e?.preventDefault) e.preventDefault();
    if (e?.stopPropagation) e.stopPropagation();
    if (studentSyncTimer) {
      clearInterval(studentSyncTimer);
      studentSyncTimer = null;
    }
    if (apiAvailable) {
      void apiPost("logout.php", {});
    }
    clearAuth();
    window.location.replace("index.html");
  }

  function bindGlobalSignOut() {
    document.addEventListener("click", (e) => {
      const btn =
        e.target && e.target.closest && e.target.closest("[data-sign-out]");
      if (!btn) return;
      handleSignOut(e);
    });
  }

  function nowIso() {
    return new Date().toISOString();
  }

  function getGradebook() {
    return safeParse(localStorage.getItem(LS.gradebook), { entries: [] });
  }

  function setGradebook(data, options = {}) {
    localStorage.setItem(LS.gradebook, JSON.stringify(data));
    if (!options.skipSync) void syncGradebookToServer(data);
  }

  function getAttendance() {
    return safeParse(localStorage.getItem(LS.attendance), { entries: [] });
  }

  function setAttendance(data, options = {}) {
    localStorage.setItem(LS.attendance, JSON.stringify(data));
    if (!options.skipSync) void syncAttendanceToServer(data);
  }

  function getAccounts() {
    return safeParse(localStorage.getItem(LS.accounts), []);
  }

  function getStudents() {
    const stored = safeParse(localStorage.getItem(LS.students), []);
    if (Array.isArray(stored) && stored.length > 0) return stored;
    return getAccounts().filter(
      (a) => String(a.role || "student").toLowerCase() === "student"
    );
  }

  function setAccounts(items, options = {}) {
    localStorage.setItem(LS.accounts, JSON.stringify(items));
    if (!options.skipSync) syncAccountsToServer(items);
  }

  function setStudents(items, options = {}) {
    localStorage.setItem(LS.students, JSON.stringify(items));
    if (options && options.skipSync) return;
  }

  function getSections() {
    return safeParse(localStorage.getItem(LS.sections), []);
  }

  function setSections(items, options = {}) {
    localStorage.setItem(LS.sections, JSON.stringify(items));
    if (!options.skipSync) syncSectionsToServer(items);
  }

  function getClassAssignments() {
    return safeParse(localStorage.getItem(LS.classAssignments), []);
  }

  function setClassAssignments(items, options = {}) {
    localStorage.setItem(LS.classAssignments, JSON.stringify(items));
    if (!options.skipSync) syncClassAssignmentsToServer(items);
  }

  function syncAccountsToServer(items) {
    const user = getCurrentUser();
    if (!apiAvailable || !user || user.role !== "admin") return;
    void apiPost("accounts_bulk.php", { items });
  }

  function syncSectionsToServer(items) {
    const user = getCurrentUser();
    if (!apiAvailable || !user || user.role !== "admin") return;
    void apiPost("sections_bulk.php", { items });
  }

  function syncClassAssignmentsToServer(items) {
    const user = getCurrentUser();
    if (!apiAvailable || !user || user.role !== "admin") return;
    void apiPost("classes_bulk.php", { items });
  }

  async function syncGradebookToServer(data) {
    const user = getCurrentUser();
    if (!apiAvailable || !user) return null;
    if (user.role !== "teacher" && user.role !== "admin") return null;
    const entries = Array.isArray(data?.entries) ? data.entries : [];
    return apiPost("gradebook_bulk.php", { entries });
  }

  async function syncAttendanceToServer(data) {
    const user = getCurrentUser();
    if (!apiAvailable || !user) return null;
    if (user.role !== "teacher" && user.role !== "admin") return null;
    const entries = Array.isArray(data?.entries) ? data.entries : [];
    return apiPost("attendance_bulk.php", { entries });
  }

  function syncAdminActivityToServer(items) {
    const user = getCurrentUser();
    if (!apiAvailable || !user || user.role !== "admin") return;
    if (!Array.isArray(items) || items.length === 0) return;
    const latest = items[0];
    void apiPost("activity_add.php", {
      action: latest.action,
      detail: latest.detail,
      by: latest.by,
    });
  }

  function ensureSeedAccounts(options = {}) {
    if (!ENABLE_DEMO_DATA && !options.force) return;
    if (apiAvailable && !options.force) return;
    const existing = safeParse(localStorage.getItem(LS.accounts), null);
    if (Array.isArray(existing) && existing.length > 0) return;
    const now = nowIso();
    const seed = [
      {
        id: "A-0001",
        role: "admin",
        username: "admin",
        password: "12345",
        displayName: "Admin",
        status: "ACTIVE",
        adminId: "A-0001",
        createdAt: now,
        lastLoginAt: "",
      },
      {
        id: "T-0001",
        role: "teacher",
        username: "teacher",
        password: "12345",
        displayName: "Teacher",
        status: "ACTIVE",
        teacherId: "T-0001",
        department: "SHS",
        createdAt: now,
        lastLoginAt: "",
      },
      {
        id: "S-0001",
        role: "student",
        username: "juan",
        password: "12345",
        displayName: "Juan Dela Cruz",
        status: "ACTIVE",
        lrn: "123456789012",
        gradeLevel: "11",
        section: "11-HUMSS A",
        adviser: "M. Cruz",
        strand: "HUMSS",
        semesterLabel: "2nd Semester",
        schoolYear: "2024-2025",
        contact: "09123456789",
        email: "juan.delacruz@email.com",
        createdAt: now,
        lastLoginAt: "",
      },
      {
        id: "S-0003",
        role: "student",
        username: "student",
        password: "12345",
        displayName: "Student Demo",
        status: "ACTIVE",
        lrn: "123456789014",
        gradeLevel: "11",
        section: "11-HUMSS A",
        adviser: "M. Cruz",
        strand: "HUMSS",
        semesterLabel: "2nd Semester",
        schoolYear: "2025-2026",
        contact: "09170000003",
        email: "student.demo@salaynhs.local",
        createdAt: now,
        lastLoginAt: "",
      },
      {
        id: "S-0002",
        role: "student",
        username: "maria",
        password: "12345",
        displayName: "Maria Santos",
        status: "HOLD",
        lrn: "123456789013",
        gradeLevel: "11",
        section: "11-HUMSS A",
        adviser: "M. Cruz",
        strand: "HUMSS",
        semesterLabel: "2nd Semester",
        schoolYear: "2024-2025",
        contact: "09987654321",
        email: "maria.santos@email.com",
        createdAt: now,
        lastLoginAt: "",
      },
    ];
    setAccounts(seed);
  }

  function ensureSeedAdminData() {
    if (!ENABLE_DEMO_DATA) return;
    if (apiAvailable) return;
    const existingEnrollments = safeParse(
      localStorage.getItem(LS.enrollmentsAll),
      null
    );
    const hasEnrollments =
      Array.isArray(existingEnrollments) && existingEnrollments.length > 0;

    if (!hasEnrollments) {
      const now = Date.now();
      const daysAgo = (days) =>
        new Date(now - days * 24 * 60 * 60 * 1000).toISOString();
      const hoursAgo = (hours) =>
        new Date(now - hours * 60 * 60 * 1000).toISOString();

      const demoEnrollments = [
        {
          id: "ENR-1001",
          status: STATUS.PENDING,
          submittedAt: daysAgo(1),
          updatedAt: daysAgo(1),
          owner: { scope: "public", lrn: "123456789321", username: "" },
          data: {
            firstName: "Angela",
            lastName: "Reyes",
            lrn: "123456789321",
            gradeLevel: "11",
            strand: "HUMSS",
            semester: "2nd Semester",
            schoolYear: "2024-2025",
            contact: "09123456781",
            email: "angela.reyes@email.com",
            section: "11-HUMSS B",
            adviser: "M. Cruz",
          },
          documents: {},
          missingDocsMessage: "",
          history: [
            {
              at: daysAgo(1),
              status: STATUS.PENDING,
              note: "Submitted",
              by: { role: "public", name: "Angela Reyes" },
            },
          ],
        },
        {
          id: "ENR-1002",
          status: STATUS.IN_REVIEW,
          submittedAt: daysAgo(4),
          updatedAt: daysAgo(2),
          owner: { scope: "public", lrn: "123456789322", username: "" },
          data: {
            firstName: "Paolo",
            lastName: "Santos",
            lrn: "123456789322",
            gradeLevel: "12",
            strand: "STEM",
            semester: "2nd Semester",
            schoolYear: "2024-2025",
            contact: "09123456782",
            email: "paolo.santos@email.com",
            section: "12-STEM A",
            adviser: "R. Lim",
          },
          documents: {},
          missingDocsMessage: "",
          history: [
            {
              at: daysAgo(4),
              status: STATUS.PENDING,
              note: "Submitted",
              by: { role: "public", name: "Paolo Santos" },
            },
            {
              at: daysAgo(2),
              status: STATUS.IN_REVIEW,
              note: "Assigned for review",
              by: { role: "admin", name: "Admin", id: "A-0001" },
            },
          ],
        },
        {
          id: "ENR-1003",
          status: STATUS.MISSING_DOCS,
          submittedAt: daysAgo(7),
          updatedAt: daysAgo(5),
          owner: { scope: "public", lrn: "123456789323", username: "" },
          data: {
            firstName: "Lea",
            lastName: "Dizon",
            lrn: "123456789323",
            gradeLevel: "11",
            strand: "ABM",
            semester: "2nd Semester",
            schoolYear: "2024-2025",
            contact: "09123456783",
            email: "lea.dizon@email.com",
            section: "11-ABM A",
            adviser: "J. Ramos",
          },
          documents: {},
          missingDocsMessage:
            "Please upload Form 138 and a clear birth certificate scan.",
          history: [
            {
              at: daysAgo(7),
              status: STATUS.PENDING,
              note: "Submitted",
              by: { role: "public", name: "Lea Dizon" },
            },
            {
              at: daysAgo(5),
              status: STATUS.MISSING_DOCS,
              note: "Missing documents requested",
              by: { role: "admin", name: "Admin", id: "A-0001" },
            },
          ],
        },
        {
          id: "ENR-1004",
          status: STATUS.APPROVED,
          submittedAt: daysAgo(3),
          updatedAt: hoursAgo(6),
          approvedAt: hoursAgo(6),
          owner: { scope: "public", lrn: "123456789324", username: "" },
          data: {
            firstName: "Kevin",
            lastName: "Lopez",
            lrn: "123456789324",
            gradeLevel: "12",
            strand: "HUMSS",
            semester: "2nd Semester",
            schoolYear: "2024-2025",
            contact: "09123456784",
            email: "kevin.lopez@email.com",
            section: "12-HUMSS A",
            adviser: "M. Cruz",
          },
          documents: {},
          missingDocsMessage: "",
          history: [
            {
              at: daysAgo(3),
              status: STATUS.PENDING,
              note: "Submitted",
              by: { role: "public", name: "Kevin Lopez" },
            },
            {
              at: hoursAgo(6),
              status: STATUS.APPROVED,
              note: "Verified and approved",
              by: { role: "admin", name: "Admin", id: "A-0001" },
            },
          ],
        },
      ];

      setAllEnrollments(demoEnrollments);
    }

    const activity = getAdminActivity();
    if (!Array.isArray(activity) || activity.length === 0) {
      const now = Date.now();
      const hoursAgo = (hours) =>
        new Date(now - hours * 60 * 60 * 1000).toISOString();

      setAdminActivity([
        {
          at: hoursAgo(2),
          action: "Enrollment approved",
          detail: "ENR-1004 approved",
          by: "Admin",
        },
        {
          at: hoursAgo(6),
          action: "Missing docs requested",
          detail: "ENR-1003 requested Form 138",
          by: "Admin",
        },
        {
          at: hoursAgo(12),
          action: "Enrollment in review",
          detail: "ENR-1002 moved to In Review",
          by: "Admin",
        },
        {
          at: hoursAgo(18),
          action: "Account created",
          detail: "juan (student) added",
          by: "Admin",
        },
      ]);
    }
  }

  function ensureStudentEnrollmentDemo(user) {
    if (!ENABLE_DEMO_DATA) return;
    if (apiAvailable) return;
    if (!user || !user.lrn) return;

    const all = getAllEnrollments();
    const hasMine = all.some(
      (e) => e.owner?.lrn && user.lrn && e.owner.lrn === user.lrn
    );
    if (hasMine) return;

    const now = Date.now();
    const daysAgo = (days) =>
      new Date(now - days * 24 * 60 * 60 * 1000).toISOString();

    const nameParts = String(user.displayName || "Student Name")
      .trim()
      .split(/\s+/);
    const firstName = nameParts[0] || "Student";
    const lastName = nameParts.slice(1).join(" ") || "Name";
    const strandRaw = String(user.strand || "");
    const [gradeLevelRaw, strandRawValue] = strandRaw.split("/");
    const gradeLevel = gradeLevelRaw ? gradeLevelRaw.trim() : "11";
    const strand = strandRawValue ? strandRawValue.trim() : "HUMSS";

    const enrollment = {
      id: `ENR-${now}`,
      status: STATUS.IN_REVIEW,
      submittedAt: daysAgo(4),
      updatedAt: daysAgo(2),
      owner: { scope: "student", lrn: user.lrn, username: user.username || "" },
      data: {
        firstName,
        lastName,
        lrn: user.lrn,
        gradeLevel,
        strand,
        semester: user.semesterLabel || "2nd Semester",
        schoolYear: user.schoolYear || "2024-2025",
        contact: user.contact || "",
        email: user.email || "",
        section: user.section || "11-HUMSS A",
        adviser: user.adviser || "M. Cruz",
      },
      documents: {},
      missingDocsMessage: "",
      history: [
        {
          at: daysAgo(4),
          status: STATUS.PENDING,
          note: "Enrollment submitted",
          by: { role: "student", name: user.displayName || "Student" },
        },
        {
          at: daysAgo(2),
          status: STATUS.IN_REVIEW,
          note: "Documents verified. Under review.",
          by: { role: "admin", name: "Admin", id: "A-0001" },
        },
      ],
    };

    setAllEnrollments([enrollment, ...all]);
  }

  function findAccountByUsername(username) {
    const u = String(username || "").trim().toLowerCase();
    if (!u) return null;
    return (
      getAccounts().find(
        (a) => String(a.username || "").trim().toLowerCase() === u
      ) || null
    );
  }

  function upsertAccount(next) {
    const accounts = getAccounts();
    const idx = accounts.findIndex((a) => a.id === next.id);
    if (idx >= 0) accounts[idx] = next;
    else accounts.unshift(next);
    setAccounts(accounts);
  }

  function buildCurrentUserFromAccount(account) {
    const role = account.role || "student";
    return {
      username: account.username,
      displayName: account.displayName || account.username,
      role,
      lrn: account.lrn || "",
      gradeLevel: account.gradeLevel || "",
      section: account.section || "",
      strand: account.strand || "",
      curriculum: account.curriculum || "",
      adviser: account.adviser || "",
      semesterLabel: account.semesterLabel || "",
      schoolYear: account.schoolYear || "",
      contact: account.contact || "",
      email: account.email || "",
      attendance: account.attendance ?? 0,
      units: account.units ?? 0,
      teacherId: account.teacherId || "",
      adminId: account.adminId || "",
      department: account.department || "",
    };
  }

  function makeAccountId(role) {
    const prefix = role === "teacher" ? "T" : role === "admin" ? "A" : "S";
    return `${prefix}-${Date.now()}`;
  }

  function makeAssignmentId() {
    const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
    return `CLS-${Date.now()}-${rand}`;
  }

  function makeClassKey(subject, section) {
    const s = String(subject || "").trim();
    const sec = String(section || "").trim();
    if (!s && !sec) return "";
    if (!sec) return s;
    return `${s}|${sec}`;
  }

  function makeClassLabel(subject, section) {
    const s = String(subject || "").trim();
    const sec = String(section || "").trim();
    if (!s && !sec) return "";
    if (!sec) return s;
    return `${s} • ${sec}`;
  }

  function makeUsername(firstName, lastName, fallback) {
    const base = `${firstName || ""}.${lastName || ""}`
      .replace(/\s+/g, ".")
      .replace(/[^a-zA-Z0-9._-]/g, "")
      .replace(/^\.+|\.+$/g, "")
      .toLowerCase();
    if (base) return base;
    if (fallback) return String(fallback).trim().toLowerCase();
    return "user";
  }

  function accountStatusBadge(status) {
    const token = String(status || "ACTIVE").toUpperCase();
    if (token === "ACTIVE") return "ok";
    if (token === "HOLD") return "warn";
    return "bad";
  }

  function accountIdLabel(account) {
    return account.lrn || account.teacherId || account.adminId || "N/A";
  }

  function accountKey(account) {
    return account.id || account.username || account.lrn || "";
  }

  function findAccountIndex(accounts, key) {
    if (!key) return -1;
    let idx = accounts.findIndex((a) => a.id === key);
    if (idx >= 0) return idx;
    idx = accounts.findIndex((a) => String(a.username || "") === String(key));
    if (idx >= 0) return idx;
    return accounts.findIndex((a) => String(a.lrn || "") === String(key));
  }

  function mergeLocalProfileFields(incomingAccount, localAccount) {
    if (!incomingAccount || !localAccount) return incomingAccount;
    const merged = { ...incomingAccount };

    // These fields are currently client-side only (not reliably returned by backend bootstrap).
    ["photoDataUrl", "avatarUrl", "address"].forEach((field) => {
      const hasIncoming =
        Object.prototype.hasOwnProperty.call(merged, field) &&
        merged[field] != null &&
        String(merged[field]).trim() !== "";
      const localValue = localAccount[field];
      const hasLocal =
        localValue != null && String(localValue).trim() !== "";

      if (!hasIncoming && hasLocal) {
        merged[field] = localValue;
      }
    });

    return merged;
  }

  function mergeServerAccountsWithLocalProfileFields(serverAccounts, localAccounts) {
    if (!Array.isArray(serverAccounts)) return [];
    const localList = Array.isArray(localAccounts) ? localAccounts : [];
    return serverAccounts.map((account) => {
      const idx = findAccountIndex(
        localList,
        accountKey(account) ||
          account?.username ||
          account?.lrn ||
          account?.teacherId ||
          account?.adminId
      );
      if (idx < 0) return account;
      return mergeLocalProfileFields(account, localList[idx]);
    });
  }

  function getAdminActivity() {
    return safeParse(localStorage.getItem(LS.adminActivity), []);
  }

  function setAdminActivity(items, options = {}) {
    localStorage.setItem(LS.adminActivity, JSON.stringify(items));
    if (!options.skipSync) syncAdminActivityToServer(items);
  }

  function logAdminActivity(action, detail) {
    const items = getAdminActivity();
    const who = getCurrentUser();
    items.unshift({
      at: nowIso(),
      action: action || "Update",
      detail: detail || "",
      by: who?.displayName || "Admin",
    });
    setAdminActivity(items.slice(0, 30));
  }

  function formatDateTime(iso) {
    if (!iso) return "N/A";
    return new Date(iso).toLocaleString();
  }

  function normalizeAttendanceDate(value) {
    const raw = String(value || "").trim();
    if (!raw) return "";
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) return "";
    return parsed.toISOString().slice(0, 10);
  }

  function formatDateLabel(value) {
    const normalized = normalizeAttendanceDate(value);
    if (!normalized) return "N/A";
    const parsed = new Date(`${normalized}T00:00:00`);
    if (Number.isNaN(parsed.getTime())) return normalized;
    return parsed.toLocaleDateString();
  }

  function isSameDay(a, b) {
    if (!a) return false;
    const d1 = new Date(a);
    const d2 = b ? new Date(b) : new Date();
    return d1.toDateString() === d2.toDateString();
  }

  function splitClassLabel(label) {
    const raw = String(label || "").trim();
    if (!raw) return { subject: "", section: "" };
    if (raw.includes("|")) {
      const [subject, section] = raw.split("|").map((s) => s.trim());
      return { subject, section };
    }
    if (raw.includes("•")) {
      const [subject, section] = raw.split("•").map((s) => s.trim());
      return { subject, section };
    }
    if (raw.includes(" - ")) {
      const idx = raw.indexOf(" - ");
      return {
        subject: raw.slice(0, idx).trim(),
        section: raw.slice(idx + 3).trim(),
      };
    }
    return { subject: raw, section: "" };
  }

  function formatQuarter(q) {
    const key = normalizeGradePeriodKey(q);
    if (key === "Q1") return "Quarter 1";
    if (key === "Q2") return "Quarter 2";
    if (key === "Q3") return "Quarter 3";
    if (key === "Q4") return "Quarter 4";
    if (key === "SEMIFINAL") return "Semifinal";
    if (key === "FINAL") return "Final";
    const val = String(q || "").trim();
    return val || "Quarter";
  }

  function formatQuarterShort(q) {
    const key = normalizeGradePeriodKey(q);
    if (!key) return "—";
    if (key === "SEMIFINAL") return "Semi";
    if (key === "FINAL") return "Final";
    if (/^Q[1-4]$/.test(key)) return key;
    return String(q || "").trim() || "—";
  }

  function normalizeGradePeriodKey(value) {
    const raw = String(value || "").trim();
    if (!raw) return "";
    const upper = raw.toUpperCase();

    if (/^Q[1-4]$/.test(upper)) return upper;
    if (/^QUARTER\s*[1-4]$/.test(upper)) {
      const num = upper.match(/([1-4])$/)?.[1] || "";
      return num ? `Q${num}` : "";
    }
    if (upper === "SEMIFINAL" || upper === "SEMI FINAL" || upper === "SEMI-FINAL" || upper === "SEMI") {
      return "SEMIFINAL";
    }
    if (upper === "FINAL") return "FINAL";
    return upper;
  }

  function gradePeriodOrder(value) {
    const key = normalizeGradePeriodKey(value);
    const order = {
      Q1: 1,
      Q2: 2,
      Q3: 3,
      Q4: 4,
      SEMIFINAL: 5,
      FINAL: 6,
    };
    return order[key] || 99;
  }

  function isShsGradeLevel(gradeLevel) {
    const grade = normalizeGradeLevel(gradeLevel);
    return grade === "11" || grade === "12";
  }

  function normalizeGradeLevel(value) {
    const raw = String(value || "").trim();
    if (!raw) return "";
    const direct = raw.match(/^(7|8|9|10|11|12)$/);
    if (direct) return direct[1];
    const gradeNamed = raw.match(/\bGRADE\s*(7|8|9|10|11|12)\b/i);
    if (gradeNamed) return gradeNamed[1];
    const gPrefix = raw.match(/\bG\s*(7|8|9|10|11|12)\b/i);
    if (gPrefix) return gPrefix[1];
    const start = raw.match(/^(7|8|9|10|11|12)(?=\D|$)/);
    if (start) return start[1];
    return "";
  }

  function getAcademicTermFieldLabelForGradeLevel(gradeLevel) {
    const grade = normalizeGradeLevel(gradeLevel);
    if (!grade) return "Semester";
    return isShsGradeLevel(grade) ? "Semester" : "Quarter";
  }

  function getAcademicTermOptionsForGradeLevel(gradeLevel) {
    if (isShsGradeLevel(gradeLevel)) {
      return ["1st Semester", "2nd Semester"];
    }
    const grade = normalizeGradeLevel(gradeLevel);
    if (grade) {
      return ["Quarter 1", "Quarter 2", "Quarter 3", "Quarter 4"];
    }
    return ["1st Semester", "2nd Semester"];
  }

  function getDefaultAcademicTermForGradeLevel(gradeLevel) {
    const opts = getAcademicTermOptionsForGradeLevel(gradeLevel);
    return opts[0] || "";
  }

  function normalizeAcademicTermForGradeLevel(value, gradeLevel) {
    const raw = String(value || "").trim();
    if (!raw) return "";

    if (isShsGradeLevel(gradeLevel)) {
      if (/^(1|s1)$/i.test(raw)) return "1st Semester";
      if (/^(2|s2)$/i.test(raw)) return "2nd Semester";
      if (/^1st\s*semester$/i.test(raw)) return "1st Semester";
      if (/^2nd\s*semester$/i.test(raw)) return "2nd Semester";
      return raw;
    }

    const key = normalizeGradePeriodKey(raw);
    if (/^Q[1-4]$/.test(key)) {
      return formatQuarter(key);
    }
    const qMatch = raw.match(/^quarter\s*([1-4])$/i);
    if (qMatch) return `Quarter ${qMatch[1]}`;
    if (/^[1-4]$/.test(raw)) return `Quarter ${raw}`;
    return raw;
  }

  function academicTermShortLabel(value, gradeLevel) {
    const normalized = normalizeAcademicTermForGradeLevel(value, gradeLevel);
    if (!normalized) return "";
    if (isShsGradeLevel(gradeLevel)) {
      if (/^1st\s*semester$/i.test(normalized)) return "S1";
      if (/^2nd\s*semester$/i.test(normalized)) return "S2";
      return normalized;
    }
    const key = normalizeGradePeriodKey(normalized);
    if (/^Q[1-4]$/.test(key)) return key;
    const qMatch = normalized.match(/^Quarter\s*([1-4])$/i);
    if (qMatch) return `Q${qMatch[1]}`;
    return normalized;
  }

  function getRequiredGradePeriodsForDisplay(gradeLevel, observedPeriodKeys) {
    const explicitGrade = normalizeGradeLevel(gradeLevel);
    if (explicitGrade) {
      return getRequiredGradePeriodsForGradeLevel(explicitGrade);
    }

    const keys = Array.isArray(observedPeriodKeys)
      ? observedPeriodKeys
      : Array.from(observedPeriodKeys || []);
    const normalizedKeys = keys
      .map((k) => normalizeGradePeriodKey(k))
      .filter(Boolean);

    if (normalizedKeys.some((k) => /^Q[1-4]$/.test(k))) {
      return ["Q1", "Q2", "Q3", "Q4"];
    }
    if (normalizedKeys.some((k) => k === "SEMIFINAL" || k === "FINAL")) {
      return ["Semifinal", "Final"];
    }
    return getRequiredGradePeriodsForGradeLevel(gradeLevel);
  }

  function isGradePeriodCompatibleWithGradeLevel(periodValue, gradeLevel) {
    const grade = normalizeGradeLevel(gradeLevel);
    const key = normalizeGradePeriodKey(periodValue);
    if (!grade || !key) return true;
    if (isShsGradeLevel(grade)) {
      return key === "SEMIFINAL" || key === "FINAL";
    }
    return /^Q[1-4]$/.test(key);
  }

  function getRequiredGradePeriodsForGradeLevel(gradeLevel) {
    if (isShsGradeLevel(gradeLevel)) return ["Semifinal", "Final"];
    return ["Q1", "Q2", "Q3", "Q4"];
  }

  function getRequiredGradePeriodsForStudent(user) {
    return getRequiredGradePeriodsForGradeLevel(user?.gradeLevel);
  }

  function getGradeLevelFromClassKeyOrSection(value) {
    const raw = String(value || "").trim();
    if (!raw) return "";
    const parts = splitClassLabel(raw);
    return normalizeGradeLevel(parts.section || raw);
  }

  function statusLabel(s) {
    return String(s || "")
      .replaceAll("_", " ")
      .toLowerCase()
      .replace(/(^|\s)\S/g, (t) => t.toUpperCase());
  }

  function escapeHtml(s) {
    return String(s ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function sanitizeFilename(name) {
    const base = String(name || "file")
      .replace(/[/\\?%*:|"<>]/g, "-")
      .replace(/\s+/g, " ")
      .trim();
    return base.slice(0, 80) || "file";
  }

  function filterTableRows(table, query) {
    const tbody = table.tBodies && table.tBodies[0];
    if (!tbody) return;
    const rows = Array.from(tbody.rows);
    rows.forEach((row) => {
      if (row.classList.contains("attendance-detail")) return;
      const text = row.textContent.toLowerCase();
      const match = !query || text.includes(query);
      row.style.display = match ? "" : "none";
      const detail = row.nextElementSibling;
      if (detail && detail.classList.contains("attendance-detail")) {
        if (!match) {
          detail.style.display = "none";
        } else if (detail.hidden) {
          detail.style.display = "none";
        } else {
          detail.style.display = "table-row";
        }
      }
    });
  }

  function initGlobalSearch() {
    document.querySelectorAll("[data-global-search]").forEach((input) => {
      const root = input.closest("[data-app]") || document;
      const applyFilter = () => {
        const query = (input.value || "").trim().toLowerCase();
        const scope =
          root.querySelector(".view.is-visible") || root.querySelector("main") || root;

        scope.querySelectorAll("table").forEach((table) => {
          filterTableRows(table, query);
        });

        scope.querySelectorAll(".class-card").forEach((card) => {
          if (!query) {
            card.style.display = "";
            return;
          }
          const text = card.textContent.toLowerCase();
          card.style.display = text.includes(query) ? "" : "none";
        });
      };

      input.addEventListener("input", applyFilter);
      root.querySelectorAll(".nav-pro-item[data-target]").forEach((btn) => {
        btn.addEventListener("click", () => setTimeout(applyFilter, 0));
      });
    });
  }

  function initSidebarToggle() {
    const KEY = "sisSidebarCollapsed";
    const stored = localStorage.getItem(KEY);
    const defaultCollapsed = stored ? stored === "1" : true;
    const isMobileSidebarMode = () =>
      window.matchMedia("(max-width: 900px)").matches ||
      window.matchMedia("(hover: none) and (pointer: coarse)").matches;

    const layouts = Array.from(document.querySelectorAll(".portal-layout"));
    layouts.forEach((layout) => {
      layout.classList.toggle("sidebar-collapsed", defaultCollapsed);
      const btn = layout.querySelector(".sidebar-toggle");
      if (btn) btn.setAttribute("aria-expanded", (!defaultCollapsed).toString());
      if (isMobileSidebarMode()) {
        layout.classList.remove("sidebar-collapsed", "sidebar-hovered");
        if (btn) btn.setAttribute("aria-expanded", "false");
      }
    });

    document.querySelectorAll(".sidebar-toggle").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (isMobileSidebarMode()) return;
        const layout = btn.closest(".portal-layout");
        if (!layout) return;
        const next = !layout.classList.contains("sidebar-collapsed");
        layout.classList.toggle("sidebar-collapsed", next);
        layout.classList.remove("sidebar-hovered");
        localStorage.setItem(KEY, next ? "1" : "0");
        btn.setAttribute("aria-expanded", (!next).toString());
      });
    });

    // Keep collapsed sidebar stable: do not auto-expand on hover.
    // Users can explicitly expand it using the sidebar toggle button.
    layouts.forEach((layout) => {
      layout.classList.remove("sidebar-hovered");
    });

    document.addEventListener("click", (e) => {
      if (isMobileSidebarMode()) return;
      const target = e.target;
      layouts.forEach((layout) => {
        if (layout.classList.contains("mobile-nav-open")) return;
        const sidebar = layout.querySelector(".sidebar-pro");
        if (!sidebar) return;
        if (target && sidebar.contains(target)) return;
        layout.classList.add("sidebar-collapsed");
        layout.classList.remove("sidebar-hovered");
        localStorage.setItem(KEY, "1");
        const btn = layout.querySelector(".sidebar-toggle");
        if (btn) btn.setAttribute("aria-expanded", "false");
      });
    });

    window.addEventListener("resize", () => {
      if (!isMobileSidebarMode()) return;
      layouts.forEach((layout) => {
        layout.classList.remove("sidebar-collapsed", "sidebar-hovered");
        const btn = layout.querySelector(".sidebar-toggle");
        if (btn) btn.setAttribute("aria-expanded", "false");
      });
    });
  }

  function initMobileNav() {
    const layouts = document.querySelectorAll(".portal-layout");
    if (!layouts.length) return;
    const isMobileSidebarMode = () =>
      window.matchMedia("(max-width: 900px)").matches ||
      window.matchMedia("(hover: none) and (pointer: coarse)").matches;

    const closeAll = () => {
      layouts.forEach((layout) => layout.classList.remove("mobile-nav-open"));
      document.body.classList.remove("nav-open");
    };

    layouts.forEach((layout) => {
      let trigger = layout.querySelector(".mobile-nav-trigger");
      if (!trigger) {
        trigger = document.createElement("button");
        trigger.type = "button";
        trigger.className = "mobile-nav-trigger";
        trigger.setAttribute("aria-label", "Open navigation");
        trigger.setAttribute("aria-expanded", "false");
        trigger.innerHTML = '<i class="bx bx-menu"></i>';
        const topbar = layout.querySelector(".topbar-pro");
        if (topbar) {
          const head = topbar.firstElementChild;
          if (head) {
            head.classList.add("topbar-head");
            head.prepend(trigger);
          } else {
            topbar.prepend(trigger);
          }
        } else {
          layout.prepend(trigger);
        }
      }

      let backdrop = layout.querySelector(".mobile-nav-backdrop");
      if (!backdrop) {
        backdrop = document.createElement("div");
        backdrop.className = "mobile-nav-backdrop";
        layout.prepend(backdrop);
      }

      const setOpen = (open) => {
        if (isMobileSidebarMode()) {
          layout.classList.remove("sidebar-collapsed", "sidebar-hovered");
        }
        layout.classList.toggle("mobile-nav-open", open);
        document.body.classList.toggle("nav-open", open);
        trigger.setAttribute("aria-expanded", open ? "true" : "false");
      };

      trigger.addEventListener("click", () => {
        const next = !layout.classList.contains("mobile-nav-open");
        setOpen(next);
      });

      backdrop.addEventListener("click", () => setOpen(false));

      layout.querySelectorAll(".nav-pro-item, [data-sign-out]").forEach((btn) => {
        btn.addEventListener("click", () => setOpen(false));
      });

      // Defensive reset for page loads/back-forward cache on mobile.
      if (isMobileSidebarMode()) {
        setOpen(false);
      }
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        closeAll();
      }
    });
  }

  // -----------------------
  // IndexedDB file store (browser-native; no deps)
  // -----------------------
  const IDB_NAME = "sisFileStore";
  const IDB_VER = 1;
  const IDB_STORE = "files";

  function openFileDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(IDB_NAME, IDB_VER);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: "id" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbPutFile(record) {
    const db = await openFileDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).put(record);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function idbGetFile(id) {
    const db = await openFileDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  // -----------------------
  // Enrollment store helpers (localStorage)
  // -----------------------
  function getAllEnrollments() {
    return safeParse(localStorage.getItem(LS.enrollmentsAll), []);
  }

  function setAllEnrollments(items, options = {}) {
    localStorage.setItem(LS.enrollmentsAll, JSON.stringify(items));
    if (options && options.skipSync) return;
  }

  function fullNameFromData(data) {
    const fn = `${data?.firstName || ""} ${data?.lastName || ""}`.trim();
    return fn || "";
  }

  function isValidEmail(value) {
    const email = String(value || "").trim();
    if (!email) return false;
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  }

  function isValidGmail(value) {
    const email = String(value || "").trim();
    return isValidEmail(email) && email.toLowerCase().endsWith("@gmail.com");
  }

  function canDownloadDocument(currentUser, enrollment, docKey) {
    if (!currentUser || !enrollment || !docKey) return false;
    if (currentUser.role === "admin") return true;
    if (currentUser.role === "student") {
      const ownerLrn = enrollment.owner?.lrn || "";
      const userLrn = currentUser.lrn || "";
      return ownerLrn && userLrn && ownerLrn === userLrn;
    }
    // Teachers do NOT get doc access
    return false;
  }

  function buildEnrollmentDocDownloadUrl(ref, docKey, options = {}) {
    const params = new URLSearchParams();
    params.set("ref", String(ref || ""));
    params.set("docKey", String(docKey || ""));
    if (options.inline) params.set("inline", "1");
    return `${API_BASE}/doc_download.php?${params.toString()}`;
  }

  function downloadBlobAsFile(blob, filename) {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename || "document";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function openBlobForView(blob, options = {}) {
    if (!blob) return false;
    const blobToOpen =
      blob instanceof Blob
        ? blob
        : new Blob([blob], { type: String(options.mime || "application/octet-stream") });
    const url = URL.createObjectURL(blobToOpen);
    const win = window.open(url, "_blank", "noopener");
    if (!win) {
      URL.revokeObjectURL(url);
      return false;
    }
    // Give the new tab enough time to load the object URL before cleanup.
    window.setTimeout(() => URL.revokeObjectURL(url), 60 * 1000);
    return true;
  }

  // -----------------------
  // LOGIN PAGE
  // -----------------------
  function initLoginPage() {
    const form = document.querySelector("#login-form");
    if (!form) return;

    ensureSeedAccounts();

    const yearEl = document.querySelector("#year");
    if (yearEl) yearEl.textContent = new Date().getFullYear();

    const usernameInput = form.querySelector("#username");
    const passwordInput = form.querySelector("#password");
    const rememberMe = form.querySelector("#rememberMe");
    const forgotBtn = document.querySelector("#forgotBtn");
    const notEnrolledBtn = document.querySelector("#notEnrolledBtn");

    const capsHint = document.querySelector("#caps-hint");
    const errorBox = form.querySelector(".form-error");
    const togglePasswordBtn = form.querySelector("[data-toggle-password]");
    const loginBtn = document.querySelector("#loginBtn");
    const spinner = loginBtn?.querySelector(".btn-spinner");
    const btnText = loginBtn?.querySelector(".btn-text");

    // remember username
    const remembered = localStorage.getItem(LS.rememberedUser);
    if (remembered && usernameInput) {
      usernameInput.value = remembered;
      if (rememberMe) rememberMe.checked = true;
    }

    // caps lock indicator
    passwordInput?.addEventListener("keyup", (e) => {
      const on = e.getModifierState && e.getModifierState("CapsLock");
      if (capsHint) capsHint.hidden = !on;
    });

    // toggle password
    if (togglePasswordBtn && passwordInput) {
      const icon = togglePasswordBtn.querySelector("i");
      togglePasswordBtn.addEventListener("click", () => {
        const isPassword = passwordInput.type === "password";
        passwordInput.type = isPassword ? "text" : "password";
        icon?.classList.toggle("bx-show", !isPassword);
        icon?.classList.toggle("bx-hide", isPassword);
      });
    }

    const forgotModal = document.querySelector("#forgot-modal");
    const forgotError = forgotModal?.querySelector("#forgot-error");
    const forgotSuccess = forgotModal?.querySelector("#forgot-success");
    const forgotNextBtn = forgotModal?.querySelector("[data-forgot-next]");
    const forgotBackBtn = forgotModal?.querySelector("[data-forgot-back]");
    const forgotResendBtn = forgotModal?.querySelector("[data-forgot-resend]");
    const forgotIdentifierInput =
      forgotModal?.querySelector("#forgot-identifier");
    const forgotOtpInput = forgotModal?.querySelector("#forgot-otp");
    const forgotPassInput = forgotModal?.querySelector("#forgot-password");
    const forgotConfirmInput = forgotModal?.querySelector("#forgot-confirm");
    const forgotSteps = {
      email: forgotModal?.querySelector('[data-forgot-step="email"]'),
      otp: forgotModal?.querySelector('[data-forgot-step="otp"]'),
      reset: forgotModal?.querySelector('[data-forgot-step="reset"]'),
    };

    let forgotStep = "email";
    let forgotToken = "";
    let forgotIdentifier = "";

    function showForgotError(msg) {
      if (!forgotError) return;
      forgotError.hidden = false;
      forgotError.textContent = msg;
    }

    function showForgotSuccess(msg) {
      if (!forgotSuccess) return;
      forgotSuccess.hidden = false;
      forgotSuccess.textContent = msg;
    }

    function clearForgotMessages() {
      if (forgotError) {
        forgotError.hidden = true;
        forgotError.textContent = "";
      }
      if (forgotSuccess) {
        forgotSuccess.hidden = true;
        forgotSuccess.textContent = "";
      }
    }

    function setForgotLoading(on) {
      if (forgotNextBtn) forgotNextBtn.disabled = on;
      if (forgotBackBtn) forgotBackBtn.disabled = on;
      if (forgotResendBtn) forgotResendBtn.disabled = on;
    }

    function setForgotStep(step) {
      forgotStep = step;
      if (forgotSteps.email) forgotSteps.email.hidden = step !== "email";
      if (forgotSteps.otp) forgotSteps.otp.hidden = step !== "otp";
      if (forgotSteps.reset) forgotSteps.reset.hidden = step !== "reset";
      if (forgotBackBtn) forgotBackBtn.hidden = step === "email";
      if (forgotNextBtn) {
        forgotNextBtn.textContent =
          step === "reset" ? "Update password" : "Continue";
      }
    }

    function forgotOk(res) {
      if (!res) return false;
      if (res.success === true) return true;
      if (res.ok === true) return true;
      return false;
    }

    function otpResponseMessage(res, fallback) {
      const msg = res?.message || fallback;
      const otp = String(res?.otp || "").trim();
      return otp ? `${msg} OTP: ${otp}` : msg;
    }

    function openForgotModal() {
      if (!forgotModal) return;
      forgotModal.hidden = false;
      forgotModal.setAttribute("aria-hidden", "false");
      clearForgotMessages();
      forgotToken = "";
      forgotIdentifier = "";
      if (forgotIdentifierInput) {
        const candidate = usernameInput?.value?.trim() || "";
        forgotIdentifierInput.value = candidate.includes("@") ? candidate : "";
      }
      if (forgotOtpInput) forgotOtpInput.value = "";
      if (forgotPassInput) forgotPassInput.value = "";
      if (forgotConfirmInput) forgotConfirmInput.value = "";
      setForgotStep("email");
      forgotIdentifierInput?.focus();
    }

    function closeForgotModal() {
      if (!forgotModal) return;
      forgotModal.hidden = true;
      forgotModal.setAttribute("aria-hidden", "true");
    }

    async function handleForgotNext() {
      clearForgotMessages();

      if (!apiAvailable && window.location.protocol !== "file:") {
        await pingApi();
      }
      if (!apiAvailable) {
        showForgotError("Server unavailable. Please try again later.");
        return;
      }

      if (forgotStep === "email") {
        const identifier = String(forgotIdentifierInput?.value || "").trim();
        if (!identifier) {
          showForgotError("Please enter your email address.");
          return;
        }
        if (!isValidEmail(identifier)) {
          showForgotError("Please enter a valid email address.");
          return;
        }
        setForgotLoading(true);
        const res = await apiPost("forgot_password.php", { identifier });
        setForgotLoading(false);
        if (!forgotOk(res)) {
          showForgotError(
            res?.message || res?.error || "Unable to process password reset."
          );
          return;
        }
        forgotIdentifier = identifier;
        showForgotSuccess(otpResponseMessage(res, "OTP sent to your email."));
        setForgotStep("otp");
        forgotOtpInput?.focus();
        return;
      }

      if (forgotStep === "otp") {
        const otp = String(forgotOtpInput?.value || "").trim();
        if (!/^[0-9]{6}$/.test(otp)) {
          showForgotError("Enter the 6-digit OTP.");
          return;
        }
        setForgotLoading(true);
        const res = await apiPost("verify_otp.php", {
          identifier: forgotIdentifier,
          otp,
        });
        setForgotLoading(false);
        if (!forgotOk(res) || !res?.token) {
          showForgotError(res?.message || res?.error || "Invalid or expired OTP.");
          return;
        }
        forgotToken = res.token;
        showForgotSuccess("OTP verified. Please set a new password.");
        setForgotStep("reset");
        forgotPassInput?.focus();
        return;
      }

      if (forgotStep === "reset") {
        const pass = String(forgotPassInput?.value || "").trim();
        const confirm = String(forgotConfirmInput?.value || "").trim();
        if (pass.length < 8) {
          showForgotError("Password must be at least 8 characters.");
          return;
        }
        if (pass !== confirm) {
          showForgotError("Passwords do not match.");
          return;
        }
        if (!forgotToken) {
          showForgotError("Reset session expired. Please try again.");
          setForgotStep("email");
          return;
        }
        setForgotLoading(true);
        const res = await apiPost("reset_password.php", {
          token: forgotToken,
          password: pass,
        });
        setForgotLoading(false);
        if (!forgotOk(res)) {
          showForgotError(res?.message || res?.error || "Unable to reset password.");
          return;
        }
        if (forgotIdentifier) {
          const needle = String(forgotIdentifier).toLowerCase();
          const accounts = getAccounts();
          if (Array.isArray(accounts) && accounts.length) {
            let changed = false;
            const next = accounts.map((a) => {
              const email = String(a.email || "").toLowerCase();
              const username = String(a.username || "").toLowerCase();
              if (email === needle || username === needle) {
                changed = true;
                return { ...a, password: pass };
              }
              return a;
            });
            if (changed) setAccounts(next, { skipSync: true });
          }
        }
        showForgotSuccess("Password updated. You can sign in now.");
        window.setTimeout(() => {
          closeForgotModal();
        }, 1200);
      }
    }

    forgotBtn?.addEventListener("click", openForgotModal);

    forgotModal?.querySelectorAll("[data-forgot-close]").forEach((btn) => {
      btn.addEventListener("click", closeForgotModal);
    });

    forgotBackBtn?.addEventListener("click", () => {
      if (forgotStep === "otp") setForgotStep("email");
      else if (forgotStep === "reset") setForgotStep("otp");
    });

    forgotNextBtn?.addEventListener("click", handleForgotNext);

    forgotResendBtn?.addEventListener("click", async () => {
      clearForgotMessages();
      if (!forgotIdentifier) {
        showForgotError("Enter your email address first.");
        setForgotStep("email");
        return;
      }
      if (!apiAvailable && window.location.protocol !== "file:") {
        await pingApi();
      }
      if (!apiAvailable) {
        showForgotError("Server unavailable. Please try again later.");
        return;
      }
      setForgotLoading(true);
      const res = await apiPost("forgot_password.php", {
        identifier: forgotIdentifier,
      });
      setForgotLoading(false);
      if (!forgotOk(res)) {
        showForgotError(res?.message || res?.error || "Unable to resend OTP.");
        return;
      }
      showForgotSuccess(otpResponseMessage(res, "OTP resent."));
    });

    forgotModal?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        handleForgotNext();
      }
      if (e.key === "Escape") {
        closeForgotModal();
      }
    });

    notEnrolledBtn?.addEventListener("click", () => {
      window.location.href = "enroll.html";
    });

// Mission / Vision rotator (index.html only)
(function initMissionVisionRotator() {
  const rotator = document.querySelector("#mv-rotator");
  const labelEl = document.querySelector("#mv-label");
  const textEl = document.querySelector("#mv-text");
  if (!rotator || !labelEl || !textEl) return;

  const items = [
    {
      label: "Mission",
      html:
        "To protect and promote the right of every Filipino to quality, equitable, culture-based, and complete basic education<br>where:<br><br><strong>Students</strong> learn in a child-friendly, gender-sensitive, safe, and motivating environment.<br><strong>Teachers</strong> facilitate learning and continually nurture every learner.<br><strong>Administrators and staff</strong> ensure an enabling and supportive environment for effective learning.<br><strong>Family, community, and stakeholders</strong> actively share responsibility for developing lifelong learners.",
    },
    {
      label: "Vision",
      html:
        "We dream of Filipinos<br>who deeply love their country,<br>whose values and competencies<br>help them realize their full potential,<br>and contribute meaningfully to nation-building.",
    },
  ];

  let idx = 0;
  const DISPLAY_MS = 6500;
  const FADE_MS = 450;

  function show(i) {
    const it = items[i];
    labelEl.textContent = it.label;
    if (typeof it.html === "string") {
      textEl.innerHTML = it.html;
      return;
    }
    textEl.textContent = it.text;
  }

  function next() {
    rotator.classList.add("is-fading");
    window.setTimeout(() => {
      idx = (idx + 1) % items.length;
      show(idx);
      window.requestAnimationFrame(() => rotator.classList.remove("is-fading"));
    }, FADE_MS);
  }

  show(idx);
  window.setInterval(next, DISPLAY_MS);
})();


    function showError(msg) {
      if (!errorBox) return;
      errorBox.hidden = false;
      errorBox.textContent = msg;
    }

    function clearError() {
      if (!errorBox) return;
      errorBox.hidden = true;
      errorBox.textContent = "";
    }

    function setLoading(on) {
      if (!loginBtn) return;
      loginBtn.disabled = on;
      if (spinner) spinner.style.display = on ? "inline-block" : "none";
      if (btnText) btnText.textContent = on ? "Signing in..." : "Sign In";
    }

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      clearError();

      const u = (usernameInput?.value || "").trim();
      const p = (passwordInput?.value || "").trim();

      if (!u || !p) {
        showError("Please enter both username and password.");
        (u ? passwordInput : usernameInput)?.focus();
        return;
      }

      if (rememberMe?.checked) localStorage.setItem(LS.rememberedUser, u);
      else localStorage.removeItem(LS.rememberedUser);

      setLoading(true);

      const apiRes = await apiPost("login.php", { username: u, password: p });
      const fallbackToLocal = shouldFallbackToLocal(apiRes);
      if (apiRes && apiRes.ok && apiRes.user) {
        apiAvailable = true;
        setCurrentUser(apiRes.user);
        const target = String(apiRes.redirect || "")
          .replace(".php", ".html")
          .trim();
        const fallback =
          apiRes.user.role === "admin"
            ? "admin.html"
            : apiRes.user.role === "teacher"
            ? "teacher.html"
            : "student.html";
        window.location.href = target || fallback;
        return;
      }

      if (apiRes && !apiRes.ok && !fallbackToLocal) {
        showError(apiRes.error || "Invalid username or password.");
        setLoading(false);
        return;
      }

      if (fallbackToLocal) {
        apiAvailable = false;
        ensureSeedAccounts({ force: true });
      }

      const account = findAccountByUsername(u);
      if (account) {
        const status = String(account.status || "ACTIVE").toUpperCase();
        if (status !== "ACTIVE") {
          showError("Account is not active. Please contact the admin.");
          setLoading(false);
          return;
        }
        if (String(account.password || "") !== p) {
          showError("Invalid username or password.");
          setLoading(false);
          return;
        }
        const current = buildCurrentUserFromAccount(account);
        setCurrentUser(current);
        upsertAccount({ ...account, lastLoginAt: nowIso() });
        const redirect =
          current.role === "admin"
            ? "admin.html"
            : current.role === "teacher"
            ? "teacher.html"
            : "student.html";
        window.location.href = redirect;
        return;
      }

      showError("Account not found. Please contact the admin.");
      setLoading(false);
    });
  }

  // -----------------------
  // RESET PASSWORD PAGE
  // -----------------------
  function initResetPage() {
    const form = document.querySelector("#reset-form");
    if (!form) return;

    const params = new URLSearchParams(window.location.search);
    const token = params.get("token") || "";

    const passwordInput = form.querySelector("#reset-password");
    const confirmInput = form.querySelector("#reset-confirm");
    const errorBox = form.querySelector(".form-error");
    const successBox = form.querySelector(".form-success");
    const submitBtn = form.querySelector("#reset-submit");
    const spinner = submitBtn?.querySelector(".btn-spinner");
    const btnText = submitBtn?.querySelector(".btn-text");
    const backBtn = form.querySelector("#reset-back");

    function showError(msg) {
      if (!errorBox) return;
      errorBox.hidden = !msg;
      errorBox.textContent = msg || "";
    }

    function showSuccess(msg) {
      if (!successBox) return;
      successBox.hidden = !msg;
      successBox.textContent = msg || "";
    }

    function setLoading(on) {
      if (!submitBtn) return;
      submitBtn.disabled = on;
      if (spinner) spinner.style.display = on ? "inline-block" : "none";
      if (btnText) btnText.textContent = on ? "Updating..." : "Set New Password";
    }

    if (!token) {
      showError("Reset token missing. Please use the link from your email.");
      return;
    }

    backBtn?.addEventListener("click", () => {
      window.location.href = "index.html";
    });

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      showError("");
      showSuccess("");

      const pass = (passwordInput?.value || "").trim();
      const confirm = (confirmInput?.value || "").trim();

      if (pass.length < 8) {
        showError("Password must be at least 8 characters.");
        return;
      }
      if (pass !== confirm) {
        showError("Passwords do not match.");
        return;
      }

      if (!apiAvailable && window.location.protocol !== "file:") {
        await pingApi();
      }
      if (!apiAvailable) {
        showError("Server unavailable. Please try again later.");
        return;
      }

      setLoading(true);
      const res = await apiPost("reset_password.php", { token, password: pass });
      setLoading(false);

      if (!res?.ok) {
        showError(res?.error || "Unable to reset password.");
        return;
      }

      showSuccess("Password updated. Redirecting to sign in...");
      window.setTimeout(() => {
        window.location.href = "index.html";
      }, 1200);
    });
  }

  // -----------------------
  // STUDENT PORTAL
  // -----------------------
  function studentInitials(name) {
    return (
      String(name || "")
        .split(" ")
        .filter(Boolean)
        .map((s) => s[0])
        .join("")
        .toUpperCase()
        .slice(0, 2) || "N/A"
    );
  }

  function getStudentProfilePhoto(user) {
    return String(user?.photoDataUrl || user?.avatarUrl || "").trim();
  }

  function getBestEnrollmentForStudent(user) {
    const lrn = String(user?.lrn || "").trim();
    const accountId = String(user?.id || "").trim();
    if (!lrn && !accountId) return null;

    const all = getAllEnrollments();
    const mine = all.filter((e) => {
      const ownerLrn = String(e?.owner?.lrn || e?.data?.lrn || "").trim();
      const linkedId = String(e?.linkedAccountId || "").trim();
      if (lrn && ownerLrn && ownerLrn === lrn) return true;
      if (accountId && linkedId && linkedId === accountId) return true;
      return false;
    });
    if (mine.length === 0) return null;

    const scoreStatus = (status) => {
      const s = String(status || "").toUpperCase();
      if (s === STATUS.APPROVED) return 5;
      if (s === STATUS.IN_REVIEW) return 4;
      if (s === STATUS.MISSING_DOCS) return 3;
      if (s === STATUS.PENDING) return 2;
      if (s === STATUS.REJECTED) return 1;
      return 0;
    };

    const hasPlacement = (e) => {
      const d = e?.data || {};
      return !!(
        String(d.gradeLevel || "").trim() ||
        String(d.section || "").trim() ||
        String(d.strand || "").trim() ||
        String(d.adviser || "").trim()
      );
    };

    const timeValue = (e) => {
      const vals = [e?.approvedAt, e?.updatedAt, e?.submittedAt]
        .map((v) => Date.parse(v))
        .filter((n) => Number.isFinite(n));
      if (vals.length === 0) return 0;
      return Math.max(...vals);
    };

    const approved = mine
      .filter((e) => String(e?.status || "").toUpperCase() === STATUS.APPROVED)
      .sort((a, b) => {
        const placementDiff = Number(hasPlacement(b)) - Number(hasPlacement(a));
        if (placementDiff) return placementDiff;
        return timeValue(b) - timeValue(a);
      });
    if (approved.length > 0) return approved[0];

    return mine.slice().sort((a, b) => {
      const statusDiff = scoreStatus(b?.status) - scoreStatus(a?.status);
      if (statusDiff) return statusDiff;
      const placementDiff = Number(hasPlacement(b)) - Number(hasPlacement(a));
      if (placementDiff) return placementDiff;
      return timeValue(b) - timeValue(a);
    })[0] || null;
  }

  function applyEnrollmentPlacementToStudentUser(user, enrollment) {
    if (!user || !enrollment || !enrollment.data) return user;
    const data = enrollment.data || {};
    const next = { ...user };

    const gradeRaw =
      String(data.gradeLevel || "").trim() ||
      normalizeGradeLevel(String(data.section || "").trim());
    if (gradeRaw) {
      next.gradeLevel = String(gradeRaw);
    }

    const section = String(data.section || "").trim();
    if (section) next.section = section;

    const adviser = String(data.adviser || "").trim();
    if (adviser) next.adviser = adviser;

    const strand = String(data.strand || "").trim();
    if (strand) next.strand = strand;

    const schoolYear = String(data.schoolYear || "").trim();
    if (schoolYear) next.schoolYear = schoolYear;

    const term = normalizeAcademicTermForGradeLevel(
      data.semester || data.semesterLabel || "",
      next.gradeLevel || user.gradeLevel || ""
    );
    if (term) next.semesterLabel = term;

    return next;
  }

  function resolveStudentPortalUser(seedUser) {
    const base = seedUser || getCurrentUser();
    if (!base) return null;

    const accounts = getAccounts();
    const idx = findAccountIndex(
      accounts,
      accountKey(base) || base.username || base.lrn || ""
    );
    const account = idx >= 0 ? { ...accounts[idx] } : {};
    let merged = { ...base, ...account };

    // Enrollment placement is the source of truth for a student's current grade/section.
    merged = applyEnrollmentPlacementToStudentUser(
      merged,
      getBestEnrollmentForStudent(merged)
    );

    const sectionName = String(merged.section || "").trim().toLowerCase();
    if (sectionName) {
      const section = getSections().find(
        (s) => String(s.name || "").trim().toLowerCase() === sectionName
      );
      if (section) {
        if (!String(merged.gradeLevel || "").trim() && section.gradeLevel != null) {
          merged.gradeLevel = String(section.gradeLevel);
        }
        if (!String(merged.strand || "").trim() && section.strand) {
          merged.strand = String(section.strand);
        }
        if (!String(merged.adviser || "").trim() && section.adviser) {
          merged.adviser = String(section.adviser);
        }
      }
    }

    if (!merged.displayName) merged.displayName = merged.username || "Student";
    return merged;
  }

  function paintStudentTopbarAvatar(root, user) {
    const wrap = root.querySelector(".topbar-user .avatar");
    if (!wrap) return;
    const text = wrap.querySelector(".js-student-initials");
    const src = getStudentProfilePhoto(user);
    let img = wrap.querySelector("img.student-avatar-image");

    if (src) {
      if (!img) {
        img = document.createElement("img");
        img.className = "student-avatar-image";
        img.alt = "Student profile photo";
        wrap.appendChild(img);
      }
      img.src = src;
      wrap.classList.add("has-photo");
      if (text) text.hidden = true;
      return;
    }

    wrap.classList.remove("has-photo");
    if (img) img.remove();
    if (text) {
      text.hidden = false;
      text.textContent = studentInitials(user?.displayName || user?.username || "");
    }
  }

  function paintStudentProfilePhotoPreview(root, src, initials) {
    const img = root.querySelector("#s-profile-photo-img");
    const fallback = root.querySelector("#s-profile-photo-fallback");
    const preview = root.querySelector("#s-profile-photo-preview");
    if (!preview || !img || !fallback) return;

    if (src) {
      img.src = src;
      img.hidden = false;
      fallback.hidden = true;
      preview.classList.add("has-photo");
    } else {
      img.hidden = true;
      img.removeAttribute("src");
      fallback.hidden = false;
      fallback.textContent = initials || "SN";
      preview.classList.remove("has-photo");
    }
  }

  function applyStudentPortalIdentity(root, user) {
    if (!root || !user) return;
    const setAll = (sel, txt) =>
      root.querySelectorAll(sel).forEach((el) => (el.textContent = txt));

    const name = user.displayName || user.username || "N/A";
    const initials = studentInitials(name);
    const gradeLevel = String(user.gradeLevel || "").trim() || "N/A";
    const section = String(user.section || "").trim() || "N/A";
    const strand = String(user.strand || "").trim() || "N/A";
    const adviser = String(user.adviser || "").trim() || "N/A";
    const semesterLabel = String(user.semesterLabel || user.semester || "").trim() || "N/A";
    const schoolYear = String(user.schoolYear || "").trim() || "N/A";

    setAll(".js-student-name", name);
    setAll(".js-student-lrn", user.lrn || "N/A");
    setAll(".js-student-strand", strand);
    setAll(".js-student-adviser", adviser);
    setAll(".js-semester-label", semesterLabel);
    setAll(".js-school-year", schoolYear);
    setAll(".js-attendance-value", `${user.attendance ?? 0}%`);
    setAll(".js-units-value", String(user.units ?? 0));
    setAll(".js-student-curriculum", user.curriculum || "N/A");
    setAll(".js-student-initials", initials);
    setAll(".js-student-grade-level", gradeLevel);
    setAll(".js-student-section", section);
    setAll(".js-student-username", user.username || "N/A");

    paintStudentTopbarAvatar(root, user);
    paintStudentProfilePhotoPreview(root, getStudentProfilePhoto(user), initials);
  }

  function readImageAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("Unable to read file."));
      reader.readAsDataURL(file);
    });
  }

  function loadImageFromDataUrl(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Unable to load image."));
      img.src = src;
    });
  }

  function clampNumber(value, min, max) {
    const n = Number(value);
    if (!Number.isFinite(n)) return min;
    if (n < min) return min;
    if (n > max) return max;
    return n;
  }

  function resolvePortalAccountUser(seedUser) {
    const base = seedUser || getCurrentUser();
    if (!base) return null;
    const accounts = getAccounts();
    const idx = findAccountIndex(
      accounts,
      accountKey(base) || base.username || base.lrn || base.teacherId || base.adminId || ""
    );
    const account = idx >= 0 ? { ...accounts[idx] } : {};
    const merged = { ...base, ...account };
    if (!merged.displayName) merged.displayName = merged.username || merged.role || "User";
    return merged;
  }

  function formatPortalToken(value, fallback = "N/A") {
    const raw = String(value || "").trim();
    if (!raw) return fallback;
    return raw
      .replace(/_/g, " ")
      .toLowerCase()
      .replace(/\b[a-z]/g, (m) => m.toUpperCase());
  }

  function formatPortalDateTime(value, fallback = "N/A") {
    const raw = String(value || "").trim();
    if (!raw) return fallback;
    const dt = new Date(raw);
    if (Number.isNaN(dt.getTime())) return fallback;
    return dt.toLocaleString();
  }

  function paintPortalTopbarAvatar(root, user, initialsSelector) {
    const wrap = root?.querySelector?.(".topbar-user .avatar");
    if (!wrap) return;

    const text =
      (initialsSelector && wrap.querySelector(initialsSelector)) ||
      wrap.querySelector("span");
    const src = getStudentProfilePhoto(user);
    let img = wrap.querySelector("img.portal-avatar-image");

    if (src) {
      if (!img) {
        img = document.createElement("img");
        img.className = "portal-avatar-image";
        img.alt = "Profile photo";
        wrap.appendChild(img);
      }
      img.src = src;
      wrap.classList.add("has-photo");
      if (text) text.hidden = true;
      return;
    }

    wrap.classList.remove("has-photo");
    if (img) img.remove();
    if (text) {
      text.hidden = false;
      text.textContent = studentInitials(user?.displayName || user?.username || "");
    }
  }

  function paintPortalProfilePhotoPreview(root, prefix, src, initials) {
    const img = root?.querySelector?.(`#${prefix}-profile-photo-img`);
    const fallback = root?.querySelector?.(`#${prefix}-profile-photo-fallback`);
    const preview = root?.querySelector?.(`#${prefix}-profile-photo-preview`);
    if (!img || !fallback || !preview) return;

    if (src) {
      img.src = src;
      img.hidden = false;
      fallback.hidden = true;
      preview.classList.add("has-photo");
      return;
    }

    img.hidden = true;
    img.removeAttribute("src");
    fallback.hidden = false;
    fallback.textContent = initials || "NA";
    preview.classList.remove("has-photo");
  }

  function applyTeacherPortalIdentity(root, user) {
    if (!root || !user) return;
    const setAll = (sel, txt) =>
      root.querySelectorAll(sel).forEach((el) => (el.textContent = txt));

    const name = user.displayName || user.username || "N/A";
    const initials = studentInitials(name);
    const teacherId = String(user.teacherId || "").trim() || "N/A";
    const dept = String(user.department || "").trim() || "N/A";
    const username = String(user.username || "").trim() || "N/A";
    const status = formatPortalToken(user.status || "ACTIVE");
    const schoolYear = String(user.schoolYear || "").trim() || "N/A";
    const advisory = String(user.section || "").trim() || "N/A";
    const semester = String(user.semesterLabel || user.semester || "").trim() || "N/A";

    setAll(".js-teacher-name", name);
    setAll(".js-teacher-initials", initials);
    setAll(".js-teacher-id", teacherId);
    setAll(".js-teacher-dept", dept);
    setAll(".js-teacher-username", username);
    setAll(".js-teacher-role", "Teacher");
    setAll(".js-teacher-status", status);
    setAll(".js-teacher-school-year", schoolYear);
    setAll(".js-teacher-last-login", formatPortalDateTime(user.lastLoginAt));
    setAll(".js-teacher-advisory", advisory);
    setAll(".js-teacher-semester", semester);

    paintPortalTopbarAvatar(root, user, ".js-teacher-initials");
    paintPortalProfilePhotoPreview(root, "t", getStudentProfilePhoto(user), initials);
  }

  function applyAdminPortalIdentity(root, user) {
    if (!root || !user) return;
    const setAll = (sel, txt) =>
      root.querySelectorAll(sel).forEach((el) => (el.textContent = txt));

    const name = user.displayName || user.username || "Admin";
    const initials = studentInitials(name);
    const adminId = String(user.adminId || "").trim() || "A-0001";
    const username = String(user.username || "").trim() || "N/A";
    const dept = String(user.department || "").trim() || "Administration";
    const status = formatPortalToken(user.status || "ACTIVE");
    const schoolYear = String(user.schoolYear || "").trim() || "N/A";

    setAll(".js-admin-name", name);
    setAll(".js-admin-initials", initials);
    setAll(".js-admin-id", adminId);
    setAll(".js-admin-username", username);
    setAll(".js-admin-department", dept);
    setAll(".js-admin-role", "Administrator");
    setAll(".js-admin-status", status);
    setAll(".js-admin-school-year", schoolYear);
    setAll(".js-admin-last-login", formatPortalDateTime(user.lastLoginAt));

    paintPortalTopbarAvatar(root, user, ".js-admin-initials");
    paintPortalProfilePhotoPreview(root, "a", getStudentProfilePhoto(user), initials);
  }

  function migrateTeacherProfileReferences(previousAccount, updatedAccount) {
    const prevUsername = String(previousAccount?.username || "").trim();
    const nextUsername = String(updatedAccount?.username || "").trim();
    const prevTeacherId = String(previousAccount?.teacherId || "").trim();
    const nextTeacherId = String(updatedAccount?.teacherId || "").trim();
    const nextDisplayName = String(
      updatedAccount?.displayName || updatedAccount?.username || "Teacher"
    ).trim();
    const usernameChanged =
      prevUsername && nextUsername && prevUsername.toLowerCase() !== nextUsername.toLowerCase();

    if (usernameChanged) {
      const assignments = getClassAssignments();
      let touchedAssignments = false;
      assignments.forEach((a) => {
        if (String(a.teacherUsername || "").trim().toLowerCase() === prevUsername.toLowerCase()) {
          a.teacherUsername = nextUsername;
          touchedAssignments = true;
        }
      });
      if (touchedAssignments) setClassAssignments(assignments, { skipSync: true });

      const gradebook = getGradebook();
      let touchedGradebook = false;
      (Array.isArray(gradebook.entries) ? gradebook.entries : []).forEach((e) => {
        if (String(e.teacherUsername || "").trim().toLowerCase() === prevUsername.toLowerCase()) {
          e.teacherUsername = nextUsername;
          touchedGradebook = true;
        }
      });
      if (touchedGradebook) setGradebook(gradebook, { skipSync: true });

      const attendance = getAttendance();
      let touchedAttendance = false;
      (Array.isArray(attendance.entries) ? attendance.entries : []).forEach((e) => {
        if (String(e.teacherUsername || "").trim().toLowerCase() === prevUsername.toLowerCase()) {
          e.teacherUsername = nextUsername;
          touchedAttendance = true;
        }
      });
      if (touchedAttendance) setAttendance(attendance, { skipSync: true });
    }

    if (nextDisplayName) {
      const assignments = getClassAssignments();
      let touchedAssignmentsName = false;
      assignments.forEach((a) => {
        const sameByUsername =
          nextUsername &&
          String(a.teacherUsername || "").trim().toLowerCase() === nextUsername.toLowerCase();
        const sameByTeacherId =
          nextTeacherId &&
          String(a.teacherId || "").trim().toLowerCase() === nextTeacherId.toLowerCase();
        const fallbackByPrevTeacherId =
          !sameByTeacherId &&
          prevTeacherId &&
          String(a.teacherId || "").trim().toLowerCase() === prevTeacherId.toLowerCase();
        if (sameByUsername || sameByTeacherId || fallbackByPrevTeacherId) {
          if (String(a.teacherName || "") !== nextDisplayName) {
            a.teacherName = nextDisplayName;
            touchedAssignmentsName = true;
          }
        }
      });
      if (touchedAssignmentsName) setClassAssignments(assignments, { skipSync: true });
    }
  }

  function initPortalAccountProfileEditor(root, options = {}) {
    if (!root) return { refresh() {} };

    const prefix = String(options.prefix || "").trim();
    if (!prefix) return { refresh() {} };
    const q = (suffix) => root.querySelector(`#${prefix}-${suffix}`);

    const profileForm = q("profile-form");
    const profileFeedback = q("profile-feedback");
    const photoInput = q("profile-photo-input");
    const photoUploadBtn = q("profile-photo-upload");
    const photoRemoveBtn = q("profile-photo-remove");
    const profileResetBtn = q("profile-reset");
    const photoCropModal = q("photo-crop-modal");
    const photoCropStage = q("photo-crop-stage");
    const photoCropImg = q("photo-crop-image");
    const photoCropZoom = q("photo-crop-zoom");
    const photoCropApplyBtn = q("photo-crop-apply");
    const photoCropResetBtn = q("photo-crop-reset");

    if (!profileForm) {
      return { refresh() {} };
    }

    let profilePhotoDraft = getStudentProfilePhoto(options.getUser?.());
    let profilePhotoCropState = null;

    const showProfileFeedback = (type, message) => {
      if (!profileFeedback) return;
      if (!message) {
        profileFeedback.hidden = true;
        profileFeedback.className = "";
        profileFeedback.textContent = "";
        return;
      }
      profileFeedback.hidden = false;
      profileFeedback.className = type === "error" ? "form-error" : "form-success";
      profileFeedback.textContent = message;
    };

    const readPhotoCropStageMetrics = () => {
      if (!photoCropStage) return null;
      const rect = photoCropStage.getBoundingClientRect();
      const width = Math.max(1, Math.round(rect.width || 0));
      const height = Math.max(1, Math.round(rect.height || 0));
      if (!width || !height) return null;
      return { width, height };
    };

    const syncPhotoCropDerivedMetrics = () => {
      if (!profilePhotoCropState) return null;
      const stage = readPhotoCropStageMetrics();
      if (!stage) return null;

      const s = profilePhotoCropState;
      s.stageWidth = stage.width;
      s.stageHeight = stage.height;
      s.baseScale = Math.max(
        stage.width / Math.max(1, s.naturalWidth),
        stage.height / Math.max(1, s.naturalHeight)
      );
      s.scaledWidth = s.naturalWidth * s.baseScale * s.zoom;
      s.scaledHeight = s.naturalHeight * s.baseScale * s.zoom;
      return s;
    };

    const clampPhotoCropOffsets = () => {
      const s = syncPhotoCropDerivedMetrics();
      if (!s) return;
      const minX = Math.min(0, s.stageWidth - s.scaledWidth);
      const minY = Math.min(0, s.stageHeight - s.scaledHeight);
      s.offsetX = clampNumber(s.offsetX, minX, 0);
      s.offsetY = clampNumber(s.offsetY, minY, 0);
    };

    const centerPhotoCropImage = () => {
      const s = syncPhotoCropDerivedMetrics();
      if (!s) return;
      s.offsetX = Math.round((s.stageWidth - s.scaledWidth) / 2);
      s.offsetY = Math.round((s.stageHeight - s.scaledHeight) / 2);
      clampPhotoCropOffsets();
    };

    const paintPhotoCropUi = () => {
      if (!photoCropImg || !profilePhotoCropState) return;
      clampPhotoCropOffsets();
      const s = profilePhotoCropState;
      photoCropImg.style.width = `${Math.max(1, Math.round(s.scaledWidth))}px`;
      photoCropImg.style.height = `${Math.max(1, Math.round(s.scaledHeight))}px`;
      photoCropImg.style.left = `${Math.round(s.offsetX)}px`;
      photoCropImg.style.top = `${Math.round(s.offsetY)}px`;
    };

    const closePhotoCropModal = () => {
      if (!photoCropModal) return;
      photoCropModal.hidden = true;
      if (photoCropStage) photoCropStage.classList.remove("is-dragging");
      profilePhotoCropState = null;
      if (photoCropImg) {
        photoCropImg.hidden = true;
        photoCropImg.removeAttribute("src");
        photoCropImg.style.width = "";
        photoCropImg.style.height = "";
        photoCropImg.style.left = "";
        photoCropImg.style.top = "";
      }
      if (photoCropZoom) photoCropZoom.value = "100";
    };

    const openPhotoCropModalForFile = async (file) => {
      if (!photoCropModal || !photoCropStage || !photoCropImg || !photoCropZoom) {
        profilePhotoDraft = await readImageAsDataUrl(file);
        syncProfilePhotoDraftPreview();
        return true;
      }

      const src = await readImageAsDataUrl(file);
      const img = await loadImageFromDataUrl(src);
      const naturalWidth = Number(img.naturalWidth || img.width || 0);
      const naturalHeight = Number(img.naturalHeight || img.height || 0);
      if (!naturalWidth || !naturalHeight) {
        throw new Error("Unable to load image size.");
      }

      profilePhotoCropState = {
        image: img,
        naturalWidth,
        naturalHeight,
        zoom: 1,
        offsetX: 0,
        offsetY: 0,
        stageWidth: 0,
        stageHeight: 0,
        baseScale: 1,
        scaledWidth: naturalWidth,
        scaledHeight: naturalHeight,
        drag: {
          active: false,
          pointerId: null,
          startX: 0,
          startY: 0,
          originX: 0,
          originY: 0,
        },
      };

      photoCropImg.src = src;
      photoCropImg.hidden = false;
      photoCropZoom.value = "100";
      photoCropModal.hidden = false;

      requestAnimationFrame(() => {
        if (!profilePhotoCropState || photoCropModal.hidden) return;
        centerPhotoCropImage();
        paintPhotoCropUi();
      });
      return false;
    };

    const resetPhotoCropUi = () => {
      if (!profilePhotoCropState) return;
      profilePhotoCropState.zoom = 1;
      if (photoCropZoom) photoCropZoom.value = "100";
      centerPhotoCropImage();
      paintPhotoCropUi();
    };

    const buildCroppedProfilePhotoDataUrl = () => {
      if (!profilePhotoCropState) throw new Error("No crop image.");
      paintPhotoCropUi();
      const s = profilePhotoCropState;
      if (!s.stageWidth || !s.stageHeight || !s.scaledWidth || !s.scaledHeight) {
        throw new Error("Crop area not ready.");
      }
      const outputSize = 512;
      const canvas = document.createElement("canvas");
      canvas.width = outputSize;
      canvas.height = outputSize;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas not supported.");
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      const scaleX = outputSize / s.stageWidth;
      const scaleY = outputSize / s.stageHeight;
      ctx.drawImage(
        s.image,
        0,
        0,
        s.naturalWidth,
        s.naturalHeight,
        s.offsetX * scaleX,
        s.offsetY * scaleY,
        s.scaledWidth * scaleX,
        s.scaledHeight * scaleY
      );
      return canvas.toDataURL("image/png");
    };

    const syncProfilePhotoDraftPreview = () => {
      if (photoRemoveBtn) photoRemoveBtn.disabled = !profilePhotoDraft;
      const currentUser = options.getUser?.() || {};
      const nameInput = q("profile-display-name");
      const previewName =
        (nameInput?.value || "").trim() ||
        currentUser.displayName ||
        currentUser.username ||
        options.roleLabel ||
        "User";
      paintPortalProfilePhotoPreview(
        root,
        prefix,
        profilePhotoDraft,
        studentInitials(previewName)
      );
    };

    const fillProfileForm = (fillOptions = {}) => {
      let nextUser = options.getUser?.() || null;
      if (options.resolveUser) {
        nextUser = options.resolveUser(nextUser) || nextUser;
      }
      if (nextUser && typeof options.setUser === "function") {
        options.setUser(nextUser);
      }
      if (nextUser && typeof options.applyIdentity === "function") {
        options.applyIdentity(nextUser);
      }

      const setVal = (suffix, value) => {
        const el = q(suffix);
        if (el) el.value = value || "";
      };
      const user = nextUser || {};
      setVal("profile-display-name", user.displayName || "");
      setVal("profile-username", user.username || "");
      setVal("profile-email", user.email || "");
      setVal("profile-contact", user.contact || "");
      setVal("profile-address", user.address || "");
      setVal("profile-current-password", "");
      setVal("profile-new-password", "");
      setVal("profile-confirm-password", "");
      profilePhotoDraft = getStudentProfilePhoto(user);
      syncProfilePhotoDraftPreview();
      if (!fillOptions.keepFeedback) {
        showProfileFeedback("", "");
      }
    };

    root
      .querySelectorAll(`#${prefix}-photo-crop-modal [data-photo-crop-close]`)
      .forEach((btn) => btn.addEventListener("click", () => closePhotoCropModal()));

    photoCropZoom?.addEventListener("input", (e) => {
      if (!profilePhotoCropState) return;
      profilePhotoCropState.zoom = clampNumber(
        Number(e.target?.value || 100) / 100,
        1,
        3
      );
      paintPhotoCropUi();
    });

    photoCropResetBtn?.addEventListener("click", () => {
      resetPhotoCropUi();
    });

    photoCropApplyBtn?.addEventListener("click", () => {
      if (!profilePhotoCropState) return;
      try {
        profilePhotoDraft = buildCroppedProfilePhotoDataUrl();
        syncProfilePhotoDraftPreview();
        closePhotoCropModal();
        showProfileFeedback("success", "Profile photo adjusted. Click Save Profile to apply.");
      } catch {
        showProfileFeedback("error", "Unable to apply the cropped image. Please try again.");
      }
    });

    photoCropStage?.addEventListener("pointerdown", (e) => {
      if (!profilePhotoCropState) return;
      if (e.pointerType !== "touch" && e.button !== 0) return;
      e.preventDefault();
      const s = profilePhotoCropState;
      s.drag.active = true;
      s.drag.pointerId = e.pointerId;
      s.drag.startX = e.clientX;
      s.drag.startY = e.clientY;
      s.drag.originX = s.offsetX;
      s.drag.originY = s.offsetY;
      photoCropStage.classList.add("is-dragging");
      try {
        photoCropStage.setPointerCapture(e.pointerId);
      } catch {}
    });

    photoCropStage?.addEventListener("pointermove", (e) => {
      const s = profilePhotoCropState;
      if (!s?.drag?.active) return;
      if (s.drag.pointerId !== null && e.pointerId !== s.drag.pointerId) return;
      e.preventDefault();
      s.offsetX = s.drag.originX + (e.clientX - s.drag.startX);
      s.offsetY = s.drag.originY + (e.clientY - s.drag.startY);
      paintPhotoCropUi();
    });

    const endPhotoCropDrag = (e) => {
      const s = profilePhotoCropState;
      if (!s?.drag?.active) return;
      if (s.drag.pointerId !== null && e.pointerId !== s.drag.pointerId) return;
      s.drag.active = false;
      s.drag.pointerId = null;
      if (photoCropStage) {
        photoCropStage.classList.remove("is-dragging");
        try {
          photoCropStage.releasePointerCapture(e.pointerId);
        } catch {}
      }
    };
    photoCropStage?.addEventListener("pointerup", endPhotoCropDrag);
    photoCropStage?.addEventListener("pointercancel", endPhotoCropDrag);
    photoCropStage?.addEventListener("lostpointercapture", () => {
      if (photoCropStage) photoCropStage.classList.remove("is-dragging");
      if (profilePhotoCropState?.drag) {
        profilePhotoCropState.drag.active = false;
        profilePhotoCropState.drag.pointerId = null;
      }
    });

    photoCropStage?.addEventListener(
      "wheel",
      (e) => {
        if (!profilePhotoCropState || photoCropModal?.hidden) return;
        e.preventDefault();
        const delta = e.deltaY < 0 ? 0.08 : -0.08;
        const nextZoom = clampNumber(profilePhotoCropState.zoom + delta, 1, 3);
        if (nextZoom === profilePhotoCropState.zoom) return;
        profilePhotoCropState.zoom = nextZoom;
        if (photoCropZoom) photoCropZoom.value = String(Math.round(nextZoom * 100));
        paintPhotoCropUi();
      },
      { passive: false }
    );

    window.addEventListener("resize", () => {
      if (!photoCropModal || photoCropModal.hidden || !profilePhotoCropState) return;
      paintPhotoCropUi();
    });

    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      if (!photoCropModal || photoCropModal.hidden) return;
      closePhotoCropModal();
    });

    q("profile-display-name")?.addEventListener("input", () => {
      syncProfilePhotoDraftPreview();
    });

    photoUploadBtn?.addEventListener("click", () => {
      photoInput?.click();
    });

    photoInput?.addEventListener("change", async (e) => {
      const file = e.target?.files?.[0];
      if (!file) return;

      const allowed = new Set(["image/png", "image/jpeg", "image/webp"]);
      const maxBytes = 2 * 1024 * 1024;
      if (!allowed.has(file.type)) {
        showProfileFeedback("error", "Invalid image type. Use JPG, PNG, or WEBP.");
        e.target.value = "";
        return;
      }
      if (file.size > maxBytes) {
        showProfileFeedback("error", "Image is too large. Maximum size is 2MB.");
        e.target.value = "";
        return;
      }

      try {
        showProfileFeedback("", "");
        const appliedImmediately = await openPhotoCropModalForFile(file);
        if (appliedImmediately) {
          showProfileFeedback("success", "Profile photo selected. Click Save Profile to apply.");
        }
      } catch {
        showProfileFeedback("error", "Unable to load the selected image.");
      } finally {
        e.target.value = "";
      }
    });

    photoRemoveBtn?.addEventListener("click", () => {
      profilePhotoDraft = "";
      syncProfilePhotoDraftPreview();
      showProfileFeedback("success", "Profile photo removed. Click Save Profile to apply.");
    });

    profileResetBtn?.addEventListener("click", () => {
      fillProfileForm();
    });

    profileForm.addEventListener("submit", (e) => {
      e.preventDefault();
      showProfileFeedback("", "");

      const user = options.getUser?.();
      const accounts = getAccounts();
      const idx = findAccountIndex(
        accounts,
        accountKey(user) || user?.username || user?.lrn || user?.teacherId || user?.adminId
      );
      if (idx < 0) {
        showProfileFeedback("error", "Unable to find your account. Please sign in again.");
        return;
      }

      const currentAccount = { ...accounts[idx] };
      const displayName = String(q("profile-display-name")?.value || "").trim();
      const username = String(q("profile-username")?.value || "").trim();
      const email = String(q("profile-email")?.value || "").trim();
      const contact = String(q("profile-contact")?.value || "").trim();
      const address = String(q("profile-address")?.value || "").trim();
      const currentPass = String(q("profile-current-password")?.value || "").trim();
      const nextPass = String(q("profile-new-password")?.value || "").trim();
      const confirmPass = String(q("profile-confirm-password")?.value || "").trim();

      if (!displayName) {
        showProfileFeedback("error", "Display name is required.");
        return;
      }
      if (!username) {
        showProfileFeedback("error", "Username is required.");
        return;
      }

      const normalizedUsername = username.toLowerCase();
      const duplicate = accounts.some((a, i) => {
        if (i === idx) return false;
        return String(a.username || "").trim().toLowerCase() === normalizedUsername;
      });
      if (duplicate) {
        showProfileFeedback("error", "That username is already taken.");
        return;
      }

      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        showProfileFeedback("error", "Please enter a valid email address.");
        return;
      }

      const wantsPasswordChange = !!(currentPass || nextPass || confirmPass);
      if (wantsPasswordChange) {
        if (!currentPass || !nextPass || !confirmPass) {
          showProfileFeedback(
            "error",
            "Fill in current, new, and confirm password to change your password."
          );
          return;
        }
        if (String(currentAccount.password || "") !== currentPass) {
          showProfileFeedback("error", "Current password is incorrect.");
          return;
        }
        if (nextPass.length < 8) {
          showProfileFeedback("error", "New password must be at least 8 characters.");
          return;
        }
        if (nextPass !== confirmPass) {
          showProfileFeedback("error", "New passwords do not match.");
          return;
        }
      }

      const updated = {
        ...currentAccount,
        displayName,
        username,
        email,
        contact,
        address,
        photoDataUrl: profilePhotoDraft || "",
        updatedAt: nowIso(),
      };
      if (wantsPasswordChange) {
        updated.password = nextPass;
      }

      accounts[idx] = updated;
      setAccounts(accounts);

      const remembered = String(localStorage.getItem(LS.rememberedUser) || "");
      if (
        remembered &&
        remembered.toLowerCase() === String(currentAccount.username || "").toLowerCase()
      ) {
        localStorage.setItem(LS.rememberedUser, username);
      }

      const nextSession = {
        ...(getCurrentUser() || {}),
        ...updated,
      };
      setCurrentUser(nextSession);

      if (typeof options.onSaved === "function") {
        try {
          options.onSaved({
            previousAccount: currentAccount,
            updatedAccount: updated,
            nextSession,
          });
        } catch (err) {
          console.warn("Profile save post-processing failed", err);
        }
      }

      let resolved = nextSession;
      if (options.resolveUser) {
        resolved = options.resolveUser(nextSession) || nextSession;
      }
      if (typeof options.setUser === "function") {
        options.setUser(resolved);
      }
      if (typeof options.applyIdentity === "function") {
        options.applyIdentity(resolved);
      }

      fillProfileForm();
      if (typeof options.afterSave === "function") {
        options.afterSave(resolved);
      }
      showProfileFeedback("success", "Profile updated successfully.");
    });

    fillProfileForm();
    return {
      refresh() {
        fillProfileForm();
      },
      closeCrop() {
        closePhotoCropModal();
      },
    };
  }

  function initStudentPortal() {
    const root = document.querySelector("[data-app='student-portal']");
    if (!root) return;

    let user = resolveStudentPortalUser(getCurrentUser());
    if (!user || user.role !== "student") {
      window.location.href = "index.html";
      return;
    }

    ensureStudentEnrollmentDemo(user);
    applyStudentPortalIdentity(root, user);

    if (shouldStripDemoUi(user)) {
      stripStudentDemoUi(root);
    }

    const renderStudentViews = () => {
      renderStudentSchedule(root, user);
      renderPostedGrades(root, user);
      renderStudentAttendance(root, user);
    };

    let fillProfileForm = null;

    const refreshStudentUser = (options = {}) => {
      const next = resolveStudentPortalUser(user) || getCurrentUser();
      if (!next) return;
      user = next;
      const currentSession = getCurrentUser();
      if (currentSession) {
        setCurrentUser({ ...currentSession, ...next });
      }
      applyStudentPortalIdentity(root, user);
      if (options.fillProfileForm && typeof fillProfileForm === "function") {
        fillProfileForm();
      }
    };

    const profileForm = root.querySelector("#s-profile-form");
    const profileFeedback = root.querySelector("#s-profile-feedback");
    const photoInput = root.querySelector("#s-profile-photo-input");
    const photoUploadBtn = root.querySelector("#s-profile-photo-upload");
    const photoRemoveBtn = root.querySelector("#s-profile-photo-remove");
    const profileResetBtn = root.querySelector("#s-profile-reset");
    const photoCropModal = root.querySelector("#s-photo-crop-modal");
    const photoCropStage = root.querySelector("#s-photo-crop-stage");
    const photoCropImg = root.querySelector("#s-photo-crop-image");
    const photoCropZoom = root.querySelector("#s-photo-crop-zoom");
    const photoCropApplyBtn = root.querySelector("#s-photo-crop-apply");
    const photoCropResetBtn = root.querySelector("#s-photo-crop-reset");
    let profilePhotoDraft = getStudentProfilePhoto(user);
    let profilePhotoCropState = null;

    const showProfileFeedback = (type, message) => {
      if (!profileFeedback) return;
      if (!message) {
        profileFeedback.hidden = true;
        profileFeedback.className = "";
        profileFeedback.textContent = "";
        return;
      }
      profileFeedback.hidden = false;
      profileFeedback.className = type === "error" ? "form-error" : "form-success";
      profileFeedback.textContent = message;
    };

    const readPhotoCropStageMetrics = () => {
      if (!photoCropStage) return null;
      const rect = photoCropStage.getBoundingClientRect();
      const width = Math.max(1, Math.round(rect.width || 0));
      const height = Math.max(1, Math.round(rect.height || 0));
      if (!width || !height) return null;
      return { width, height };
    };

    const syncPhotoCropDerivedMetrics = () => {
      if (!profilePhotoCropState) return null;
      const stage = readPhotoCropStageMetrics();
      if (!stage) return null;

      const s = profilePhotoCropState;
      s.stageWidth = stage.width;
      s.stageHeight = stage.height;
      s.baseScale = Math.max(
        stage.width / Math.max(1, s.naturalWidth),
        stage.height / Math.max(1, s.naturalHeight)
      );
      s.scaledWidth = s.naturalWidth * s.baseScale * s.zoom;
      s.scaledHeight = s.naturalHeight * s.baseScale * s.zoom;
      return s;
    };

    const clampPhotoCropOffsets = () => {
      const s = syncPhotoCropDerivedMetrics();
      if (!s) return;
      const minX = Math.min(0, s.stageWidth - s.scaledWidth);
      const minY = Math.min(0, s.stageHeight - s.scaledHeight);
      s.offsetX = clampNumber(s.offsetX, minX, 0);
      s.offsetY = clampNumber(s.offsetY, minY, 0);
    };

    const centerPhotoCropImage = () => {
      const s = syncPhotoCropDerivedMetrics();
      if (!s) return;
      s.offsetX = Math.round((s.stageWidth - s.scaledWidth) / 2);
      s.offsetY = Math.round((s.stageHeight - s.scaledHeight) / 2);
      clampPhotoCropOffsets();
    };

    const paintPhotoCropUi = () => {
      if (!photoCropImg || !profilePhotoCropState) return;
      clampPhotoCropOffsets();
      const s = profilePhotoCropState;
      photoCropImg.style.width = `${Math.max(1, Math.round(s.scaledWidth))}px`;
      photoCropImg.style.height = `${Math.max(1, Math.round(s.scaledHeight))}px`;
      photoCropImg.style.left = `${Math.round(s.offsetX)}px`;
      photoCropImg.style.top = `${Math.round(s.offsetY)}px`;
    };

    const closePhotoCropModal = () => {
      if (!photoCropModal) return;
      photoCropModal.hidden = true;
      if (photoCropStage) {
        photoCropStage.classList.remove("is-dragging");
      }
      profilePhotoCropState = null;
      if (photoCropImg) {
        photoCropImg.hidden = true;
        photoCropImg.removeAttribute("src");
        photoCropImg.style.width = "";
        photoCropImg.style.height = "";
        photoCropImg.style.left = "";
        photoCropImg.style.top = "";
      }
      if (photoCropZoom) {
        photoCropZoom.value = "100";
      }
    };

    const openPhotoCropModalForFile = async (file) => {
      if (!photoCropModal || !photoCropStage || !photoCropImg || !photoCropZoom) {
        profilePhotoDraft = await readImageAsDataUrl(file);
        syncProfilePhotoDraftPreview();
        return true;
      }

      const src = await readImageAsDataUrl(file);
      const img = await loadImageFromDataUrl(src);
      const naturalWidth = Number(img.naturalWidth || img.width || 0);
      const naturalHeight = Number(img.naturalHeight || img.height || 0);
      if (!naturalWidth || !naturalHeight) {
        throw new Error("Unable to load image size.");
      }

      profilePhotoCropState = {
        src,
        image: img,
        naturalWidth,
        naturalHeight,
        zoom: 1,
        offsetX: 0,
        offsetY: 0,
        stageWidth: 0,
        stageHeight: 0,
        baseScale: 1,
        scaledWidth: naturalWidth,
        scaledHeight: naturalHeight,
        drag: {
          active: false,
          pointerId: null,
          startX: 0,
          startY: 0,
          originX: 0,
          originY: 0,
        },
      };

      photoCropImg.src = src;
      photoCropImg.hidden = false;
      photoCropZoom.value = "100";
      photoCropModal.hidden = false;

      requestAnimationFrame(() => {
        if (!profilePhotoCropState || photoCropModal.hidden) return;
        centerPhotoCropImage();
        paintPhotoCropUi();
      });
      return false;
    };

    const resetPhotoCropUi = () => {
      if (!profilePhotoCropState) return;
      profilePhotoCropState.zoom = 1;
      if (photoCropZoom) photoCropZoom.value = "100";
      centerPhotoCropImage();
      paintPhotoCropUi();
    };

    const buildCroppedProfilePhotoDataUrl = () => {
      if (!profilePhotoCropState) {
        throw new Error("No image loaded for cropping.");
      }
      paintPhotoCropUi();
      const s = profilePhotoCropState;
      if (!s.stageWidth || !s.stageHeight || !s.scaledWidth || !s.scaledHeight) {
        throw new Error("Crop area not ready.");
      }

      const outputSize = 512;
      const canvas = document.createElement("canvas");
      canvas.width = outputSize;
      canvas.height = outputSize;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas not supported.");

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      const scaleX = outputSize / s.stageWidth;
      const scaleY = outputSize / s.stageHeight;
      ctx.drawImage(
        s.image,
        0,
        0,
        s.naturalWidth,
        s.naturalHeight,
        s.offsetX * scaleX,
        s.offsetY * scaleY,
        s.scaledWidth * scaleX,
        s.scaledHeight * scaleY
      );
      return canvas.toDataURL("image/png");
    };

    root.querySelectorAll("[data-photo-crop-close]").forEach((btn) => {
      btn.addEventListener("click", () => closePhotoCropModal());
    });

    photoCropZoom?.addEventListener("input", (e) => {
      if (!profilePhotoCropState) return;
      profilePhotoCropState.zoom = clampNumber(
        Number(e.target?.value || 100) / 100,
        1,
        3
      );
      paintPhotoCropUi();
    });

    photoCropResetBtn?.addEventListener("click", () => {
      resetPhotoCropUi();
    });

    photoCropApplyBtn?.addEventListener("click", () => {
      if (!profilePhotoCropState) return;
      try {
        profilePhotoDraft = buildCroppedProfilePhotoDataUrl();
        syncProfilePhotoDraftPreview();
        closePhotoCropModal();
        showProfileFeedback("success", "Profile photo adjusted. Click Save Profile to apply.");
      } catch {
        showProfileFeedback("error", "Unable to apply the cropped image. Please try again.");
      }
    });

    photoCropStage?.addEventListener("pointerdown", (e) => {
      if (!profilePhotoCropState) return;
      if (e.pointerType !== "touch" && e.button !== 0) return;
      e.preventDefault();
      const s = profilePhotoCropState;
      s.drag.active = true;
      s.drag.pointerId = e.pointerId;
      s.drag.startX = e.clientX;
      s.drag.startY = e.clientY;
      s.drag.originX = s.offsetX;
      s.drag.originY = s.offsetY;
      photoCropStage.classList.add("is-dragging");
      try {
        photoCropStage.setPointerCapture(e.pointerId);
      } catch {}
    });

    photoCropStage?.addEventListener("pointermove", (e) => {
      const s = profilePhotoCropState;
      if (!s?.drag?.active) return;
      if (s.drag.pointerId !== null && e.pointerId !== s.drag.pointerId) return;
      e.preventDefault();
      s.offsetX = s.drag.originX + (e.clientX - s.drag.startX);
      s.offsetY = s.drag.originY + (e.clientY - s.drag.startY);
      paintPhotoCropUi();
    });

    const endPhotoCropDrag = (e) => {
      const s = profilePhotoCropState;
      if (!s?.drag?.active) return;
      if (s.drag.pointerId !== null && e.pointerId !== s.drag.pointerId) return;
      s.drag.active = false;
      s.drag.pointerId = null;
      if (photoCropStage) {
        photoCropStage.classList.remove("is-dragging");
        try {
          photoCropStage.releasePointerCapture(e.pointerId);
        } catch {}
      }
    };

    photoCropStage?.addEventListener("pointerup", endPhotoCropDrag);
    photoCropStage?.addEventListener("pointercancel", endPhotoCropDrag);
    photoCropStage?.addEventListener("lostpointercapture", () => {
      if (photoCropStage) photoCropStage.classList.remove("is-dragging");
      if (profilePhotoCropState?.drag) {
        profilePhotoCropState.drag.active = false;
        profilePhotoCropState.drag.pointerId = null;
      }
    });

    photoCropStage?.addEventListener(
      "wheel",
      (e) => {
        if (!profilePhotoCropState || photoCropModal?.hidden) return;
        e.preventDefault();
        const delta = e.deltaY < 0 ? 0.08 : -0.08;
        const nextZoom = clampNumber(profilePhotoCropState.zoom + delta, 1, 3);
        if (nextZoom === profilePhotoCropState.zoom) return;
        profilePhotoCropState.zoom = nextZoom;
        if (photoCropZoom) {
          photoCropZoom.value = String(Math.round(nextZoom * 100));
        }
        paintPhotoCropUi();
      },
      { passive: false }
    );

    window.addEventListener("resize", () => {
      if (!photoCropModal || photoCropModal.hidden || !profilePhotoCropState) return;
      paintPhotoCropUi();
    });

    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      if (!photoCropModal || photoCropModal.hidden) return;
      closePhotoCropModal();
    });

    const syncProfilePhotoDraftPreview = () => {
      if (photoRemoveBtn) photoRemoveBtn.disabled = !profilePhotoDraft;
      const nameInput = root.querySelector("#s-profile-display-name");
      const previewName = (nameInput?.value || "").trim() || user.displayName || user.username || "";
      paintStudentProfilePhotoPreview(root, profilePhotoDraft, studentInitials(previewName));
    };

    if (profileForm) {
      fillProfileForm = () => {
        if (!profileForm) return;
        const resolved = resolveStudentPortalUser(user);
        if (resolved) {
          user = resolved;
          applyStudentPortalIdentity(root, user);
        }
        const setVal = (id, val) => {
          const el = root.querySelector(id);
          if (el) el.value = val || "";
        };
        setVal("#s-profile-display-name", user.displayName || "");
        setVal("#s-profile-username", user.username || "");
        setVal("#s-profile-email", user.email || "");
        setVal("#s-profile-contact", user.contact || "");
        setVal("#s-profile-address", user.address || "");
        setVal("#s-profile-current-password", "");
        setVal("#s-profile-new-password", "");
        setVal("#s-profile-confirm-password", "");
        profilePhotoDraft = getStudentProfilePhoto(user);
        syncProfilePhotoDraftPreview();
        showProfileFeedback("", "");
      };

      fillProfileForm();
      root.querySelector("#s-profile-display-name")?.addEventListener("input", () => {
        syncProfilePhotoDraftPreview();
      });

      photoUploadBtn?.addEventListener("click", () => {
        photoInput?.click();
      });

      photoInput?.addEventListener("change", async (e) => {
        const file = e.target?.files?.[0];
        if (!file) return;

        const allowed = new Set(["image/png", "image/jpeg", "image/webp"]);
        const maxBytes = 2 * 1024 * 1024;
        if (!allowed.has(file.type)) {
          showProfileFeedback("error", "Invalid image type. Use JPG, PNG, or WEBP.");
          e.target.value = "";
          return;
        }
        if (file.size > maxBytes) {
          showProfileFeedback("error", "Image is too large. Maximum size is 2MB.");
          e.target.value = "";
          return;
        }

        try {
          showProfileFeedback("", "");
          const appliedImmediately = await openPhotoCropModalForFile(file);
          if (appliedImmediately) {
            // Fallback path when crop modal UI is unavailable.
            showProfileFeedback("success", "Profile photo selected. Click Save Profile to apply.");
          }
        } catch {
          showProfileFeedback("error", "Unable to load the selected image.");
        } finally {
          e.target.value = "";
        }
      });

      photoRemoveBtn?.addEventListener("click", () => {
        profilePhotoDraft = "";
        syncProfilePhotoDraftPreview();
        showProfileFeedback("success", "Profile photo removed. Click Save Profile to apply.");
      });

      profileResetBtn?.addEventListener("click", () => {
        fillProfileForm();
      });

      profileForm.addEventListener("submit", (e) => {
        e.preventDefault();
        showProfileFeedback("", "");

        const accounts = getAccounts();
        const idx = findAccountIndex(accounts, accountKey(user) || user.username || user.lrn);
        if (idx < 0) {
          showProfileFeedback("error", "Unable to find your account. Please sign in again.");
          return;
        }

        const currentAccount = { ...accounts[idx] };
        const displayName =
          (root.querySelector("#s-profile-display-name")?.value || "").trim();
        const username =
          (root.querySelector("#s-profile-username")?.value || "").trim();
        const email = (root.querySelector("#s-profile-email")?.value || "").trim();
        const contact = (root.querySelector("#s-profile-contact")?.value || "").trim();
        const address = (root.querySelector("#s-profile-address")?.value || "").trim();
        const currentPass =
          (root.querySelector("#s-profile-current-password")?.value || "").trim();
        const nextPass =
          (root.querySelector("#s-profile-new-password")?.value || "").trim();
        const confirmPass =
          (root.querySelector("#s-profile-confirm-password")?.value || "").trim();

        if (!displayName) {
          showProfileFeedback("error", "Display name is required.");
          return;
        }
        if (!username) {
          showProfileFeedback("error", "Username is required.");
          return;
        }

        const normalizedUsername = username.toLowerCase();
        const duplicate = accounts.some((a, i) => {
          if (i === idx) return false;
          return String(a.username || "").trim().toLowerCase() === normalizedUsername;
        });
        if (duplicate) {
          showProfileFeedback("error", "That username is already taken.");
          return;
        }

        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          showProfileFeedback("error", "Please enter a valid email address.");
          return;
        }

        const wantsPasswordChange = !!(currentPass || nextPass || confirmPass);
        if (wantsPasswordChange) {
          if (!currentPass || !nextPass || !confirmPass) {
            showProfileFeedback(
              "error",
              "Fill in current, new, and confirm password to change your password."
            );
            return;
          }
          if (String(currentAccount.password || "") !== currentPass) {
            showProfileFeedback("error", "Current password is incorrect.");
            return;
          }
          if (nextPass.length < 8) {
            showProfileFeedback(
              "error",
              "New password must be at least 8 characters."
            );
            return;
          }
          if (nextPass !== confirmPass) {
            showProfileFeedback("error", "New passwords do not match.");
            return;
          }
        }

        const updated = {
          ...currentAccount,
          displayName,
          username,
          email,
          contact,
          address,
          photoDataUrl: profilePhotoDraft || "",
          updatedAt: nowIso(),
        };

        if (wantsPasswordChange) {
          updated.password = nextPass;
        }

        accounts[idx] = updated;
        setAccounts(accounts);

        const remembered = String(localStorage.getItem(LS.rememberedUser) || "");
        if (remembered && remembered.toLowerCase() === String(currentAccount.username || "").toLowerCase()) {
          localStorage.setItem(LS.rememberedUser, username);
        }

        const nextSession = {
          ...(getCurrentUser() || {}),
          ...updated,
        };
        setCurrentUser(nextSession);

        user = resolveStudentPortalUser(nextSession) || nextSession;
        applyStudentPortalIdentity(root, user);
        fillProfileForm();
        renderStudentEnrollmentStatus(root, user);
        renderStudentViews();

        showProfileFeedback("success", "Profile updated successfully.");
      });
    }

    const syncStudentData = async () => {
      if (window.location.protocol === "file:") return;
      if (!apiAvailable) {
        await pingApi();
      }
      if (apiAvailable) {
        await syncFromServer();
      }
    };

    // ✅ scope navigation to this portal only
    const navButtons = root.querySelectorAll(".nav-pro-item[data-target]");
    const views = root.querySelectorAll(".view");
    const topbarTitle = root.querySelector(".topbar-title");

    navButtons.forEach((btn) => {
      btn.addEventListener("click", async () => {
        const target = btn.getAttribute("data-target");
        navButtons.forEach((b) => b.classList.remove("is-active"));
        btn.classList.add("is-active");
        views.forEach((v) => v.classList.toggle("is-visible", v.id === target));
        if (topbarTitle) {
          topbarTitle.textContent =
            btn.querySelector("span")?.textContent?.trim() || "Student Portal";
        }

        // refresh enrollment status panel when user navigates to Enrollment
        if (target === "enrollment-view") {
          renderStudentEnrollmentStatus(root, user);
        }
        if (target === "profile-view") {
          refreshStudentUser({ fillProfileForm: true });
        }

        if (
          target === "grades-view" ||
          target === "attendance-view" ||
          target === "schedule-view"
        ) {
          await syncStudentData();
          if (target === "grades-view") renderPostedGrades(root, user);
          if (target === "attendance-view") renderStudentAttendance(root, user);
          if (target === "schedule-view") renderStudentSchedule(root, user);
        }
      });
    });

    root.querySelectorAll("[data-go]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.getAttribute("data-go");
        if (!target) return;
        root
          .querySelector(`.nav-pro-item[data-target="${target}"]`)
          ?.click();
      });
    });

    // render enrollment status on load (if panel exists)
    renderStudentEnrollmentStatus(root, user);
    void (async () => {
      await syncStudentData();
      refreshStudentUser();
      renderStudentViews();
    })();

    if (studentSyncTimer) {
      clearInterval(studentSyncTimer);
      studentSyncTimer = null;
    }
    studentSyncTimer = window.setInterval(async () => {
      if (window.location.protocol === "file:") return;
      if (!apiAvailable) {
        await pingApi();
      }
      if (!apiAvailable) return;
      await syncFromServer();
      refreshStudentUser();
      renderStudentViews();
    }, 20000);

    root
      .querySelector("#s-attendance-subject")
      ?.addEventListener("change", () => renderStudentAttendance(root, user));
    root
      .querySelector("#s-attendance-date")
      ?.addEventListener("change", () => renderStudentAttendance(root, user));
    window.addEventListener("storage", (e) => {
      if (e.key === LS.accounts || e.key === LS.sections || e.key === LS.currentUser) {
        refreshStudentUser({ fillProfileForm: true });
        renderStudentEnrollmentStatus(root, user);
      }
      if (e.key === LS.gradebook) renderPostedGrades(root, user);
      if (e.key === LS.classAssignments) renderStudentSchedule(root, user);
      if (e.key === LS.attendance) renderStudentAttendance(root, user);
    });

    // ✅ FIX: Student sign-out — robust delegation (works even if click is on icon/span)
    // Replaces the old direct listener that can fail depending on DOM structure.
    root.addEventListener("click", (e) => {
      const btn =
        e.target && e.target.closest && e.target.closest("[data-sign-out]");
      if (!btn) return;
      handleSignOut(e);
    });
  }

  function renderPostedGrades(root, user) {
    const ledger = root.querySelector("#grades-ledger");
    if (!ledger || !user?.lrn) return;
    const countChip = root.querySelector("#posted-grades-count");
    const studentGradeLevel = normalizeGradeLevel(user?.gradeLevel);

    const data = getGradebook();
    const entries = Array.isArray(data.entries) ? data.entries : [];
    const groups = new Map();
    const observedPeriodKeys = new Set();
    const observedGradeLevels = new Set();
    let totalRecords = 0;

    const timeFor = (val) => {
      const ts = Date.parse(val);
      return Number.isFinite(ts) ? ts : 0;
    };

    const parseNumericGrade = (val) => {
      const num = Number(String(val ?? "").trim());
      return Number.isFinite(num) ? num : null;
    };

    const computeGradeClass = (num) => {
      let cls = "grade-pill";
      if (Number.isFinite(num)) {
        if (num >= 85) cls += " is-pass";
        else if (num >= 75) cls += " is-mid";
        else cls += " is-low";
      }
      return cls;
    };

    entries.forEach((entry) => {
      const item = entry.items && entry.items[user.lrn];
      if (!item) return;

      const entryGradeLevel = getGradeLevelFromClassKeyOrSection(
        entry.section || entry.classLabel || entry.classKey || ""
      );
      if (
        studentGradeLevel &&
        entryGradeLevel &&
        normalizeGradeLevel(entryGradeLevel) !== studentGradeLevel
      ) {
        return;
      }
      if (!isGradePeriodCompatibleWithGradeLevel(entry.quarter, studentGradeLevel)) {
        return;
      }

      const observedKey = normalizeGradePeriodKey(entry.quarter);
      if (observedKey) observedPeriodKeys.add(observedKey);
      const observedGrade = getGradeLevelFromClassKeyOrSection(
        entry.section || entry.classLabel || entry.classKey || ""
      );
      if (observedGrade) observedGradeLevels.add(observedGrade);
      totalRecords += 1;

      const label =
        entry.subject || entry.classLabel || entry.classKey || "—";
      const parts = splitClassLabel(label);
      const subject = String(entry.subject || parts.subject || label || "—").trim();
      const section = String(entry.section || parts.section || "").trim();
      const key = `${subject}||${section}`;

      if (!groups.has(key)) {
        groups.set(key, { subject, section, records: [] });
      }
      groups.get(key).records.push({
        periodKey: normalizeGradePeriodKey(entry.quarter),
        periodRaw: String(entry.quarter || "").trim(),
        quarterKey: String(entry.quarter || "").trim(),
        quarterLabel: formatQuarter(entry.quarter),
        cs: item.cs || "—",
        exam: item.exam || "—",
        final: item.final || item.score || "—",
        mark: item.mark || "",
        remark: item.remark || "",
        updatedAt: entry.updatedAt || "",
      });
    });

    const requiredPeriods = getRequiredGradePeriodsForDisplay(
      user?.gradeLevel,
      observedPeriodKeys
    );
    const requiredKeys = requiredPeriods.map((p) => normalizeGradePeriodKey(p));
    const isShs =
      requiredKeys.length === 2 &&
      requiredKeys[0] === "SEMIFINAL" &&
      requiredKeys[1] === "FINAL";
    const observedGrades = Array.from(observedGradeLevels).filter(Boolean);
    const userGradeNormalized = normalizeGradeLevel(user?.gradeLevel);
    const displayGradeLevel =
      (observedGrades.length === 1 ? observedGrades[0] : "") ||
      userGradeNormalized ||
      observedGrades[0] ||
      "";
    const termModeGradeLevel = requiredKeys.some((k) => /^Q[1-4]$/.test(k))
      ? displayGradeLevel || "7"
      : isShs
      ? displayGradeLevel || "11"
      : displayGradeLevel || user?.gradeLevel || "";

    if (countChip) countChip.textContent = `${totalRecords} posted`;

    // Keep the grades header controls consistent with the logged-in student's grade level/term.
    const gradesView = root.querySelector("#grades-view");
    const filterRow = gradesView?.querySelector(".panel-pro .panel-pro-body.form-row");
    if (filterRow) {
      const filters = Array.from(filterRow.querySelectorAll(".form-pro"));
      const gradeWrap = filters[0] || null;
      const termWrap = filters[1] || null;
      const gradeLabelEl = gradeWrap?.querySelector("label");
      const termLabelEl = termWrap?.querySelector("label");
      const gradeSelect = gradeWrap?.querySelector("select");
      const termSelect = termWrap?.querySelector("select");
      const gradeText = displayGradeLevel || String(user?.gradeLevel || "").trim();
      const termOptions = getAcademicTermOptionsForGradeLevel(termModeGradeLevel);
      const normalizedTerm = normalizeAcademicTermForGradeLevel(
        user?.semesterLabel || user?.semester || "",
        termModeGradeLevel
      );
      const periodFallbackTerm =
        requiredPeriods.length > 0 &&
        /^Q[1-4]$/.test(normalizeGradePeriodKey(requiredPeriods[0]))
          ? formatQuarter(requiredPeriods[0])
          : "";
      const selectedTerm =
        termOptions.includes(normalizedTerm)
          ? normalizedTerm
          : termOptions.includes(periodFallbackTerm)
          ? periodFallbackTerm
          : termOptions[0] || "";

      if (gradeLabelEl) gradeLabelEl.textContent = "Grade level";
      if (gradeSelect) {
        const value = gradeText || "N/A";
        gradeSelect.innerHTML = `<option>${escapeHtml(value)}</option>`;
        gradeSelect.value = value;
        gradeSelect.disabled = true;
      }

      if (termLabelEl) {
        termLabelEl.textContent = `${getAcademicTermFieldLabelForGradeLevel(
          termModeGradeLevel
        )}`;
      }
      if (termSelect) {
        termSelect.innerHTML = termOptions
          .map((opt) => `<option value="${escapeHtml(opt)}">${escapeHtml(opt)}</option>`)
          .join("");
        if (selectedTerm) termSelect.value = selectedTerm;
        termSelect.disabled = true;
      }
    }

    const chipSoft = root.querySelector("#grades-view .grades-meta .chip-soft");
    if (chipSoft) {
      const gradeToken = displayGradeLevel || normalizeGradeLevel(user?.gradeLevel);
      const termToken = academicTermShortLabel(
        user?.semesterLabel || user?.semester || "",
        termModeGradeLevel
      );
      const termFallbackToken =
        requiredPeriods.length > 0 &&
        requiredKeys.some((k) => /^Q[1-4]$/.test(k))
          ? academicTermShortLabel(formatQuarter(requiredPeriods[0]), termModeGradeLevel)
          : "";
      chipSoft.textContent = [gradeToken ? `G${gradeToken}` : "", termToken || termFallbackToken]
        .filter(Boolean)
        .join("-") || "View only";
    }

    const headHtml =
      ledger.querySelector(".grades-ledger-head")?.outerHTML ||
      `
        <div class="grades-ledger-head" role="row">
          <div class="col-toggle" role="columnheader">Action</div>
          <div class="col-term" role="columnheader">Quarter</div>
          <div class="col-code" role="columnheader">Code</div>
          <div class="col-subject" role="columnheader">Subject</div>
          <div class="col-type" role="columnheader">Status</div>
          <div class="col-units" role="columnheader">Units</div>
          <div class="col-grade" role="columnheader">Quarter Grade</div>
          <div class="col-remark" role="columnheader">Remarks</div>
        </div>
      `;

    if (groups.size === 0) {
      ledger.innerHTML =
        headHtml +
        `<div class="grade-row" role="row">
          <div class="muted" style="grid-column:1/-1;">No grades available yet.</div>
        </div>`;
      return;
    }

    const rows = Array.from(groups.values())
      .sort((a, b) => {
        const s1 = `${a.subject} ${a.section}`.trim().toLowerCase();
        const s2 = `${b.subject} ${b.section}`.trim().toLowerCase();
        return s1.localeCompare(s2);
      })
      .map((group) => {
        const records = group.records.slice();
        const byPeriod = new Map();
        records.forEach((r) => {
          const key = normalizeGradePeriodKey(r.periodKey || r.quarterKey || r.periodRaw);
          if (!key) return;
          const existing = byPeriod.get(key);
          if (!existing) {
            byPeriod.set(key, r);
            return;
          }
          const nextTime = timeFor(r.updatedAt);
          const existingTime = timeFor(existing.updatedAt);
          if (nextTime >= existingTime) {
            byPeriod.set(key, r);
          }
        });

        const periodRows = requiredPeriods.map((periodLabel) => {
          const key = normalizeGradePeriodKey(periodLabel);
          const rec = byPeriod.get(key) || null;
          const recFinal = rec ? String(rec.final || "—") : "—";
          const recFinalNum = rec ? parseNumericGrade(recFinal) : null;
          const recMark =
            rec && ((rec.mark || "").trim() || (Number.isFinite(recFinalNum) ? (recFinalNum >= 75 ? "Passed" : "Failed") : "—"));
          const recRemark = rec && (String(rec.remark || "").trim() || "—");
          return {
            key,
            label: formatQuarter(periodLabel),
            cs: rec ? String(rec.cs || "—") : "—",
            exam: rec ? String(rec.exam || "—") : "—",
            final: recFinal,
            finalNum: recFinalNum,
            mark: rec ? recMark || "—" : "Not submitted",
            remark: rec ? recRemark : "—",
            updatedAt: rec?.updatedAt || "",
            isSubmitted: !!rec,
          };
        });

        const complete = periodRows.every(
          (r) => r.isSubmitted && Number.isFinite(r.finalNum)
        );

        let overallNum = null;
        if (complete) {
          const sum = periodRows.reduce((acc, r) => acc + Number(r.finalNum), 0);
          overallNum = Number((sum / periodRows.length).toFixed(2));
        }

        const overallText = complete && Number.isFinite(overallNum)
          ? overallNum.toFixed(2)
          : "—";
        const gradeClass = computeGradeClass(overallNum);
        const overallStatus = complete && Number.isFinite(overallNum)
          ? overallNum >= 75
            ? "Passed"
            : "Failed"
          : "Incomplete";
        const overallRemark = complete && Number.isFinite(overallNum)
          ? overallStatus
          : "—";
        const periodSummaryLabel = "Overall";
        const subjectLabel = group.section
          ? `${group.subject} (${group.section})`
          : group.subject;

        const detailRows = periodRows
          .sort((a, b) => gradePeriodOrder(a.key) - gradePeriodOrder(b.key))
          .map((r) => {
            return `
              <tr>
                <td>${escapeHtml(r.label)}</td>
                <td>${escapeHtml(String(r.cs || "—"))}</td>
                <td>${escapeHtml(String(r.exam || "—"))}</td>
                <td>${escapeHtml(String(r.final || "—"))}</td>
                <td>${escapeHtml(String(r.mark || "—"))}</td>
                <td>${escapeHtml(String(r.remark || "—"))}</td>
                <td>${escapeHtml(
                  r.updatedAt ? new Date(r.updatedAt).toLocaleString() : "—"
                )}</td>
              </tr>
            `;
          })
          .join("");

        return `
          <details class="grade-entry">
            <summary class="grade-row" role="row">
              <span class="toggle-chip subject-toggle" aria-hidden="true"></span>
              <span class="col-term">${escapeHtml(String(periodSummaryLabel))}</span>
              <span class="col-code">—</span>
              <span class="col-subject">${escapeHtml(String(subjectLabel || "Subject"))}</span>
              <span class="col-type">${escapeHtml(String(overallStatus || "—"))}</span>
              <span class="col-units">—</span>
              <span class="col-grade"><span class="${gradeClass}">${escapeHtml(
                overallText
              )}</span></span>
              <span class="col-remark">${escapeHtml(String(overallRemark))}</span>
            </summary>
            <div class="grade-detail">
              <table class="grade-detail-table">
                <thead>
                  <tr>
                    <th>${escapeHtml(isShs ? "Period" : "Quarter")}</th>
                    <th>CS</th>
                    <th>Exam</th>
                    <th>Final</th>
                    <th>Mark</th>
                    <th>Remark</th>
                    <th>Updated</th>
                  </tr>
                </thead>
                <tbody>
                  ${detailRows || '<tr><td colspan="7" class="muted">No grades yet.</td></tr>'}
                </tbody>
              </table>
            </div>
          </details>
        `;
      })
      .join("");

    ledger.innerHTML = headHtml + rows;
  }

  function renderStudentAttendance(root, user) {
    const ledger = root.querySelector(".attendance-ledger");
    if (!ledger || !user?.lrn) return;

    const subjectSel = root.querySelector("#s-attendance-subject");
    const dateInput = root.querySelector("#s-attendance-date");
    const lrn = String(user.lrn || "").trim();
    if (!lrn) return;

    const data = getAttendance();
    const entries = Array.isArray(data.entries) ? data.entries : [];
    const groups = new Map();
    let totalRecordsAll = 0;
    let presentRecordsAll = 0;

    entries.forEach((entry) => {
      if (!entry || !entry.items || !entry.items[lrn]) return;
      const item = entry.items[lrn] || {};
      totalRecordsAll += 1;
      const statusLower = String(item.status || "").toLowerCase().trim();
      if (statusLower === "present" || statusLower === "late") {
        presentRecordsAll += 1;
      }
      const label = String(entry.classLabel || entry.classKey || "").trim();
      const parts = splitClassLabel(label);
      const subject =
        String(entry.subject || parts.subject || label || "Subject").trim();
      const section = String(entry.section || parts.section || "").trim();
      const key = String(entry.classKey || label || subject).trim();
      if (!key) return;

      if (!groups.has(key)) {
        groups.set(key, {
          key,
          subject,
          section,
          records: [],
        });
      }
      groups.get(key).records.push({
        date: normalizeAttendanceDate(entry.date),
        status: String(item.status || "Present").trim() || "Present",
        updatedAt: entry.updatedAt || "",
      });
    });

    const attendancePercentAll = totalRecordsAll
      ? Math.round((presentRecordsAll / totalRecordsAll) * 100)
      : 0;
    root.querySelectorAll(".js-attendance-value").forEach((el) => {
      el.textContent = `${attendancePercentAll}%`;
    });

    const allGroups = Array.from(groups.values());
    const subjects = Array.from(
      new Set(allGroups.map((g) => g.subject).filter(Boolean))
    ).sort((a, b) => String(a).localeCompare(String(b)));

    if (subjectSel) {
      const current = subjectSel.value || "";
      subjectSel.innerHTML = [
        `<option value="">All subjects</option>`,
        ...subjects.map(
          (s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`
        ),
      ].join("");
      if (current && subjects.includes(current)) {
        subjectSel.value = current;
      }
    }

    const subjectFilter = subjectSel?.value || "";
    const dateFilter = dateInput?.value || "";

    const rows = allGroups
      .filter((g) => !subjectFilter || g.subject === subjectFilter)
      .map((g) => {
        const records = g.records
          .filter((r) => !dateFilter || r.date === dateFilter)
          .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));

        if (records.length === 0) return "";

        const total = records.length;
        const present = records.filter(
          (r) => String(r.status || "").toLowerCase() === "present"
        ).length;
        const percent = total ? Math.round((present / total) * 100) : 0;
        let rateClass = "attendance-rate";
        if (percent >= 95) rateClass += " is-perfect";
        else if (percent >= 85) rateClass += " is-pass";
        else if (percent >= 70) rateClass += " is-mid";

        const latest = records[0];
        const summary = `${present}/${total} present`;
        const remarks = latest
          ? `Latest: ${latest.status || "Present"} on ${formatDateLabel(
              latest.date
            )}`
          : "No records";
        const subjectLabel = g.section
          ? `${g.subject} (${g.section})`
          : g.subject;

        const detailItems = records
          .map(
            (r) => `
              <div class="attendance-date-row">
                <span class="attendance-date">${escapeHtml(
                  formatDateLabel(r.date)
                )}</span>
                <span>${escapeHtml(r.status || "Present")}</span>
              </div>
            `
          )
          .join("");

        return `
          <details class="attendance-entry">
            <summary class="attendance-row">
              <span class="attendance-toggle" aria-hidden="true"></span>
              <span>${escapeHtml(subjectLabel || "Subject")}</span>
              <span>${escapeHtml(summary)} <span class="${rateClass}">${percent}%</span></span>
              <span class="muted">${escapeHtml(remarks)}</span>
            </summary>
            <div class="attendance-detail">
              <div class="attendance-detail-head">Dates</div>
              <div class="attendance-date-list">
                ${detailItems || '<div class="muted">No records yet.</div>'}
              </div>
            </div>
          </details>
        `;
      })
      .filter(Boolean);

    const headHtml = ledger.querySelector(".attendance-ledger-head")?.outerHTML || "";
    if (rows.length === 0) {
      ledger.innerHTML =
        headHtml +
        `<div class="attendance-row"><div class="muted" style="grid-column:1/-1;">No attendance records yet.</div></div>`;
      return;
    }

    ledger.innerHTML = headHtml + rows.join("");
  }

  function parseScheduleDays(raw) {
    const value = String(raw || "").trim().toLowerCase();
    if (!value) return [];
    const found = new Set();
    const tokens = value.split(/[^a-z]+/).filter(Boolean);

    const addCompact = (token) => {
      if (!token) return;
      let i = 0;
      while (i < token.length) {
        const ch = token[i];
        const next = token.slice(i, i + 2);
        if (next === "su") {
          found.add(0);
          i += 2;
          continue;
        }
        if (next === "sa") {
          found.add(6);
          i += 2;
          continue;
        }
        if (next === "th") {
          found.add(4);
          i += 2;
          continue;
        }
        if (ch === "m") found.add(1);
        if (ch === "t") found.add(2);
        if (ch === "w") found.add(3);
        if (ch === "f") found.add(5);
        i += 1;
      }
    };

    const tokenToDay = (token) => {
      if (!token) return null;
      if (token === "m" || token.startsWith("mon")) return 1;
      if (token === "t" || token.startsWith("tue")) return 2;
      if (token === "w" || token.startsWith("wed")) return 3;
      if (token === "th" || token.startsWith("thu") || token.startsWith("thur"))
        return 4;
      if (token === "f" || token.startsWith("fri")) return 5;
      if (token === "sa" || token.startsWith("sat")) return 6;
      if (token === "su" || token.startsWith("sun")) return 0;
      return null;
    };

    tokens.forEach((token) => {
      const idx = tokenToDay(token);
      if (idx !== null) {
        found.add(idx);
      } else if (token.length <= 6) {
        addCompact(token);
      }
    });

    if (found.size === 0) {
      addCompact(value.replace(/[^a-z]+/g, ""));
    }

    return Array.from(found).sort((a, b) => a - b);
  }

  function formatScheduleDaysLabel(raw) {
    const value = String(raw || "").trim();
    if (!value) return "TBA";
    const days = parseScheduleDays(value);
    if (days.length === 0) return value;
    const labels = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    return days.map((idx) => labels[idx]).join(" / ");
  }

  function formatScheduleRoom(raw) {
    const value = String(raw || "").trim();
    if (!value || value === "—") return "TBA";
    if (/^tba$/i.test(value)) return "TBA";
    if (/^room\s+/i.test(value)) return value;
    return `Room ${value}`;
  }

  function formatClock(minutes) {
    if (!Number.isFinite(minutes)) return "";
    const hours24 = Math.floor(minutes / 60) % 24;
    const mins = minutes % 60;
    const suffix = hours24 >= 12 ? "PM" : "AM";
    let hours = hours24 % 12;
    if (hours === 0) hours = 12;
    return `${hours}:${String(mins).padStart(2, "0")} ${suffix}`;
  }

  function formatScheduleTimeRange(raw) {
    const value = String(raw || "").trim();
    if (!value) return "TBA";
    const cleaned = value.replace(/\s+/g, " ");
    const parts = cleaned
      .split(/-|–|to/i)
      .map((p) => p.trim())
      .filter(Boolean);
    const hasAmPm = /am|pm/i.test(cleaned);
    if (parts.length === 2) {
      const start = parseTimeStart(parts[0]);
      const end = parseTimeStart(parts[1]);
      if (start !== null && end !== null) {
        if (!hasAmPm && start <= 12 * 60 && end <= 12 * 60) {
          return cleaned.replace(/\s*-\s*/g, " - ");
        }
        return `${formatClock(start)} - ${formatClock(end)}`;
      }
    }
    const single = parseTimeStart(cleaned);
    if (single !== null) {
      if (!hasAmPm && single <= 12 * 60) return cleaned;
      return formatClock(single);
    }
    return cleaned;
  }

  function nextDateForDay(dayIndex, fromDate) {
    const date = new Date(fromDate);
    const diff = (dayIndex - date.getDay() + 7) % 7;
    date.setDate(date.getDate() + diff);
    date.setHours(0, 0, 0, 0);
    return date;
  }

  function parseTimeStart(value) {
    const raw = String(value || "").toLowerCase();
    const match = raw.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/);
    if (!match) return null;
    let hour = Number(match[1]);
    const mins = Number(match[2] || 0);
    const ap = match[3];
    if (ap === "pm" && hour < 12) hour += 12;
    if (ap === "am" && hour === 12) hour = 0;
    if (!Number.isFinite(hour) || !Number.isFinite(mins)) return null;
    return hour * 60 + mins;
  }

  function renderStudentSchedule(root, user) {
    if (!root || !user) return;
    const scheduleBody = root.querySelector("#s-schedule-body");
    const upcomingBody = root.querySelector("#s-upcoming-body");
    const scheduleSub = root.querySelector("#s-schedule-sub");
    const sessionInput = root.querySelector("#s-schedule-session");
    const dateInput = root.querySelector("#s-schedule-date");
    const nextClassValueEls = root.querySelectorAll(".js-next-class-value");
    const nextClassSubEls = root.querySelectorAll(".js-next-class-sub");

    const sectionName = normalizeSectionName(user.section || "");
    const sectionK = sectionKey(sectionName);
    const assignmentsAll = getClassAssignments();
    const assignments = sectionK
      ? assignmentsAll.filter((a) => sectionKey(a.section) === sectionK)
      : assignmentsAll;

    root.querySelectorAll(".js-units-value").forEach((el) => {
      el.textContent = String(assignments.length);
    });

    if (scheduleSub) {
      scheduleSub.textContent = sectionName
        ? `Section ${sectionName}`
        : "Weekly class timetable";
    }

    if (sessionInput) {
      const sessionLabel = [user.semesterLabel, user.schoolYear]
        .filter(Boolean)
        .join(" ");
      if (sessionLabel) sessionInput.value = sessionLabel;
    }

    if (dateInput && !dateInput.value) {
      dateInput.value = new Date().toISOString().slice(0, 10);
    }

    const teacherMap = new Map(
      getAccounts()
        .filter((a) => String(a.role || "").toLowerCase() === "teacher")
        .map((t) => [String(t.username || ""), t])
    );

    const resolveTeacher = (a) =>
      a.teacherName ||
      teacherMap.get(String(a.teacherUsername || ""))?.displayName ||
      a.teacherUsername ||
      "TBA";

    const makeInitials = (value, fallback = "T") =>
      String(value || "")
        .split(/\s+/)
        .filter(Boolean)
        .map((part) => part[0] || "")
        .join("")
        .toUpperCase()
        .slice(0, 2) || fallback;

    const makeSubjectBadge = (value) =>
      String(value || "Subject")
        .split(/[^A-Za-z0-9]+/)
        .filter(Boolean)
        .map((part) => part[0] || "")
        .join("")
        .toUpperCase()
        .slice(0, 3) || "SUB";

    const formatDurationLabel = (startMin, endMin) => {
      if (!Number.isFinite(startMin) || !Number.isFinite(endMin)) return "";
      const diff = endMin - startMin;
      if (!Number.isFinite(diff) || diff <= 0) return "";
      const hrs = Math.floor(diff / 60);
      const mins = diff % 60;
      if (hrs && mins) return `${hrs}h ${mins}m`;
      if (hrs) return `${hrs}h`;
      return `${mins}m`;
    };

    const parseTimeRangeMeta = (raw) => {
      const source = String(raw || "").trim();
      const label = formatScheduleTimeRange(source);
      if (!source) {
        return {
          label,
          startMin: null,
          endMin: null,
          startLabel: "TBA",
          endLabel: "",
          durationLabel: "",
        };
      }
      const cleaned = source.replace(/\s+/g, " ");
      const parts = cleaned
        .split(/-|–|to/i)
        .map((p) => p.trim())
        .filter(Boolean);
      const startMin = parts[0] ? parseTimeStart(parts[0]) : null;
      const endMin = parts[1] ? parseTimeStart(parts[1]) : null;

      let startLabel = "TBA";
      let endLabel = "";
      if (Number.isFinite(startMin)) {
        startLabel = formatClock(startMin);
      } else if (label && label !== "TBA") {
        startLabel = label;
      }
      if (Number.isFinite(endMin)) {
        endLabel = formatClock(endMin);
      }

      return {
        label,
        startMin,
        endMin,
        startLabel,
        endLabel,
        durationLabel: formatDurationLabel(startMin, endMin),
      };
    };

    const parseLocalDateInput = (raw) => {
      const val = String(raw || "").trim();
      const m = val.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (!m) return null;
      const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
      d.setHours(0, 0, 0, 0);
      return d;
    };

    const startOfWeekMonday = (date) => {
      const d = new Date(date);
      d.setHours(0, 0, 0, 0);
      const day = d.getDay();
      const diff = (day + 6) % 7; // Mon=0 ... Sun=6
      d.setDate(d.getDate() - diff);
      return d;
    };

    const getWeekDateForDayIndex = (weekStartMonday, dayIndex) => {
      const offsetMap = { 1: 0, 2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 0: 6 };
      const d = new Date(weekStartMonday);
      d.setDate(d.getDate() + (offsetMap[dayIndex] ?? 0));
      d.setHours(0, 0, 0, 0);
      return d;
    };

    const isSameLocalDate = (a, b) =>
      !!a && !!b && a.toDateString() === b.toDateString();

    const scheduleTable = root.querySelector("#s-schedule-table");
    const scheduleTableWrap = scheduleTable?.closest(".table-wrap");
    let calendarRoot = root.querySelector("#s-schedule-calendar");
    const shouldUseCalendarLayout = () =>
      !!calendarRoot && Number(window.innerWidth || 0) > 720;
    const applyScheduleDisplayMode = () => {
      if (calendarRoot) {
        calendarRoot.style.display = shouldUseCalendarLayout() ? "" : "none";
      }
      if (scheduleTable) {
        scheduleTable.style.display = shouldUseCalendarLayout() ? "none" : "";
      }
    };
    if (scheduleTableWrap) {
      scheduleTableWrap.classList.add("schedule-table-wrap-enhanced");
      if (!calendarRoot) {
        calendarRoot = document.createElement("div");
        calendarRoot.id = "s-schedule-calendar";
        calendarRoot.className = "student-schedule-calendar";
        scheduleTableWrap.prepend(calendarRoot);
      }
    }

    if (calendarRoot) {
      const selectedDate = parseLocalDateInput(dateInput?.value) || new Date();
      selectedDate.setHours(0, 0, 0, 0);
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const weekStart = startOfWeekMonday(selectedDate);

      const assignmentDaySet = new Set();
      assignments.forEach((a) => {
        parseScheduleDays(a.days).forEach((idx) => assignmentDaySet.add(idx));
      });

      const dayOrder = [1, 2, 3, 4, 5, 6, 0];
      const defaultDays = [1, 2, 3, 4, 5];
      const visibleDayIndexes = dayOrder.filter(
        (idx) => defaultDays.includes(idx) || assignmentDaySet.has(idx)
      );
      if (visibleDayIndexes.length === 0) {
        visibleDayIndexes.push(...defaultDays);
      }

      const dayLabelsLong = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
      const dayLabelsShort = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

      const eventsByDay = new Map(visibleDayIndexes.map((idx) => [idx, []]));
      const unscheduledEvents = [];

      assignments.forEach((a) => {
        const teacher = resolveTeacher(a);
        const subject = String(a.subject || "Subject");
        const roomLabel = formatScheduleRoom(a.room);
        const timeMeta = parseTimeRangeMeta(a.time);
        const days = parseScheduleDays(a.days);
        const eventBase = {
          subject,
          teacher,
          teacherInitials: makeInitials(teacher, "T"),
          subjectBadge: makeSubjectBadge(subject),
          room: roomLabel,
          time: timeMeta.label,
          startMin: timeMeta.startMin,
          endMin: timeMeta.endMin,
          timeStartLabel: timeMeta.startLabel,
          timeEndLabel: timeMeta.endLabel,
          durationLabel: timeMeta.durationLabel,
        };

        if (days.length === 0) {
          unscheduledEvents.push({ ...eventBase });
          return;
        }

        days.forEach((idx) => {
          if (!eventsByDay.has(idx)) eventsByDay.set(idx, []);
          eventsByDay.get(idx).push({ ...eventBase, dayIndex: idx });
        });
      });

      const sortEvents = (list) =>
        list.sort((a, b) => {
          const ta = Number.isFinite(a.startMin) ? a.startMin : Number.MAX_SAFE_INTEGER;
          const tb = Number.isFinite(b.startMin) ? b.startMin : Number.MAX_SAFE_INTEGER;
          if (ta !== tb) return ta - tb;
          return String(a.subject || "").localeCompare(String(b.subject || ""));
        });

      const markConflicts = (list) => {
        let prevEnd = null;
        list.forEach((evt) => {
          evt.hasConflict = false;
          if (
            Number.isFinite(evt.startMin) &&
            Number.isFinite(prevEnd) &&
            evt.startMin < prevEnd
          ) {
            evt.hasConflict = true;
          }
          if (Number.isFinite(evt.endMin)) {
            prevEnd = Math.max(Number(prevEnd ?? -1), evt.endMin);
          } else if (Number.isFinite(evt.startMin)) {
            prevEnd = Math.max(Number(prevEnd ?? -1), evt.startMin);
          }
        });
      };

      eventsByDay.forEach((list) => sortEvents(list));
      sortEvents(unscheduledEvents);
      eventsByDay.forEach((list) => markConflicts(list));

      const firstDay = getWeekDateForDayIndex(weekStart, visibleDayIndexes[0] || 1);
      const lastDay = getWeekDateForDayIndex(
        weekStart,
        visibleDayIndexes[visibleDayIndexes.length - 1] || 5
      );
      const rangeLabel =
        firstDay.getMonth() === lastDay.getMonth()
          ? `${firstDay.toLocaleDateString("en-US", {
              month: "short",
              day: "numeric",
            })} - ${lastDay.toLocaleDateString("en-US", {
              day: "numeric",
              year: "numeric",
            })}`
          : `${firstDay.toLocaleDateString("en-US", {
              month: "short",
              day: "numeric",
            })} - ${lastDay.toLocaleDateString("en-US", {
              month: "short",
              day: "numeric",
              year: "numeric",
            })}`;

      const eventCardHtml = (evt, idx) => {
        let toneClass = "is-blue";
        if (Number.isFinite(evt.startMin)) {
          if (evt.startMin < 12 * 60) toneClass = "is-blue";
          else if (evt.startMin < 17 * 60) toneClass = "is-amber";
          else toneClass = "is-violet";
        } else if (idx % 3 === 1) toneClass = "is-amber";
        else if (idx % 3 === 2) toneClass = "is-violet";

        return `
          <article class="student-calendar-event ${toneClass}">
            <div class="student-calendar-event-layout">
              <div class="student-calendar-event-when">
                <span class="student-calendar-time-start">${escapeHtml(
                  evt.timeStartLabel || evt.time || "TBA"
                )}</span>
                ${
                  evt.timeEndLabel
                    ? `<span class="student-calendar-time-end">${escapeHtml(
                        evt.timeEndLabel
                      )}</span>`
                    : ""
                }
                ${
                  evt.durationLabel
                    ? `<span class="student-calendar-duration">${escapeHtml(
                        evt.durationLabel
                      )}</span>`
                    : ""
                }
              </div>
              <div class="student-calendar-event-main">
                <div class="student-calendar-event-top">
                  <span class="student-calendar-room">${escapeHtml(
                    evt.room || "TBA"
                  )}</span>
                  ${
                    evt.hasConflict
                      ? '<span class="student-calendar-conflict">Conflict</span>'
                      : ""
                  }
                </div>
                <div class="student-calendar-subject-row">
                  <span class="student-calendar-subject-badge">${escapeHtml(
                    evt.subjectBadge || "SUB"
                  )}</span>
                  <div class="student-calendar-subject-text">${escapeHtml(
                    evt.subject || "Subject"
                  )}</div>
                </div>
                <div class="student-calendar-teacher-row">
                  <span class="student-calendar-teacher-avatar">${escapeHtml(
                    evt.teacherInitials || "T"
                  )}</span>
                  <span class="student-calendar-teacher-name">${escapeHtml(
                    evt.teacher || "TBA"
                  )}</span>
                </div>
              </div>
            </div>
            <div class="student-calendar-event-time-mobile">${escapeHtml(
              evt.time || "TBA"
            )}</div>
            <div class="student-calendar-room-row">
              <i class="bx bx-map"></i>
              <span>${escapeHtml(evt.room || "TBA")}</span>
            </div>
          </article>
        `;
      };

      const calendarColsHtml = visibleDayIndexes
        .map((dayIdx) => {
          const dayDate = getWeekDateForDayIndex(weekStart, dayIdx);
          const items = eventsByDay.get(dayIdx) || [];
          const isTodayCol = isSameLocalDate(dayDate, today);
          const isSelectedCol = isSameLocalDate(dayDate, selectedDate);
          const dayClass = [
            "student-calendar-day",
            isTodayCol ? "is-today" : "",
            isSelectedCol ? "is-selected" : "",
          ]
            .filter(Boolean)
            .join(" ");

          const dayBody = items.length
            ? items.map((evt, idx) => eventCardHtml(evt, idx)).join("")
            : `<div class="student-calendar-empty">No class scheduled</div>`;

          return `
            <section class="${dayClass}">
              <div class="student-calendar-day-head">
                <div>
                  <div class="student-calendar-day-label">${escapeHtml(
                    dayLabelsShort[dayIdx] || dayLabelsLong[dayIdx] || "Day"
                  )}</div>
                  <div class="student-calendar-day-date">${escapeHtml(
                    dayDate.toLocaleDateString("en-US", {
                      month: "short",
                      day: "numeric",
                    })
                  )}</div>
                </div>
                <div class="student-calendar-day-meta">
                  <span class="student-calendar-day-count">${items.length}</span>
                </div>
              </div>
              <div class="student-calendar-day-body">
                ${dayBody}
              </div>
            </section>
          `;
        })
        .join("");

      const tbaHtml = unscheduledEvents.length
        ? `
          <div class="student-calendar-unscheduled">
            <div class="student-calendar-unscheduled-head">
              <span>Unscheduled / TBA</span>
              <span class="chip">${unscheduledEvents.length}</span>
            </div>
            <div class="student-calendar-unscheduled-list">
              ${unscheduledEvents.map((evt, idx) => eventCardHtml(evt, idx)).join("")}
            </div>
          </div>
        `
        : "";

      calendarRoot.innerHTML = `
        <div class="student-calendar-shell" aria-label="Weekly schedule calendar">
          <div class="student-calendar-shell-head">
            <div>
              <div class="student-calendar-title">Weekly Calendar</div>
              <div class="student-calendar-range">${escapeHtml(rangeLabel)}</div>
            </div>
            <div class="student-calendar-summary">
              <span class="chip">${assignments.length} class${assignments.length === 1 ? "" : "es"}</span>
            </div>
          </div>
          <div class="student-calendar-grid" style="grid-template-columns: repeat(${Math.max(
            visibleDayIndexes.length,
            1
          )}, minmax(0, 1fr));">
            ${calendarColsHtml}
          </div>
          ${tbaHtml}
        </div>
      `;
    }

    applyScheduleDisplayMode();

    if (scheduleBody) {
      if (assignments.length === 0) {
        scheduleBody.innerHTML =
          '<tr><td colspan="5" class="muted">No schedule available yet.</td></tr>';
      } else {
        const rows = assignments
          .slice()
          .sort((a, b) => {
            const sa = `${a.days || ""} ${a.time || ""}`.trim();
            const sb = `${b.days || ""} ${b.time || ""}`.trim();
            if (sa !== sb) return sa.localeCompare(sb);
            return String(a.subject || "").localeCompare(String(b.subject || ""));
          })
          .map((a) => {
            const teacher = resolveTeacher(a);
            const teacherInitials = makeInitials(teacher, "T");
            const subjectName = String(a.subject || "Subject");
            const subjectBadge = makeSubjectBadge(subjectName);
            const days = formatScheduleDaysLabel(a.days);
            const time = formatScheduleTimeRange(a.time);
            const room = formatScheduleRoom(a.room);
            return `
              <tr>
                <td>
                  <div class="student-schedule-subject-cell">
                    <span class="student-schedule-subject-badge">${escapeHtml(subjectBadge)}</span>
                    <span class="schedule-subject">${escapeHtml(subjectName)}</span>
                  </div>
                </td>
                <td>
                  <div class="student-schedule-teacher-cell">
                    <span class="student-schedule-teacher-avatar">${escapeHtml(
                      teacherInitials
                    )}</span>
                    <span class="schedule-teacher">${escapeHtml(String(teacher))}</span>
                  </div>
                </td>
                <td><span class="schedule-chip schedule-chip--blue student-schedule-chip">${escapeHtml(
                  days
                )}</span></td>
                <td><span class="schedule-chip schedule-chip--amber student-schedule-chip student-schedule-chip--time">${escapeHtml(
                  time
                )}</span></td>
                <td><span class="schedule-chip schedule-chip--emerald student-schedule-chip">${escapeHtml(
                  room
                )}</span></td>
              </tr>
            `;
          });
        scheduleBody.innerHTML = rows.join("");
      }
    }

    if (upcomingBody) {
      if (assignments.length === 0) {
        nextClassValueEls.forEach((el) => {
          el.textContent = "N/A";
        });
        nextClassSubEls.forEach((el) => {
          el.textContent = "No class";
        });
        upcomingBody.innerHTML =
          '<tr><td colspan="5" class="muted">No schedule available yet.</td></tr>';
      } else {
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const upcoming = [];

        assignments.forEach((a) => {
          const teacher = resolveTeacher(a);
          const subject = String(a.subject || "Subject");
          const time = String(a.time || "").trim() || "TBA";
          const room = String(a.room || "").trim() || "—";
          const days = parseScheduleDays(a.days);
          if (days.length === 0) {
            upcoming.push({ date: null, time, subject, teacher, room });
            return;
          }
          days.forEach((dayIdx) => {
            upcoming.push({
              date: nextDateForDay(dayIdx, today),
              time,
              subject,
              teacher,
              room,
            });
          });
        });

        upcoming.sort((a, b) => {
          const da = a.date ? a.date.getTime() : Number.MAX_SAFE_INTEGER;
          const db = b.date ? b.date.getTime() : Number.MAX_SAFE_INTEGER;
          if (da !== db) return da - db;
          const ta = parseTimeStart(a.time);
          const tb = parseTimeStart(b.time);
          if (ta !== null && tb !== null && ta !== tb) return ta - tb;
          return String(a.subject || "").localeCompare(String(b.subject || ""));
        });

        const nextClass = upcoming[0] || null;
        if (!nextClass) {
          nextClassValueEls.forEach((el) => {
            el.textContent = "N/A";
          });
          nextClassSubEls.forEach((el) => {
            el.textContent = "No class";
          });
        } else {
          nextClassValueEls.forEach((el) => {
            el.textContent = String(nextClass.subject || "Subject");
          });
          const nextClassSub = [
            nextClass.date
              ? nextClass.date.toLocaleDateString("en-US", {
                  weekday: "short",
                  month: "short",
                  day: "numeric",
                })
              : "TBA",
            formatScheduleTimeRange(nextClass.time || ""),
          ]
            .filter(Boolean)
            .join(" | ");
          nextClassSubEls.forEach((el) => {
            el.textContent = nextClassSub || "No class";
          });
        }

        const rows = upcoming.slice(0, 6).map((item) => {
          const dateLabel = item.date
            ? item.date.toLocaleDateString("en-US", {
                weekday: "short",
                month: "short",
                day: "numeric",
              })
            : "TBA";
          return `
            <tr>
              <td>${escapeHtml(dateLabel)}</td>
              <td>${escapeHtml(String(item.time || "TBA"))}</td>
              <td>${escapeHtml(String(item.subject || "Subject"))}</td>
              <td>${escapeHtml(String(item.teacher || "TBA"))}</td>
              <td>${escapeHtml(String(item.room || "—"))}</td>
            </tr>
          `;
        });

        upcomingBody.innerHTML = rows.length
          ? rows.join("")
          : '<tr><td colspan="5" class="muted">No schedule available yet.</td></tr>';
      }
    }
  }

  function renderStudentEnrollmentStatus(root, user) {
    const chip = root.querySelector("#s-enroll-status-chip");
    const missingWrap = root.querySelector("#s-enroll-missing");
    const missingText = root.querySelector("#s-enroll-missing-text");
    const timeline = root.querySelector("#s-enroll-timeline");
    if (!chip || !timeline) return;

    const all = getAllEnrollments();
    const mine = all
      .filter((e) => e.owner?.lrn && user.lrn && e.owner.lrn === user.lrn)
      .sort((a, b) =>
        String(b.submittedAt || "").localeCompare(String(a.submittedAt || ""))
      );

    if (mine.length === 0) {
      chip.textContent = "No submission";
      timeline.innerHTML = `<div class="muted">No enrollment submitted yet.</div>`;
      if (missingWrap) missingWrap.hidden = true;
      return;
    }

    const latest = mine[0];
    chip.textContent = statusLabel(latest.status || STATUS.PENDING);

    const missingMsg = latest.missingDocsMessage || "";
    if (missingWrap) {
      missingWrap.hidden = !(
        latest.status === STATUS.MISSING_DOCS && missingMsg
      );
      if (missingText)
        missingText.textContent = missingMsg || "Missing documents requested.";
    }

    const history = Array.isArray(latest.history) ? latest.history : [];
    timeline.innerHTML = history.length
      ? history
          .slice()
          .reverse()
          .map((h) => {
            const who = h.by?.name ? ` • ${escapeHtml(h.by.name)}` : "";
            const note = h.note
              ? `<div class="t-sub">${escapeHtml(h.note)}</div>`
              : "";
            return `
              <div class="timeline-item">
                <div class="t-title">${escapeHtml(
                  statusLabel(h.status)
                )}<span class="muted">${who}</span></div>
                <div class="t-sub">${escapeHtml(
                  new Date(h.at).toLocaleString()
                )}</div>
                ${note}
              </div>
            `;
          })
          .join("")
      : `<div class="muted">No status history yet.</div>`;
  }

  // -----------------------
  // TEACHER PORTAL
  // -----------------------
  function initTeacherPortal() {
    const root = document.querySelector("[data-app='teacher-portal']");
    if (!root) return;

    let currentTeacherAssignments = [];
    let user = resolvePortalAccountUser(getCurrentUser());
    if (!user || user.role !== "teacher") {
      window.location.href = "index.html";
      return;
    }
    applyTeacherPortalIdentity(root, user);
    const teacherDisplayName = () => String(user?.displayName || user?.username || "N/A");

    const teacherProfileApi = initPortalAccountProfileEditor(root, {
      prefix: "t",
      roleLabel: "Teacher",
      getUser: () => user,
      setUser: (next) => {
        user = next;
      },
      resolveUser: resolvePortalAccountUser,
      applyIdentity: (next) => applyTeacherPortalIdentity(root, next),
      onSaved: ({ previousAccount, updatedAccount }) => {
        migrateTeacherProfileReferences(previousAccount, updatedAccount);
      },
      afterSave: () => {
        renderTeacherAssignments();
        renderGradebookRoster();
        renderAttendanceRoster();
      },
    });

    if (shouldStripDemoUi(user)) {
      stripTeacherDemoUi(root);
    }

    // ✅ scope navigation to this portal only
    const navButtons = root.querySelectorAll(".nav-pro-item[data-target]");
    const views = root.querySelectorAll(".view");
    const topbarTitle = root.querySelector(".topbar-title");

    navButtons.forEach((btn) => {
      btn.addEventListener("click", async () => {
        const target = btn.getAttribute("data-target");
        navButtons.forEach((b) => b.classList.remove("is-active"));
        btn.classList.add("is-active");
        views.forEach((v) => v.classList.toggle("is-visible", v.id === target));
        if (topbarTitle) {
          topbarTitle.textContent =
            btn.querySelector("span")?.textContent?.trim() || "Teacher Portal";
        }

        if (target === "t-profile-view") {
          teacherProfileApi.refresh();
        }

        if (
          target === "t-gradebook-view" ||
          target === "t-attendance-view" ||
          target === "t-classes-view"
        ) {
          if (!apiAvailable && window.location.protocol !== "file:") {
            await pingApi();
          }
          if (apiAvailable) await syncFromServer();
          renderTeacherAssignments();
        }
      });
    });

    root.addEventListener("click", (e) => {
      const goBtn = e.target && e.target.closest && e.target.closest("[data-go]");
      if (goBtn && root.contains(goBtn)) {
        const target = goBtn.getAttribute("data-go");
        root.querySelector(`.nav-pro-item[data-target="${target}"]`)?.click();
      }

      const openBtn =
        e.target && e.target.closest && e.target.closest("[data-open-gradebook]");
      if (openBtn && root.contains(openBtn)) {
        const val = openBtn.getAttribute("data-open-gradebook");
        const select = root.querySelector("#gradebook-class");
        if (select && val) select.value = val;
        root
          .querySelector(`.nav-pro-item[data-target="t-gradebook-view"]`)
          ?.click();
        updateGradebookChip();
        renderGradebookPeriodSelector();
        renderGradebookRoster();
      }
    });

    function updateGradebookChip() {
      const chip = root.querySelector("#gradebook-chip");
      const classSel = root.querySelector("#gradebook-class");
      if (!chip || !classSel) return;
      chip.textContent = (classSel.value || "Select a class").replace("|", " • ");
    }

    function getGradebookPeriodsForClass(classKey) {
      const gradeLevel = getGradeLevelFromClassKeyOrSection(classKey);
      return getRequiredGradePeriodsForGradeLevel(gradeLevel);
    }

    function renderGradebookPeriodSelector() {
      const classSel = root.querySelector("#gradebook-class");
      const quarterSel = root.querySelector("#gradebook-quarter");
      if (!quarterSel) return;

      const classKey = classSel?.value || "";
      const periods = getGradebookPeriodsForClass(classKey);
      const currentRaw = quarterSel.value || "";
      const currentKey = normalizeGradePeriodKey(currentRaw);
      const allowedKeys = periods.map((p) => normalizeGradePeriodKey(p));
      const nextValue = allowedKeys.includes(currentKey)
        ? periods.find((p) => normalizeGradePeriodKey(p) === currentKey) || periods[0]
        : periods[0];

      quarterSel.innerHTML = periods
        .map((p) => `<option value="${escapeHtml(String(p))}">${escapeHtml(String(p))}</option>`)
        .join("");
      quarterSel.value = nextValue;
    }

    function sectionMatches(studentSection, targetSection) {
      const studentKey = sectionKey(studentSection || "");
      const targetKey = sectionKey(targetSection || "");
      if (!studentKey || !targetKey) return false;
      if (studentKey === targetKey) return true;
      if (studentKey.startsWith(targetKey)) {
        const next = studentKey.slice(targetKey.length, targetKey.length + 1);
        return !next || next === " " || next === "-" || next === "/";
      }
      if (targetKey.startsWith(studentKey)) {
        const next = targetKey.slice(studentKey.length, studentKey.length + 1);
        return !next || next === " " || next === "-" || next === "/";
      }
      return false;
    }

    function getStudentsForSection(section) {
      const key = sectionKey(section || "");
      if (!key) return [];
      return getStudents()
        .filter((s) => sectionMatches(s.section, section))
        .sort((a, b) =>
          String(a.displayName || a.username || "").localeCompare(
            String(b.displayName || b.username || "")
          )
        );
    }

    function advisoryStudentStatus(student) {
      // Advisory statuses are not yet stored; use a neutral default so roster filtering works.
      return {
        label: "On track",
        badgeClass: "ok",
        filterKey: "on track",
      };
    }

    function renderTeacherAdvisory() {
      const advisoryView = root.querySelector("#t-advisory-view");
      const panel = advisoryView?.querySelector(".advisory-panel");
      if (!panel) return;

      const subtitle = panel.querySelector(".advisory-sub");
      const tableBody = panel.querySelector(".advisory-table tbody");
      const toolbar = panel.querySelector(".advisory-toolbar");
      if (!tableBody || !toolbar) return;

      const selects = Array.from(toolbar.querySelectorAll("select"));
      const sectionSelect = selects[0] || null;
      const statusSelect = selects[1] || null;
      const searchInput = toolbar.querySelector("input");

      const currentSectionValue = String(sectionSelect?.value || "").trim();
      const currentStatusValue = String(statusSelect?.value || "All").trim();
      const preferredSection = String(
        currentSectionValue || user?.section || ""
      ).trim();

      const sectionOptions = new Map();
      const addSectionOption = (value) => {
        const raw = String(value || "").trim();
        if (!raw) return;
        const key = sectionKey(raw);
        if (!key || sectionOptions.has(key)) return;
        sectionOptions.set(key, raw);
      };

      Array.from(currentTeacherAssignments).forEach((a) =>
        addSectionOption(a?.section)
      );
      addSectionOption(user?.section);
      addSectionOption(currentSectionValue);
      if (sectionSelect) {
        Array.from(sectionSelect.options || []).forEach((opt) =>
          addSectionOption(opt?.value || opt?.textContent || "")
        );
      }
      if (sectionOptions.size === 0) {
        getStudents().forEach((s) => addSectionOption(s?.section));
      }

      if (sectionSelect && sectionOptions.size > 0) {
        const ordered = Array.from(sectionOptions.values()).sort((a, b) =>
          String(a).localeCompare(String(b), undefined, {
            numeric: true,
            sensitivity: "base",
          })
        );
        sectionSelect.innerHTML = ordered
          .map(
            (sectionName) =>
              `<option value="${escapeHtml(sectionName)}">${escapeHtml(
                sectionName
              )}</option>`
          )
          .join("");

        const preferredKey = sectionKey(preferredSection);
        const selected =
          (preferredKey && sectionOptions.get(preferredKey)) || ordered[0] || "";
        sectionSelect.value = selected;
      }

      if (statusSelect && currentStatusValue) {
        statusSelect.value = currentStatusValue;
      }

      const selectedSection = String(sectionSelect?.value || "").trim();
      const allStudents = selectedSection ? getStudentsForSection(selectedSection) : [];

      const query = String(searchInput?.value || "")
        .trim()
        .toLowerCase();
      const statusFilter = String(statusSelect?.value || "All")
        .trim()
        .toLowerCase();

      const rows = allStudents.filter((student) => {
        const status = advisoryStudentStatus(student);
        if (statusFilter && statusFilter !== "all" && status.filterKey !== statusFilter) {
          return false;
        }

        if (!query) return true;
        const name = String(student.displayName || student.username || "").toLowerCase();
        const lrn = String(student.lrn || "").toLowerCase();
        const guardian = String(
          student.guardian ||
            student.guardianName ||
            student.parentName ||
            student.contactPerson ||
            ""
        ).toLowerCase();
        return (
          name.includes(query) || lrn.includes(query) || guardian.includes(query)
        );
      });

      if (subtitle) {
        if (!selectedSection) {
          subtitle.textContent = "No section selected";
        } else if (rows.length !== allStudents.length) {
          subtitle.textContent = `${selectedSection} - ${rows.length} of ${allStudents.length} students`;
        } else {
          subtitle.textContent = `${selectedSection} - ${allStudents.length} student${
            allStudents.length === 1 ? "" : "s"
          }`;
        }
      }

      if (!selectedSection) {
        tableBody.innerHTML =
          '<tr><td colspan="6" class="muted">Select a section to load students.</td></tr>';
        return;
      }

      if (rows.length === 0) {
        const emptyMsg = query || (statusFilter && statusFilter !== "all")
          ? "No students match the current filters."
          : "No students found for this section.";
        tableBody.innerHTML = `<tr><td colspan="6" class="muted">${escapeHtml(
          emptyMsg
        )}</td></tr>`;
        return;
      }

      tableBody.innerHTML = rows
        .map((student) => {
          const status = advisoryStudentStatus(student);
          const name = String(
            student.displayName || student.username || "Student"
          ).trim();
          const lrn = String(student.lrn || "").trim();
          const guardian = String(
            student.guardian ||
              student.guardianName ||
              student.parentName ||
              student.contactPerson ||
              "N/A"
          ).trim();
          const rowKey = String(
            lrn || student.id || student.username || name
          ).trim();
          return `
            <tr>
              <td>${escapeHtml(name)}</td>
              <td>${escapeHtml(lrn || "N/A")}</td>
              <td><span class="badge ${escapeHtml(status.badgeClass)}">${escapeHtml(
                status.label
              )}</span></td>
              <td>${escapeHtml(guardian)}</td>
              <td class="muted">No notes yet.</td>
              <td style="text-align:right;">
                <div class="table-actions">
                  <button class="btn btn-ghost small" type="button" data-advisory-student="${escapeHtml(
                    rowKey
                  )}">View</button>
                  <button class="btn btn-ghost small" type="button">Message</button>
                </div>
              </td>
            </tr>
          `;
        })
        .join("");
    }

    function renderGradebookRoster() {
      const table = root.querySelector(".gradebook-table");
      const tbody = table?.querySelector("tbody");
      const classSel = root.querySelector("#gradebook-class");
      const quarterSel = root.querySelector("#gradebook-quarter");
      if (!tbody || !classSel) return;

      const classKey = classSel.value || "";
      if (!classKey) {
        tbody.innerHTML =
          `<tr><td colspan="7" class="muted">Select a class to load students.</td></tr>`;
        return;
      }

      const { section } = splitClassLabel(classKey);
      const students = getStudentsForSection(section);
      if (students.length === 0) {
        tbody.innerHTML =
          `<tr><td colspan="7" class="muted">No students found for this section.</td></tr>`;
        return;
      }

      const quarter = quarterSel?.value || getGradebookPeriodsForClass(classKey)[0] || "Q1";
      const data = getGradebook();
      const entries = Array.isArray(data.entries) ? data.entries : [];
      const entry = entries.find(
        (e) => e.classKey === classKey && e.quarter === quarter
      );
      const items = entry?.items || {};

      tbody.innerHTML = students
        .map((s) => {
          const lrn = String(s.lrn || "").trim();
          const name = String(
            s.displayName || s.username || "Student"
          ).trim();
          const item = lrn && items[lrn] ? items[lrn] : {};
          return `
            <tr>
              <td class="student-cell">${escapeHtml(name)}</td>
              <td>${escapeHtml(lrn || "N/A")}</td>
              <td><input class="inline-input gradebook-cs" value="${escapeHtml(
                String(item.cs || "")
              )}" /></td>
              <td><input class="inline-input gradebook-exam" value="${escapeHtml(
                String(item.exam || "")
              )}" /></td>
              <td><input class="inline-input gradebook-final" value="${escapeHtml(
                String(item.final || item.score || "")
              )}" readonly /></td>
              <td><span class="gradebook-mark">${escapeHtml(
                String(item.mark || "—")
              )}</span></td>
              <td><input class="inline-input gradebook-remark" value="${escapeHtml(
                String(item.remark || "")
              )}" /></td>
            </tr>
          `;
        })
        .join("");

      initGradebookCalculations();
    }

    function renderAttendanceRoster() {
      const table = root.querySelector(".attendance-take-table");
      const tbody = table?.querySelector("tbody");
      const classSel = root.querySelector("#attendance-class");
      const dateInput = root.querySelector("#attendance-date");
      if (!tbody || !classSel) return;

      const classKey = classSel.value || "";
      if (!classKey) {
        tbody.innerHTML =
          `<tr><td colspan="3" class="muted">Select a class to load students.</td></tr>`;
        return;
      }

      const dateVal =
        normalizeAttendanceDate(dateInput?.value) ||
        new Date().toISOString().slice(0, 10);
      if (dateInput && !dateInput.value) dateInput.value = dateVal;

      const { section } = splitClassLabel(classKey);
      const students = getStudentsForSection(section);
      if (students.length === 0) {
        tbody.innerHTML =
          `<tr><td colspan="3" class="muted">No students found for this section.</td></tr>`;
        return;
      }

      const currentUser = getCurrentUser();
      const attendanceData = getAttendance();
      const entries = Array.isArray(attendanceData.entries)
        ? attendanceData.entries
        : [];
      const entry = entries.find((e) => {
        if (!e || e.classKey !== classKey) return false;
        if (normalizeAttendanceDate(e.date) !== dateVal) return false;
        if (!currentUser?.username) return true;
        return !e.teacherUsername || e.teacherUsername === currentUser.username;
      });
      const items = entry?.items || {};

      tbody.innerHTML = students
        .map((s) => {
          const lrn = String(s.lrn || "").trim();
          const name = String(
            s.displayName || s.username || "Student"
          ).trim();
          const status = String(items?.[lrn]?.status || "Present").trim();
          return `
            <tr>
              <td>${escapeHtml(name)}</td>
              <td>${escapeHtml(lrn || "N/A")}</td>
              <td>
                <select class="attendance-select">
                  <option value="Present" ${
                    status === "Present" ? "selected" : ""
                  }>Present</option>
                  <option value="Absent" ${
                    status === "Absent" ? "selected" : ""
                  }>Absent</option>
                  <option value="Excused" ${
                    status === "Excused" ? "selected" : ""
                  }>Excused</option>
                </select>
              </td>
            </tr>
          `;
        })
        .join("");

      initAttendanceSelects();
    }

    root.querySelector("#gradebook-class")?.addEventListener("change", () => {
      updateGradebookChip();
      renderGradebookPeriodSelector();
      renderGradebookRoster();
    });
    root.querySelector("#gradebook-quarter")?.addEventListener("change", () => {
      renderGradebookRoster();
    });
    root.querySelector("#attendance-class")?.addEventListener("change", () => {
      renderAttendanceRoster();
    });
    root.querySelector("#attendance-date")?.addEventListener("change", () => {
      renderAttendanceRoster();
    });
    root
      .querySelector("#t-advisory-view .advisory-toolbar")
      ?.addEventListener("change", (e) => {
        const target = e.target;
        if (!(target instanceof HTMLSelectElement)) return;
        renderTeacherAdvisory();
      });
    root
      .querySelector("#t-advisory-view .advisory-toolbar")
      ?.addEventListener("input", (e) => {
        const target = e.target;
        if (!(target instanceof HTMLInputElement)) return;
        renderTeacherAdvisory();
      });
    updateGradebookChip();

    function renderTeacherAssignments() {
      const assignmentsAll = getClassAssignments();
      const teacherNameLower = teacherDisplayName().toLowerCase();
      const teacherAssignments = assignmentsAll.filter((a) => {
        if (a.teacherUsername && a.teacherUsername === user.username) return true;
        if (a.teacherId && a.teacherId === user.teacherId) return true;
        if (a.teacherName && String(a.teacherName).toLowerCase() === teacherNameLower)
          return true;
        return false;
      });
      currentTeacherAssignments = teacherAssignments;

      const dayChip = root.querySelector("#t-schedule-day");
      if (dayChip) {
        dayChip.textContent = new Date().toLocaleDateString("en-US", {
          weekday: "long",
        });
      }

      const scheduleList = root.querySelector("#t-schedule-list");
      const classCards = root.querySelector("#t-class-cards");
      const classesSub = root.querySelector("#t-classes-sub");
      const gradebookSel = root.querySelector("#gradebook-class");
      const attendanceSel = root.querySelector("#attendance-class");
      const attendanceChips = root.querySelector(".teacher-attendance-chips");

      if (classesSub) {
        classesSub.textContent = teacherAssignments.length
          ? `${teacherAssignments.length} subject${
              teacherAssignments.length === 1 ? "" : "s"
            } assigned`
          : "No classes assigned";
      }

      const todayLong = new Date().toLocaleDateString("en-US", {
        weekday: "long",
      });
      const todayShort = todayLong.slice(0, 3).toLowerCase();

      if (scheduleList) {
        if (teacherAssignments.length === 0) {
          scheduleList.innerHTML = `<div class="muted">No class assignments yet.</div>`;
        } else {
          const sorted = teacherAssignments.slice().sort((a, b) => {
            const da = `${a.days || ""} ${a.time || ""}`;
            const db = `${b.days || ""} ${b.time || ""}`;
            return da.localeCompare(db);
          });
          scheduleList.innerHTML = sorted
            .map((a) => {
              const days = String(a.days || "").trim();
              const time = String(a.time || "").trim();
              const timeLabel = time || "TBA";
              const roomLabel = a.room ? ` - Room ${a.room}` : "";
              const sub = `${a.section || "Section"}${roomLabel}${
                days ? ` • ${days}` : ""
              }`;
              const daysLower = days.toLowerCase();
              const isToday =
                daysLower.includes(todayShort) ||
                daysLower.includes(todayLong.toLowerCase());
              const classKey = makeClassKey(a.subject, a.section);
              return `
                <article class="schedule-item${isToday ? " is-now" : ""}">
                  <div class="schedule-time">
                    ${escapeHtml(timeLabel)}
                    ${isToday ? '<span class="schedule-tag">Today</span>' : ""}
                  </div>
                  <div class="schedule-info">
                    <div class="schedule-title">${escapeHtml(
                      String(a.subject || "Subject")
                    )}</div>
                    <div class="schedule-sub">${escapeHtml(sub)}</div>
                  </div>
                  <div class="schedule-actions">
                    <button class="btn btn-ghost small" type="button" data-go="t-attendance-view">Attendance</button>
                    <button class="btn btn-primary small" type="button" data-open-gradebook="${escapeHtml(
                      classKey
                    )}">Gradebook</button>
                  </div>
                </article>
              `;
            })
            .join("");
        }
      }

      if (classCards) {
        if (teacherAssignments.length === 0) {
          classCards.innerHTML = `<div class="muted">No classes assigned yet.</div>`;
        } else {
          const chipClasses = [
            "class-chip--blue",
            "class-chip--indigo",
            "class-chip--emerald",
            "class-chip--rose",
            "class-chip--amber",
          ];
          classCards.innerHTML = teacherAssignments
            .map((a, idx) => {
              const schedule = `${a.days || ""} ${a.time || ""}`.trim() || "TBA";
              const room = a.room ? `Room: ${a.room}` : "Room: TBA";
              const classKey = makeClassKey(a.subject, a.section);
              return `
                <article class="class-card">
                  <div class="class-card-top">
                    <div>
                      <div class="class-card-title">${escapeHtml(
                        String(a.subject || "Subject")
                      )}</div>
                      <div class="class-card-meta">Section: ${escapeHtml(
                        String(a.section || "N/A")
                      )}</div>
                      <div class="class-card-meta">${escapeHtml(room)}</div>
                    </div>
                    <span class="class-chip ${chipClasses[idx % chipClasses.length]}">Assigned</span>
                  </div>
                  <div class="class-card-details">
                    <div class="class-meta-item">
                      <span class="meta-label">Teacher</span>
                      <span class="meta-value">${escapeHtml(teacherDisplayName())}</span>
                    </div>
                    <div class="class-meta-item">
                      <span class="meta-label">Schedule</span>
                      <span class="meta-value">${escapeHtml(schedule)}</span>
                    </div>
                  </div>
                  <div class="class-card-footer">
                    <div class="class-actions">
                      <button type="button" class="btn btn-ghost btn-sm" data-go="t-attendance-view">Attendance</button>
                      <button type="button" class="btn btn-primary btn-sm" data-open-gradebook="${escapeHtml(
                        classKey
                      )}">Open Gradebook</button>
                    </div>
                  </div>
                </article>
              `;
            })
            .join("");
        }
      }

      if (attendanceChips) {
        const sections = Array.from(
          new Set(
            teacherAssignments.map((a) => String(a.section || "")).filter(Boolean)
          )
        );
        if (sections.length === 0) {
          attendanceChips.innerHTML = `<span class="chip">No sections assigned</span>`;
        } else {
          attendanceChips.innerHTML = sections
            .map((s) => `<span class="chip">Section: ${escapeHtml(s)}</span>`)
            .join("");
        }
      }

      const classMap = new Map();
      teacherAssignments.forEach((a) => {
        const key = makeClassKey(a.subject, a.section);
        if (!key) return;
        if (!classMap.has(key)) classMap.set(key, a);
      });

      const classes = Array.from(classMap.values()).sort((a, b) =>
        String(a.subject || "").localeCompare(String(b.subject || ""))
      );

      if (gradebookSel) {
        const current = gradebookSel.value || "";
        gradebookSel.innerHTML = [
          `<option value="" ${current ? "" : "selected"}>Select a class</option>`,
          ...classes.map((a) => {
            const key = makeClassKey(a.subject, a.section);
            const label = makeClassLabel(a.subject, a.section);
            return `<option value="${escapeHtml(key)}" ${
              key === current ? "selected" : ""
            }>${escapeHtml(label)}</option>`;
          }),
        ].join("");
      }

      if (attendanceSel) {
        const current = attendanceSel.value || "";
        attendanceSel.innerHTML = [
          `<option value="" ${current ? "" : "selected"}>Select a class</option>`,
          ...classes.map((a) => {
            const key = makeClassKey(a.subject, a.section);
            const label = makeClassLabel(a.subject, a.section);
            return `<option value="${escapeHtml(key)}" ${
              key === current ? "selected" : ""
            }>${escapeHtml(label)}</option>`;
          }),
        ].join("");
      }

      updateGradebookChip();
      renderGradebookPeriodSelector();
      renderGradebookRoster();
      renderAttendanceRoster();
      renderTeacherAdvisory();
    }

    const primeTeacherData = async () => {
      if (!apiAvailable && window.location.protocol !== "file:") {
        await pingApi();
      }
      if (apiAvailable) await syncFromServer();
      renderTeacherAssignments();
    };

    void primeTeacherData();
    window.addEventListener("storage", (e) => {
      if (
        e.key === LS.students ||
        e.key === LS.accounts ||
        e.key === LS.classAssignments
      ) {
        renderTeacherAssignments();
      }
      if (e.key === LS.gradebook) {
        renderGradebookRoster();
      }
      if (e.key === LS.attendance) {
        renderAttendanceRoster();
      }
    });

    function computeFinalGrade(cs, exam) {
      const csNum = Number(cs);
      const examNum = Number(exam);
      if (!Number.isFinite(csNum) || !Number.isFinite(examNum)) return "";
      const finalVal = csNum * 0.75 + examNum * 0.25;
      return finalVal.toFixed(2);
    }

    function computeRemark(finalVal) {
      const num = Number(finalVal);
      if (!Number.isFinite(num)) return "N/A";
      if (num >= 95) return "Excellent";
      if (num >= 90) return "Very Good";
      if (num >= 85) return "Good";
      if (num >= 80) return "Satisfactory";
      if (num >= 75) return "Fair";
      return "Failed";
    }

    function updateGradeRow(row) {
      const csEl = row.querySelector(".gradebook-cs");
      const examEl = row.querySelector(".gradebook-exam");
      const finalEl = row.querySelector(".gradebook-final");
      const markEl = row.querySelector(".gradebook-mark");
      const remarkEl = row.querySelector(".gradebook-remark");
      const finalVal = computeFinalGrade(csEl?.value, examEl?.value);
      if (finalEl) finalEl.value = finalVal || "";
      if (markEl) {
        markEl.classList.remove("ok", "bad");
        const num = Number(finalVal);
        if (Number.isFinite(num)) {
          const passed = num >= 75;
          markEl.textContent = passed ? "Passed" : "Failed";
          markEl.classList.add(passed ? "ok" : "bad");
        } else {
          markEl.textContent = "—";
          markEl.classList.add("bad");
        }
      }
      if (remarkEl) {
        remarkEl.value = computeRemark(finalVal);
        remarkEl.readOnly = true;
      }
    }

    function initGradebookCalculations() {
      const table = root.querySelector(".gradebook-table");
      if (!table) return;
      table.querySelectorAll("tbody tr").forEach((row) => {
        updateGradeRow(row);
        row
          .querySelectorAll(".gradebook-cs, .gradebook-exam")
          .forEach((input) => {
            input.addEventListener("input", () => updateGradeRow(row));
          });
      });
    }

    initGradebookCalculations();

    function csvEscape(value) {
      const raw = String(value ?? "");
      if (/[",\n]/.test(raw)) {
        return `"${raw.replace(/"/g, "\"\"")}"`;
      }
      return raw;
    }

    function exportGradebookCsv() {
      const table = root.querySelector(".gradebook-table");
      if (!table) return;
      const classSel = root.querySelector("#gradebook-class");
      const quarterSel = root.querySelector("#gradebook-quarter");
      const classLabel =
        classSel?.selectedOptions?.[0]?.textContent?.trim() ||
        classSel?.value ||
        "Class";
      const quarter = quarterSel?.value || "Q1";
      const stamp = new Date().toISOString().slice(0, 10);

      const rows = [
        [
          "class",
          "quarter",
          "student",
          "lrn",
          "cs",
          "exam",
          "final",
          "mark",
          "remark",
        ],
      ];

        table.querySelectorAll("tbody tr").forEach((row) => {
          const cells = row.querySelectorAll("td");
          const lrn = cells[1]?.textContent?.trim() || "";
          if (!lrn) return;
          const student =
            row.querySelector(".student-cell")?.textContent?.trim() ||
            cells[0]?.textContent?.trim() ||
            "";
          const cs = row.querySelector(".gradebook-cs")?.value || "";
          const exam = row.querySelector(".gradebook-exam")?.value || "";
          const final = row.querySelector(".gradebook-final")?.value || "";
          const mark = row.querySelector(".gradebook-mark")?.textContent?.trim() || "";
          const remark = row.querySelector(".gradebook-remark")?.value || "";

        rows.push([
          classLabel,
          quarter,
          student,
          lrn,
          cs,
          exam,
          final,
          mark,
          remark,
        ]);
      });

      const csv = rows.map((r) => r.map(csvEscape).join(",")).join("\n");
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const safeLabel = sanitizeFilename(classLabel) || "gradebook";
      a.href = url;
      a.download = `gradebook-${safeLabel}-${quarter}-${stamp}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    }

    function parseCsv(text) {
      const rows = [];
      let row = [];
      let cur = "";
      let inQuotes = false;

      for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (inQuotes) {
          if (ch === "\"") {
            if (text[i + 1] === "\"") {
              cur += "\"";
              i += 1;
            } else {
              inQuotes = false;
            }
          } else {
            cur += ch;
          }
        } else {
          if (ch === "\"") {
            inQuotes = true;
          } else if (ch === ",") {
            row.push(cur);
            cur = "";
          } else if (ch === "\n") {
            row.push(cur);
            rows.push(row);
            row = [];
            cur = "";
          } else if (ch === "\r") {
            continue;
          } else {
            cur += ch;
          }
        }
      }

      if (cur.length || row.length) {
        row.push(cur);
        rows.push(row);
      }
      return rows;
    }

    function normalizeHeader(h) {
      return String(h || "")
        .toLowerCase()
        .replace(/\s+/g, "")
        .replace(/[^a-z0-9]/g, "");
    }

    function importGradebookCsv(text) {
      const table = root.querySelector(".gradebook-table");
      if (!table) return;

      const rows = parseCsv(text);
      if (rows.length < 2) {
        alert("CSV file is empty or invalid.");
        return;
      }

      const header = rows[0];
      const map = {};
      header.forEach((h, idx) => {
        const key = normalizeHeader(h);
        if (key === "lrn" || key === "studentlrn") map.lrn = idx;
        if (key === "cs" || key === "classstanding" || key === "classstanding75")
          map.cs = idx;
        if (key === "exam" || key === "quarterlyexam" || key === "exam25")
          map.exam = idx;
      });

      if (map.lrn == null || map.cs == null || map.exam == null) {
        alert("CSV must include columns: lrn, cs, exam.");
        return;
      }

      const byLrn = {};
      rows.slice(1).forEach((r) => {
        const lrn = String(r[map.lrn] || "").trim();
        if (!lrn) return;
        byLrn[lrn] = {
          cs: String(r[map.cs] || "").trim(),
          exam: String(r[map.exam] || "").trim(),
        };
      });

      let updated = 0;
      table.querySelectorAll("tbody tr").forEach((row) => {
        const cells = row.querySelectorAll("td");
        const lrn = cells[1]?.textContent?.trim() || "";
        if (!lrn || !byLrn[lrn]) return;
        const data = byLrn[lrn];
        const csEl = row.querySelector(".gradebook-cs");
        const examEl = row.querySelector(".gradebook-exam");
        if (csEl) csEl.value = data.cs;
        if (examEl) examEl.value = data.exam;
        updateGradeRow(row);
        updated += 1;
      });

      alert(
        updated
          ? `Imported ${updated} grade row(s). Click Save Grades to sync.`
          : "No matching LRN found in the CSV."
      );
    }

    root
      .querySelector("#gradebook-export")
      ?.addEventListener("click", exportGradebookCsv);
    root.querySelector("#gradebook-import")?.addEventListener("change", (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        importGradebookCsv(String(reader.result || ""));
      };
      reader.readAsText(file);
      e.target.value = "";
    });

    root.querySelector("#save-grades")?.addEventListener("click", async () => {
      const classSel = root.querySelector("#gradebook-class");
      const quarterSel = root.querySelector("#gradebook-quarter");
      const table = root.querySelector(".gradebook-table") || root.querySelector("#t-gradebook-view table");
      if (!classSel || !quarterSel || !table) {
        alert("Unable to save: gradebook form not found.");
        return;
      }

      const classKey = classSel.value || "";
      const classLabel = classSel.selectedOptions?.[0]?.textContent?.trim() || classKey;
      const quarter = quarterSel.value || "Q1";
      const { subject, section } = splitClassLabel(classLabel);
      const items = {};

      table.querySelectorAll("tbody tr").forEach((row) => {
        const cells = row.querySelectorAll("td");
        const lrn = cells[1]?.textContent?.trim();
        if (!lrn) return;
        const name =
          row.querySelector(".student-cell")?.textContent?.trim() ||
          cells[0]?.textContent?.trim() ||
          "";
        const csEl = row.querySelector(".gradebook-cs");
        const examEl = row.querySelector(".gradebook-exam");
        const finalEl = row.querySelector(".gradebook-final");
        const scoreEl =
          finalEl ||
          row.querySelector(".gradebook-score") ||
          row.querySelector(".inline-input");
        const remarkEl =
          row.querySelector(".gradebook-remark") ||
          row.querySelectorAll(".inline-input")[1];
        const markEl = row.querySelector(".gradebook-mark");
        items[lrn] = {
          student: name.replace(/\s+/g, " ").trim(),
          cs: (csEl?.value || "").trim(),
          exam: (examEl?.value || "").trim(),
          final: (scoreEl?.value || "").trim(),
          score: (scoreEl?.value || "").trim(),
          mark: (markEl?.textContent || "").trim(),
          remark: (remarkEl?.value || "").trim(),
        };
      });

      const data = getGradebook();
      const entries = Array.isArray(data.entries) ? data.entries : [];
      const currentUser = getCurrentUser();
      const payload = {
        classKey,
        classLabel,
        subject,
        section,
        quarter,
        teacherUsername: currentUser?.username || "",
        updatedAt: nowIso(),
        items,
      };
      const idx = entries.findIndex(
        (e) => e.classKey === classKey && e.quarter === quarter
      );
      if (idx >= 0) entries[idx] = payload;
      else entries.unshift(payload);
      setGradebook({ entries }, { skipSync: true });

      if (!apiAvailable && window.location.protocol !== "file:") {
        await pingApi();
      }
      let synced = false;
      if (apiAvailable) {
        const res = await syncGradebookToServer({ entries });
        synced = !!res?.ok;
      }
      alert(
        synced
          ? "Grades saved and synced to student portal."
          : "Server unavailable — grades saved locally but not synced."
      );
    });
    root.querySelector("#save-attendance")?.addEventListener("click", async () => {
      const classSel = root.querySelector("#attendance-class");
      const dateInput = root.querySelector("#attendance-date");
      const table = root.querySelector(".attendance-take-table");
      if (!classSel || !table) {
        alert("Unable to save: attendance form not found.");
        return;
      }

      const classKey = classSel.value || "";
      if (!classKey) {
        alert("Select a class before saving attendance.");
        return;
      }

      const classLabel =
        classSel.selectedOptions?.[0]?.textContent?.trim() || classKey;
      const { subject, section } = splitClassLabel(classLabel);
      const dateVal =
        normalizeAttendanceDate(dateInput?.value) ||
        new Date().toISOString().slice(0, 10);
      if (dateInput && !dateInput.value) dateInput.value = dateVal;

      const items = {};
      table.querySelectorAll("tbody tr").forEach((row) => {
        const cells = row.querySelectorAll("td");
        const lrn = cells[1]?.textContent?.trim();
        if (!lrn) return;
        const name = cells[0]?.textContent?.trim() || "";
        const status =
          row.querySelector(".attendance-select")?.value || "Present";
        items[lrn] = { student: name, status };
      });

      const data = getAttendance();
      const entries = Array.isArray(data.entries) ? data.entries : [];
      const currentUser = getCurrentUser();
      const payload = {
        classKey,
        classLabel,
        subject,
        section,
        date: dateVal,
        teacherUsername: currentUser?.username || "",
        updatedAt: nowIso(),
        items,
      };

      const idx = entries.findIndex(
        (e) =>
          e.classKey === classKey &&
          normalizeAttendanceDate(e.date) === dateVal &&
          String(e.teacherUsername || "") === String(payload.teacherUsername || "")
      );
      if (idx >= 0) entries[idx] = payload;
      else entries.unshift(payload);
      setAttendance({ entries }, { skipSync: true });

      if (!apiAvailable && window.location.protocol !== "file:") {
        await pingApi();
      }
      let synced = false;
      if (apiAvailable) {
        const res = await syncAttendanceToServer({ entries });
        synced = !!res?.ok;
      }
      alert(
        synced
          ? "Attendance saved and synced to student portal."
          : "Server unavailable — attendance saved locally but not synced."
      );
    });

    // pending enrollments (legacy)
    const pending = safeParse(localStorage.getItem(LS.pendingEnrollments), []);
    const tbody = root.querySelector("#pending-table tbody");
    const countChip = root.querySelector("#pending-count");

    if (countChip) countChip.textContent = `${pending.length} Pending`;

    if (tbody) {
      tbody.innerHTML = "";
      if (pending.length === 0) {
        tbody.innerHTML = `<tr><td colspan="5" class="muted">No pending enrollments yet.</td></tr>`;
      } else {
        pending.slice(0, 25).forEach((p) => {
          const fullName =
            `${p.data?.firstName || ""} ${p.data?.lastName || ""}`.trim() || "—";
          const grade = p.data?.gradeLevel || "—";
          const status = p.status || "PENDING_VERIFICATION";
          const date = p.submittedAt ? new Date(p.submittedAt).toLocaleString() : "—";

          tbody.insertAdjacentHTML(
            "beforeend",
            `<tr>
              <td>${escapeHtml(p.id || "—")}</td>
              <td>${escapeHtml(fullName)}</td>
              <td>${escapeHtml(String(grade))}</td>
              <td><span class="badge warn">${escapeHtml(
                String(status).replaceAll("_", " ")
              )}</span></td>
              <td>${escapeHtml(date)}</td>
            </tr>`
          );
        });
      }
    }

    // ✅ FIX: teacher sign-out — robust delegation
    root.addEventListener("click", (e) => {
      const btn =
        e.target && e.target.closest && e.target.closest("[data-sign-out]");
      if (!btn) return;
      handleSignOut(e);
    });
  }

  // -----------------------
  // ADMIN PORTAL (NEW)
  // -----------------------
  function initAdminPortal() {
    const root = document.querySelector("[data-app='admin-portal']");
    if (!root) return;

    ensureSeedAccounts();
    ensureSeedAdminData();

    let user = resolvePortalAccountUser(getCurrentUser());
    if (!user || user.role !== "admin") {
      window.location.href = "index.html";
      return;
    }
    applyAdminPortalIdentity(root, user);

    const adminProfileApi = initPortalAccountProfileEditor(root, {
      prefix: "a",
      roleLabel: "Administrator",
      getUser: () => user,
      setUser: (next) => {
        user = next;
      },
      resolveUser: resolvePortalAccountUser,
      applyIdentity: (next) => applyAdminPortalIdentity(root, next),
      afterSave: () => {
        renderAdminAccounts(root);
      },
    });

    const navButtons = root.querySelectorAll(".nav-pro-item[data-target]");
    const views = root.querySelectorAll(".view");
    const topbarTitle = root.querySelector(".topbar-title");

    navButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.getAttribute("data-target");
        navButtons.forEach((b) => b.classList.remove("is-active"));
        btn.classList.add("is-active");
        views.forEach((v) => v.classList.toggle("is-visible", v.id === target));
        if (topbarTitle) {
          topbarTitle.textContent =
            btn.querySelector("span")?.textContent?.trim() || "Admin Portal";
        }
        if (target === "a-profile-view") {
          adminProfileApi.refresh();
        }
        if (target === "a-assignments-view") {
          renderAdminAssignments(root);
        }
      });
    });

    // sign out
    root.addEventListener("click", (e) => {
      const btn =
        e.target && e.target.closest && e.target.closest("[data-sign-out]");
      if (!btn) return;
      handleSignOut(e);
    });

    const filterSel = root.querySelector("#a-filter-status");
    const gradeSel = root.querySelector("#a-filter-grade");
    const yearSel = root.querySelector("#a-filter-year");
    const dateSel = root.querySelector("#a-filter-date");
    const sortSel = root.querySelector("#a-sort");
    const searchEl = root.querySelector("#a-search");
    const refreshBtn = root.querySelector("#a-refresh");
    const summaryYearSel = root.querySelector("#a-summary-year");

    refreshBtn?.addEventListener("click", async () => {
      if (!apiAvailable && window.location.protocol !== "file:") {
        await pingApi();
      }
      if (apiAvailable) await syncFromServer();
      renderAdminEnrollments(root);
    });

    filterSel?.addEventListener("change", () => renderAdminEnrollments(root));
    gradeSel?.addEventListener("change", () => renderAdminEnrollments(root));
    yearSel?.addEventListener("change", () => renderAdminEnrollments(root));
    dateSel?.addEventListener("change", () => renderAdminEnrollments(root));
    sortSel?.addEventListener("change", () => renderAdminEnrollments(root));
    searchEl?.addEventListener("input", () => renderAdminEnrollments(root));
    summaryYearSel?.addEventListener("change", () =>
      renderAdminEnrollments(root)
    );

    root.querySelector("#a-student-refresh")?.addEventListener("click", async () => {
      if (!apiAvailable && window.location.protocol !== "file:") {
        await pingApi();
      }
      if (apiAvailable) await syncFromServer();
      renderAdminStudents(root);
    });
    root
      .querySelector("#a-student-filter-grade")
      ?.addEventListener("change", () => renderAdminStudents(root));
    root
      .querySelector("#a-student-filter-status")
      ?.addEventListener("change", () => renderAdminStudents(root));
    root
      .querySelector("#a-student-search")
      ?.addEventListener("input", () => renderAdminStudents(root));
    root.querySelector("#a-add-student")?.addEventListener("click", () =>
      openStudentEditor(root, null)
    );
    root.querySelector("#a-sync-students")?.addEventListener("click", () =>
      syncApprovedEnrollments(root)
    );

    root.querySelector("#a-sections-filter-grade")?.addEventListener("change", () =>
      renderAdminSections(root)
    );
    root.querySelector("#a-sections-search")?.addEventListener("input", () =>
      renderAdminSections(root)
    );
    root.querySelector("#a-section-save")?.addEventListener("click", () =>
      saveSectionFromForm(root)
    );
    root.querySelector("#a-section-clear")?.addEventListener("click", () =>
      resetSectionForm(root)
    );
    root.querySelector("#a-section-form-assist")?.addEventListener("click", (event) => {
      const clickTarget = event.target;
      if (!(clickTarget instanceof Element)) return;
      const trigger = clickTarget.closest("[data-section-fill-target]");
      if (!(trigger instanceof HTMLElement)) return;
      const targetId = trigger.getAttribute("data-section-fill-target") || "";
      const value = trigger.getAttribute("data-section-fill-value") || "";
      if (!targetId) return;

      const field = root.querySelector(`#${targetId}`);
      if (
        !field ||
        !(field instanceof HTMLInputElement || field instanceof HTMLSelectElement)
      ) {
        return;
      }

      field.value = value;

      if (targetId === "a-section-name") {
        const match = buildSectionSummary().find(
          (item) => sectionKey(item.name) === sectionKey(value)
        );
        if (match) {
          setSectionForm(root, match);
        }
      }

      field.dispatchEvent(
        new Event(field instanceof HTMLSelectElement ? "change" : "input", {
          bubbles: true,
        })
      );
      field.focus();
    });

    root.querySelector("#a-assign-save")?.addEventListener("click", () =>
      saveAssignmentFromForm(root)
    );
    root.querySelector("#a-assign-clear")?.addEventListener("click", () =>
      resetAssignmentForm(root)
    );

    root.querySelector("#a-account-refresh")?.addEventListener("click", async () => {
      if (!apiAvailable && window.location.protocol !== "file:") {
        await pingApi();
      }
      if (apiAvailable) await syncFromServer();
      renderAdminAccounts(root);
    });
    root
      .querySelector("#a-account-filter-role")
      ?.addEventListener("change", () => renderAdminAccounts(root));
    root
      .querySelector("#a-account-filter-status")
      ?.addEventListener("change", () => renderAdminAccounts(root));
    root
      .querySelector("#a-account-search")
      ?.addEventListener("input", () => renderAdminAccounts(root));
    root.querySelector("#a-add-account")?.addEventListener("click", () =>
      openAccountEditor(root, null)
    );
    root.querySelector("#a-export-accounts")?.addEventListener("click", () =>
      exportAccounts(root)
    );

    root.querySelector("#a-print")?.addEventListener("click", () => window.print());

    // modal close
    root.querySelectorAll("[data-close-modal]").forEach((b) => {
      b.addEventListener("click", () => closeAdminModal(root));
    });

    root.querySelector("#a-modal-print")?.addEventListener("click", () => window.print());

    renderAdminEnrollments(root);
    renderAdminStudents(root);
    renderAdminSections(root);
    renderAdminAssignments(root);
    renderAdminAccounts(root);
    renderAdminActivity(root);
  }

  function closeAdminModal(root) {
    const modal = root.querySelector("#a-modal");
    if (!modal) return;
    modal.hidden = true;
    modal.setAttribute("aria-hidden", "true");
  }

  function openAdminModal(root, title, html, kicker) {
    const modal = root.querySelector("#a-modal");
    const body = root.querySelector("#a-modal-body");
    const h = root.querySelector("#a-modal-title");
    const k = root.querySelector("#a-modal-kicker");
    if (!modal || !body || !h) return;
    h.textContent = title;
    if (k) k.textContent = kicker || "Details";
    body.innerHTML = html;
    modal.hidden = false;
    modal.setAttribute("aria-hidden", "false");
  }

  function renderAdminEnrollments(root) {
    const all = getAllEnrollments();
    const summaryYearSel = root.querySelector("#a-summary-year");
    const yearSel = root.querySelector("#a-filter-year");

    const schoolYearOf = (e) => {
      const year = String(
        e?.data?.schoolYear || e?.data?.school_year || ""
      ).trim();
      return year || "Unspecified";
    };

    if (yearSel) {
      const current = yearSel.value || "ALL";
      const years = Array.from(new Set(all.map(schoolYearOf)))
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b));
      yearSel.innerHTML = [
        `<option value="ALL">All</option>`,
        ...years.map(
          (y) =>
            `<option value="${escapeHtml(y)}">${escapeHtml(y)}</option>`
        ),
      ].join("");
      yearSel.value = years.includes(current) ? current : "ALL";
    }

    const yearFilter = yearSel?.value || "ALL";
    const kpiSource =
      yearFilter === "ALL"
        ? all
        : all.filter((e) => schoolYearOf(e) === yearFilter);

    if (summaryYearSel) {
      const current = summaryYearSel.value || "ALL";
      const years = Array.from(new Set(all.map(schoolYearOf)))
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b));
      summaryYearSel.innerHTML = [
        `<option value="ALL">All</option>`,
        ...years.map(
          (y) =>
            `<option value="${escapeHtml(y)}">${escapeHtml(y)}</option>`
        ),
      ].join("");
      summaryYearSel.value = years.includes(current) ? current : "ALL";
    }

    // KPIs
    const pending = kpiSource.filter((e) => e.status === STATUS.PENDING).length;
    const review = kpiSource.filter((e) => e.status === STATUS.IN_REVIEW).length;
    const missing = kpiSource.filter((e) => e.status === STATUS.MISSING_DOCS).length;
    const approvedToday = kpiSource.filter((e) => {
      const history = Array.isArray(e.history) ? e.history : [];
      const approvedHit = history.find(
        (h) => h.status === STATUS.APPROVED && isSameDay(h.at)
      );
      if (approvedHit) return true;
      return e.status === STATUS.APPROVED && isSameDay(e.updatedAt || e.submittedAt);
    }).length;

    const k1 = root.querySelector("#a-kpi-pending");
    const k2 = root.querySelector("#a-kpi-review");
    const k3 = root.querySelector("#a-kpi-missing");
    const k4 = root.querySelector("#a-kpi-approved-today");
    if (k1) k1.textContent = String(pending);
    if (k2) k2.textContent = String(review);
    if (k3) k3.textContent = String(missing);
    if (k4) k4.textContent = String(approvedToday);

    // status summary table (analytics view)
    const summaryBody = root.querySelector("#a-status-summary tbody");
    const summaryYear = summaryYearSel?.value || "ALL";
    const summarySource =
      summaryYear === "ALL"
        ? all
        : all.filter((e) => schoolYearOf(e) === summaryYear);
    if (summaryBody) {
      const counts = Object.values(STATUS).map((s) => [
        s,
        summarySource.filter((e) => e.status === s).length,
      ]);
      summaryBody.innerHTML = counts
        .map(
          ([s, c]) =>
            `<tr><td>${escapeHtml(statusLabel(s))}</td><td>${escapeHtml(
              String(c)
            )}</td></tr>`
        )
        .join("");
    }

    const filterSel = root.querySelector("#a-filter-status");
    const searchEl = root.querySelector("#a-search");
    const statusFilter = filterSel?.value || "ALL";
    const gradeFilter = root.querySelector("#a-filter-grade")?.value || "ALL";
    const dateFilter = root.querySelector("#a-filter-date")?.value || "ALL";
    const sortMode = root.querySelector("#a-sort")?.value || "NEWEST";
    const q = (searchEl?.value || "").trim().toLowerCase();

    const now = new Date();
    const withinDays = (iso, days) => {
      if (!iso) return false;
      const d = new Date(iso);
      const diff = now - d;
      return diff >= 0 && diff <= days * 24 * 60 * 60 * 1000;
    };

    const filtered = all.filter((e) => {
      const sOk =
        statusFilter === "ALL" ||
        (statusFilter === "PENDING" && e.status === STATUS.PENDING) ||
        (statusFilter === "IN_REVIEW" && e.status === STATUS.IN_REVIEW) ||
        (statusFilter === "MISSING_DOCS" && e.status === STATUS.MISSING_DOCS) ||
        (statusFilter === "APPROVED" && e.status === STATUS.APPROVED) ||
        (statusFilter === "REJECTED" && e.status === STATUS.REJECTED);

      if (!sOk) return false;

      const gradeVal = String(e.data?.gradeLevel || "");
      if (gradeFilter !== "ALL" && gradeVal !== gradeFilter) return false;

      if (yearFilter !== "ALL" && schoolYearOf(e) !== yearFilter) return false;

      if (dateFilter === "TODAY" && !isSameDay(e.submittedAt)) return false;
      if (dateFilter === "7D" && !withinDays(e.submittedAt, 7)) return false;
      if (dateFilter === "30D" && !withinDays(e.submittedAt, 30)) return false;

      if (!q) return true;

      const name = `${e.data?.firstName || ""} ${e.data?.lastName || ""}`
        .trim()
        .toLowerCase();
      const lrn = String(e.owner?.lrn || e.data?.lrn || "").toLowerCase();
      const ref = String(e.id || "").toLowerCase();
      return name.includes(q) || lrn.includes(q) || ref.includes(q);
    });

    const countChip = root.querySelector("#a-count-chip");
    if (countChip) countChip.textContent = `${filtered.length} total`;

    const tbody = root.querySelector("#a-enrollments-table tbody");
    if (!tbody) return;

    tbody.innerHTML = "";
    if (filtered.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" class="muted">No enrollments found.</td></tr>`;
      return;
    }

    const sorted = filtered.slice().sort((a, b) => {
      const aDate = String(a.submittedAt || "");
      const bDate = String(b.submittedAt || "");
      const nameA = `${a.data?.firstName || ""} ${a.data?.lastName || ""}`
        .trim()
        .toLowerCase();
      const nameB = `${b.data?.firstName || ""} ${b.data?.lastName || ""}`
        .trim()
        .toLowerCase();

      if (sortMode === "OLDEST") return aDate.localeCompare(bDate);
      if (sortMode === "NAME_AZ") return nameA.localeCompare(nameB);
      if (sortMode === "NAME_ZA") return nameB.localeCompare(nameA);
      return bDate.localeCompare(aDate);
    });

    sorted.slice(0, 200).forEach((e) => {
        const fullName =
          `${e.data?.firstName || ""} ${e.data?.lastName || ""}`.trim() || "—";
        const grade = e.data?.gradeLevel || "—";
        const submitted = e.submittedAt
          ? new Date(e.submittedAt).toLocaleString()
          : "—";
        const badgeClass =
          e.status === STATUS.APPROVED
            ? "ok"
            : e.status === STATUS.REJECTED
            ? "bad"
            : "warn";
        const rowClass =
          e.status === STATUS.APPROVED
            ? "enroll-row--approved"
            : e.status === STATUS.REJECTED
            ? "enroll-row--rejected"
            : e.status === STATUS.MISSING_DOCS
            ? "enroll-row--missing"
            : e.status === STATUS.IN_REVIEW
            ? "enroll-row--review"
            : "enroll-row--pending";

        tbody.insertAdjacentHTML(
          "beforeend",
          `<tr class="enroll-row ${rowClass}">
            <td>${escapeHtml(e.id || "—")}</td>
            <td>${escapeHtml(fullName)}</td>
            <td>${escapeHtml(String(grade))}</td>
            <td><span class="badge ${badgeClass}">${escapeHtml(
              statusLabel(e.status)
            )}</span></td>
            <td>${escapeHtml(submitted)}</td>
            <td style="text-align:right;">
              <div class="table-actions">
                <button class="btn btn-ghost small" type="button" data-open-enrollment="${escapeHtml(
                  e.id
                )}">
                  <i class="bx bx-show-alt"></i> View
                </button>
                <button class="btn btn-ghost small" type="button" data-delete-enrollment="${escapeHtml(
                  e.id
                )}" style="border-color:#fecaca;color:#b91c1c;background:#fff5f5;">
                  <i class="bx bx-trash"></i> Delete
                </button>
              </div>
            </td>
          </tr>`
        );
      });

    tbody.querySelectorAll("[data-open-enrollment]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-open-enrollment");
        if (!id) return;
        openEnrollmentDetail(root, id);
      });
    });

    tbody.querySelectorAll("[data-delete-enrollment]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.getAttribute("data-delete-enrollment");
        if (!id) return;
        const all = getAllEnrollments();
        const item = all.find((x) => x.id === id);
        const name = fullNameFromData(item?.data || {}) || id;
        const ok = window.confirm(
          `Delete enrollment ${name}? This cannot be undone.`
        );
        if (!ok) return;

        if (!apiAvailable && window.location.protocol !== "file:") {
          await pingApi();
        }
        if (!apiAvailable) {
          alert("Server unavailable. Cannot delete enrollment.");
          return;
        }

        const res = await apiPost("enroll_delete.php", { ref: id });
        if (!res?.ok) {
          alert(res?.error || "Failed to delete enrollment.");
          return;
        }

        const next = all.filter((x) => x.id !== id);
        setAllEnrollments(next);

        const legacy = safeParse(localStorage.getItem(LS.pendingEnrollments), []);
        if (Array.isArray(legacy)) {
          const filtered = legacy.filter((p) => p.id !== id);
          localStorage.setItem(LS.pendingEnrollments, JSON.stringify(filtered));
        }

        logAdminActivity("Enrollment deleted", `${name} (${id})`);
        renderAdminEnrollments(root);
        renderAdminActivity(root);
      });
    });

    renderAdminActivity(root);
  }

  function applyEnrollmentLrnPatch(enrollmentId, lrn) {
    const nextLrn = String(lrn || "").trim();
    if (!nextLrn) return;

    const all = getAllEnrollments();
    const idx = all.findIndex((x) => x.id === enrollmentId);
    if (idx < 0) return;

    const e = { ...(all[idx] || {}) };
    e.owner = { ...(e.owner || {}), lrn: nextLrn };
    e.data = { ...(e.data || {}), lrn: nextLrn };
    all[idx] = e;
    setAllEnrollments(all, { skipSync: true });

    const linkedId = String(e.linkedAccountId || "").trim();
    if (!linkedId) return;

    const accounts = getAccounts();
    const accIdx = findAccountIndex(accounts, linkedId);
    if (accIdx < 0) return;

    const acct = { ...(accounts[accIdx] || {}) };
    if (String(acct.lrn || "").trim() === nextLrn) return;
    acct.lrn = nextLrn;
    accounts[accIdx] = acct;
    setAccounts(accounts, { skipSync: true });
  }

  async function applyEnrollmentStatusUpdate(
    enrollmentId,
    { status, note, by, missingDocsMessage }
  ) {
    const all = getAllEnrollments();
    const idx = all.findIndex((x) => x.id === enrollmentId);
    if (idx === -1) return;

    const e = all[idx];
    const entry = { at: nowIso(), status, note: note || "", by: by || null };
    e.status = status;
    e.updatedAt = entry.at;
    if (status === STATUS.APPROVED) e.approvedAt = entry.at;
    e.history = Array.isArray(e.history) ? e.history : [];
    e.history.push(entry);

    if (typeof missingDocsMessage === "string") {
      e.missingDocsMessage = missingDocsMessage;
    }

    all[idx] = e;
    setAllEnrollments(all);

    let syncRes = null;
    if (apiAvailable) {
      syncRes = await apiPost("enroll_update.php", {
        ref: e.id,
        status,
        note: note || "",
        missingDocsMessage: typeof missingDocsMessage === "string" ? missingDocsMessage : "",
      });
      if (syncRes?.ok && syncRes?.lrn) {
        applyEnrollmentLrnPatch(enrollmentId, syncRes.lrn);
      }
    }

    logAdminActivity(
      "Enrollment update",
      `${e.id} set to ${statusLabel(status)}`
    );

    return syncRes;
  }

  function applyEnrollmentPlacement(
    enrollmentId,
    { section, adviser, gradeLevel, strand }
  ) {
    const all = getAllEnrollments();
    const idx = all.findIndex((x) => x.id === enrollmentId);
    if (idx === -1) return;

    const e = all[idx];
    e.data = {
      ...(e.data || {}),
      section: section ?? e.data?.section ?? "",
      adviser: adviser ?? e.data?.adviser ?? "",
      gradeLevel: gradeLevel ?? e.data?.gradeLevel ?? "",
      strand: strand ?? e.data?.strand ?? "",
    };
    e.updatedAt = nowIso();
    all[idx] = e;
    setAllEnrollments(all);

    if (apiAvailable) {
      void apiPost("enroll_update.php", {
        ref: e.id,
        dataPatch: {
          section,
          adviser,
          gradeLevel,
          strand,
        },
      });
    }

    logAdminActivity(
      "Placement updated",
      `${e.id} - ${section || "Unassigned"}`
    );
  }

  async function rejectEnrollment(root, enrollmentId, reason) {
    const all = getAllEnrollments();
    const idx = all.findIndex((x) => x.id === enrollmentId);
    if (idx === -1) return false;

    const e = all[idx];
    const email = String(e.data?.email || "").trim();
    if (!email || !isValidGmail(email)) {
      alert("Enrollment Gmail is missing or invalid. Please ask the student to re-submit with a Gmail address.");
      return false;
    }

    if (!apiAvailable && window.location.protocol !== "file:") {
      await pingApi();
    }
    if (!apiAvailable) {
      alert("Server unavailable. Rejection requires database access.");
      return false;
    }

    const res = await apiPost("enroll_reject.php", {
      ref: enrollmentId,
      reason,
    });

    if (!res?.ok) {
      alert(res?.error || "Failed to reject enrollment.");
      return false;
    }

    const next = all.filter((x) => x.id !== enrollmentId);
    setAllEnrollments(next);

    const legacy = safeParse(localStorage.getItem(LS.pendingEnrollments), []);
    if (Array.isArray(legacy)) {
      const filtered = legacy.filter((p) => p.id !== enrollmentId);
      localStorage.setItem(LS.pendingEnrollments, JSON.stringify(filtered));
    }

    const who = fullNameFromData(e.data) || enrollmentId;
    logAdminActivity("Enrollment rejected", `${who} (${enrollmentId})`);
    renderAdminEnrollments(root);
    renderAdminActivity(root);
    closeAdminModal(root);

    if (res?.emailSent === false) {
      alert(
        `Enrollment rejected and deleted. Email could not be sent to ${email}. Please check the server mail configuration.`
      );
    } else {
      alert(`Enrollment rejected and deleted. Email sent to ${email}.`);
    }
    return true;
  }

  async function sendAccountCredentials(
    root,
    enrollmentId,
    accountId,
    allowPending = false
  ) {
    const all = getAllEnrollments();
    const idx = all.findIndex((x) => x.id === enrollmentId);
    if (idx === -1) return false;
    const e = all[idx];
    if (e?.data?.credentialsSentAt) return true;

    if (!apiAvailable && window.location.protocol !== "file:") {
      await pingApi();
    }
    if (!apiAvailable) {
      alert("Server unavailable. Cannot send credentials email.");
      return false;
    }

    const res = await apiPost("send_credentials.php", {
      ref: enrollmentId,
      accountId,
      allowPending,
    });

    if (!res?.ok) {
      alert(res?.error || "Failed to send credentials.");
      return false;
    }

    const sentAt = nowIso();
    const next = { ...(e || {}) };
    next.data = { ...(next.data || {}), credentialsSentAt: sentAt };
    all[idx] = next;
    setAllEnrollments(all);
    if (apiAvailable) {
      void apiPost("enroll_update.php", {
        ref: enrollmentId,
        dataPatch: { credentialsSentAt: sentAt },
      });
    }

    if (res?.emailSent === false) {
      alert(
        `Credentials saved, but email could not be sent to ${res?.email || "the student"}.`
      );
    } else {
      alert(`Credentials sent to ${res?.email || "the student"}.`);
    }

    return true;
  }

  function openEnrollmentDetail(root, enrollmentId) {
    const admin = getCurrentUser();
    const all = getAllEnrollments();
    const e = all.find((x) => x.id === enrollmentId);
    if (!e) return;

    const fullName =
      `${e.data?.firstName || ""} ${e.data?.lastName || ""}`.trim() || "—";
    const docMeta = e.documents || {};
    const lrnValue = String(e.owner?.lrn || e.data?.lrn || "").trim();
    const suggestedUsername =
      lrnValue || makeUsername(e.data?.firstName, e.data?.lastName, fullName);
    const existingAccount = lrnValue
      ? getAccounts().find((a) => String(a.lrn || "") === lrnValue)
      : null;
    const accountButtonClass = existingAccount ? "btn btn-ghost" : "btn btn-primary";
    const accountButtonLabel = existingAccount ? "Open Account" : "Create Account";

    const sections = buildSectionSummary();
    const sectionMap = new Map(
      sections.map((s) => [sectionKey(s.name), s])
    );
    const placementSection =
      String(existingAccount?.section || e.data?.section || "").trim();
    const placementGrade =
      String(existingAccount?.gradeLevel || e.data?.gradeLevel || "").trim();
    const placementAdviser =
      String(existingAccount?.adviser || e.data?.adviser || "").trim();
    const placementStrand =
      String(existingAccount?.strand || e.data?.strand || "").trim();

    const sectionList = sections
      .map(
        (s) => `<option value="${escapeHtml(String(s.name || ""))}"></option>`
      )
      .join("");

    const strandSet = STRANDS.slice();
    if (placementStrand && !strandSet.includes(placementStrand)) {
      strandSet.unshift(placementStrand);
    }
    const strandOptions = strandSet
      .map(
        (s) =>
          `<option value="${escapeHtml(s)}" ${
            s === placementStrand ? "selected" : ""
          }>${escapeHtml(s)}</option>`
      )
      .join("");

    const placementSummary = `${placementSection || "Unassigned"} - ${
      placementStrand || "Strand TBD"
    }`;

    const docsHtml = DOCS.map((d) => {
      const m = docMeta[d.key] || null;
      const status = m
        ? `Uploaded • ${new Date(m.uploadedAt).toLocaleString()}`
        : "Not uploaded";
      const req = d.required
        ? `<span class="chip" style="background:#fee2e2;border-color:#fecaca;color:#991b1b;">Required</span>`
        : `<span class="chip">Optional</span>`;

      const viewBtn = m
        ? `<button class="btn btn-ghost small" type="button" data-view-doc="${escapeHtml(
            enrollmentId
          )}|${escapeHtml(d.key)}">
            <i class="bx bx-show-alt"></i> View
          </button>`
        : "";

      const downloadBtn = m
        ? `<button class="btn btn-ghost small" type="button" data-download-doc="${escapeHtml(
            enrollmentId
          )}|${escapeHtml(d.key)}">
            <i class="bx bx-download"></i> Download
          </button>`
        : "";

      return `
        <div class="doc-item">
          <div class="doc-meta">
            <div class="doc-title">${escapeHtml(d.label)} ${req}</div>
            <div class="doc-sub">${escapeHtml(status)}</div>
            ${
              m
                ? `<div class="doc-sub">File: ${escapeHtml(
                    m.filename
                  )} • ${escapeHtml(String(m.size))} bytes</div>`
                : ""
            }
          </div>
          <div class="doc-actions">${viewBtn}${downloadBtn}</div>
        </div>
      `;
    }).join("");

    const history = Array.isArray(e.history) ? e.history : [];
    const historyHtml = history.length
      ? history
          .slice()
          .reverse()
          .map((h) => {
            const who = h.by?.name ? ` • ${escapeHtml(h.by.name)}` : "";
            const note = h.note
              ? `<div class="t-sub">${escapeHtml(h.note)}</div>`
              : "";
            return `
              <div class="timeline-item">
                <div class="t-title">${escapeHtml(
                  statusLabel(h.status)
                )}<span class="muted">${who}</span></div>
                <div class="t-sub">${escapeHtml(
                  new Date(h.at).toLocaleString()
                )}</div>
                ${note}
              </div>
            `;
          })
          .join("")
      : `<div class="muted">No status history.</div>`;

    const html = `
      <div class="admin-enrollment-detail">
      <section class="panel-pro admin-detail-card" style="margin-bottom:12px;">
        <div class="panel-pro-head"><h2>Student Info</h2><span class="chip">${escapeHtml(
          e.id
        )}</span></div>
        <div class="panel-pro-body">
          <div class="info-row"><span class="muted">Name</span><span>${escapeHtml(
            fullName
          )}</span></div>
          <div class="info-row"><span class="muted">LRN</span><span>${escapeHtml(
            String(e.owner?.lrn || e.data?.lrn || "—")
          )}</span></div>
          <div class="info-row"><span class="muted">Email</span><span>${escapeHtml(
            String(e.data?.email || "—")
          )}</span></div>
          <div class="info-row"><span class="muted">Grade</span><span>${escapeHtml(
            String(e.data?.gradeLevel || "—")
          )}</span></div>
          <div class="info-row"><span class="muted">Submitted</span><span>${escapeHtml(
            e.submittedAt ? new Date(e.submittedAt).toLocaleString() : "—"
          )}</span></div>
          <div class="info-row"><span class="muted">Status</span><span><span class="badge warn">${escapeHtml(
            statusLabel(e.status)
          )}</span></span></div>
        </div>
      </section>

      <section class="panel-pro admin-detail-card admin-detail-docs-card" style="margin-bottom:12px;">
        <div class="panel-pro-head"><h2>Documents</h2></div>
        <div class="panel-pro-body admin-detail-docs-body">
          <div class="docs-list admin-docs-list">${docsHtml}</div>
        </div>
      </section>

      <section class="panel-pro admin-detail-card admin-actions-card" style="margin-bottom:12px;">
        <div class="panel-pro-head"><h2>Admin Actions</h2></div>
        <div class="panel-pro-body admin-actions-body">
          <div class="admin-actions-grid">
            <div class="admin-action-row admin-action-row--status">
              <div class="form-pro">
                <label>Update status</label>
                <select id="a-set-status">
                  <option value="${STATUS.PENDING}" ${
      e.status === STATUS.PENDING ? "selected" : ""
    }>Pending</option>
                  <option value="${STATUS.IN_REVIEW}" ${
      e.status === STATUS.IN_REVIEW ? "selected" : ""
    }>In Review</option>
                  <option value="${STATUS.MISSING_DOCS}" ${
      e.status === STATUS.MISSING_DOCS ? "selected" : ""
    }>Missing Docs</option>
                  <option value="${STATUS.APPROVED}" ${
      e.status === STATUS.APPROVED ? "selected" : ""
    }>Approved</option>
                  <option value="${STATUS.REJECTED}" ${
      e.status === STATUS.REJECTED ? "selected" : ""
    }>Rejected</option>
                </select>
              </div>

              <div class="form-pro grow">
                <label>Admin note</label>
                <input id="a-note" placeholder="Add a note (optional)..." />
              </div>

              <div class="form-pro admin-action-btn-col">
                <label>Action</label>
                <button class="btn btn-primary" type="button" id="a-save-status">
                  <i class="bx bx-save"></i> Save
                </button>
              </div>
            </div>

            <div class="admin-action-row admin-action-row--missing">
              <div class="form-pro grow">
                <label>Request missing documents (message to student)</label>
                <input id="a-missing-msg" placeholder="e.g., Please upload a clearer photo of Form 138..." />
              </div>
              <div class="form-pro admin-action-btn-col">
                <label>Action</label>
                <button class="btn btn-ghost" type="button" id="a-request-missing">
                  <i class="bx bx-message-square-dots"></i> Request
                </button>
              </div>
            </div>

            <div class="admin-action-row admin-action-row--reject">
              <div class="form-pro grow">
                <label>Rejection reason (emailed to student)</label>
                <textarea id="a-reject-reason" rows="3" placeholder="Explain why the enrollment was rejected..."></textarea>
              </div>
              <div class="form-pro admin-action-btn-col">
                <label>Action</label>
                <button class="btn btn-ghost" type="button" id="a-reject-enrollment" style="border-color:#fecaca;color:#b91c1c;background:#fff5f5;">
                  <i class="bx bx-x-circle"></i> Reject &amp; Delete
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section class="panel-pro admin-detail-card" style="margin-bottom:12px;">
        <div class="panel-pro-head"><h2>Section Placement</h2></div>
        <div class="panel-pro-body form-row">
          <div class="form-pro">
            <label>Section</label>
            <input id="a-placement-section" list="a-section-list" value="${escapeHtml(
              placementSection
            )}" placeholder="Select or type section" />
            <datalist id="a-section-list">${sectionList}</datalist>
          </div>
          <div class="form-pro">
            <label>Grade level</label>
            <input id="a-placement-grade" value="${escapeHtml(
              placementGrade
            )}" />
          </div>
          <div class="form-pro">
            <label>Strand</label>
            <select id="a-placement-strand">
              <option value="">Select strand</option>
              ${strandOptions}
            </select>
          </div>
          <div class="form-pro grow">
            <label>Adviser</label>
            <input id="a-placement-adviser" value="${escapeHtml(
              placementAdviser
            )}" />
          </div>
          <div class="form-pro">
            <label>Action</label>
            <button class="btn btn-primary" type="button" id="a-placement-save">
              <i class="bx bx-save"></i> Save Placement
            </button>
          </div>
        </div>
        <div class="panel-pro-body" style="padding-top:0;">
          <div class="notice">
            <i class="bx bx-info-circle"></i>
            <span>Placement updates the enrollment record and (if created) the student account.</span>
          </div>
        </div>
      </section>

      <section class="panel-pro admin-detail-card" style="margin-bottom:12px;">
        <div class="panel-pro-head"><h2>Student Account</h2></div>
        <div class="panel-pro-body form-row">
          <div class="form-pro">
            <label>Username</label>
            <input id="a-account-username" value="${escapeHtml(
              suggestedUsername
            )}" />
          </div>

          <div class="form-pro">
            <label>Default password</label>
            <input id="a-account-password" value="changeme123" />
          </div>

          <div class="form-pro grow">
            <label>Placement summary</label>
            <input id="a-placement-summary" value="${escapeHtml(
              placementSummary
            )}" readonly />
          </div>

          <div class="form-pro">
            <label>Action</label>
            <button class="${accountButtonClass}" type="button" id="a-create-account">
              <i class="bx bx-user-plus"></i> ${accountButtonLabel}
            </button>
          </div>
        </div>
        <div class="panel-pro-body" style="padding-top:0;">
          <div class="notice">
            <i class="bx bx-info-circle"></i>
            <span>${
              existingAccount
                ? "Account already exists for this student."
                : "Create the account to allow portal access."
            }</span>
          </div>
        </div>
      </section>

      <section class="panel-pro admin-detail-card">
        <div class="panel-pro-head"><h2>Status History</h2></div>
        <div class="panel-pro-body">
          <div class="timeline">${historyHtml}</div>
        </div>
      </section>
      </div>
    `;

    openAdminModal(root, `Enrollment • ${fullName || e.id}`, html, "Enrollment");

    const modalBody = root.querySelector("#a-modal-body");
    const saveBtn = modalBody?.querySelector("#a-save-status");
    const reqBtn = modalBody?.querySelector("#a-request-missing");
    const accountBtn = modalBody?.querySelector("#a-create-account");
    const placementSectionEl = modalBody?.querySelector("#a-placement-section");
    const placementGradeEl = modalBody?.querySelector("#a-placement-grade");
    const placementStrandEl = modalBody?.querySelector("#a-placement-strand");
    const placementAdviserEl = modalBody?.querySelector("#a-placement-adviser");
    const placementSaveBtn = modalBody?.querySelector("#a-placement-save");
    const placementSummaryEl = modalBody?.querySelector("#a-placement-summary");
    const rejectBtn = modalBody?.querySelector("#a-reject-enrollment");
    const rejectReasonEl = modalBody?.querySelector("#a-reject-reason");

    const updatePlacementSummary = () => {
      if (!placementSummaryEl) return;
      const section = (placementSectionEl?.value || "").trim() || "Unassigned";
      const strand = (placementStrandEl?.value || "").trim() || "Strand TBD";
      placementSummaryEl.value = `${section} - ${strand}`;
    };

    const applyPlacementFromSection = () => {
      const key = sectionKey(placementSectionEl?.value || "");
      const match = sectionMap.get(key);
      if (match) {
        if (placementGradeEl && match.gradeLevel) {
          placementGradeEl.value = match.gradeLevel;
        }
        if (placementAdviserEl && match.adviser) {
          placementAdviserEl.value = match.adviser;
        }
        if (placementStrandEl && match.strand) {
          placementStrandEl.value = match.strand;
        }
      }
      updatePlacementSummary();
    };

    placementSectionEl?.addEventListener("input", applyPlacementFromSection);
    placementStrandEl?.addEventListener("change", updatePlacementSummary);
    placementGradeEl?.addEventListener("input", updatePlacementSummary);
    placementAdviserEl?.addEventListener("input", updatePlacementSummary);
    applyPlacementFromSection();

    const handleReject = async () => {
      const reason = (rejectReasonEl?.value || "").trim();
      if (!reason) {
        alert("Please enter a rejection reason.");
        return;
      }
      const ok = window.confirm(
        "Reject and delete this enrollment? This cannot be undone."
      );
      if (!ok) return;
      await rejectEnrollment(root, enrollmentId, reason);
    };

    placementSaveBtn?.addEventListener("click", () => {
      const section = (placementSectionEl?.value || "").trim();
      const gradeLevel = (placementGradeEl?.value || "").trim();
      const strand = (placementStrandEl?.value || "").trim();
      const adviser = (placementAdviserEl?.value || "").trim();

      if (!section) {
        alert("Please select a section before saving placement.");
        return;
      }

      applyEnrollmentPlacement(enrollmentId, {
        section,
        adviser: adviser || undefined,
        gradeLevel: gradeLevel || undefined,
        strand: strand || undefined,
      });

      if (existingAccount) {
        const accountsAll = getAccounts();
        const idx = findAccountIndex(accountsAll, existingAccount.id);
        if (idx >= 0) {
          const acct = { ...accountsAll[idx] };
          acct.section = section;
          acct.adviser = adviser;
          acct.gradeLevel = gradeLevel || acct.gradeLevel || "";
          acct.strand = strand || acct.strand || "";
          accountsAll[idx] = acct;
          setAccounts(accountsAll);
          logAdminActivity(
            "Account placement",
            `${acct.displayName || acct.username} -> ${section}`
          );
        }
      }

      renderAdminSections(root);
      renderAdminStudents(root);
      renderAdminAccounts(root);
      renderAdminActivity(root);
      updatePlacementSummary();
      alert("Placement saved.");
    });

    saveBtn?.addEventListener("click", async () => {
      const sel = modalBody.querySelector("#a-set-status");
      const noteEl = modalBody.querySelector("#a-note");
      const newStatus = sel?.value || e.status;
      const note = (noteEl?.value || "").trim();

      if (newStatus === STATUS.REJECTED) {
        await handleReject();
        return;
      }

      if (newStatus === STATUS.APPROVED) {
        const latestEnrollment =
          getAllEnrollments().find((x) => x.id === enrollmentId) || e;
        const latestDocs = latestEnrollment?.documents || {};
        const missingRequiredDocs = DOCS.filter(
          (d) => d.required && !latestDocs?.[d.key]
        );
        if (missingRequiredDocs.length) {
          alert(
            "Cannot approve enrollment. Missing required documents:\n- " +
              missingRequiredDocs.map((d) => d.label).join("\n- ")
          );
          return;
        }

        const section = (placementSectionEl?.value || "").trim();
        const strand = (placementStrandEl?.value || "").trim();
        if (!section || !strand) {
          const proceed = window.confirm(
            "Approve without assigning section and strand?"
          );
          if (!proceed) return;
        }
      }

      const placementSectionVal = (placementSectionEl?.value || "").trim();
      if (placementSectionVal) {
        applyEnrollmentPlacement(enrollmentId, {
          section: placementSectionVal,
          adviser: (placementAdviserEl?.value || "").trim() || undefined,
          gradeLevel: (placementGradeEl?.value || "").trim() || undefined,
          strand: (placementStrandEl?.value || "").trim() || undefined,
        });
      }

      await applyEnrollmentStatusUpdate(enrollmentId, {
        status: newStatus,
        note,
        by: {
          role: "admin",
          name: admin?.displayName || "Admin",
          id: admin?.adminId || "A-0001",
        },
      });

      if (newStatus === STATUS.APPROVED) {
        const updated = getAllEnrollments().find((x) => x.id === enrollmentId);
        if (updated?.linkedAccountId && !updated?.data?.credentialsSentAt) {
          await sendAccountCredentials(
            root,
            enrollmentId,
            updated.linkedAccountId,
            true
          );
        }
      }

      renderAdminEnrollments(root);
      openEnrollmentDetail(root, enrollmentId);
    });

    rejectBtn?.addEventListener("click", handleReject);

    reqBtn?.addEventListener("click", async () => {
      const msgEl = modalBody.querySelector("#a-missing-msg");
      const msg = (msgEl?.value || "").trim();
      if (!msg) {
        alert("Please enter a message for the student.");
        return;
      }

      await applyEnrollmentStatusUpdate(enrollmentId, {
        status: STATUS.MISSING_DOCS,
        note: `Requested missing documents: ${msg}`,
        by: {
          role: "admin",
          name: admin?.displayName || "Admin",
          id: admin?.adminId || "A-0001",
        },
        missingDocsMessage: msg,
      });

      renderAdminEnrollments(root);
      openEnrollmentDetail(root, enrollmentId);
    });

    accountBtn?.addEventListener("click", async () => {
      if (existingAccount) {
        openAccountEditor(root, existingAccount);
        return;
      }

      const username =
        (modalBody.querySelector("#a-account-username")?.value || "").trim();
      const password =
        (modalBody.querySelector("#a-account-password")?.value || "").trim() ||
        "changeme123";
      const section = (placementSectionEl?.value || e.data?.section || "").trim();
      const adviser = (placementAdviserEl?.value || e.data?.adviser || "").trim();
      const gradeLevel = (placementGradeEl?.value || e.data?.gradeLevel || "").trim();
      const strand = (placementStrandEl?.value || e.data?.strand || "").trim();

      if (!username) {
        alert("Please enter a username for the student.");
        return;
      }
      if (findAccountByUsername(username)) {
        alert("That username already exists.");
        return;
      }

      if (!section || !strand) {
        const proceed = window.confirm(
          "Create account without assigning section and strand?"
        );
        if (!proceed) return;
      }

      applyEnrollmentPlacement(enrollmentId, {
        section: section || undefined,
        adviser: adviser || undefined,
        gradeLevel: gradeLevel || undefined,
        strand: strand || undefined,
      });

      const account = {
        id: makeAccountId("student"),
        role: "student",
        username,
        password,
        displayName: fullName || username,
        status: "ACTIVE",
        lrn: lrnValue || "",
        gradeLevel: String(gradeLevel || ""),
        section,
        adviser,
        strand: String(strand || ""),
        semesterLabel: String(
          normalizeAcademicTermForGradeLevel(e.data?.semester || "", gradeLevel || e.data?.gradeLevel) ||
            getDefaultAcademicTermForGradeLevel(gradeLevel || e.data?.gradeLevel)
        ),
        schoolYear: String(e.data?.schoolYear || ""),
        contact: String(e.data?.contact || ""),
        email: String(e.data?.email || ""),
        createdAt: nowIso(),
        lastLoginAt: "",
      };

      upsertAccount(account);
      logAdminActivity(
        "Account created",
        `Student account created for ${fullName || username}`
      );

      const all3 = getAllEnrollments();
      const idx3 = all3.findIndex((x) => x.id === enrollmentId);
      if (idx3 >= 0) {
        all3[idx3].linkedAccountId = account.id;
        setAllEnrollments(all3);
        if (apiAvailable) {
          void apiPost("enroll_update.php", {
            ref: enrollmentId,
            linkedAccountId: account.id,
          });
        }
      }

      const latest = getAllEnrollments().find((x) => x.id === enrollmentId);
      const latestStatus = (latest?.status || e.status || "").toUpperCase();
      if (latestStatus === STATUS.APPROVED) {
        await sendAccountCredentials(root, enrollmentId, account.id);
      } else {
        alert("Student account created. Approve the enrollment to email credentials.");
      }

      renderAdminStudents(root);
      renderAdminAccounts(root);
      renderAdminSections(root);
      openEnrollmentDetail(root, enrollmentId);
    });

    // document actions (admin only)
    modalBody?.querySelectorAll("[data-view-doc]").forEach((b) => {
      b.addEventListener("click", async () => {
        const token = b.getAttribute("data-view-doc");
        const parts = String(token || "").split("|");
        const eid = parts[0];
        const docKey = parts[1];
        if (!eid || !docKey) return;

        const all2 = getAllEnrollments();
        const e2 = all2.find((x) => x.id === eid);
        const meta = e2?.documents?.[docKey];
        const cu = getCurrentUser();
        if (!canDownloadDocument(cu, e2, docKey)) {
          alert("Access denied.");
          return;
        }

        if (apiAvailable && meta?.storedPath) {
          const url = buildEnrollmentDocDownloadUrl(eid, docKey, { inline: true });
          window.open(url, "_blank", "noopener");
          return;
        }

        if (!meta?.fileId) return;
        const file = await idbGetFile(meta.fileId);
        if (!file?.blob) {
          alert("File not found in this browser storage.");
          return;
        }
        const opened = openBlobForView(file.blob, {
          mime: meta.type || file.type,
          filename: meta.filename || file.filename || "document",
        });
        if (!opened) {
          alert("Popup blocked. Please allow popups to view the file.");
        }
      });
    });

    // downloads (admin only)
      modalBody?.querySelectorAll("[data-download-doc]").forEach((b) => {
        b.addEventListener("click", async () => {
          const token = b.getAttribute("data-download-doc");
          const parts = String(token || "").split("|");
          const eid = parts[0];
          const docKey = parts[1];
          if (!eid || !docKey) return;

          const all2 = getAllEnrollments();
          const e2 = all2.find((x) => x.id === eid);
          const meta = e2?.documents?.[docKey];

          const cu = getCurrentUser();
          if (!canDownloadDocument(cu, e2, docKey)) {
            alert("Access denied.");
            return;
          }

          if (apiAvailable && meta?.storedPath) {
            const url = buildEnrollmentDocDownloadUrl(eid, docKey);
            window.open(url, "_blank", "noopener");
            return;
          }

          if (!meta?.fileId) return;
          const file = await idbGetFile(meta.fileId);
          if (!file?.blob) {
            alert("File not found in this browser storage.");
            return;
          }
        downloadBlobAsFile(file.blob, meta.filename || "document");
      });
    });
  }

  function renderAdminActivity(root) {
    const wrap = root.querySelector("#a-activity-log");
    const chip = root.querySelector("#a-activity-chip");
    const items = getAdminActivity();

    if (chip) chip.textContent = `${items.length} actions`;
    if (!wrap) return;

    if (items.length === 0) {
      wrap.innerHTML = `<div class="muted">No recent actions yet.</div>`;
      return;
    }

    wrap.innerHTML = items
      .slice(0, 6)
      .map((item) => {
        const title = escapeHtml(item.action || "Update");
        const detail = escapeHtml(item.detail || "");
        const by = escapeHtml(item.by || "Admin");
        const time = escapeHtml(formatDateTime(item.at));
        return `
          <div class="activity-item">
            <div class="activity-title">${title}</div>
            <div class="activity-sub">${detail}</div>
            <div class="activity-meta">${by} - ${time}</div>
          </div>
        `;
      })
      .join("");
  }

  function normalizeSectionName(name) {
    return String(name || "").trim();
  }

  function sectionKey(name) {
    return normalizeSectionName(name).toLowerCase();
  }

  function pickPrimaryValue(counts) {
    if (!counts || counts.size === 0) return "";
    let bestKey = "";
    let bestCount = -1;
    let tied = false;
    counts.forEach((count, key) => {
      if (count > bestCount) {
        bestKey = key;
        bestCount = count;
        tied = false;
      } else if (count === bestCount) {
        tied = true;
      }
    });
    if (tied) return "Multiple";
    return bestKey;
  }

  function buildSectionSummary() {
    const stored = getSections();
    const map = new Map();

    stored.forEach((s) => {
      const name = normalizeSectionName(s.name || s.section || "");
      if (!name) return;
      const key = sectionKey(name);
      map.set(key, {
        id: s.id || "",
        name,
        gradeLevel: String(s.gradeLevel || "").trim(),
        strand: String(s.strand || "").trim(),
        adviser: String(s.adviser || "").trim(),
        createdAt: s.createdAt || "",
        updatedAt: s.updatedAt || "",
      });
    });

    const students = getAccounts().filter(
      (a) => String(a.role || "student").toLowerCase() === "student"
    );

    const stats = new Map();

    students.forEach((s) => {
      const name = normalizeSectionName(s.section);
      if (!name) return;
      const key = sectionKey(name);
      if (!map.has(key)) {
        map.set(key, {
          id: "",
          name,
          gradeLevel: "",
          strand: "",
          adviser: "",
          createdAt: "",
          updatedAt: "",
        });
      }
      let stat = stats.get(key);
      if (!stat) {
        stat = {
          count: 0,
          gradeCounts: new Map(),
          adviserCounts: new Map(),
          strandCounts: new Map(),
        };
        stats.set(key, stat);
      }
      stat.count += 1;

      const grade = String(s.gradeLevel || "").trim();
      if (grade) {
        stat.gradeCounts.set(grade, (stat.gradeCounts.get(grade) || 0) + 1);
      }

      const adviser = String(s.adviser || "").trim();
      if (adviser) {
        stat.adviserCounts.set(
          adviser,
          (stat.adviserCounts.get(adviser) || 0) + 1
        );
      }

      const strand = String(s.strand || "").trim();
      if (strand) {
        stat.strandCounts.set(strand, (stat.strandCounts.get(strand) || 0) + 1);
      }
    });

    const items = Array.from(map.values()).map((entry) => {
      const key = sectionKey(entry.name);
      const stat = stats.get(key) || {
        count: 0,
        gradeCounts: new Map(),
        adviserCounts: new Map(),
        strandCounts: new Map(),
      };
      const gradeLevel = entry.gradeLevel || pickPrimaryValue(stat.gradeCounts);
      const strand = entry.strand || pickPrimaryValue(stat.strandCounts);
      const adviser = entry.adviser || pickPrimaryValue(stat.adviserCounts);
      return {
        ...entry,
        count: stat.count,
        gradeLevel,
        strand,
        adviser,
      };
    });

    items.sort((a, b) => {
      const ga = parseInt(a.gradeLevel, 10);
      const gb = parseInt(b.gradeLevel, 10);
      if (!Number.isNaN(ga) && !Number.isNaN(gb) && ga !== gb) {
        return ga - gb;
      }
      return a.name.localeCompare(b.name, undefined, {
        numeric: true,
        sensitivity: "base",
      });
    });

    return items;
  }

  function renderAdminSectionFormAssist(root, sectionItems) {
    const sortText = (a, b) =>
      String(a || "").localeCompare(String(b || ""), undefined, {
        numeric: true,
        sensitivity: "base",
      });
    const normText = (value) => String(value || "").trim();
    const uniqValues = (values) =>
      Array.from(
        new Map(
          values
            .map((value) => normText(value))
            .filter(Boolean)
            .map((value) => [value.toLowerCase(), value])
        ).values()
      );

    const items = Array.isArray(sectionItems) ? sectionItems : buildSectionSummary();
    const students = getStudents();
    const teachers = getAccounts()
      .filter((a) => String(a.role || "").toLowerCase() === "teacher")
      .sort((a, b) =>
        sortText(
          a.displayName || a.username || a.teacherId || "",
          b.displayName || b.username || b.teacherId || ""
        )
      );

    const gradeValues = uniqValues(
      ["7", "8", "9", "10", "11", "12"]
        .concat(items.map((s) => s.gradeLevel))
        .concat(students.map((s) => s.gradeLevel))
    ).sort((a, b) => {
      const na = parseInt(a, 10);
      const nb = parseInt(b, 10);
      if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
      return sortText(a, b);
    });

    const strandValues = uniqValues(
      ["STEM", "HUMSS", "ABM", "GAS", "TVL"]
        .concat(items.map((s) => s.strand))
        .concat(students.map((s) => s.strand))
    ).sort(sortText);

    const teacherNames = uniqValues(
      teachers.map((t) => t.displayName || t.username || t.teacherId || "")
    ).sort(sortText);

    const sectionEntries = items
      .map((s) => ({
        name: normText(s.name),
        count: Number(s.count || 0),
      }))
      .filter((s) => s.name)
      .sort((a, b) => sortText(a.name, b.name));

    const setDatalist = (selector, values) => {
      const el = root.querySelector(selector);
      if (!el) return;
      el.innerHTML = values
        .map((value) => `<option value="${escapeHtml(String(value))}"></option>`)
        .join("");
    };

    setDatalist(
      "#a-section-name-list",
      sectionEntries.map((s) => s.name)
    );
    setDatalist("#a-section-strand-list", strandValues);
    setDatalist("#a-section-adviser-list", teacherNames);

    const gradeSelect = root.querySelector("#a-section-grade");
    if (gradeSelect instanceof HTMLSelectElement) {
      const currentGrade = String(gradeSelect.value || "");
      gradeSelect.innerHTML =
        '<option value="">Select grade</option>' +
        gradeValues
          .map(
            (grade) =>
              `<option value="${escapeHtml(String(grade))}">${escapeHtml(
                String(grade)
              )}</option>`
          )
          .join("");
      if (currentGrade) gradeSelect.value = currentGrade;
    }

    const renderPickList = (selector, entries, targetId, emptyLabel) => {
      const host = root.querySelector(selector);
      if (!host) return;
      if (!Array.isArray(entries) || entries.length === 0) {
        host.innerHTML = `<span class="muted">${escapeHtml(emptyLabel)}</span>`;
        return;
      }
      const limit = 8;
      const visible = entries.slice(0, limit);
      const overflow = entries.length - visible.length;
      host.innerHTML =
        visible
          .map((entry) => {
            const label = typeof entry === "string" ? entry : entry.label || "";
            const value = typeof entry === "string" ? entry : entry.value || "";
            const title =
              typeof entry === "string"
                ? entry
                : entry.title || entry.label || entry.value || "";
            const meta = typeof entry === "string" ? "" : entry.meta || "";
            return `<button class="section-pick-chip" type="button" data-section-fill-target="${escapeHtml(
              targetId
            )}" data-section-fill-value="${escapeHtml(
              String(value)
            )}" title="${escapeHtml(String(title))}">${escapeHtml(
              String(label)
            )}${
              meta
                ? `<span class="section-pick-chip-meta">${escapeHtml(String(meta))}</span>`
                : ""
            }</button>`;
          })
          .join("") +
        (overflow > 0
          ? `<span class="section-pick-more">+${overflow} more</span>`
          : "");
    };

    renderPickList(
      "#a-section-picks-teachers",
      teachers.map((t) => ({
        value: t.displayName || t.username || t.teacherId || "",
        label: t.displayName || t.username || t.teacherId || "Teacher",
        title: [t.displayName, t.username, t.teacherId].filter(Boolean).join(" • "),
        meta: t.teacherId ? `${t.teacherId}` : "",
      })),
      "a-section-adviser",
      "No teachers available."
    );
    renderPickList(
      "#a-section-picks-grades",
      gradeValues.map((grade) => ({
        value: grade,
        label: `Grade ${grade}`,
        title: `Set grade level to ${grade}`,
      })),
      "a-section-grade",
      "No grades yet."
    );
    renderPickList(
      "#a-section-picks-strands",
      strandValues.map((strand) => ({
        value: strand,
        label: strand,
        title: `Set strand to ${strand}`,
      })),
      "a-section-strand",
      "No strands yet."
    );
    renderPickList(
      "#a-section-picks-sections",
      sectionEntries.map((entry) => ({
        value: entry.name,
        label: entry.name,
        title: `${entry.name}${entry.count ? ` • ${entry.count} student(s)` : ""}`,
        meta: entry.count ? `${entry.count}` : "",
      })),
      "a-section-name",
      "No sections yet."
    );
  }

  function resetSectionForm(root) {
    const nameInput = root.querySelector("#a-section-name");
    const gradeInput = root.querySelector("#a-section-grade");
    const strandInput = root.querySelector("#a-section-strand");
    const adviserInput = root.querySelector("#a-section-adviser");
    const btn = root.querySelector("#a-section-save");
    if (nameInput) nameInput.value = "";
    if (gradeInput) gradeInput.value = "";
    if (strandInput) strandInput.value = "";
    if (adviserInput) adviserInput.value = "";
    if (btn) {
      btn.innerHTML = '<i class="bx bx-plus"></i> Add Section';
    }
    root._sectionEditKey = "";
  }

  function setSectionForm(root, section) {
    if (!section) return;
    const nameInput = root.querySelector("#a-section-name");
    const gradeInput = root.querySelector("#a-section-grade");
    const strandInput = root.querySelector("#a-section-strand");
    const adviserInput = root.querySelector("#a-section-adviser");
    const btn = root.querySelector("#a-section-save");
    if (nameInput) nameInput.value = section.name || "";
    if (gradeInput instanceof HTMLSelectElement) {
      const gradeValue = String(section.gradeLevel || "");
      if (
        gradeValue &&
        !Array.from(gradeInput.options).some((opt) => opt.value === gradeValue)
      ) {
        const opt = document.createElement("option");
        opt.value = gradeValue;
        opt.textContent = gradeValue;
        gradeInput.appendChild(opt);
      }
      gradeInput.value = gradeValue;
    } else if (gradeInput) {
      gradeInput.value = section.gradeLevel || "";
    }
    if (strandInput) strandInput.value = section.strand || "";
    if (adviserInput) adviserInput.value = section.adviser || "";
    if (btn) {
      btn.innerHTML = '<i class="bx bx-save"></i> Update Section';
    }
    root._sectionEditKey = sectionKey(section.name || "");
  }

  function renderAdminSections(root) {
    const cards = root.querySelector("#a-sections-cards");
    const table = root.querySelector("#a-sections-table");
    const tbody = table?.querySelector("tbody");
    if (!cards && !tbody) return;

    const items = buildSectionSummary();
    renderAdminSectionFormAssist(root, items);
    const chip = root.querySelector("#a-sections-count");
    const hero = root.querySelector("#a-sections-count-hero");
    if (hero) hero.textContent = String(items.length);

    const gradeFilter =
      root.querySelector("#a-sections-filter-grade")?.value || "ALL";
    const q = (root.querySelector("#a-sections-search")?.value || "")
      .trim()
      .toLowerCase();

    const filtered = items.filter((s) => {
      const grade = String(s.gradeLevel || "");
      if (gradeFilter !== "ALL" && grade !== gradeFilter) return false;
      if (!q) return true;
      const hay = `${s.name || ""} ${s.adviser || ""} ${s.gradeLevel || ""} ${
        s.strand || ""
      }`
        .toLowerCase();
      return hay.includes(q);
    });

    if (chip) {
      chip.textContent = `${filtered.length} section${
        filtered.length === 1 ? "" : "s"
      }`;
    }

    if (filtered.length === 0) {
      if (cards) {
        cards.innerHTML =
          '<div class="muted">No sections match the current filters.</div>';
      }
      if (tbody) {
        tbody.innerHTML =
          '<tr><td colspan="5" class="muted">No sections match the current filters.</td></tr>';
      }
      return;
    }

    if (cards) {
      cards.innerHTML = filtered
        .map((s) => {
          const countLabel = `${s.count || 0} student${
            s.count === 1 ? "" : "s"
          }`;
          const gradeLabel = s.gradeLevel ? `Grade ${s.gradeLevel}` : "Grade N/A";
          const strandLabel = s.strand || "Unassigned";
          const adviserLabel = s.adviser || "TBD";
          return `
            <article class="section-card">
              <div class="section-card-top">
                <div>
                  <div class="section-card-title">${escapeHtml(
                    String(s.name || "N/A")
                  )}</div>
                  <div class="section-card-sub">${escapeHtml(
                    `${gradeLabel} - ${strandLabel}`
                  )}</div>
                  <div class="section-card-sub">Adviser: ${escapeHtml(
                    adviserLabel
                  )}</div>
                </div>
                <span class="section-pill ${
                  s.strand ? "is-accent" : ""
                }">${escapeHtml(strandLabel)}</span>
              </div>
              <div class="section-card-stats">
                <div class="section-stat">
                  <span class="section-stat-label">Students</span>
                  <span class="section-stat-value">${escapeHtml(
                    String(countLabel)
                  )}</span>
                </div>
                <div class="section-stat">
                  <span class="section-stat-label">Adviser</span>
                  <span class="section-stat-value">${escapeHtml(
                    adviserLabel
                  )}</span>
                </div>
              </div>
              <div class="section-card-actions">
                <button class="btn btn-ghost small" type="button" data-section-view="${escapeHtml(
                  s.name || ""
                )}">View students</button>
                <button class="btn btn-ghost small" type="button" data-section-edit="${escapeHtml(
                  s.name || ""
                )}">Edit</button>
                <button class="btn btn-ghost small" type="button" data-section-delete="${escapeHtml(
                  s.name || ""
                )}" style="border-color:#fecaca;color:#b91c1c;background:#fff5f5;">Delete</button>
              </div>
            </article>
          `;
        })
        .join("");
    }

    if (tbody) {
      tbody.innerHTML = "";
      filtered.forEach((s) => {
        const countLabel = `${s.count || 0} student${
          s.count === 1 ? "" : "s"
        }`;
        tbody.insertAdjacentHTML(
          "beforeend",
          `<tr>
            <td>${escapeHtml(String(s.name || "N/A"))}</td>
            <td>${escapeHtml(String(s.gradeLevel || "N/A"))}</td>
            <td>${escapeHtml(String(s.adviser || "N/A"))}</td>
            <td><span class="badge">${escapeHtml(countLabel)}</span></td>
            <td style="text-align:right;">
              <div class="table-actions">
                <button class="btn btn-ghost small" type="button" data-section-view="${escapeHtml(
                  s.name || ""
                )}">View students</button>
                <button class="btn btn-ghost small" type="button" data-section-edit="${escapeHtml(
                  s.name || ""
                )}">Edit</button>
                <button class="btn btn-ghost small" type="button" data-section-delete="${escapeHtml(
                  s.name || ""
                )}" style="border-color:#fecaca;color:#b91c1c;background:#fff5f5;">Delete</button>
              </div>
            </td>
          </tr>`
        );
      });
    }

    const actionRoot = cards || tbody;
    if (!actionRoot) return;

    actionRoot.querySelectorAll("[data-section-view]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const section = btn.getAttribute("data-section-view") || "";
        if (!section) return;
        const nav = root.querySelector('[data-target="a-students-view"]');
        nav?.click();
        const input = root.querySelector("#a-student-search");
        if (input) {
          input.value = section;
          renderAdminStudents(root);
          input.focus();
        }
      });
    });

    actionRoot.querySelectorAll("[data-section-edit]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const section = btn.getAttribute("data-section-edit") || "";
        if (!section) return;
        const itemsAll = buildSectionSummary();
        const match = itemsAll.find(
          (s) => sectionKey(s.name) === sectionKey(section)
        );
        if (match) {
          setSectionForm(root, match);
          root.querySelector("#a-section-name")?.focus();
        }
      });
    });

    actionRoot.querySelectorAll("[data-section-delete]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const section = btn.getAttribute("data-section-delete") || "";
        if (!section) return;
        const summary = buildSectionSummary();
        const match = summary.find(
          (s) => sectionKey(s.name) === sectionKey(section)
        );
        const studentCount = Number(match?.count || 0);
        const assignmentCount = getClassAssignments().filter(
          (a) => sectionKey(a.section) === sectionKey(section)
        ).length;

        if (studentCount > 0 || assignmentCount > 0) {
          alert(
            `Cannot delete this section. It has ${studentCount} student(s) and ${assignmentCount} class assignment(s).`
          );
          return;
        }

        const ok = window.confirm(
          `Delete section "${section}"? This cannot be undone.`
        );
        if (!ok) return;

        if (!apiAvailable && window.location.protocol !== "file:") {
          await pingApi();
        }
        if (!apiAvailable) {
          alert("Server unavailable. Section deletion requires database access.");
          return;
        }

        const res = await apiPost("section_delete.php", { name: section });
        if (!res?.ok) {
          alert(res?.error || "Unable to delete section.");
          return;
        }

        const sections = getSections().filter(
          (s) => sectionKey(s.name) !== sectionKey(section)
        );
        setSections(sections);
        logAdminActivity("Section deleted", section);
        if (sectionKey(root._sectionEditKey || "") === sectionKey(section)) {
          resetSectionForm(root);
        }
        renderAdminSections(root);
        renderAdminAssignments(root);
        renderAdminActivity(root);
      });
    });
  }

  function saveSectionFromForm(root) {
    const nameInput = root.querySelector("#a-section-name");
    const gradeInput = root.querySelector("#a-section-grade");
    const strandInput = root.querySelector("#a-section-strand");
    const adviserInput = root.querySelector("#a-section-adviser");

    const name = normalizeSectionName(nameInput?.value || "");
    const gradeLevel = normalizeSectionName(gradeInput?.value || "");
    const strand = normalizeSectionName(strandInput?.value || "");
    const adviser = normalizeSectionName(adviserInput?.value || "");

    if (!name) {
      alert("Section name is required.");
      return;
    }

    const sections = getSections();
    const key = sectionKey(name);
    const editKey = sectionKey(root._sectionEditKey || "");
    let idx = -1;

    if (editKey) {
      idx = sections.findIndex((s) => sectionKey(s.name) === editKey);
    } else {
      idx = sections.findIndex((s) => sectionKey(s.name) === key);
    }

    const conflictIdx = sections.findIndex((s) => sectionKey(s.name) === key);
    if (conflictIdx >= 0 && conflictIdx !== idx) {
      alert("Section name already exists.");
      return;
    }

    const now = nowIso();
    if (idx >= 0) {
      sections[idx] = {
        ...sections[idx],
        name,
        gradeLevel,
        strand,
        adviser,
        updatedAt: now,
      };
    } else {
      sections.unshift({
        id: `SEC-${Date.now()}`,
        name,
        gradeLevel,
        strand,
        adviser,
        createdAt: now,
        updatedAt: now,
      });
    }

    setSections(sections);
    logAdminActivity(idx >= 0 ? "Section updated" : "Section added", name);
    resetSectionForm(root);
    renderAdminSections(root);
    renderAdminAssignments(root);
    renderAdminActivity(root);
  }

  function resetAssignmentForm(root) {
    const view = root.querySelector("#a-assignments-view");
    const teacherSel = root.querySelector("#a-assign-teacher");
    const sectionSel = root.querySelector("#a-assign-section");
    const subjectInput = root.querySelector("#a-assign-subject");
    const daysInput = root.querySelector("#a-assign-days");
    const timeInput = root.querySelector("#a-assign-time");
    const roomInput = root.querySelector("#a-assign-room");
    const btn = root.querySelector("#a-assign-save");

    if (teacherSel) teacherSel.value = "";
    if (sectionSel) sectionSel.value = "";
    if (subjectInput) subjectInput.value = "";
    if (daysInput) daysInput.value = "";
    if (timeInput) timeInput.value = "";
    if (roomInput) roomInput.value = "";
    if (btn) btn.innerHTML = '<i class="bx bx-plus"></i> Add Assignment';
    if (view) view.dataset.editId = "";
  }

  function saveAssignmentFromForm(root) {
    const view = root.querySelector("#a-assignments-view");
    const editId = view?.dataset.editId || "";
    const teacherSel = root.querySelector("#a-assign-teacher");
    const sectionSel = root.querySelector("#a-assign-section");
    const subjectInput = root.querySelector("#a-assign-subject");
    const daysInput = root.querySelector("#a-assign-days");
    const timeInput = root.querySelector("#a-assign-time");
    const roomInput = root.querySelector("#a-assign-room");

    const teacherUsername = String(teacherSel?.value || "").trim();
    const section = String(sectionSel?.value || "").trim();
    const subject = String(subjectInput?.value || "").trim();
    const days = String(daysInput?.value || "").trim();
    const time = String(timeInput?.value || "").trim();
    const room = String(roomInput?.value || "").trim();

    if (!teacherUsername || !section || !subject || !days || !time) {
      alert("Teacher, section, subject, days, and time are required.");
      return;
    }

    const accounts = getAccounts();
    const teacher = accounts.find(
      (a) =>
        String(a.role || "").toLowerCase() === "teacher" &&
        String(a.username || "") === teacherUsername
    );

    const now = nowIso();
    const assignment = {
      id: editId || makeAssignmentId(),
      teacherUsername,
      teacherId: teacher?.teacherId || "",
      teacherName: teacher?.displayName || teacher?.username || teacherUsername,
      subject,
      section,
      days,
      time,
      room,
      createdAt: now,
      updatedAt: now,
    };

    const items = getClassAssignments();
    const idx = items.findIndex((a) => a.id === assignment.id);
    if (idx >= 0) {
      assignment.createdAt = items[idx]?.createdAt || assignment.createdAt;
      items[idx] = assignment;
    } else {
      items.unshift(assignment);
    }

    setClassAssignments(items);
    logAdminActivity(
      idx >= 0 ? "Class assignment updated" : "Class assignment added",
      `${assignment.subject} • ${assignment.section}`
    );
    resetAssignmentForm(root);
    renderAdminAssignments(root);
    renderAdminActivity(root);
  }

  function renderAdminAssignments(root) {
    const table = root.querySelector("#a-assign-table");
    const tbody = table?.querySelector("tbody");
    const chip = root.querySelector("#a-assign-count");
    const teacherSel = root.querySelector("#a-assign-teacher");
    const sectionSel = root.querySelector("#a-assign-section");

    const items = getClassAssignments();
    const teachers = getAccounts()
      .filter((a) => String(a.role || "").toLowerCase() === "teacher")
      .sort((a, b) =>
        String(a.displayName || a.username || "").localeCompare(
          String(b.displayName || b.username || "")
        )
      );
    const sections = getSections().slice().sort((a, b) =>
      String(a.name || "").localeCompare(String(b.name || ""))
    );

    if (teacherSel) {
      const current = teacherSel.value || "";
      if (teachers.length === 0) {
        teacherSel.innerHTML =
          '<option value="" selected>No teachers found</option>';
      } else {
        teacherSel.innerHTML = [
          `<option value="" ${current ? "" : "selected"}>Select teacher</option>`,
          ...teachers.map((t) => {
            const value = String(t.username || "");
            const label = `${t.displayName || t.username || "Teacher"}${
              t.teacherId ? ` (${t.teacherId})` : ""
            }`;
            return `<option value="${escapeHtml(value)}" ${
              value === current ? "selected" : ""
            }>${escapeHtml(label)}</option>`;
          }),
        ].join("");
      }
    }

    if (sectionSel) {
      const current = sectionSel.value || "";
      if (sections.length === 0) {
        sectionSel.innerHTML =
          '<option value="" selected>No sections found</option>';
      } else {
        sectionSel.innerHTML = [
          `<option value="" ${current ? "" : "selected"}>Select section</option>`,
          ...sections.map((s) => {
            const value = String(s.name || "");
            const label = `${s.name || "Section"}${
              s.gradeLevel ? ` (G${s.gradeLevel})` : ""
            }`;
            return `<option value="${escapeHtml(value)}" ${
              value === current ? "selected" : ""
            }>${escapeHtml(label)}</option>`;
          }),
        ].join("");
      }
    }

    if (chip) {
      chip.textContent = `${items.length} assignment${
        items.length === 1 ? "" : "s"
      }`;
    }

    if (!tbody) return;
    tbody.innerHTML = "";

    if (items.length === 0) {
      tbody.innerHTML =
        '<tr><td colspan="6" class="muted">No class assignments yet.</td></tr>';
      return;
    }

    const teacherMap = new Map(
      teachers.map((t) => [String(t.username || ""), t])
    );

    items
      .slice()
      .sort((a, b) => {
        const ta = String(a.teacherName || a.teacherUsername || "");
        const tb = String(b.teacherName || b.teacherUsername || "");
        if (ta !== tb) return ta.localeCompare(tb);
        const sa = String(a.subject || "");
        const sb = String(b.subject || "");
        return sa.localeCompare(sb);
      })
      .forEach((a) => {
        const teacher =
          a.teacherName ||
          teacherMap.get(String(a.teacherUsername || ""))?.displayName ||
          a.teacherUsername ||
          "Teacher";
        const schedule = `${a.days || ""} ${a.time || ""}`.trim();
        tbody.insertAdjacentHTML(
          "beforeend",
          `<tr>
            <td>${escapeHtml(teacher)}</td>
            <td>${escapeHtml(String(a.subject || ""))}</td>
            <td>${escapeHtml(String(a.section || ""))}</td>
            <td>${escapeHtml(schedule || "TBA")}</td>
            <td>${escapeHtml(String(a.room || "—"))}</td>
            <td style="text-align:right;">
              <div class="table-actions">
                <button class="btn btn-ghost small" type="button" data-assign-edit="${escapeHtml(
                  a.id || ""
                )}">Edit</button>
                <button class="btn btn-ghost small" type="button" data-assign-delete="${escapeHtml(
                  a.id || ""
                )}" style="border-color:#fecaca;color:#b91c1c;background:#fff5f5;">Delete</button>
              </div>
            </td>
          </tr>`
        );
      });

    tbody.querySelectorAll("[data-assign-edit]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-assign-edit") || "";
        const match = items.find((x) => x.id === id);
        if (!match) return;
        const view = root.querySelector("#a-assignments-view");
        if (view) view.dataset.editId = id;
        const teacherSelEl = root.querySelector("#a-assign-teacher");
        const sectionSelEl = root.querySelector("#a-assign-section");
        const subjectInput = root.querySelector("#a-assign-subject");
        const daysInput = root.querySelector("#a-assign-days");
        const timeInput = root.querySelector("#a-assign-time");
        const roomInput = root.querySelector("#a-assign-room");
        const saveBtn = root.querySelector("#a-assign-save");

        if (teacherSelEl) teacherSelEl.value = match.teacherUsername || "";
        if (sectionSelEl) sectionSelEl.value = match.section || "";
        if (subjectInput) subjectInput.value = match.subject || "";
        if (daysInput) daysInput.value = match.days || "";
        if (timeInput) timeInput.value = match.time || "";
        if (roomInput) roomInput.value = match.room || "";
        if (saveBtn) saveBtn.innerHTML = '<i class="bx bx-save"></i> Update Assignment';
      });
    });

    tbody.querySelectorAll("[data-assign-delete]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.getAttribute("data-assign-delete") || "";
        if (!id) return;
        const match = items.find((x) => x.id === id);
        const label = match ? `${match.subject} • ${match.section}` : "this assignment";
        const ok = window.confirm(`Delete ${label}?`);
        if (!ok) return;
        const next = items.filter((x) => x.id !== id);
        setClassAssignments(next);
        logAdminActivity("Class assignment deleted", label);
        renderAdminAssignments(root);
        renderAdminActivity(root);

        if (!apiAvailable && window.location.protocol !== "file:") {
          await pingApi();
        }
        if (apiAvailable) {
          const res = await apiPost("class_delete.php", { id });
          if (!res?.ok) {
            alert(res?.error || "Unable to delete assignment from server.");
          }
        }
      });
    });
  }

  function renderAdminStudents(root) {
    const accounts = getAccounts().filter(
      (a) => String(a.role || "student").toLowerCase() === "student"
    );
    const total = accounts.length;
    const active = accounts.filter(
      (a) => String(a.status || "ACTIVE").toUpperCase() === "ACTIVE"
    ).length;
    const hold = accounts.filter(
      (a) => String(a.status || "ACTIVE").toUpperCase() === "HOLD"
    ).length;
    const grad = accounts.filter(
      (a) => String(a.gradeLevel || "") === "12"
    ).length;

    const k1 = root.querySelector("#a-students-total");
    const k2 = root.querySelector("#a-students-active");
    const k3 = root.querySelector("#a-students-hold");
    const k4 = root.querySelector("#a-students-grad");
    if (k1) k1.textContent = String(total);
    if (k2) k2.textContent = String(active);
    if (k3) k3.textContent = String(hold);
    if (k4) k4.textContent = String(grad);

    const gradeFilter =
      root.querySelector("#a-student-filter-grade")?.value || "ALL";
    const statusFilter =
      root.querySelector("#a-student-filter-status")?.value || "ALL";
    const q = (root.querySelector("#a-student-search")?.value || "")
      .trim()
      .toLowerCase();

    const filtered = accounts.filter((a) => {
      const status = String(a.status || "ACTIVE").toUpperCase();
      const grade = String(a.gradeLevel || "");
      if (gradeFilter !== "ALL" && grade !== gradeFilter) return false;
      if (statusFilter !== "ALL" && status !== statusFilter) return false;
      if (!q) return true;
      const hay = `${a.displayName || ""} ${a.username || ""} ${a.lrn || ""} ${
        a.section || ""
      } ${a.adviser || ""}`.toLowerCase();
      return hay.includes(q);
    });

    filtered.sort((a, b) =>
      String(a.displayName || a.username || "").localeCompare(
        String(b.displayName || b.username || "")
      )
    );

    const tbody = root.querySelector("#a-students-table tbody");
    if (!tbody) return;
    tbody.innerHTML = "";

    if (filtered.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" class="muted">No student records yet.</td></tr>`;
      return;
    }

    filtered.forEach((a) => {
      const status = String(a.status || "ACTIVE").toUpperCase();
      const badgeClass = accountStatusBadge(status);
      const key = accountKey(a);
      const toggleLabel = status === "ACTIVE" ? "Suspend" : "Activate";

      tbody.insertAdjacentHTML(
        "beforeend",
        `<tr>
          <td>${escapeHtml(String(a.lrn || "N/A"))}</td>
          <td>${escapeHtml(String(a.displayName || a.username || "N/A"))}</td>
          <td>${escapeHtml(String(a.gradeLevel || "N/A"))}</td>
          <td>${escapeHtml(String(a.section || "N/A"))}</td>
          <td>${escapeHtml(String(a.adviser || "N/A"))}</td>
          <td><span class="badge ${badgeClass}">${escapeHtml(
            statusLabel(status)
          )}</span></td>
          <td style="text-align:right;">
            <div class="table-actions">
              <button class="btn btn-ghost small" type="button" data-student-view="${escapeHtml(
                key
              )}">View</button>
              <button class="btn btn-ghost small" type="button" data-student-toggle="${escapeHtml(
                key
              )}">${toggleLabel}</button>
            </div>
          </td>
        </tr>`
      );
    });

    tbody.querySelectorAll("[data-student-view]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.getAttribute("data-student-view");
        const accountsAll = getAccounts();
        const idx = findAccountIndex(accountsAll, key);
        if (idx < 0) return;
        openStudentEditor(root, accountsAll[idx]);
      });
    });

    tbody.querySelectorAll("[data-student-toggle]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.getAttribute("data-student-toggle");
        const accountsAll = getAccounts();
        const idx = findAccountIndex(accountsAll, key);
        if (idx < 0) return;
        const acct = accountsAll[idx];
        const status = String(acct.status || "ACTIVE").toUpperCase();
        const nextStatus = status === "ACTIVE" ? "SUSPENDED" : "ACTIVE";
        acct.status = nextStatus;
        accountsAll[idx] = acct;
        setAccounts(accountsAll);
        logAdminActivity(
          "Student status",
          `${acct.displayName || acct.username} -> ${statusLabel(nextStatus)}`
        );
        renderAdminStudents(root);
        renderAdminAccounts(root);
        renderAdminActivity(root);
      });
    });

    renderAdminSections(root);
  }

  function openStudentEditor(root, account) {
    openAccountEditor(root, account, {
      role: "student",
      lockRole: true,
      title: account ? "Student Profile" : "Add Student",
      kicker: "Student",
    });
  }

  function renderAdminAccounts(root) {
    const accounts = getAccounts();
    const total = accounts.length;
    const active = accounts.filter(
      (a) => String(a.status || "ACTIVE").toUpperCase() === "ACTIVE"
    ).length;
    const suspended = accounts.filter(
      (a) => String(a.status || "ACTIVE").toUpperCase() === "SUSPENDED"
    ).length;
    const teachers = accounts.filter(
      (a) => String(a.role || "").toLowerCase() === "teacher"
    ).length;

    const k1 = root.querySelector("#a-accounts-total");
    const k2 = root.querySelector("#a-accounts-active");
    const k3 = root.querySelector("#a-accounts-suspended");
    const k4 = root.querySelector("#a-accounts-teachers");
    if (k1) k1.textContent = String(total);
    if (k2) k2.textContent = String(active);
    if (k3) k3.textContent = String(suspended);
    if (k4) k4.textContent = String(teachers);

    const roleFilter =
      root.querySelector("#a-account-filter-role")?.value || "ALL";
    const statusFilter =
      root.querySelector("#a-account-filter-status")?.value || "ALL";
    const q = (root.querySelector("#a-account-search")?.value || "")
      .trim()
      .toLowerCase();

    const filtered = accounts.filter((a) => {
      const role = String(a.role || "student").toLowerCase();
      const status = String(a.status || "ACTIVE").toUpperCase();
      if (roleFilter !== "ALL" && role !== roleFilter) return false;
      if (statusFilter !== "ALL" && status !== statusFilter) return false;
      if (!q) return true;
      const hay = `${a.displayName || ""} ${a.username || ""} ${
        a.lrn || ""
      } ${a.teacherId || ""} ${a.adminId || ""}`.toLowerCase();
      return hay.includes(q);
    });

    filtered.sort((a, b) =>
      String(a.displayName || a.username || "").localeCompare(
        String(b.displayName || b.username || "")
      )
    );

    const tbody = root.querySelector("#a-accounts-table tbody");
    if (!tbody) return;
    tbody.innerHTML = "";

    if (filtered.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" class="muted">No accounts found.</td></tr>`;
      renderAdminAssignments(root);
      return;
    }

    filtered.forEach((a) => {
      const status = String(a.status || "ACTIVE").toUpperCase();
      const badgeClass = accountStatusBadge(status);
      const key = accountKey(a);
      const lastLogin = a.lastLoginAt ? formatDateTime(a.lastLoginAt) : "N/A";
      const toggleLabel = status === "ACTIVE" ? "Suspend" : "Activate";

      tbody.insertAdjacentHTML(
        "beforeend",
        `<tr>
          <td>${escapeHtml(String(a.username || "N/A"))}</td>
          <td>${escapeHtml(String(a.displayName || "N/A"))}</td>
          <td>${escapeHtml(statusLabel(a.role || "student"))}</td>
          <td>${escapeHtml(accountIdLabel(a))}</td>
          <td><span class="badge ${badgeClass}">${escapeHtml(
            statusLabel(status)
          )}</span></td>
          <td>${escapeHtml(lastLogin)}</td>
          <td style="text-align:right;">
            <div class="table-actions">
              <button class="btn btn-ghost small" type="button" data-account-view="${escapeHtml(
                key
              )}">View</button>
              <button class="btn btn-ghost small" type="button" data-account-reset="${escapeHtml(
                key
              )}">Reset</button>
              <button class="btn btn-ghost small" type="button" data-account-toggle="${escapeHtml(
                key
              )}">${toggleLabel}</button>
              <button class="btn btn-ghost small" type="button" data-account-delete="${escapeHtml(
                key
              )}" style="border-color:#fecaca;color:#b91c1c;background:#fff5f5;">Delete</button>
            </div>
          </td>
        </tr>`
      );
    });

    tbody.querySelectorAll("[data-account-view]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.getAttribute("data-account-view");
        const accountsAll = getAccounts();
        const idx = findAccountIndex(accountsAll, key);
        if (idx < 0) return;
        openAccountEditor(root, accountsAll[idx]);
      });
    });

    tbody.querySelectorAll("[data-account-reset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.getAttribute("data-account-reset");
        const accountsAll = getAccounts();
        const idx = findAccountIndex(accountsAll, key);
        if (idx < 0) return;
        const acct = accountsAll[idx];
        acct.password = "changeme123";
        accountsAll[idx] = acct;
        setAccounts(accountsAll);
        logAdminActivity(
          "Password reset",
          `${acct.username || acct.displayName} password reset`
        );
        renderAdminAccounts(root);
        renderAdminActivity(root);
        alert("Password reset to changeme123.");
      });
    });

    tbody.querySelectorAll("[data-account-toggle]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.getAttribute("data-account-toggle");
        const accountsAll = getAccounts();
        const idx = findAccountIndex(accountsAll, key);
        if (idx < 0) return;
        const acct = accountsAll[idx];
        const status = String(acct.status || "ACTIVE").toUpperCase();
        const nextStatus = status === "ACTIVE" ? "SUSPENDED" : "ACTIVE";
        acct.status = nextStatus;
        accountsAll[idx] = acct;
        setAccounts(accountsAll);
        logAdminActivity(
          "Account status",
          `${acct.username || acct.displayName} -> ${statusLabel(nextStatus)}`
        );
        renderAdminAccounts(root);
        renderAdminStudents(root);
        renderAdminActivity(root);
      });
    });

    tbody.querySelectorAll("[data-account-delete]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const key = btn.getAttribute("data-account-delete");
        const accountsAll = getAccounts();
        const idx = findAccountIndex(accountsAll, key);
        if (idx < 0) return;
        const acct = accountsAll[idx];

        const current = getCurrentUser();
        if (
          current &&
          (String(acct.username || "") === String(current.username || "") ||
            (acct.adminId && String(acct.adminId) === String(current.adminId || "")))
        ) {
          alert("You cannot delete the currently signed-in account.");
          return;
        }

        const ok = window.confirm(
          `Delete account ${acct.username || acct.displayName || "this user"}? This cannot be undone.`
        );
        if (!ok) return;

        if (!apiAvailable && window.location.protocol !== "file:") {
          await pingApi();
        }
        if (!apiAvailable) {
          alert("Server unavailable. Account deletion requires database access.");
          return;
        }

        const res = await apiPost("account_delete.php", {
          id: acct.id,
          username: acct.username,
        });

        if (!res?.ok) {
          alert(res?.error || "Failed to delete account.");
          return;
        }

        accountsAll.splice(idx, 1);
        setAccounts(accountsAll);
        logAdminActivity(
          "Account deleted",
          `${acct.username || acct.displayName || "Account"} removed`
        );
        renderAdminAccounts(root);
        renderAdminStudents(root);
        renderAdminActivity(root);
        alert("Account deleted.");
      });
    });

    renderAdminAssignments(root);
  }

  function openAccountEditor(root, account, options = {}) {
    const isEdit = Boolean(account);
    const roleValue = String(options.role || account?.role || "student").toLowerCase();
    const statusValue = String(account?.status || "ACTIVE").toUpperCase();
    const lockRole = options.lockRole === true;
    const title = options.title || (isEdit ? "Account Details" : "Create Account");
    const kicker = options.kicker || "Account";

    const html = `
      <section class="panel-pro" style="margin-bottom:12px;">
        <div class="panel-pro-head"><h2>Account Details</h2></div>
        <div class="panel-pro-body form-grid">
          <div class="form-pro">
            <label>Role</label>
            <select id="a-acc-role" ${lockRole ? "disabled" : ""}>
              <option value="student" ${roleValue === "student" ? "selected" : ""}>Student</option>
              <option value="teacher" ${roleValue === "teacher" ? "selected" : ""}>Teacher</option>
              <option value="admin" ${roleValue === "admin" ? "selected" : ""}>Admin</option>
            </select>
          </div>
          <div class="form-pro">
            <label>Status</label>
            <select id="a-acc-status">
              <option value="ACTIVE" ${statusValue === "ACTIVE" ? "selected" : ""}>Active</option>
              <option value="HOLD" ${statusValue === "HOLD" ? "selected" : ""}>On Hold</option>
              <option value="SUSPENDED" ${statusValue === "SUSPENDED" ? "selected" : ""}>Suspended</option>
            </select>
          </div>
          <div class="form-pro">
            <label>Display name</label>
            <input id="a-acc-name" value="${escapeHtml(
              String(account?.displayName || "")
            )}" />
          </div>
          <div class="form-pro">
            <label>Username</label>
            <input id="a-acc-username" value="${escapeHtml(
              String(account?.username || "")
            )}" />
          </div>
          <div class="form-pro">
            <label>Password ${isEdit ? "(leave blank to keep)" : ""}</label>
            <input id="a-acc-password" type="password" value="${escapeHtml(
              isEdit ? "" : "changeme123"
            )}" />
          </div>
          <div class="form-pro">
            <label>Contact</label>
            <input id="a-acc-contact" value="${escapeHtml(
              String(account?.contact || "")
            )}" />
          </div>
          <div class="form-pro">
            <label>Email</label>
            <input id="a-acc-email" type="email" value="${escapeHtml(
              String(account?.email || "")
            )}" />
          </div>
        </div>
      </section>

      <section class="panel-pro" style="margin-bottom:12px;">
        <div class="panel-pro-head"><h2>Profile</h2></div>
        <div class="panel-pro-body">
          <div class="form-grid role-fields" data-role-fields="student">
            <div class="form-pro">
              <label>LRN</label>
              <input id="a-acc-lrn" value="${escapeHtml(
                String(account?.lrn || "")
              )}" />
            </div>
            <div class="form-pro">
              <label>Grade level</label>
              <input id="a-acc-grade" value="${escapeHtml(
                String(account?.gradeLevel || "")
              )}" />
            </div>
            <div class="form-pro">
              <label>Section</label>
              <input id="a-acc-section" value="${escapeHtml(
                String(account?.section || "")
              )}" />
            </div>
            <div class="form-pro">
              <label>Adviser</label>
              <input id="a-acc-adviser" value="${escapeHtml(
                String(account?.adviser || "")
              )}" />
            </div>
            <div class="form-pro">
              <label>Strand</label>
              <input id="a-acc-strand" value="${escapeHtml(
                String(account?.strand || "")
              )}" />
            </div>
            <div class="form-pro">
              <label>Semester</label>
              <input id="a-acc-semester" value="${escapeHtml(
                String(account?.semesterLabel || "")
              )}" />
            </div>
            <div class="form-pro span-2">
              <label>School year</label>
              <input id="a-acc-schoolyear" value="${escapeHtml(
                String(account?.schoolYear || "")
              )}" />
            </div>
          </div>

          <div class="form-grid role-fields" data-role-fields="teacher">
            <div class="form-pro">
              <label>Teacher ID</label>
              <input id="a-acc-teacher-id" value="${escapeHtml(
                String(account?.teacherId || "")
              )}" />
            </div>
            <div class="form-pro">
              <label>Department</label>
              <input id="a-acc-dept" value="${escapeHtml(
                String(account?.department || "")
              )}" />
            </div>
          </div>

          <div class="form-grid role-fields" data-role-fields="admin">
            <div class="form-pro">
              <label>Admin ID</label>
              <input id="a-acc-admin-id" value="${escapeHtml(
                String(account?.adminId || "")
              )}" />
            </div>
          </div>
        </div>
      </section>

      <div class="actions">
        <button class="btn btn-ghost" type="button" id="a-acc-cancel">Cancel</button>
        <button class="btn btn-primary" type="button" id="a-acc-save">
          <i class="bx bx-save"></i> Save
        </button>
      </div>
    `;

    openAdminModal(root, title, html, kicker);

    const modalBody = root.querySelector("#a-modal-body");
    if (!modalBody) return;
    const roleSel = modalBody?.querySelector("#a-acc-role");
    const statusSel = modalBody?.querySelector("#a-acc-status");
    const saveBtn = modalBody?.querySelector("#a-acc-save");
    const cancelBtn = modalBody?.querySelector("#a-acc-cancel");

    const toggleRoleFields = (role) => {
      modalBody?.querySelectorAll("[data-role-fields]").forEach((section) => {
        const targetRole = section.getAttribute("data-role-fields");
        section.classList.toggle("is-visible", targetRole === role);
      });
    };

    toggleRoleFields(roleValue);
    roleSel?.addEventListener("change", () => toggleRoleFields(roleSel.value));

    cancelBtn?.addEventListener("click", () => closeAdminModal(root));

    saveBtn?.addEventListener("click", () => {
      const role = roleSel?.value || roleValue;
      const status = statusSel?.value || "ACTIVE";
      const displayName =
        (modalBody.querySelector("#a-acc-name")?.value || "").trim();
      const username =
        (modalBody.querySelector("#a-acc-username")?.value || "").trim();
      const password =
        (modalBody.querySelector("#a-acc-password")?.value || "").trim();
      const contact =
        (modalBody.querySelector("#a-acc-contact")?.value || "").trim();
      const email =
        (modalBody.querySelector("#a-acc-email")?.value || "").trim();
      const lrn =
        (modalBody.querySelector("#a-acc-lrn")?.value || "").trim();
      const gradeLevel =
        (modalBody.querySelector("#a-acc-grade")?.value || "").trim();
      const section =
        (modalBody.querySelector("#a-acc-section")?.value || "").trim();
      const adviser =
        (modalBody.querySelector("#a-acc-adviser")?.value || "").trim();
      const strand =
        (modalBody.querySelector("#a-acc-strand")?.value || "").trim();
      const semesterLabel =
        (modalBody.querySelector("#a-acc-semester")?.value || "").trim();
      const schoolYear =
        (modalBody.querySelector("#a-acc-schoolyear")?.value || "").trim();
      const teacherId =
        (modalBody.querySelector("#a-acc-teacher-id")?.value || "").trim();
      const department =
        (modalBody.querySelector("#a-acc-dept")?.value || "").trim();
      const adminId =
        (modalBody.querySelector("#a-acc-admin-id")?.value || "").trim();

      if (!displayName || !username) {
        alert("Display name and username are required.");
        return;
      }
      if (role === "student" && !lrn) {
        alert("LRN is required for student accounts.");
        return;
      }
      if (role === "teacher" && !teacherId) {
        alert("Teacher ID is required for teacher accounts.");
        return;
      }
      if (role === "admin" && !adminId) {
        alert("Admin ID is required for admin accounts.");
        return;
      }

      const accountsAll = getAccounts();
      const conflict = accountsAll.find(
        (a) =>
          String(a.username || "") === username &&
          String(a.id || "") !== String(account?.id || "")
      );
      if (conflict) {
        alert("Username already exists.");
        return;
      }

      const next = {
        id: account?.id || makeAccountId(role),
        role,
        username,
        password: password || account?.password || "changeme123",
        displayName,
        status,
        contact,
        email,
        lrn,
        gradeLevel,
        section,
        adviser,
        strand,
        semesterLabel,
        schoolYear,
        teacherId,
        department,
        adminId,
        createdAt: account?.createdAt || nowIso(),
        lastLoginAt: account?.lastLoginAt || "",
      };

      upsertAccount(next);
      logAdminActivity(
        isEdit ? "Account updated" : "Account created",
        `${next.username} (${next.role})`
      );

      closeAdminModal(root);
      renderAdminAccounts(root);
      renderAdminStudents(root);
      renderAdminActivity(root);
    });
  }

  function syncApprovedEnrollments(root) {
    const allEnrollments = getAllEnrollments();
    const enrollments = allEnrollments.filter(
      (e) => e.status === STATUS.APPROVED
    );
    if (enrollments.length === 0) {
      alert("No approved enrollments to sync.");
      return;
    }

    const accounts = getAccounts();
    let created = 0;

    enrollments.forEach((e) => {
      const lrn = String(e.owner?.lrn || e.data?.lrn || "").trim();
      if (!lrn) return;
      if (accounts.some((a) => String(a.lrn || "") === lrn)) return;

      const username = lrn || makeUsername(e.data?.firstName, e.data?.lastName);
      const fullName =
        `${e.data?.firstName || ""} ${e.data?.lastName || ""}`.trim() ||
        username;

      const account = {
        id: makeAccountId("student"),
        role: "student",
        username,
        password: "changeme123",
        displayName: fullName,
        status: "ACTIVE",
        lrn,
        gradeLevel: String(e.data?.gradeLevel || ""),
        section: String(e.data?.section || ""),
        adviser: String(e.data?.adviser || ""),
        strand: String(e.data?.strand || ""),
        semesterLabel: String(
          normalizeAcademicTermForGradeLevel(e.data?.semester || "", e.data?.gradeLevel) ||
            getDefaultAcademicTermForGradeLevel(e.data?.gradeLevel)
        ),
        schoolYear: String(e.data?.schoolYear || ""),
        contact: String(e.data?.contact || ""),
        email: String(e.data?.email || ""),
        createdAt: nowIso(),
        lastLoginAt: "",
      };

      accounts.unshift(account);
      created += 1;

      const idx2 = allEnrollments.findIndex((x) => x.id === e.id);
      if (idx2 >= 0) {
        allEnrollments[idx2].linkedAccountId = account.id;
        if (apiAvailable) {
          void apiPost("enroll_update.php", {
            ref: e.id,
            linkedAccountId: account.id,
          });
        }
      }
    });

    if (created > 0) {
      setAccounts(accounts);
      setAllEnrollments(allEnrollments);
    }

    logAdminActivity(
      "Enrollment sync",
      created ? `Created ${created} student account(s)` : "No new accounts created"
    );

    renderAdminStudents(root);
    renderAdminAccounts(root);
    renderAdminActivity(root);

    alert(created ? `Created ${created} student account(s).` : "No new accounts created.");
  }

  function exportAccounts(root) {
    const accounts = getAccounts();
    if (accounts.length === 0) {
      alert("No accounts to export.");
      return;
    }

    const headers = [
      "username",
      "displayName",
      "role",
      "id",
      "status",
      "gradeLevel",
      "section",
      "department",
      "email",
      "contact",
      "lastLoginAt",
    ];

    const escapeCsv = (val) => {
      const raw = String(val ?? "");
      if (raw.includes(",") || raw.includes("\"") || raw.includes("\n")) {
        return `"${raw.replace(/\"/g, "\"\"")}"`;
      }
      return raw;
    };

    const rows = accounts.map((a) =>
      [
        a.username || "",
        a.displayName || "",
        a.role || "",
        accountIdLabel(a),
        a.status || "",
        a.gradeLevel || "",
        a.section || "",
        a.department || "",
        a.email || "",
        a.contact || "",
        a.lastLoginAt ? formatDateTime(a.lastLoginAt) : "",
      ]
        .map(escapeCsv)
        .join(",")
    );

    const csv = [headers.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const stamp = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `accounts-${stamp}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);

    logAdminActivity("Export", "Accounts export completed");
    renderAdminActivity(root);
  }

  // -----------------------
  // ENROLLMENT WIZARD + DOCUMENT UPLOADS (student + public)
  // -----------------------
  function initEnrollmentWizard() {
    const forms = [
      document.querySelector("#student-enroll-form"),
      document.querySelector("#public-enroll-form"),
    ].filter(Boolean);

    if (forms.length === 0) return;

    forms.forEach((form) => {
      let currentStep = 1;

      const steps = Array.from(form.querySelectorAll(".wizard-step"));
      form.noValidate = true;

      // scope chips to nearest panel only
      const panel = form.closest(".panel-pro") || document;
      const stepChips = Array.from(panel.querySelectorAll("[data-step-chip]"));

      const btnNext = form.querySelector("[data-wizard-next]");
      const btnBack = form.querySelector("[data-wizard-back]");
      const btnSave = form.querySelector("[data-wizard-save]");
      const btnSubmit = form.querySelector("[data-wizard-submit]");
      const gradeLevelField = form.querySelector("[name='gradeLevel']");
      const termField = form.querySelector("[name='semester']");
      const termLabelEl = termField?.closest(".form-pro")?.querySelector("label");

      // docs mount
      const docsRoot = form.querySelector("[data-docs-root]");
      const ownerScope = docsRoot?.getAttribute("data-owner-scope") || "public";
      const draftId = `${form.id}-${Date.now()}`;

      if (docsRoot) {
        renderDocsChecklist(docsRoot, { ownerScope, draftId, formId: form.id });
      }

      function setChipActive(step) {
        stepChips.forEach((chip) => {
          chip.classList.toggle("is-on", Number(chip.dataset.stepChip) === step);
        });
      }

      function showStep(step) {
        currentStep = step;

        steps.forEach((s) => {
          s.classList.toggle("is-visible", Number(s.dataset.step) === step);
        });

        setChipActive(step);

        if (btnBack) btnBack.disabled = step === 1;

        if (btnNext) btnNext.style.display = step === 3 ? "none" : "inline-flex";
        if (btnSubmit) btnSubmit.hidden = step !== 3;
      }

      function validateStep(step) {
        const stepEl = steps.find((s) => Number(s.dataset.step) === step);
        if (!stepEl) return true;

        const required = Array.from(stepEl.querySelectorAll("[required]"));
        let ok = true;

        required.forEach((el) => {
          const val = (el.value || "").trim();
          if (!val) {
            ok = false;
            el.style.borderColor = "rgba(239,68,68,.7)";
            el.style.boxShadow = "0 0 0 4px rgba(239,68,68,.12)";
          } else {
            el.style.borderColor = "";
            el.style.boxShadow = "";
          }
        });

        return ok;
      }

      function getFormData() {
        const fd = new FormData(form);
        const obj = {};
        fd.forEach((v, k) => (obj[k] = String(v)));
        return obj;
      }

      function validateRequiredDocs(enrollmentDocMeta) {
        const missing = DOCS.filter(
          (d) => d.required && !enrollmentDocMeta?.[d.key]
        );
        return { ok: missing.length === 0, missing };
      }

      function syncEnrollmentTermFieldOptions() {
        if (!termField) return;
        const gradeLevel = gradeLevelField?.value || "";
        const options = getAcademicTermOptionsForGradeLevel(gradeLevel);
        const label = getAcademicTermFieldLabelForGradeLevel(gradeLevel);
        const current = normalizeAcademicTermForGradeLevel(termField.value, gradeLevel);

        if (termLabelEl) {
          termLabelEl.textContent = `${label} *`;
        }

        termField.innerHTML = [
          `<option value="">Select...</option>`,
          ...options.map(
            (opt) => `<option value="${escapeHtml(opt)}">${escapeHtml(opt)}</option>`
          ),
        ].join("");

        if (current && options.includes(current)) {
          termField.value = current;
          return;
        }

        // Keep it blank if the previous value is not valid for the selected grade level.
        termField.value = "";
      }

      gradeLevelField?.addEventListener("change", syncEnrollmentTermFieldOptions);
      gradeLevelField?.addEventListener("input", syncEnrollmentTermFieldOptions);
      syncEnrollmentTermFieldOptions();

      showStep(1);

      btnBack?.addEventListener("click", () => {
        if (currentStep > 1) showStep(currentStep - 1);
      });

      btnNext?.addEventListener("click", () => {
        if (!validateStep(currentStep)) {
          alert("Please fill all required fields (*) before continuing.");
          return;
        }
        showStep(Math.min(3, currentStep + 1));
      });

      btnSave?.addEventListener("click", () => {
        const drafts = safeParse(localStorage.getItem(LS.drafts), {});
        drafts[form.id] = { updatedAt: nowIso(), data: getFormData() };
        localStorage.setItem(LS.drafts, JSON.stringify(drafts));
        alert("Draft saved ✔️");
      });

      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        try {
          if (!validateStep(currentStep)) {
            alert("Please fill all required fields (*) before submitting.");
            return;
          }

          const docMeta = safeParse(
            docsRoot?.getAttribute("data-doc-meta") || "{}",
            {}
          );
          const docCheck = validateRequiredDocs(docMeta);
          let submitStatus = STATUS.PENDING;
          let missingDocsMessage = "";
          if (!docCheck.ok) {
            const list = docCheck.missing.map((d) => `- ${d.label}`).join("\n");
            const proceed = window.confirm(
              "Some required documents are missing:\n" +
                list +
                "\n\nSubmit anyway? This will be marked as Missing Docs."
            );
            if (!proceed) return;
            submitStatus = STATUS.MISSING_DOCS;
            missingDocsMessage = `Missing required documents: ${docCheck.missing
              .map((d) => d.label)
              .join(", ")}`;
          }

          const data = getFormData();
          const email = String(data.email || "").trim();
          if (!email) {
            alert("Gmail is required for enrollment.");
            return;
          }
          if (!isValidGmail(email)) {
            alert("Please enter a valid Gmail address.");
            return;
          }
          data.email = email;
          const currentUser = getCurrentUser();

          const owner =
            form.id === "public-enroll-form"
              ? { scope: "public", lrn: data.lrn || "", username: "" }
              : {
                  scope: "student",
                  lrn: currentUser?.lrn || data.lrn || "",
                  username: currentUser?.username || "",
                };

          const enrollment = {
            id: `ENR-${Date.now()}`,
            status: submitStatus,
            submittedAt: nowIso(),
            owner,
            data,
            documents: docMeta,
            missingDocsMessage,
            history: [
              {
                at: nowIso(),
                status: submitStatus,
                note:
                  submitStatus === STATUS.MISSING_DOCS
                    ? "Submitted (missing documents)"
                    : "Submitted",
                by: {
                  role: owner.scope === "student" ? "student" : "public",
                  name: owner.username || fullNameFromData(data) || "Applicant",
                },
              },
            ],
          };

          if (!apiAvailable && window.location.protocol !== "file:") {
            await pingApi();
          }
          let offlineMode = !apiAvailable;
          let apiError = "";
          if (apiAvailable) {
            const res = await apiPost("enroll_submit.php", {
              ownerScope: owner.scope,
              data,
              documents: docMeta,
              status: submitStatus,
              missingDocsMessage,
            });
            if (res?.ok) {
              if (res.reference) enrollment.id = res.reference;
            } else if (shouldFallbackToLocal(res)) {
              apiAvailable = false;
              offlineMode = true;
              apiError = res?.error || "Server unavailable.";
            } else {
              apiAvailable = false;
              offlineMode = true;
              apiError = res?.error || "Enrollment submission failed.";
            }
          }

          const all = getAllEnrollments();
          all.unshift(enrollment);
          setAllEnrollments(all);

          // legacy teacher pending queue (public enroll only)
          if (form.id === "public-enroll-form") {
          const pendingLegacyRaw = safeParse(
            localStorage.getItem(LS.pendingEnrollments),
            []
          );
          const pendingLegacy = Array.isArray(pendingLegacyRaw)
            ? pendingLegacyRaw
            : [];
          pendingLegacy.unshift({
            id: enrollment.id,
            status: "PENDING_VERIFICATION",
            submittedAt: enrollment.submittedAt,
            data: enrollment.data,
          });
            localStorage.setItem(
              LS.pendingEnrollments,
              JSON.stringify(pendingLegacy)
            );

            alert(
              offlineMode
                ? `Enrollment saved locally. ${apiError ? "Server error: " + apiError : "Server unavailable."}`
                : "Enrollment submitted ✔️ (Pending verification)"
            );
            window.location.href = "index.html";
            return;
          }

          alert(
            offlineMode
              ? `Enrollment saved locally. ${apiError ? "Server error: " + apiError : "Server unavailable."}`
              : "Enrollment submitted ✔️ (Pending review)."
          );
        } catch (err) {
          console.error(err);
          alert("Enrollment submission failed. Please refresh and try again.");
        }
      });
    });
  }

  function renderDocsChecklist(rootEl, { ownerScope, draftId, formId }) {
    const currentUser = getCurrentUser();

    const uploadedBy =
      ownerScope === "student"
        ? {
            role: "student",
            name: currentUser?.displayName || "Student",
            id: currentUser?.lrn || "",
          }
        : { role: "public", name: "Applicant", id: "" };

    // metadata stored on the docs root; written into enrollment record on submit
    let docMeta = {};
    rootEl.setAttribute("data-doc-meta", JSON.stringify(docMeta));

    const maxBytes = 8 * 1024 * 1024; // 8MB
    const allowed = ["application/pdf", "image/jpeg", "image/png"];

    function setMeta(next) {
      docMeta = next;
      rootEl.setAttribute("data-doc-meta", JSON.stringify(docMeta));
      paint();
    }

    async function handleUpload(docKey, file) {
      if (!file) return;

      if (!allowed.includes(file.type)) {
        alert("Invalid file type. Only PDF/JPG/PNG allowed.");
        return;
      }
      if (file.size > maxBytes) {
        alert("File is too large. Max size is 8MB.");
        return;
      }

      const fileId = `${draftId}-${docKey}-${Date.now()}`;
      const cleanName = sanitizeFilename(file.name);
      const uploadedAt = nowIso();
      let serverMeta = null;

      await idbPutFile({
        id: fileId,
        blob: file,
        type: file.type,
        filename: cleanName,
        size: file.size,
        uploadedAt,
        uploadedBy,
        formId,
      });

      if (apiAvailable) {
        const fd = new FormData();
        fd.append("docKey", docKey);
        fd.append("ownerScope", ownerScope);
        fd.append("file", file);
        const res = await fetch(`${API_BASE}/doc_upload.php`, {
          method: "POST",
          credentials: "include",
          body: fd,
        }).then((r) => r.json()).catch(() => null);
        if (res?.ok) {
          serverMeta = res;
        }
      }

      const next = { ...docMeta };
      next[docKey] = {
        fileId,
        type: serverMeta?.mime || file.type,
        filename: cleanName,
        size: file.size,
        uploadedAt: serverMeta?.uploadedAt || uploadedAt,
        storedPath: serverMeta?.storedPath,
        uploaded_by: uploadedBy,
      };
      setMeta(next);
    }

    async function handleDownload(docKey) {
      const meta = docMeta[docKey];
      if (!meta?.fileId) return;

      // downloads here are pre-submit (wizard), so only the uploader can download
      if (ownerScope === "student") {
        const cu = getCurrentUser();
        if (!cu || cu.role !== "student") {
          alert("Access denied.");
          return;
        }
      }

      const rec = await idbGetFile(meta.fileId);
      if (!rec?.blob) {
        alert("File not found in this browser storage.");
        return;
      }
      downloadBlobAsFile(rec.blob, meta.filename || "document");
    }

    async function handleView(docKey) {
      const meta = docMeta[docKey];
      if (!meta?.fileId) return;

      // pre-submit docs are only viewable by the uploader in this browser storage
      if (ownerScope === "student") {
        const cu = getCurrentUser();
        if (!cu || cu.role !== "student") {
          alert("Access denied.");
          return;
        }
      }

      const rec = await idbGetFile(meta.fileId);
      if (!rec?.blob) {
        alert("File not found in this browser storage.");
        return;
      }

      const opened = openBlobForView(rec.blob, {
        mime: meta.type || rec.type,
        filename: meta.filename || rec.filename || "document",
      });
      if (!opened) {
        alert("Popup blocked. Please allow popups to view the file.");
      }
    }

    function paint() {
      rootEl.innerHTML = DOCS.map((d) => {
        const meta = docMeta[d.key] || null;
        const req = d.required
          ? `<span class="chip" style="background:#fee2e2;border-color:#fecaca;color:#991b1b;">Required</span>`
          : `<span class="chip">Optional</span>`;

        const status = meta
          ? `Uploaded • ${new Date(meta.uploadedAt).toLocaleString()}`
          : `Not uploaded`;

        return `
          <div class="doc-item">
            <div class="doc-meta">
              <div class="doc-title">${escapeHtml(d.label)} ${req}</div>
              <div class="doc-sub">${escapeHtml(status)}</div>
              ${
                meta
                  ? `<div class="doc-sub">File: ${escapeHtml(
                      meta.filename
                    )} • ${escapeHtml(String(meta.size))} bytes</div>`
                  : ""
              }
              <div class="doc-sub muted">Allowed: PDF/JPG/PNG • Max 8MB</div>
            </div>

            <div class="doc-actions">
              <label class="btn btn-ghost small" style="cursor:pointer;">
                <i class="bx bx-upload"></i> ${meta ? "Replace" : "Upload"}
                <input type="file" accept=".pdf,.jpg,.jpeg,.png" data-doc-input="${escapeHtml(
                  d.key
                )}" hidden />
              </label>

              ${
                meta
                  ? `<button class="btn btn-ghost small" type="button" data-doc-view="${escapeHtml(
                      d.key
                    )}">
                <i class="bx bx-show-alt"></i> View
              </button>`
                  : ""
              }

              ${
                meta
                  ? `<button class="btn btn-ghost small" type="button" data-doc-download="${escapeHtml(
                      d.key
                    )}">
                <i class="bx bx-download"></i> Download
              </button>`
                  : ""
              }
            </div>
          </div>
        `;
      }).join("");

      rootEl.querySelectorAll("[data-doc-input]").forEach((inp) => {
        inp.addEventListener("change", async () => {
          const docKey = inp.getAttribute("data-doc-input");
          const file = inp.files && inp.files[0];
          if (!docKey || !file) return;

          const prev = rootEl.innerHTML;
          rootEl.innerHTML = `<div class="muted">Uploading…</div>`;
          try {
            await handleUpload(docKey, file);
          } catch {
            rootEl.innerHTML = prev;
            alert("Upload failed. Please try again.");
          }
        });
      });

      rootEl.querySelectorAll("[data-doc-download]").forEach((b) => {
        b.addEventListener("click", () =>
          handleDownload(b.getAttribute("data-doc-download"))
        );
      });
      rootEl.querySelectorAll("[data-doc-view]").forEach((b) => {
        b.addEventListener("click", () =>
          handleView(b.getAttribute("data-doc-view"))
        );
      });
    }

    paint();
  }

  function initAttendanceDetails() {
    document.addEventListener("click", (e) => {
      const btn = e.target?.closest?.(".attendance-toggle");
      const row = e.target?.closest?.(".attendance-row");
      if (!btn && !row) return;
      const entry = (btn || row)?.closest?.(".attendance-entry");
      if (entry && entry.tagName === "DETAILS") {
        return;
      }
      e.preventDefault();
      const targetRow = row || btn.closest("tr");
      let detail = null;
      const toggleBtn = btn || targetRow?.querySelector(".attendance-toggle");
      const detailId = toggleBtn?.getAttribute("aria-controls");
      if (detailId) {
        detail = document.getElementById(detailId);
      }
      if (!detail) {
        detail = targetRow?.nextElementSibling;
      }
      if (!detail || !detail.classList.contains("attendance-detail")) {
        return;
      }
      const willOpen = detail.hidden;
      detail.hidden = !willOpen;
      detail.style.display = willOpen ? "table-row" : "none";
      if (toggleBtn) {
        toggleBtn.setAttribute("aria-expanded", willOpen ? "true" : "false");
      }
      targetRow.classList.toggle("is-open", willOpen);
    });
  }

  function initAttendanceSelects() {
    const mapStatus = (value) =>
      String(value || "").toLowerCase().replace(/\s+/g, "-");

    document.querySelectorAll(".attendance-select").forEach((select) => {
      const setClass = () => {
        select.classList.remove(
          "status-present",
          "status-absent",
          "status-excused"
        );
        const token = mapStatus(select.value);
        if (token === "present") select.classList.add("status-present");
        if (token === "absent") select.classList.add("status-absent");
        if (token === "excused") select.classList.add("status-excused");
      };
      setClass();
      select.addEventListener("change", setClass);
    });
  }

  function initPlatformToggle() {
    const root = document.documentElement;
    if (!root) return;
    root.setAttribute("data-platform", "android");
    localStorage.setItem(PLATFORM_KEY, "android");

    const switcher = document.querySelector(".platform-switcher");
    if (switcher) switcher.remove();
  }

  // -----------------------
  // BOOT
  // -----------------------
  document.addEventListener("DOMContentLoaded", () => {
    const boot = async () => {
      const isFile = warnIfFileProtocol();
      if (!isFile) {
        await pingApi();
        await syncFromServer();
      } else {
        apiAvailable = false;
      }
      bindGlobalSignOut();
      initSidebarToggle();
      initMobileNav();
      initGlobalSearch();
      initLoginPage();
      initResetPage();
      initStudentPortal();
      initTeacherPortal();
      initAdminPortal();
      initEnrollmentWizard();
      initAttendanceDetails();
      initAttendanceSelects();
      initPlatformToggle();
    };
    void boot();
  });
})();

