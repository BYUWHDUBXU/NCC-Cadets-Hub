// Chanakya University NCC Naval Wing — Supabase-backed data store
//
// Design: the UI reads synchronously from `store.data` (an in-memory cache that is
// loaded from Supabase at start-up and refreshed in real time). Writes update the cache
// immediately and are pushed to Supabase in the background. Anything that needs the
// network before it can finish (login, sign-up, file uploads, password / email changes)
// is async and returns a Promise<{ success, message? }>.
//
// Security notes
//  * Every user-supplied text value is HTML-escaped when it is loaded into the cache,
//    because the UI renders cache values through innerHTML. Values are un-escaped again
//    before they are written back to the database.
//  * Real access control is enforced by Postgres row-level security (supabase/schema.sql),
//    not by this file.

const DEFAULT_AVATAR =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#133966"/>' +
    '<circle cx="50" cy="38" r="18" fill="#f59e0b"/><path d="M14 92c4-24 20-34 36-34s32 10 36 34z" fill="#f59e0b"/></svg>'
  );

const esc = s =>
  typeof s === "string"
    ? s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;")
    : s;
const unesc = s =>
  typeof s === "string"
    ? s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&amp;/g, "&")
    : s;
const escArr = a => (Array.isArray(a) ? a.map(esc) : []);
const todayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const timeStr = () => new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const isHttpUrl = s => /^https?:\/\//i.test(s || "");
const lc = s => (s || "").toLowerCase();

// Ranks (besides the Officer) allowed to mark parade attendance. Enforced in the database too.
const ATTENDANCE_MARKER_RANKS = [
  "Petty Officer Cadet (PO Cdt)", "Cadet Captain (CC)", "Senior Cadet Captain (SCC)"
];

class Store {
  constructor() {
    const cfg = window.NCC_CONFIG || {};
    this.configured =
      !!cfg.SUPABASE_URL && !!cfg.SUPABASE_ANON_KEY &&
      !/YOUR-PROJECT|YOUR-ANON/i.test(cfg.SUPABASE_URL + cfg.SUPABASE_ANON_KEY) &&
      !!window.supabase;

    this.currentUser = null;
    this.recoveryPending = /type=recovery/.test(window.location.hash);
    this.listeners = {};
    this.data = this.emptyData();
    this._refreshing = false;
    this._refreshAgain = false;

    if (this.configured) {
      this.sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
      });
      this.sb.auth.onAuthStateChange(event => {
        if (event === "PASSWORD_RECOVERY") {
          this.recoveryPending = true;
          this.emit("recovery");
        }
      });
    }
    this.ready = this.init();
  }

  // ------------------------------------------------------------------
  // Events
  // ------------------------------------------------------------------
  on(evt, fn) {
    (this.listeners[evt] = this.listeners[evt] || []).push(fn);
  }
  emit(evt, payload) {
    (this.listeners[evt] || []).forEach(fn => {
      try { fn(payload); } catch (e) { console.error(e); }
    });
  }

  // ------------------------------------------------------------------
  // Start-up & loading
  // ------------------------------------------------------------------
  emptyData() {
    const s = JSON.parse(JSON.stringify(window.STATIC_DATA || {}));
    return {
      unitInfo: s.unitInfo || {},
      journey: s.journey || [],
      awardsList: s.awardsList || [],
      ranksList: s.ranksList || [],
      campsList: s.campsList || [],
      admin: null,
      cadets: [],
      reports: [],
      gallery: [],
      dailyStrength: [],
      activityLogs: [],
      achievements: [],
      changeRequests: [],
      paradeDates: [],
      joinApplications: [],
      settings: { joinOpen: false }
    };
  }

  async init() {
    if (!this.configured) return;
    try {
      await this.loadCurrentUser();
      await this.loadAll();
      this.subscribeRealtime();
      // signed report URLs expire — refresh well before that
      setInterval(() => this.refresh(), 5 * 60 * 60 * 1000);
    } catch (e) {
      console.error("Store init failed", e);
      this.emit("error", "Could not connect to Supabase: " + (e.message || e));
    }
  }

  async loadCurrentUser() {
    const { data: { session } } = await this.sb.auth.getSession();
    if (!session) {
      this.currentUser = null;
      return;
    }
    const { data, error } = await this.sb.from("profiles").select("*").eq("id", session.user.id).maybeSingle();
    if (error || !data) {
      // account exists in Auth but has no profile (e.g. removed by the Officer)
      await this.sb.auth.signOut();
      this.currentUser = null;
      return;
    }
    if (data.alumni) {
      // completed NCC: no longer allowed to use the portal (also banned in Supabase Auth)
      await this.sb.auth.signOut();
      this.currentUser = null;
      this._alumniRejected = true;
      return;
    }
    this.currentUser = this.mapProfile(data);
  }

  mapProfile(r) {
    return {
      id: r.id,
      name: esc(r.name),
      regimentalNo: esc(r.regimental_no),
      email: esc(r.email || ""),
      phone: esc(r.phone || ""),
      rank: esc(r.rank),
      division: esc(r.division),
      institution: esc(r.institution || ""),
      bloodGroup: esc(r.blood_group || ""),
      joinYear: r.join_year,
      role: r.role || "cadet",
      avatar: this.avatarUrl(r.avatar_url),
      _avatarRef: r.avatar_url || "",
      bio: esc(r.bio || ""),
      camps: escArr(r.camps),
      awards: escArr(r.awards),
      createdAt: r.created_at || "",
      commissionedAs: esc(r.commissioned_as || ""),
      alumni: !!r.alumni,
      completedOn: r.completed_on || "",
      nccYear: r.ncc_year || null
    };
  }

  avatarUrl(ref) {
    if (!ref) return DEFAULT_AVATAR;
    if (isHttpUrl(ref)) return esc(ref);
    return this.sb.storage.from("avatars").getPublicUrl(ref).data.publicUrl;
  }

  imageUrl(bucket, ref) {
    if (!ref) return "";
    if (isHttpUrl(ref)) return esc(ref);
    return this.sb.storage.from(bucket).getPublicUrl(ref).data.publicUrl;
  }

  async signedUrls(bucket, refs) {
    const paths = [...new Set(refs.filter(r => r && !isHttpUrl(r)))];
    const map = {};
    if (!paths.length) return map;
    const { data, error } = await this.sb.storage.from(bucket).createSignedUrls(paths, 6 * 3600);
    if (error) {
      console.warn("Could not sign report URLs", error);
      return map;
    }
    (data || []).forEach(d => { if (d.signedUrl) map[d.path] = d.signedUrl; });
    return map;
  }

  async loadAll() {
    const user = this.currentUser;
    const isAdmin = !!user && user.role === "admin";

    const q = [
      isAdmin
        ? this.sb.from("profiles").select("*").order("created_at", { ascending: false })
        : this.sb.from("cadet_directory").select("*").order("name"),
      this.sb.from("gallery_photos").select("*").order("created_at", { ascending: false }),
      this.sb.from("camps").select("name").order("name")
    ];
    q.push(user ? this.sb.from("reports").select("*").order("created_at", { ascending: false }) : Promise.resolve({ data: [] }));
    q.push(user ? this.sb.from("attendance").select("*").order("att_date", { ascending: false }).limit(5000) : Promise.resolve({ data: [] }));
    q.push(isAdmin ? this.sb.from("activity_logs").select("*").order("created_at", { ascending: false }).limit(2000) : Promise.resolve({ data: [] }));

    // newer tables: tolerate a missing table so an old schema still loads (re-run schema.sql to add them)
    q.push(user ? this.sb.from("achievements").select("*").order("created_at", { ascending: false }) : Promise.resolve({ data: [] }));
    q.push(user ? this.sb.from("profile_change_requests").select("*").order("created_at", { ascending: false }) : Promise.resolve({ data: [] }));
    q.push(user ? this.sb.rpc("parade_dates") : Promise.resolve({ data: [] }));
    q.push(this.sb.from("site_settings").select("*"));
    q.push(isAdmin ? this.sb.from("join_applications").select("*").order("created_at", { ascending: false }) : Promise.resolve({ data: [] }));

    const [people, gallery, camps, reports, attendance, logs, achv, changes, parade, settings, joins] = await Promise.all(q);
    [people, gallery, camps, reports, attendance, logs].forEach(r => { if (r.error) throw r.error; });
    [achv, changes, parade, settings, joins].forEach(r => { if (r.error) console.warn("Optional data not loaded (re-run supabase/schema.sql):", r.error.message); });

    const d = this.data;

    // People
    const all = (people.data || []).map(r => this.mapProfile(r));
    d.cadets = all.filter(c => c.role !== "admin");
    if (user && !isAdmin) {
      d.cadets = d.cadets.map(c => (c.id === user.id ? { ...c, ...user } : c));
    }
    d.admin = isAdmin ? user : null;

    // Camps / awards / ranks lists = static seed + everything cadets and the Officer have entered
    this._dbCamps = (camps.data || []).map(c => c.name);
    this.rebuildLists();

    // Gallery
    d.gallery = (gallery.data || []).map(r => ({
      id: r.id,
      campName: esc(r.camp_name),
      title: esc(r.title),
      imageUrl: this.imageUrl("gallery", r.image_ref),
      _ref: r.image_ref,
      caption: esc(r.caption || ""),
      date: r.photo_date,
      uploaderName: esc(r.uploader_name),
      uploaderRegNo: esc(r.uploader_reg_no),
      taggedCadets: escArr(r.tagged_cadets)
    }));

    // Reports (private bucket -> signed URLs)
    const repRows = reports.data || [];
    const achRows = (achv && achv.data) || [];
    const signed = await this.signedUrls("reports", [
      ...repRows.flatMap(r => [r.photo_ref, r.file_ref]),
      ...achRows.map(r => r.proof_ref)
    ]);
    const resolve = ref => (!ref ? "" : isHttpUrl(ref) ? esc(ref) : signed[ref] || "");
    d.reports = repRows.map(r => ({
      id: r.id,
      cadetName: esc(r.cadet_name),
      regimentalNo: esc(r.regimental_no),
      campName: esc(r.camp_name),
      reportType: r.report_type,
      submissionDate: r.submission_date,
      reportPhotoUrl: resolve(r.photo_ref),
      reportFileName: esc(r.file_name || ""),
      reportFileData: resolve(r.file_ref),
      _photoRef: r.photo_ref,
      _fileRef: r.file_ref,
      status: r.status,
      adminRemarks: esc(r.admin_remarks || "")
    }));

    // Achievements (own submissions; the Officer sees everyone's)
    d.achievements = achRows.map(r => ({
      id: r.id,
      cadetId: r.cadet_id,
      cadetName: esc(r.cadet_name),
      regimentalNo: esc(r.regimental_no),
      kind: r.kind,
      title: esc(r.title),
      achievedOn: r.achieved_on || "",
      description: esc(r.description || ""),
      proofUrl: resolve(r.proof_ref),
      _proofRef: r.proof_ref,
      status: r.status,
      adminRemarks: esc(r.admin_remarks || ""),
      createdAt: (r.created_at || "").slice(0, 10)
    }));

    // Name / Regimental No. change requests
    d.changeRequests = ((changes && changes.data) || []).map(r => ({
      id: r.id,
      cadetId: r.cadet_id,
      cadetName: esc(r.cadet_name),
      regimentalNo: esc(r.regimental_no),
      field: r.field,
      oldValue: esc(r.old_value),
      newValue: esc(r.new_value),
      status: r.status,
      adminRemarks: esc(r.admin_remarks || ""),
      createdAt: (r.created_at || "").slice(0, 10)
    }));

    // Join NCC switch + applications (applications are readable by the Officer only)
    d.settings = {
      joinOpen: ((settings && settings.data) || []).some(r => r.key === "join_open" && r.value === "true")
    };
    d.joinApplications = ((joins && joins.data) || []).map(r => ({
      id: r.id,
      name: esc(r.name),
      course: esc(r.course),
      specialization: esc(r.specialization),
      yearSemester: esc(r.year_semester),
      phone: esc(r.phone),
      email: esc(r.email),
      reason: esc(r.reason),
      status: r.status,
      createdAt: (r.created_at || "").slice(0, 10)
    }));

    d.paradeDates = ((parade && parade.data) || []).map(x => (typeof x === "string" ? x : Object.values(x)[0]));

    // Attendance
    d.dailyStrength = (attendance.data || []).map(r => ({
      regimentalNo: esc(r.regimental_no),
      name: esc(r.cadet_name),
      rank: esc(r.rank),
      division: esc(r.division),
      markedTime: r.marked_time,
      markedBy: esc(r.marked_by),
      date: r.att_date,
      status: r.status
    }));

    // Activity log
    d.activityLogs = (logs.data || []).map(r => this.mapLog(r));

    this.rebuildLists();

    // Headline numbers
    d.unitInfo = d.unitInfo || {};
    d.unitInfo.totalCadetsEnrolled = d.cadets.filter(c => !c.alumni).length;
    d.unitInfo.totalAwardsCount = d.cadets.reduce((n, c) => n + (c.awards ? c.awards.length : 0), 0);
  }

  // Rebuilds the dropdown lists from the static seed (data.js) plus live data:
  //  campsList  <- camps table + every camp on a cadet's profile + camps in reports/gallery
  //  awardsList <- every award recorded on any cadet
  //  ranksList  <- every rank currently held by a cadet
  // Called after each load and after local edits, so the lists grow as people add details.
  rebuildLists() {
    const d = this.data;
    const seed = window.STATIC_DATA || {};
    const merge = (...groups) => {
      const seen = new Map();
      groups.flat().forEach(v => {
        const clean = (unesc(v) || "").trim();
        if (clean && !seen.has(clean.toLowerCase())) seen.set(clean.toLowerCase(), clean);
      });
      return [...seen.values()];
    };
    const cadets = d.cadets || [];
    d.campsList = merge(
      seed.campsList || [], this._dbCamps || [],
      cadets.flatMap(c => c.camps || []),
      (d.reports || []).map(r => r.campName), (d.gallery || []).map(p => p.campName)
    ).map(esc);
    d.awardsList = merge(seed.awardsList || [], cadets.flatMap(c => c.awards || [])).map(esc);
    d.ranksList = merge(seed.ranksList || [], cadets.map(c => c.rank)).map(esc);
  }

  mapLog(r) {
    const dt = new Date(r.created_at);
    const stamp = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")} ` +
      dt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    return {
      id: r.id,
      cadetName: esc(r.cadet_name),
      regimentalNo: esc(r.regimental_no),
      type: r.type,
      title: esc(r.title),
      details: esc(r.details || ""),
      campName: esc(r.camp_name || ""),
      timestamp: stamp
    };
  }

  // Cadets still serving (alumni who completed NCC are kept for display only)
  activeCadets() {
    return (this.data.cadets || []).filter(c => !c.alumni);
  }

  // Reload everything from Supabase, then tell the UI to re-render.
  async refresh() {
    if (!this.configured) return;
    if (this._refreshing) {
      this._refreshAgain = true;
      return;
    }
    this._refreshing = true;
    try {
      await this.loadCurrentUser();
      await this.loadAll();
      this.emit("changed");
    } catch (e) {
      console.error("Refresh failed", e);
      this.emit("error", "Could not refresh data: " + (e.message || e));
    } finally {
      this._refreshing = false;
      if (this._refreshAgain) {
        this._refreshAgain = false;
        this.refresh();
      }
    }
  }

  subscribeRealtime() {
    if (this._channel) return;
    let timer = null;
    const bump = () => {
      clearTimeout(timer);
      timer = setTimeout(() => this.refresh(), 500);
    };
    let ch = this.sb.channel("ncc-hub");
    ["profiles", "camps", "reports", "gallery_photos", "attendance", "activity_logs", "achievements", "profile_change_requests", "site_settings", "join_applications"].forEach(table => {
      ch = ch.on("postgres_changes", { event: "*", schema: "public", table }, bump);
    });
    this._channel = ch.subscribe();
  }

  // Fire-and-forget write. On failure: tell the UI and resync from the server.
  push(label, fn) {
    Promise.resolve()
      .then(fn)
      .then(res => { if (res && res.error) throw res.error; })
      .catch(err => {
        console.error(label, err);
        this.emit("error", `${label} failed: ${err.message || err}`);
        this.refresh();
      });
  }

  // ------------------------------------------------------------------
  // Files (Supabase Storage)
  // ------------------------------------------------------------------
  async compressImage(blob, maxDim = 1600, quality = 0.82) {
    try {
      const bmp = await createImageBitmap(blob);
      const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(bmp.width * scale);
      canvas.height = Math.round(bmp.height * scale);
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
      const out = await new Promise(res => canvas.toBlob(res, "image/jpeg", quality));
      return out && out.size < blob.size ? out : blob;
    } catch (e) {
      return blob;
    }
  }

  async uploadDataUrl(bucket, dataUrl, { fileName = "", compress = false } = {}) {
    const uid = this.currentUser && this.currentUser.id;
    if (!uid) throw new Error("Please sign in first.");
    let blob = await (await fetch(dataUrl)).blob();
    if (compress && /^image\/(jpeg|png|webp)$/.test(blob.type)) {
      blob = await this.compressImage(blob);
    }
    const mimeExt = {
      "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif",
      "application/pdf": "pdf", "application/msword": "doc",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx"
    };
    let ext = mimeExt[blob.type];
    if (!ext) {
      const m = /\.([a-z0-9]{1,5})$/i.exec(fileName || "");
      ext = m ? m[1].toLowerCase() : "bin";
    }
    const path = `${uid}/${crypto.randomUUID()}.${ext}`;
    const { error } = await this.sb.storage.from(bucket).upload(path, blob, { contentType: blob.type, upsert: false });
    if (error) throw error;
    return path;
  }

  removeFiles(bucket, refs) {
    const paths = (refs || []).filter(r => r && !isHttpUrl(r));
    if (paths.length) this.sb.storage.from(bucket).remove(paths).catch(() => {});
  }

  // ------------------------------------------------------------------
  // Authentication
  // ------------------------------------------------------------------
  async resolveLoginEmail(identifier) {
    const id = (identifier || "").trim();
    if (id.includes("@")) return id;
    const { data, error } = await this.sb.rpc("get_login_email", { p_identifier: id });
    if (error || !data) return null;
    return data;
  }

  async login(identifier, password) {
    if (!this.configured) return { success: false, message: "Supabase is not configured (see js/config.js)." };
    const bad = { success: false, message: "Invalid credentials. Verify your Cadet Name / Regimental Number / Email and Password." };
    const email = await this.resolveLoginEmail(identifier);
    if (!email) return bad;

    this._alumniRejected = false;
    const alumniMsg = { success: false, message: "Your NCC service is complete, so this account is no longer active. Your camps and awards remain on the sub-unit record." };
    const { error } = await this.sb.auth.signInWithPassword({ email, password: (password || "").trim() });
    if (error) {
      if (/banned/i.test(error.message)) return alumniMsg;
      if (/confirm/i.test(error.message)) {
        return { success: false, message: "Please confirm your email first — check your inbox for the link." };
      }
      return bad;
    }
    await this.loadCurrentUser();
    if (!this.currentUser) return this._alumniRejected ? alumniMsg : { success: false, message: "This account has no cadet profile. Contact the Officer." };
    await this.refresh();
    return { success: true, user: this.currentUser, role: this.currentUser.role };
  }

  async signup(c) {
    if (!this.configured) return { success: false, message: "Supabase is not configured (see js/config.js)." };
    const reg = (c.regimentalNo || "").trim().toUpperCase();
    if (!/^[A-Z0-9/_-]{3,40}$/.test(reg)) {
      return { success: false, message: "Regimental Number may only contain letters, digits, / - _ (3–40 characters)." };
    }
    const { data: exists } = await this.sb.rpc("regimental_exists", { p_reg: reg });
    if (exists) return { success: false, message: `Regimental Number "${reg}" is already registered.` };

    const { data, error } = await this.sb.auth.signUp({
      email: c.email.trim(),
      password: c.password,
      options: {
        data: {
          name: c.name.trim(),
          regimental_no: reg,
          rank: c.rank,
          division: c.division,
          institution: (c.institution || "").trim()
        },
        emailRedirectTo: window.location.origin + window.location.pathname
      }
    });
    if (error) return { success: false, message: error.message };
    if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      return { success: false, message: "That email is already registered. Try logging in." };
    }
    if (!data.session) {
      return { success: true, needsConfirmation: true };
    }
    await this.loadCurrentUser();
    await this.refresh();
    return { success: true, user: this.currentUser };
  }

  async logout() {
    await this.sb.auth.signOut();
    this.currentUser = null;
    await this.refresh();
  }

  async requestPasswordReset(identifier) {
    const email = await this.resolveLoginEmail(identifier);
    // Always report success so the form can't be used to discover which emails exist.
    if (email) {
      const { error } = await this.sb.auth.resetPasswordForEmail(email, {
        redirectTo: window.location.origin + window.location.pathname
      });
      if (error) return { success: false, message: error.message };
    }
    return { success: true };
  }

  // Used after following the emailed recovery link
  async setNewPassword(newPass) {
    const { error } = await this.sb.auth.updateUser({ password: newPass });
    if (error) return { success: false, message: error.message };
    this.recoveryPending = false;
    return { success: true };
  }

  async changeOwnPassword(currentPass, newPass) {
    const u = this.currentUser;
    if (!u) return { success: false, message: "Please sign in first." };
    const { error: e1 } = await this.sb.auth.signInWithPassword({ email: unesc(u.email), password: currentPass });
    if (e1) return { success: false, message: "Current password is incorrect." };
    const { error: e2 } = await this.sb.auth.updateUser({ password: newPass });
    if (e2) return { success: false, message: e2.message };
    return { success: true };
  }

  // ------------------------------------------------------------------
  // Own profile
  // ------------------------------------------------------------------
  getOwnRecord() {
    return this.currentUser;
  }

  async updateProfile(updates) {
    const u = this.currentUser;
    if (!u) return { success: false, message: "Please sign in to edit your profile." };

    const patch = {};
    let oldAvatar = null;
    try {
      if (updates.avatar && updates.avatar.startsWith("data:")) {
        patch.avatar_url = await this.uploadDataUrl("avatars", updates.avatar);
        oldAvatar = u._avatarRef;
      }
    } catch (e) {
      return { success: false, message: "Could not upload photo: " + (e.message || e) };
    }
    if (updates.institution !== undefined) patch.institution = unesc(updates.institution);
    if (updates.division !== undefined && u.role !== "admin") patch.division = unesc(updates.division);
    if (updates.bloodGroup !== undefined) patch.blood_group = unesc(updates.bloodGroup);
    if (updates.bio !== undefined) patch.bio = unesc(updates.bio);

    if (Object.keys(patch).length) {
      const { error } = await this.sb.from("profiles").update(patch).eq("id", u.id);
      if (error) return { success: false, message: error.message };
    }
    if (oldAvatar) this.removeFiles("avatars", [oldAvatar]);

    if (u.role !== "admin") {
      await this.logCadetActivity({
        cadetName: u.name, regimentalNo: u.regimentalNo, type: "Profile Updated",
        title: "Profile details updated", details: "Cadet updated contact details or profile photo.", campName: ""
      });
    }
    await this.refresh();
    return { success: true, user: this.currentUser };
  }

  // ------------------------------------------------------------------
  // Phone / email changes — always verified with a one-time code (OTP)
  //  * phone: SMS code (needs an SMS provider in Supabase -> Authentication -> Providers -> Phone)
  //  * email: 6-digit code emailed to the NEW address (edit the "Change Email Address" email
  //    template to show {{ .Token }} and switch off "Secure email change" — see README)
  // ------------------------------------------------------------------
  async requestContactOtp(kind, value) {
    if (!this.currentUser) return { success: false, message: "Please sign in first." };
    const { error } = kind === "phone"
      ? await this.sb.auth.updateUser({ phone: value })
      : await this.sb.auth.updateUser({ email: value });
    if (error) return { success: false, message: error.message };
    return { success: true };
  }

  async verifyContactOtp(kind, value, token) {
    const u = this.currentUser;
    if (!u) return { success: false, message: "Please sign in first." };
    const { error } = kind === "phone"
      ? await this.sb.auth.verifyOtp({ phone: value, token, type: "phone_change" })
      : await this.sb.auth.verifyOtp({ email: value, token, type: "email_change" });
    if (error) return { success: false, message: error.message };
    if (u.role !== "admin") {
      await this.logCadetActivity({
        cadetName: u.name, regimentalNo: u.regimentalNo, type: "Profile Updated",
        title: kind === "phone" ? "Phone number verified & updated" : "Email verified & updated",
        details: "Changed using a one-time password (OTP).", campName: ""
      });
    }
    await this.refresh();
    return { success: true, user: this.currentUser };
  }

  // ------------------------------------------------------------------
  // Join NCC (public application form, Officer switch)
  // ------------------------------------------------------------------
  async setJoinOpen(open) {
    const denied = this.requireAdmin("Only the Officer can open or close applications.");
    if (denied) return denied;
    const { error } = await this.sb.from("site_settings")
      .upsert({ key: "join_open", value: open ? "true" : "false", updated_at: new Date().toISOString() }, { onConflict: "key" });
    if (error) return { success: false, message: error.message };
    this.data.settings.joinOpen = open;
    this.logCadetActivity({
      cadetName: this.currentUser.name, regimentalNo: this.currentUser.regimentalNo, type: "Recruitment Switched",
      title: open ? "Join NCC applications opened" : "Join NCC applications closed",
      details: `Switched ${open ? "ON" : "OFF"} by ${this.currentUser.name}.`, campName: ""
    });
    return { success: true };
  }

  async submitJoinApplication(f) {
    if (!this.configured) return { success: false, message: "Supabase is not configured (see js/config.js)." };
    const row = {
      name: unesc(f.name).trim(),
      course: unesc(f.course).trim(),
      specialization: unesc(f.specialization).trim(),
      year_semester: unesc(f.yearSemester).trim(),
      phone: unesc(f.phone).trim(),
      email: unesc(f.email).trim(),
      reason: unesc(f.reason).trim()
    };
    const { error } = await this.sb.from("join_applications").insert(row);
    if (error) {
      if (error.code === "23505") return { success: false, message: "An application with this email has already been received." };
      if (error.code === "42501") return { success: false, message: "Applications are currently closed." };
      return { success: false, message: error.message };
    }
    return { success: true };
  }

  setJoinApplicationStatus(id, status) {
    const denied = this.requireAdmin("Only the Officer can update applications.");
    if (denied) return denied;
    const a = (this.data.joinApplications || []).find(x => x.id === id);
    if (!a) return { success: false, message: "Application not found." };
    a.status = status;
    this.push("Updating application", () => this.sb.from("join_applications").update({ status }).eq("id", id));
    return { success: true };
  }

  deleteJoinApplication(id) {
    const denied = this.requireAdmin("Only the Officer can delete applications.");
    if (denied) return denied;
    this.data.joinApplications = (this.data.joinApplications || []).filter(x => x.id !== id);
    this.push("Deleting application", () => this.sb.from("join_applications").delete().eq("id", id));
    return { success: true };
  }

  // ------------------------------------------------------------------
  // Activity log
  // ------------------------------------------------------------------
  async logCadetActivity({ cadetName, regimentalNo, type, title, details, campName = "" }) {
    const row = {
      cadet_name: unesc(cadetName), regimental_no: unesc(regimentalNo), type,
      title: unesc(title), details: unesc(details || ""), camp_name: unesc(campName || "")
    };
    // optimistic local copy (only the Officer can read logs back)
    if (this.currentUser && this.currentUser.role === "admin") {
      this.data.activityLogs.unshift(this.mapLog({ ...row, id: "local-" + Date.now() + Math.random(), created_at: new Date().toISOString() }));
    }
    const { error } = await this.sb.from("activity_logs").insert(row);
    if (error) console.warn("Activity log failed", error);
  }

  // ------------------------------------------------------------------
  // Parade attendance (Officer only — enforced by RLS)
  // ------------------------------------------------------------------
  requireAdmin(msg) {
    if (!this.currentUser || this.currentUser.role !== "admin") return { success: false, message: msg };
    return null;
  }

  // Officer or a cadet leader (see ATTENDANCE_MARKER_RANKS)
  canMarkAttendance() {
    const u = this.currentUser;
    return !!u && (u.role === "admin" || ATTENDANCE_MARKER_RANKS.includes(unesc(u.rank)));
  }

  requireMarker(msg) {
    return this.canMarkAttendance() ? null : { success: false, message: msg };
  }

  attendanceRow(cadet, dateStr) {
    return {
      att_date: dateStr,
      regimental_no: unesc(cadet.regimentalNo),
      cadet_name: unesc(cadet.name),
      rank: unesc(cadet.rank),
      division: unesc(cadet.division),
      marked_by: unesc(this.currentUser.name),
      marked_time: timeStr(),
      status: "Present"
    };
  }

  localAttendance(row) {
    return {
      regimentalNo: esc(row.regimental_no), name: esc(row.cadet_name), rank: esc(row.rank),
      division: esc(row.division), markedTime: row.marked_time, markedBy: esc(row.marked_by),
      date: row.att_date, status: "Present"
    };
  }

  setCadetAttendance(regimentalNo, isPresent, dateStr = todayStr()) {
    const denied = this.requireMarker("Only the Officer or a cadet leader (PO Cdt / Cadet Captain / Senior Cadet Captain) can mark attendance.");
    if (denied) return denied;
    const cadet = this.data.cadets.find(c => lc(c.regimentalNo) === lc(regimentalNo));
    if (!cadet) return { success: false, message: "Cadet not found." };

    const idx = this.data.dailyStrength.findIndex(s => lc(s.regimentalNo) === lc(cadet.regimentalNo) && s.date === dateStr);
    if (isPresent) {
      const row = this.attendanceRow(cadet, dateStr);
      const rec = this.localAttendance(row);
      if (idx >= 0) this.data.dailyStrength[idx] = rec; else this.data.dailyStrength.unshift(rec);
      this.push("Saving attendance", () => this.sb.from("attendance").upsert(row, { onConflict: "att_date,regimental_no" }));
      this.logCadetActivity({
        cadetName: cadet.name, regimentalNo: cadet.regimentalNo, type: "Attendance Marked",
        title: `Marked Present for ${dateStr}`, details: `Verified and marked present by ${this.currentUser.name}.`, campName: "Parade Attendance"
      });
    } else {
      if (idx >= 0) this.data.dailyStrength.splice(idx, 1);
      this.push("Saving attendance", () =>
        this.sb.from("attendance").delete().eq("att_date", dateStr).eq("regimental_no", unesc(cadet.regimentalNo)));
      this.logCadetActivity({
        cadetName: cadet.name, regimentalNo: cadet.regimentalNo, type: "Attendance Marked",
        title: `Marked Absent for ${dateStr}`, details: `Marked absent by ${this.currentUser.name}.`, campName: "Parade Attendance"
      });
    }
    return { success: true };
  }

  markAllPresent(dateStr = todayStr()) {
    const denied = this.requireMarker("Unauthorized.");
    if (denied) return denied;
    const rows = this.activeCadets().map(c => this.attendanceRow(c, dateStr));
    this.data.dailyStrength = this.data.dailyStrength.filter(e => e.date !== dateStr);
    rows.forEach(r => this.data.dailyStrength.unshift(this.localAttendance(r)));
    if (rows.length) {
      this.push("Saving attendance", () => this.sb.from("attendance").upsert(rows, { onConflict: "att_date,regimental_no" }));
    }
    this.logCadetActivity({
      cadetName: this.currentUser.name, regimentalNo: this.currentUser.regimentalNo, type: "Attendance Marked",
      title: `Marked all cadets Present for ${dateStr}`, details: `${rows.length} cadets marked present.`, campName: "Parade Attendance"
    });
    return { success: true };
  }

  clearAttendanceForDate(dateStr = todayStr()) {
    const denied = this.requireMarker("Unauthorized.");
    if (denied) return denied;
    this.data.dailyStrength = this.data.dailyStrength.filter(e => e.date !== dateStr);
    this.push("Clearing attendance", () => this.sb.from("attendance").delete().eq("att_date", dateStr));
    return { success: true };
  }

  getAttendanceForDate(dateStr = todayStr()) {
    return (this.data.dailyStrength || []).filter(e => e.date === dateStr && e.status === "Present");
  }

  getTodayStrength() {
    return this.getAttendanceForDate(todayStr());
  }

  // Every date a parade was held. The Officer / leaders can see all rows; other cadets get the
  // list of dates from the database (parade_dates) because they can only read their own rows.
  getParadeDates() {
    if (this.canMarkAttendance()) {
      return [...new Set((this.data.dailyStrength || []).filter(e => e.status === "Present").map(e => e.date))].sort();
    }
    return [...new Set([
      ...(this.data.paradeDates || []),
      ...(this.data.dailyStrength || []).map(e => e.date)
    ])].sort();
  }

  // { present, absent, total, pct } for one cadet. Parade days before the cadet joined are not counted.
  getAttendanceSummary(cadet, paradeDates = this.getParadeDates()) {
    const reg = lc(cadet.regimentalNo);
    const mine = new Set((this.data.dailyStrength || [])
      .filter(e => lc(e.regimentalNo) === reg && e.status === "Present").map(e => e.date));
    let start = (cadet.createdAt || "").slice(0, 10);
    const earliest = [...mine].sort()[0];
    if (earliest && (!start || earliest < start)) start = earliest;
    const total = paradeDates.filter(d => !start || d >= start).length;
    const present = Math.min(mine.size, total || mine.size);
    const absent = Math.max(0, total - present);
    return { present, absent, total, pct: total ? Math.round((present / total) * 1000) / 10 : null };
  }

  getAllAttendanceSummaries() {
    const dates = this.getParadeDates();
    return this.activeCadets().map(c => ({ cadet: c, ...this.getAttendanceSummary(c, dates) }));
  }

  // ------------------------------------------------------------------
  // Achievements (cadet submits -> Officer approves -> becomes public)
  // ------------------------------------------------------------------
  async submitAchievement(a) {
    const user = this.currentUser;
    if (!user) return { success: false, message: "Please sign in first." };
    try {
      let ref = (a.proofUrl || "").trim();
      if (ref.startsWith("data:")) {
        ref = await this.uploadDataUrl("reports", ref, { compress: true });
      } else if (ref && !isHttpUrl(ref)) {
        throw new Error("Proof URL must start with http:// or https://");
      }
      const row = {
        kind: a.kind === "Camp" ? "Camp" : "Award",
        title: unesc(a.title).trim(),
        achieved_on: a.achievedOn || null,
        description: unesc(a.description || "").trim(),
        proof_ref: ref
      };
      const { error } = await this.sb.from("achievements").insert(row);
      if (error) throw error;
      await this.logCadetActivity({
        cadetName: user.name, regimentalNo: user.regimentalNo, type: "Achievement Submitted",
        title: `${row.kind === "Camp" ? "Camp" : "Award"}: ${row.title}`,
        details: "Submitted for Officer approval.", campName: row.kind === "Camp" ? row.title : ""
      });
      await this.refresh();
      return { success: true };
    } catch (e) {
      return { success: false, message: "Could not submit achievement: " + (e.message || e) };
    }
  }

  async reviewAchievement(id, status, remarks = "") {
    const denied = this.requireAdmin("Only the Officer can review achievements.");
    if (denied) return denied;
    const a = (this.data.achievements || []).find(x => x.id === id);
    if (!a) return { success: false, message: "Achievement not found." };
    const { error } = await this.sb.from("achievements")
      .update({ status, admin_remarks: status === "Approved" ? "" : unesc(remarks) }).eq("id", id);
    if (error) return { success: false, message: error.message };
    await this.logCadetActivity({
      cadetName: a.cadetName, regimentalNo: a.regimentalNo, type: "Achievement " + status,
      title: `${status}: ${a.title}`,
      details: status === "Approved" ? "Approved and added to the cadet's public record." : `Officer remark: ${remarks}`,
      campName: a.kind === "Camp" ? a.title : ""
    });
    await this.refresh();
    return { success: true };
  }

  async deleteAchievement(id) {
    const a = (this.data.achievements || []).find(x => x.id === id);
    if (!a) return { success: false, message: "Achievement not found." };
    const { error } = await this.sb.from("achievements").delete().eq("id", id);
    if (error) return { success: false, message: error.message };
    this.removeFiles("reports", [a._proofRef]);
    await this.refresh();
    return { success: true };
  }

  // ------------------------------------------------------------------
  // Name / Regimental No. change requests (Officer approval)
  // ------------------------------------------------------------------
  getPendingChange(field) {
    const u = this.currentUser;
    return (this.data.changeRequests || []).find(r => r.cadetId === (u && u.id) && r.field === field && r.status === "Pending") || null;
  }

  async requestProfileChange(field, newValue) {
    const u = this.currentUser;
    if (!u) return { success: false, message: "Please sign in first." };
    if (field !== "name" && field !== "regimental_no") return { success: false, message: "Invalid field." };
    const value = unesc(newValue).trim();
    if (!value) return { success: false, message: "Enter the new value." };
    const { error } = await this.sb.from("profile_change_requests").insert({ field, new_value: value });
    if (error) return { success: false, message: error.message };
    await this.logCadetActivity({
      cadetName: u.name, regimentalNo: u.regimentalNo, type: "Profile Change Requested",
      title: `Requested ${field === "name" ? "Full Name" : "Regimental Number"} change`,
      details: `To "${value}" — awaiting Officer approval.`, campName: ""
    });
    await this.refresh();
    return { success: true };
  }

  async decideProfileChange(id, approve, remarks = "") {
    const denied = this.requireAdmin("Only the Officer can decide change requests.");
    if (denied) return denied;
    const r = (this.data.changeRequests || []).find(x => x.id === id);
    const { error } = await this.sb.rpc("decide_profile_change", { p_id: id, p_approve: !!approve, p_remarks: unesc(remarks) });
    if (error) return { success: false, message: error.message };
    if (r) {
      await this.logCadetActivity({
        cadetName: r.cadetName, regimentalNo: r.regimentalNo, type: approve ? "Profile Change Approved" : "Profile Change Rejected",
        title: `${approve ? "Approved" : "Rejected"}: ${r.field === "name" ? "Full Name" : "Regimental Number"} → ${r.newValue}`,
        details: approve ? "Updated across all records." : `Officer remark: ${remarks}`, campName: ""
      });
    }
    await this.refresh();
    return { success: true };
  }

  // ------------------------------------------------------------------
  // Officer: cadet management
  // ------------------------------------------------------------------
  // Officer: private account details of one cadet (last login, verified email/phone, counts, recent activity)
  async getCadetAdminDetails(regimentalNo) {
    const denied = this.requireAdmin("Only the Officer can view full cadet details.");
    if (denied) return denied;
    const { data, error } = await this.sb.rpc("admin_cadet_details", { p_reg: unesc(regimentalNo) });
    if (error) return { success: false, message: error.message };
    return { success: true, details: data };
  }

  // Officer sets a cadet's Year in NCC (1st, 2nd or 3rd year only)
  setCadetYear(regimentalNo, year) {
    const denied = this.requireAdmin("Only Officer Admin can change the Year in NCC.");
    if (denied) return denied;
    const y = parseInt(year, 10);
    if (![1, 2, 3].includes(y)) return { success: false, message: "Year in NCC must be 1st, 2nd or 3rd year." };
    const cadet = this.data.cadets.find(c => lc(c.regimentalNo) === lc(regimentalNo));
    if (!cadet) return { success: false, message: "Cadet not found." };

    const old = cadet.nccYear;
    cadet.nccYear = y;
    this.push("Updating Year in NCC", () =>
      this.sb.from("profiles").update({ ncc_year: y }).eq("regimental_no", unesc(cadet.regimentalNo)));
    this.logCadetActivity({
      cadetName: cadet.name, regimentalNo: cadet.regimentalNo, type: "Year Updated",
      title: `Year in NCC set to ${y}${["st", "nd", "rd"][y - 1]} Year${old ? ` (was ${old}${["st", "nd", "rd"][old - 1]})` : ""}`,
      details: `Updated by ${this.currentUser.name}.`, campName: ""
    });
    return { success: true, cadet };
  }

  updateCadetRank(regimentalNo, newRank) {
    const denied = this.requireAdmin("Only Officer Admin can update cadet ranks.");
    if (denied) return denied;
    const cadet = this.data.cadets.find(c => lc(c.regimentalNo) === lc(regimentalNo));
    if (!cadet) return { success: false, message: "Cadet not found." };

    const oldRank = cadet.rank;
    cadet.rank = newRank;
    this.rebuildLists();
    this.data.dailyStrength.forEach(e => { if (lc(e.regimentalNo) === lc(regimentalNo)) e.rank = newRank; });

    const reg = unesc(cadet.regimentalNo);
    this.push("Updating rank", async () => {
      const r1 = await this.sb.from("profiles").update({ rank: unesc(newRank) }).eq("regimental_no", reg);
      if (r1.error) return r1;
      return this.sb.from("attendance").update({ rank: unesc(newRank) }).eq("regimental_no", reg);
    });
    this.logCadetActivity({
      cadetName: cadet.name, regimentalNo: cadet.regimentalNo, type: "Rank Updated",
      title: `Rank updated from ${oldRank} to ${newRank}`, details: `Updated by ${this.currentUser.name}.`, campName: ""
    });
    return { success: true, cadet };
  }

  // Officer: mark a cadet as having completed NCC ("commissioned") — they can no longer log in but their
  // camps, awards & medals stay on record. makeAlumni=false reinstates them.
  async setCadetAlumni(regimentalNo, makeAlumni, detail = "") {
    const denied = this.requireAdmin("Only Officer Admin can do this.");
    if (denied) return denied;
    const cadet = this.data.cadets.find(c => lc(c.regimentalNo) === lc(regimentalNo));
    if (!cadet) return { success: false, message: "Cadet not found." };
    const { error } = await this.sb.rpc("admin_set_alumni", {
      p_reg: unesc(cadet.regimentalNo), p_alumni: !!makeAlumni, p_detail: unesc(detail || "")
    });
    if (error) return { success: false, message: error.message };
    await this.logCadetActivity({
      cadetName: cadet.name, regimentalNo: cadet.regimentalNo,
      type: makeAlumni ? "NCC Completed" : "Cadet Reinstated",
      title: makeAlumni ? "Commissioned — NCC completed" : "Reinstated as active cadet",
      details: makeAlumni ? (detail ? `${detail}. ` : "") + `Login disabled by ${this.currentUser.name}; records kept.` : `Reinstated by ${this.currentUser.name}.`,
      campName: ""
    });
    await this.refresh();
    return { success: true };
  }

  removeCadet(regimentalNo) {
    const denied = this.requireAdmin("Only Officer Admin can remove cadets.");
    if (denied) return denied;
    const idx = this.data.cadets.findIndex(c => lc(c.regimentalNo) === lc(regimentalNo));
    if (idx < 0) return { success: false, message: "Cadet not found." };

    const removed = this.data.cadets[idx];
    this.data.cadets.splice(idx, 1);
    this.data.dailyStrength = this.data.dailyStrength.filter(e => lc(e.regimentalNo) !== lc(regimentalNo));
    this.data.unitInfo.totalCadetsEnrolled = this.activeCadets().length;

    this.push("Removing cadet", () => this.sb.rpc("admin_remove_cadet", { p_reg: unesc(removed.regimentalNo) }));
    this.logCadetActivity({
      cadetName: removed.name, regimentalNo: removed.regimentalNo, type: "Cadet Removed",
      title: "Removed from Chanakya University Naval Sub-Unit", details: `Removed by ${this.currentUser.name}.`, campName: ""
    });
    return { success: true, removed };
  }

  // ------------------------------------------------------------------
  // Camp reports (photo and/or file)
  // ------------------------------------------------------------------
  async prepareReportFiles(r) {
    let photoRef = r.reportPhotoUrl || "";
    let fileRef = "";
    if (photoRef.startsWith("data:")) {
      photoRef = await this.uploadDataUrl("reports", photoRef, { compress: true });
    } else if (photoRef && !isHttpUrl(photoRef)) {
      throw new Error("Photo URL must start with http:// or https://");
    }
    if ((r.reportFileData || "").startsWith("data:")) {
      fileRef = await this.uploadDataUrl("reports", r.reportFileData, { fileName: r.reportFileName });
    }
    return { photoRef, fileRef };
  }

  async submitCampReport(report) {
    const user = this.currentUser;
    if (!user) return { success: false, message: "Please sign in first." };
    try {
      const { photoRef, fileRef } = await this.prepareReportFiles(report);
      const row = {
        cadet_name: unesc(user.name),
        regimental_no: unesc(user.regimentalNo),
        camp_name: unesc(report.campName),
        report_type: report.reportType || "Post-Camp Report",
        photo_ref: photoRef,
        file_name: unesc(report.reportFileName || ""),
        file_ref: fileRef
      };
      const { error } = await this.sb.from("reports").insert(row);
      if (error) throw error;
      await this.logCadetActivity({
        cadetName: user.name, regimentalNo: user.regimentalNo, type: "Report Submitted",
        title: `Submitted ${row.report_type} for ${report.campName}`,
        details: `Uploaded ${[photoRef ? "Report Photo" : "", fileRef ? `File (${row.file_name})` : ""].filter(Boolean).join(" & ") || "report"} for Officer verification.`,
        campName: report.campName
      });
      await this.refresh();
      return { success: true };
    } catch (e) {
      return { success: false, message: "Could not submit report: " + (e.message || e) };
    }
  }

  async resubmitCampReport(reportId, updated) {
    const rep = (this.data.reports || []).find(r => r.id === reportId);
    if (!rep) return { success: false, message: "Report not found." };
    try {
      const { photoRef, fileRef } = await this.prepareReportFiles(updated);
      const patch = {
        camp_name: unesc(updated.campName || rep.campName),
        report_type: updated.reportType || rep.reportType,
        photo_ref: photoRef,
        file_name: unesc(updated.reportFileName || ""),
        file_ref: fileRef
      };
      const { error } = await this.sb.from("reports").update(patch).eq("id", reportId);
      if (error) throw error;
      this.removeFiles("reports", [rep._photoRef, rep._fileRef].filter(r => r && r !== photoRef && r !== fileRef));
      await this.logCadetActivity({
        cadetName: rep.cadetName, regimentalNo: rep.regimentalNo, type: "Report Re-submitted",
        title: `Re-submitted ${patch.report_type} for ${patch.camp_name}`,
        details: "Updated report attachment uploaded after Officer remark.", campName: patch.camp_name
      });
      await this.refresh();
      return { success: true };
    } catch (e) {
      return { success: false, message: "Could not re-submit report: " + (e.message || e) };
    }
  }

  reviewReport(reportId, newStatus, remarks = "") {
    const denied = this.requireAdmin("Only the Officer can review reports.");
    if (denied) return denied;
    const report = this.data.reports.find(r => r.id === reportId);
    if (!report) return { success: false, message: "Report not found." };

    report.status = newStatus;
    report.adminRemarks = newStatus === "Approved" ? "" : esc(remarks || "");
    this.push("Saving review", () =>
      this.sb.from("reports").update({ status: newStatus, admin_remarks: newStatus === "Approved" ? "" : remarks || "" }).eq("id", reportId));
    this.logCadetActivity({
      cadetName: report.cadetName, regimentalNo: report.regimentalNo,
      type: newStatus === "Approved" ? "Report Approved" : "Resubmission Requested",
      title: `${newStatus}: ${report.campName}`,
      details: newStatus === "Approved" ? "Verified and approved by Officer Admin." : `Officer Remark: ${remarks}`,
      campName: report.campName
    });
    return { success: true, report };
  }

  deleteReport(reportId) {
    if (!this.currentUser) return { success: false, message: "Authentication required." };
    const idx = (this.data.reports || []).findIndex(r => r.id === reportId);
    if (idx < 0) return { success: false, message: "Report not found." };
    const rep = this.data.reports[idx];
    const isAdmin = this.currentUser.role === "admin";
    const isOwner = lc(rep.regimentalNo) === lc(this.currentUser.regimentalNo);
    if (!isAdmin && !isOwner) return { success: false, message: "You do not have permission to delete this report." };

    this.data.reports.splice(idx, 1);
    this.push("Deleting report", async () => {
      const res = await this.sb.from("reports").delete().eq("id", reportId);
      if (!res.error) this.removeFiles("reports", [rep._photoRef, rep._fileRef]);
      return res;
    });
    this.logCadetActivity({
      cadetName: this.currentUser.name, regimentalNo: this.currentUser.regimentalNo, type: "Report Deleted",
      title: `Deleted report photo for ${rep.campName}`, details: `Removed report originally submitted by ${rep.cadetName}.`, campName: rep.campName
    });
    return { success: true };
  }

  // ------------------------------------------------------------------
  // Gallery
  // ------------------------------------------------------------------
  async addGalleryPhoto(p) {
    const user = this.currentUser;
    if (!user) return { success: false, message: "Please sign in first." };
    try {
      let ref = p.imageUrl || "";
      if (ref.startsWith("data:")) {
        ref = await this.uploadDataUrl("gallery", ref, { compress: true });
      } else if (!isHttpUrl(ref)) {
        throw new Error("Image URL must start with http:// or https://");
      }
      const row = {
        uploader_name: unesc(user.name),
        uploader_reg_no: unesc(user.regimentalNo),
        camp_name: unesc(p.campName),
        title: unesc(p.title),
        image_ref: ref,
        caption: unesc(p.caption || ""),
        tagged_cadets: (p.taggedCadets || []).map(unesc)
      };
      const { error } = await this.sb.from("gallery_photos").insert(row);
      if (error) throw error;
      await this.sb.from("camps").upsert({ name: row.camp_name }, { onConflict: "name", ignoreDuplicates: true });
      await this.logCadetActivity({
        cadetName: user.name, regimentalNo: user.regimentalNo, type: "Photo Uploaded",
        title: `Posted photo: ${p.title}`, details: p.caption || `Uploaded camp photograph for ${p.campName}.`, campName: p.campName
      });
      await this.refresh();
      return { success: true };
    } catch (e) {
      return { success: false, message: "Could not publish photo: " + (e.message || e) };
    }
  }

  deleteGalleryPhoto(photoId) {
    if (!this.currentUser) return { success: false, message: "Please log in to delete photos." };
    const idx = (this.data.gallery || []).findIndex(p => p.id === photoId);
    if (idx < 0) return { success: false, message: "Photo not found." };
    const photo = this.data.gallery[idx];
    const isAdmin = this.currentUser.role === "admin";
    const isOwner = lc(photo.uploaderRegNo) === lc(this.currentUser.regimentalNo);
    if (!isAdmin && !isOwner) return { success: false, message: "Cadets can only delete their own uploaded photos." };

    this.data.gallery.splice(idx, 1);
    this.push("Deleting photo", async () => {
      const res = await this.sb.from("gallery_photos").delete().eq("id", photoId);
      if (!res.error) this.removeFiles("gallery", [photo._ref]);
      return res;
    });
    this.logCadetActivity({
      cadetName: this.currentUser.name, regimentalNo: this.currentUser.regimentalNo, type: "Photo Deleted",
      title: `Deleted photo: ${photo.title}`,
      details: `Removed from ${photo.campName} gallery${isAdmin && !isOwner ? " by Officer Admin" : ""}.`, campName: photo.campName
    });
    return { success: true };
  }

  // ------------------------------------------------------------------
  // Search & filters
  // ------------------------------------------------------------------
  searchCadets(query, filterDivision = "All", filterRank = "All") {
    const q = (query || "").toLowerCase().trim();
    return this.data.cadets.filter(c => {
      const matchQuery = !q || lc(c.name).includes(q) || lc(c.regimentalNo).includes(q) || lc(c.institution).includes(q);
      const matchDiv = filterDivision === "All" || c.division.includes(filterDivision);
      const matchRank = filterRank === "All" || lc(c.rank).includes(lc(filterRank));
      return matchQuery && matchDiv && matchRank;
    });
  }

  getCadetsByCamp(campName) {
    if (!campName || campName === "All") return this.data.cadets;
    return this.data.cadets.filter(c => c.camps.some(camp => lc(camp).includes(lc(campName))));
  }

  getCadetsByAward(awardName) {
    if (!awardName || awardName === "All") return this.data.cadets;
    return this.data.cadets.filter(c => c.awards.some(a => lc(a).includes(lc(awardName))));
  }

  getPhotosByCamp(campName) {
    if (!campName || campName === "All") return this.data.gallery;
    return this.data.gallery.filter(p => lc(p.campName).includes(lc(campName)));
  }
}

window.nccStore = new Store();
window.nccEsc = esc;
window.nccUnesc = unesc;
