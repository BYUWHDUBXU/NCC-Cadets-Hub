// Chanakya University - NCC Naval Wing Official Portal Controller

class App {
  constructor() {
    this.store = window.nccStore;
    this.currentPage = "home";
    this.currentAchieveCampFilter = "All";
    this.currentAchieveAwardFilter = "All";
    this.currentCadetDivision = "All";
    this.cadetSearchQuery = "";
    this.galleryCampFilter = "All";
    this.adminReportFilter = "All";
    this.adminActivityFilter = "All";
    this.pendingPhotoBase64 = null;
    this.pendingReportPhotoBase64 = null;
    this.pendingReportFileData = null;
    this.pendingReportFileName = "";
    this.pendingAchievementProof = null;
    this.adminAchievementFilter = "Pending Review";

    this.init();
  }

  toggleSidebar(force) {
    const open = typeof force === "boolean" ? force : !document.body.classList.contains("sidebar-open");
    document.body.classList.toggle("sidebar-open", open);
    const btn = document.getElementById("mobile-toggle-btn");
    if (btn) {
      btn.setAttribute("aria-expanded", open ? "true" : "false");
      btn.setAttribute("aria-label", open ? "Close menu" : "Open menu");
    }
  }

  async init() {
    window.addEventListener("hashchange", () => this.handleHashChange());

    document.querySelectorAll(".nav-link").forEach(link => {
      link.addEventListener("click", () => {
        const page = link.getAttribute("data-page");
        if (page) {
          this.navigateTo(page);
        }
      });
    });

    // Sidebar menu: 3-line button opens it; overlay, X, a menu choice or Esc closes it
    const mobileBtn = document.getElementById("mobile-toggle-btn");
    if (mobileBtn) {
      mobileBtn.addEventListener("click", () => this.toggleSidebar());
    }
    const overlay = document.getElementById("sidebar-overlay");
    if (overlay) overlay.addEventListener("click", () => this.toggleSidebar(false));
    const closeBtn = document.getElementById("sidebar-close-btn");
    if (closeBtn) closeBtn.addEventListener("click", () => this.toggleSidebar(false));
    document.addEventListener("keydown", e => {
      if (e.key === "Escape") this.toggleSidebar(false);
    });

    if (!this.store.configured) {
      this.showConfigBanner();
    }
    this.store.on("error", msg => this.showToast(msg, "error"));
    this.store.on("recovery", () => this.openRecoveryModal());
    this.store.on("changed", () => this.onStoreChanged());

    // wait for Supabase session + data before the first render (but never block the UI forever)
    try {
      await Promise.race([
        this.store.ready,
        new Promise((_, reject) => setTimeout(() => reject(new Error("Supabase took too long to respond.")), 10000))
      ]);
    } catch (e) {
      console.error(e);
      this.showToast(e.message || "Could not reach Supabase.", "error");
    }

    this.populateCampDropdowns();
    this.populateAwardDropdowns();

    const dateInput = document.getElementById("admin-attendance-date");
    if (dateInput) {
      dateInput.value = this.localToday();
    }

    this.handleHashChange();
    this.updateHeaderAuth();
    this.renderHome();
    if (this.store.recoveryPending) this.openRecoveryModal();
  }

  // Today's date in the user's own time zone (YYYY-MM-DD)
  localToday() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  showConfigBanner() {
    const bar = document.createElement("div");
    bar.style.cssText = "background:#b91c1c;color:#fff;padding:0.6rem 1rem;text-align:center;font-size:0.9rem;font-weight:600;position:sticky;top:0;z-index:2000;";
    bar.innerHTML = window.supabase
      ? "Supabase is not configured. Open <code>js/config.js</code> and add your Project URL and anon key (see README)."
      : "Could not load the Supabase library from the internet. Check your connection and refresh.";
    document.body.prepend(bar);
  }

  // Called when Supabase data changes (real-time or after a write). Re-renders without scrolling.
  onStoreChanged(attempt = 0) {
    const typing = document.activeElement && ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName);
    const modalOpen = !!document.querySelector(".modal-overlay.active");
    if ((typing || modalOpen) && attempt < 6) {
      clearTimeout(this._rerenderTimer);
      this._rerenderTimer = setTimeout(() => this.onStoreChanged(attempt + 1), 3000);
      return;
    }
    this.updateHeaderAuth();
    this.populateCampDropdowns();
    this.populateAwardDropdowns();
    if (document.getElementById("modal-add-achievement")?.classList.contains("active")) this.renderMyAchievements();
    // don't wipe the profile form while someone is editing it
    if (this.currentPage !== "profile") this.renderPage(this.currentPage);
  }

  // --- Router & Navigation ---

  handleHashChange() {
    const rawHash = window.location.hash.replace("#", "").trim();
    const validPages = ["home", "achievements", "cadets", "gallery", "signup", "login", "admin", "profile", "join"];
    const targetPage = validPages.includes(rawHash) ? rawHash : "home";
    this.navigateTo(targetPage, false);
  }

  navigateTo(page, updateHash = true) {
    this.currentPage = page;
    if (updateHash) {
      window.location.hash = page;
    }

    this.toggleSidebar(false);

    document.querySelectorAll(".page-view").forEach(el => {
      el.style.display = "none";
    });

    const activeView = document.getElementById(`view-${page}`);
    if (activeView) {
      activeView.style.display = "block";
      window.scrollTo({ top: 0, behavior: "smooth" });
    }

    document.querySelectorAll(".nav-link").forEach(link => {
      if (link.getAttribute("data-page") === page) {
        link.classList.add("active");
      } else {
        link.classList.remove("active");
      }
    });

    this.renderPage(page);
  }

  renderPage(page) {
    switch (page) {
      case "home":
        this.renderHome();
        break;
      case "achievements":
        this.renderAchievements();
        break;
      case "cadets":
        this.renderCadets();
        break;
      case "gallery":
        this.renderGallery();
        break;
      case "admin":
        this.renderAdminPortal();
        break;
      case "profile":
        this.renderProfile();
        break;
      case "join":
        this.renderJoin();
        break;
    }

    const headerAvatar = document.getElementById("header-avatar-link");
    if (headerAvatar) headerAvatar.classList.toggle("active", page === "profile");
  }

  // --- Header & Authentication Bar State ---

  updateHeaderAuth() {
    const user = this.store.currentUser;
    const container = document.getElementById("auth-actions-container");
    const adminNavItem = document.getElementById("admin-nav-item");

    this.updateJoinUi();
    if (!container) return;

    if (user) {
      const isOfficer = user.role === "admin";
      const canMark = this.store.canMarkAttendance();
      const pendingAdminItems = isOfficer
        ? (this.store.data.achievements || []).filter(a => a.status === "Pending Review").length +
          (this.store.data.changeRequests || []).filter(r => r.status === "Pending").length +
          (this.store.data.joinApplications || []).filter(a => a.status === "New").length
        : 0;
      if (adminNavItem) {
        adminNavItem.style.display = canMark ? "block" : "none";
        const label = document.getElementById("admin-nav-label");
        if (label) {
          label.innerHTML = isOfficer
            ? `Admin Portal ${pendingAdminItems ? `<span class="nav-badge-pill">${pendingAdminItems}</span>` : ""}`
            : "Mark Attendance";
        }
      }

      const myResubmitCount = !isOfficer
        ? (this.store.data.reports || []).filter(
            r =>
              r.regimentalNo.toLowerCase() === (user.regimentalNo || "").toLowerCase() &&
              r.status === "Resubmission Requested"
          ).length
        : 0;

      container.innerHTML = `
        <a href="#profile" class="header-avatar-link${this.currentPage === "profile" ? " active" : ""}" id="header-avatar-link" title="${this.escapeHtml(user.name)} (${this.escapeHtml(user.regimentalNo)}) — My Profile">
          <img src="${user.avatar || 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=100'}" alt="My profile" />
        </a>

        ${!isOfficer ? `
          <button onclick="app.openSubmitReportModal()" class="btn btn-sm btn-primary" title="Upload camp report photo or file">
            <i class="fa-solid fa-file-arrow-up"></i> Submit Report
          </button>
          <button onclick="app.openMyReportsModal()" class="btn btn-sm btn-outline" title="View submitted reports and remarks">
            <i class="fa-solid fa-folder-open"></i> My Reports ${myResubmitCount > 0 ? `<span class="nav-badge-pill" style="background:#ef4444;color:#fff;border:none;">${myResubmitCount}</span>` : ""}
          </button>
          <button onclick="app.openAddAchievementModal()" class="btn btn-sm btn-gold" title="Add an award or camp for Officer approval">
            <i class="fa-solid fa-trophy"></i> Add Achievement
          </button>
        ` : `
          <a href="#admin" class="btn btn-sm btn-gold">
            <i class="fa-solid fa-user-shield"></i> Officer Portal
          </a>
        `}

      `;
    } else {
      if (adminNavItem) adminNavItem.style.display = "none";
      container.innerHTML = `
        <a href="#login" class="btn btn-sm btn-outline"><i class="fa-solid fa-right-to-bracket"></i> Log In</a>
        <a href="#signup" class="btn btn-sm btn-gold"><i class="fa-solid fa-user-plus"></i> Sign Up</a>
      `;
    }
    this.renderRoleBasedHome();
  }

  // --- PAGE 1: HOME ---

  renderHome() {
    const data = this.store.data;

    const cadetsCountEl = document.getElementById("stat-cadets-count");
    const awardsCountEl = document.getElementById("stat-awards-count");

    if (cadetsCountEl) cadetsCountEl.textContent = data.unitInfo.totalCadetsEnrolled;
    if (awardsCountEl) awardsCountEl.textContent = data.unitInfo.totalAwardsCount;

    this.renderRoleBasedHome();
    this.renderJourney();
  }

  // Cadets: "My Attendance" replaces "Cadets Enrolled", plus own Camps Attended.
  // Officer: Total Strength Today card + Official Parade Attendance table.
  renderRoleBasedHome() {
    const user = this.store.currentUser;
    const isAdmin = !!user && user.role === "admin";
    const isCadet = !!user && user.role !== "admin";

    const show = (id, on) => { const el = document.getElementById(id); if (el) el.style.display = on ? "" : "none"; };
    const setText = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };

    show("stat-card-camps", isCadet);
    show("stat-card-cadets", !isCadet);
    show("stat-card-myatt", isCadet);
    show("stat-card-strength", isAdmin);
    show("section-strength", isAdmin);
    show("footer-strength-item", isAdmin);

    if (isCadet) {
      const rec = this.store.getOwnRecord();
      setText("stat-camps-count", rec && Array.isArray(rec.camps) ? rec.camps.length : 0);

      const sum = rec ? this.store.getAttendanceSummary(rec) : { present: 0, absent: 0, total: 0, pct: null };
      const pctEl = document.getElementById("stat-myatt-pct");
      if (pctEl) {
        pctEl.textContent = sum.pct === null ? "—" : `${sum.pct}%`;
        pctEl.style.color = sum.pct === null ? "" : sum.pct >= 75 ? "#059669" : "#dc2626";
      }
      setText(
        "stat-myatt-detail",
        sum.total ? `${sum.present} present • ${sum.absent} absent (${sum.total} parades)` : "No parades recorded yet"
      );
    }

    if (!isAdmin) return;

    const today = this.localToday();
    const presentToday = (this.store.data.dailyStrength || []).filter(e => e.date === today && e.status === "Present");
    const summaries = this.store.getAllAttendanceSummaries()
      .sort((a, b) => window.nccUnesc(a.cadet.name).localeCompare(window.nccUnesc(b.cadet.name)));

    setText("stat-today-strength", presentToday.length);
    setText("strength-header-count", presentToday.length);
    setText("strength-parade-days", this.store.getParadeDates().length);

    const body = document.getElementById("strength-table-body");
    if (body) {
      body.innerHTML = summaries.length
        ? summaries.map((r, i) => `
            <tr>
              <td>${i + 1}</td>
              <td><span class="regimental-code">${r.cadet.regimentalNo}</span></td>
              <td>${this.cadetChip(r.cadet.regimentalNo, r.cadet.name)}</td>
              <td>${r.present}</td>
              <td>${r.absent}</td>
              <td>${r.pct === null ? "—" : `<span class="att-pct ${r.pct >= 75 ? "good" : "low"}">${r.pct}%</span>`}</td>
            </tr>`).join("")
        : `<tr><td colspan="6" style="text-align:center;">No cadets enrolled yet.</td></tr>`;
    }
  }

  scrollToStrength() {
    setTimeout(() => {
      const el = document.getElementById("section-strength");
      if (el) el.scrollIntoView({ behavior: "smooth" });
    }, 100);
  }

  renderJourney() {
    const container = document.getElementById("journey-timeline-container");
    if (!container) return;

    const journey = this.store.data.journey || [];
    let html = `<div class="timeline-line"></div>`;

    journey.forEach(item => {
      html += `
        <div class="timeline-item">
          <div class="timeline-dot"></div>
          <div class="timeline-card">
            <div class="timeline-meta">
              <span class="timeline-phase">${item.phase}</span>
              <span class="timeline-year"><i class="fa-regular fa-clock"></i> ${item.year}</span>
            </div>
            <h4>${item.title}</h4>
            <p>${item.description}</p>
            <div style="margin-top: 0.75rem; font-size: 0.8rem; font-weight: 700; color: var(--navy-accent);">
              <i class="fa-solid fa-award"></i> Milestone: ${item.badge}
            </div>
          </div>
        </div>
      `;
    });

    container.innerHTML = html;
  }

  // --- PAGE 2: ACHIEVEMENTS ---

  populateCampDropdowns() {
    const campsList = this.store.data.campsList || [];
    const keep = id => { const el = document.getElementById(id); return el ? el.value : ""; };
    const restore = (id, v) => {
      const el = document.getElementById(id);
      if (el && v && Array.from(el.options).some(o => o.value === v)) el.value = v;
    };
    const prev = ["filter-achieve-camp", "gallery-camp-filter", "report-camp-select", "photo-camp-select"].map(keep);

    const achieveCampSel = document.getElementById("filter-achieve-camp");
    if (achieveCampSel) {
      let opts = `<option value="All">All Camps (Show all participating cadets)</option>`;
      campsList.forEach(c => {
        opts += `<option value="${c}">${c}</option>`;
      });
      achieveCampSel.innerHTML = opts;
    }

    const galleryCampSel = document.getElementById("gallery-camp-filter");
    if (galleryCampSel) {
      let opts = `<option value="All">All Camps</option>`;
      campsList.forEach(c => {
        opts += `<option value="${c}">${c}</option>`;
      });
      galleryCampSel.innerHTML = opts;
    }

    const reportCampSel = document.getElementById("report-camp-select");
    if (reportCampSel) {
      let opts = `<option value="" disabled selected>-- Select Camp Attended --</option>`;
      campsList.forEach(c => {
        opts += `<option value="${c}">${c}</option>`;
      });
      opts += `<option value="__CUSTOM__">+ Other / Past Camp Attended Before...</option>`;
      reportCampSel.innerHTML = opts;
    }

    const photoCampSel = document.getElementById("photo-camp-select");
    if (photoCampSel) {
      let opts = `<option value="" disabled selected>-- Select Camp Name --</option>`;
      campsList.forEach(c => {
        opts += `<option value="${c}">${c}</option>`;
      });
      opts += `<option value="__CUSTOM__">+ Other / Custom Camp Name...</option>`;
      photoCampSel.innerHTML = opts;
    }

    ["filter-achieve-camp", "gallery-camp-filter", "report-camp-select", "photo-camp-select"].forEach((id, i) => restore(id, prev[i]));
  }

  populateAwardDropdowns() {
    const awardsList = this.store.data.awardsList || [];
    const achieveAwardSel = document.getElementById("filter-achieve-award");
    if (achieveAwardSel) {
      const prevAward = achieveAwardSel.value;
      let opts = `<option value="All">All Awards &amp; Medals</option>`;
      awardsList.forEach(a => {
        opts += `<option value="${a}">${a}</option>`;
      });
      achieveAwardSel.innerHTML = opts;
      if (prevAward && Array.from(achieveAwardSel.options).some(o => o.value === prevAward)) achieveAwardSel.value = prevAward;
    }
  }

  toggleCustomCampInput(selectId, wrapId) {
    const sel = document.getElementById(selectId);
    const wrap = document.getElementById(wrapId);
    if (!sel || !wrap) return;
    wrap.style.display = sel.value === "__CUSTOM__" ? "block" : "none";
  }

  filterByBestCadet() {
    const awardSel = document.getElementById("filter-achieve-award");
    const campSel = document.getElementById("filter-achieve-camp");
    if (campSel) campSel.value = "All";
    if (awardSel) awardSel.value = "All";
    this.currentAchieveCampFilter = "All";
    this.currentAchieveAwardFilter = "Best Cadet";
    this.renderAchievements();
  }

  handleAchievementFilterChange() {
    const campVal = document.getElementById("filter-achieve-camp")?.value || "All";
    const awardVal = document.getElementById("filter-achieve-award")?.value || "All";
    this.currentAchieveCampFilter = campVal;
    this.currentAchieveAwardFilter = awardVal;
    this.renderAchievements();
  }

  // Real sub-unit totals computed from cadet records
  updateAchievementTotals() {
    const cadets = this.store.data.cadets || [];
    const camps = new Set();
    let awards = 0;
    cadets.forEach(c => {
      (c.camps || []).forEach(n => camps.add(window.nccUnesc(n).trim().toLowerCase()));
      awards += (c.awards || []).length;
    });
    const bestCadets = cadets.filter(c => (c.awards || []).some(a => /best cadet/i.test(window.nccUnesc(a))));
    const commissioned = cadets.filter(c => c.alumni);

    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    set("achieve-total-camps", camps.size);
    set("achieve-total-awards", awards);
    set("achieve-total-bestcadet", bestCadets.length);
    set("achieve-total-commissioned", commissioned.length);

    // Roll of Honour spotlight
    const title = document.getElementById("roll-of-honour-title");
    const detail = document.getElementById("roll-of-honour-detail");
    const btn = document.getElementById("roll-of-honour-btn");
    if (title && detail) {
      if (bestCadets.length) {
        title.innerHTML = bestCadets.map(c => `${c.name} (${c.regimentalNo})`).join(" &bull; ");
        detail.textContent = `Chanakya University Best Cadet Award — ${bestCadets.length} recipient${bestCadets.length > 1 ? "s" : ""} on record.`;
      } else {
        title.textContent = "No Best Cadet Award recorded yet";
        detail.textContent = "The Officer records awards in Admin Portal → Cadet Management → Awards.";
      }
    }
    if (btn) btn.style.display = bestCadets.length ? "" : "none";
  }

  renderAchievements() {
    this.updateAchievementTotals();
    const container = document.getElementById("achievers-list-container");
    const titleEl = document.getElementById("achieve-results-title");
    if (!container) return;

    const campFilter = this.currentAchieveCampFilter;
    const awardFilter = this.currentAchieveAwardFilter;

    const filtered = this.store.data.cadets.filter(c => {
      const matchCamp = campFilter === "All" || c.camps.some(camp => camp.toLowerCase().includes(campFilter.toLowerCase()));
      const matchAward = awardFilter === "All" || c.awards.some(award => award.toLowerCase().includes(awardFilter.toLowerCase()));
      return matchCamp && matchAward;
    });

    if (titleEl) {
      titleEl.textContent = `Showing Cadet Achievers (${filtered.length}) ${campFilter !== "All" ? "• Camp: " + campFilter : ""} ${awardFilter !== "All" ? "• Award: " + awardFilter : ""}`;
    }

    if (filtered.length === 0) {
      container.innerHTML = `
        <div style="grid-column: 1 / -1; text-align: center; padding: 3rem; background: #fff; border-radius: var(--radius-lg);">
          <i class="fa-solid fa-trophy" style="font-size: 2.5rem; color: #94a3b8; margin-bottom: 1rem;"></i>
          <p>No Chanakya University cadets found matching the selected camp and award combination.</p>
        </div>
      `;
      return;
    }

    container.innerHTML = filtered
      .map(
        cadet => `
        <div class="achiever-card" onclick="app.openCadetDossier('${cadet.id}')" style="cursor: pointer;">
          <img src="${cadet.avatar}" alt="${cadet.name}" class="achiever-avatar" />
          <div class="achiever-details" style="flex:1;">
            <h4>${cadet.name}</h4>
            <div class="achiever-reg">${cadet.regimentalNo}</div>
            <div style="font-size: 0.8rem; color: var(--text-muted);">${cadet.rank} &bull; ${cadet.division}</div>

            <div class="achiever-tags">
              ${cadet.camps.map(c => `<span class="tag-badge tag-camp"><i class="fa-solid fa-tents"></i> ${c.split(" - ")[0]}</span>`).slice(0, 2).join("")}
              ${cadet.awards.map(a => `<span class="tag-badge tag-award"><i class="fa-solid fa-medal"></i> ${a}</span>`).slice(0, 2).join("")}
            </div>

            <div style="margin-top: 0.75rem; text-align: right;">
              <span style="font-size: 0.75rem; color: var(--navy-accent); font-weight: 700;">
                Inspect Cadet Dossier <i class="fa-solid fa-arrow-right"></i>
              </span>
            </div>
          </div>
        </div>
      `
      )
      .join("");
  }

  // --- PAGE 3: CADETS DIRECTORY & SEARCH ---

  handleCadetSearch() {
    const input = document.getElementById("cadet-search-input");
    this.cadetSearchQuery = input ? input.value : "";
    this.renderCadets();
  }

  setCadetDivisionFilter(div, btnEl) {
    this.currentCadetDivision = div;
    document.querySelectorAll("[data-cadet-div]").forEach(b => b.classList.remove("active"));
    if (btnEl) btnEl.classList.add("active");
    this.renderCadets();
  }

  renderCadets() {
    const container = document.getElementById("cadets-grid-container");
    if (!container) return;

    const list = this.store.searchCadets(this.cadetSearchQuery, this.currentCadetDivision);

    if (list.length === 0) {
      container.innerHTML = `
        <div style="grid-column: 1 / -1; text-align: center; padding: 4rem; background: #fff; border-radius: var(--radius-lg);">
          <i class="fa-solid fa-user-slash" style="font-size: 2.5rem; color: #94a3b8; margin-bottom: 1rem;"></i>
          <p style="font-size: 1.1rem; color: var(--navy-deep); font-weight: 700;">No cadets found</p>
          <p style="color: var(--text-muted); font-size: 0.9rem;">No Chanakya University cadet matches "${this.cadetSearchQuery}".</p>
        </div>
      `;
      return;
    }

    container.innerHTML = list
      .map(
        c => `
        <div class="cadet-card">
          <div class="cadet-top-banner">
            <div class="cadet-avatar-wrapper">
              <img src="${c.avatar}" alt="${c.name}" class="cadet-avatar-img" />
            </div>
          </div>
          <div class="cadet-card-content">
            <div class="cadet-name-row">
              <h3>${c.name}</h3>
              <span class="cadet-rank-tag">${c.rank}</span>
            </div>
            <div class="cadet-reg-num"><i class="fa-solid fa-id-badge"></i> ${c.regimentalNo}</div>
            ${c.alumni ? `<div style="margin-bottom: 0.5rem;"><span class="achv-pill Approved"><i class="fa-solid fa-ship"></i> Alumni &bull; NCC completed${c.commissionedAs ? " &bull; " + c.commissionedAs : ""}</span></div>` : ""}
            <div class="cadet-institution"><i class="fa-solid fa-building-columns"></i> ${c.institution}</div>

            <div class="cadet-stats-mini">
              <div>
                <span>${c.camps.length}</span>
                <label>Camps</label>
              </div>
              <div>
                <span>${c.awards.length}</span>
                <label>Awards</label>
              </div>
            </div>

            <p style="font-size: 0.85rem; color: var(--text-muted); margin-bottom: 1.25rem; flex: 1;">
              "${c.bio}"
            </p>

            <button onclick="app.openCadetDossier('${c.id}')" class="btn btn-outline-dark" style="width: 100%;">
              <i class="fa-solid fa-folder-open"></i> View Full Dossier
            </button>
          </div>
        </div>
      `
      )
      .join("");
  }

  // Photo + name. For the Officer it is a link that opens that cadet's full profile; for everyone else plain text.
  cadetChip(regNo, name) {
    const user = this.store.currentUser;
    const cadet = (this.store.data.cadets || []).find(
      c => c.regimentalNo.toLowerCase() === String(regNo || "").toLowerCase()
    );
    if (!user || user.role !== "admin" || !cadet) return `<strong>${name}</strong>`;
    return `<a href="javascript:void(0)" class="cadet-chip" title="View full profile" onclick="app.openCadetByRegNo('${cadet.regimentalNo}')">
      <img class="cadet-chip-avatar" src="${cadet.avatar}" alt="" /><strong>${name}</strong></a>`;
  }

  openCadetByRegNo(regNo) {
    const cadet = (this.store.data.cadets || []).find(
      c => c.regimentalNo.toLowerCase() === String(regNo || "").toLowerCase()
    );
    if (cadet) this.openCadetDossier(cadet.id);
  }

  // Officer-only block at the top of a cadet's dossier (all profile details + account info)
  buildOfficerPanel(cadet, cadetReports) {
    const kv = (label, value) =>
      `<div class="officer-kv"><span>${label}</span><strong>${value || "—"}</strong></div>`;
    const yr = this.nccYear(cadet);
    const att = this.store.getAttendanceSummary(cadet);
    const approved = cadetReports.filter(r => r.status === "Approved").length;
    return `
      <div class="officer-panel" data-reg="${cadet.regimentalNo}">
        <h4><i class="fa-solid fa-user-shield"></i> Officer View &mdash; Full Profile Details</h4>
        <div class="officer-grid">
          ${kv("Full Name", cadet.name)}
          ${kv("Regimental No.", cadet.regimentalNo)}
          ${kv("Email", cadet.email ? `<a href="mailto:${cadet.email}">${cadet.email}</a>` : "")}
          ${kv("Phone", cadet.phone ? `<a href="tel:${cadet.phone}">${cadet.phone}</a>` : "Not added")}
          ${kv("School / Department", cadet.institution)}
          ${kv("Division", cadet.division)}
          ${kv("Rank", cadet.rank)}
          ${kv("Blood Group", cadet.bloodGroup)}
          ${kv("Year in NCC", cadet.alumni ? `Completed after ${yr.years} yr${yr.years > 1 ? "s" : ""}` : yr.label)}
          ${kv("Status", cadet.alumni ? "Alumni (commissioned)" : "Active cadet")}
          ${kv("Registered on", (cadet.createdAt || "").slice(0, 10))}
          ${kv("Attendance", att.total ? `${att.present} present / ${att.absent} absent (${att.pct}%)` : "No parades yet")}
          ${kv("Camp reports", `${cadetReports.length} submitted, ${approved} approved`)}
          ${kv("Last login", `<span id="officer-lastlogin">loading…</span>`)}
          ${kv("Email verified", `<span id="officer-emailv">loading…</span>`)}
          ${kv("Phone verified", `<span id="officer-phonev">loading…</span>`)}
          ${kv("Achievements", `<span id="officer-achv">loading…</span>`)}
          ${kv("Photos uploaded", `<span id="officer-photos">loading…</span>`)}
        </div>
        <div style="margin-top: 0.75rem;">
          <div style="font-size: 0.8rem; font-weight: 700; color: var(--navy-deep); margin-bottom: 0.3rem;">Recent activity</div>
          <div id="officer-recent" style="font-size: 0.82rem; color: var(--text-muted);">loading…</div>
        </div>
      </div>`;
  }

  async loadOfficerDetails(cadet) {
    const panel = document.querySelector(".officer-panel");
    const set = (id, html) => {
      const el = document.getElementById(id);
      if (el) el.innerHTML = html;
    };
    const res = await this.store.getCadetAdminDetails(cadet.regimentalNo);
    // the popup may have been closed or switched to another cadet while loading
    const current = document.querySelector(".officer-panel");
    if (!current || !panel || current.dataset.reg !== cadet.regimentalNo) return;
    if (!res.success) {
      const msg = `Could not load account details (${window.nccEsc(res.message || "error")}). Re-run supabase/schema.sql if you have not yet.`;
      ["officer-lastlogin", "officer-emailv", "officer-phonev", "officer-achv", "officer-photos"].forEach(id => set(id, "—"));
      set("officer-recent", msg);
      return;
    }
    const d = res.details || {};
    const when = v => (v ? window.nccEsc(new Date(v).toLocaleString()) : null);
    set("officer-lastlogin", when(d.last_sign_in_at) || "Never logged in");
    set("officer-emailv", d.email_confirmed_at ? "Yes" : "No");
    set("officer-phonev", d.phone_confirmed_at ? "Yes (OTP)" : "No");
    set("officer-achv", `${d.achievements_approved || 0} approved, ${d.achievements_pending || 0} pending`);
    set("officer-photos", String(d.photos_uploaded || 0));
    const recent = d.recent_activity || [];
    set(
      "officer-recent",
      recent.length
        ? recent.map(a => `<div>&bull; ${window.nccEsc(a.type)} &mdash; ${window.nccEsc(a.title)} <span style="color: var(--text-light);">(${when(a.created_at)})</span></div>`).join("")
        : "No activity recorded."
    );
    if (d.login_disabled && !cadet.alumni) {
      set("officer-lastlogin", `${when(d.last_sign_in_at) || "Never logged in"} &bull; <span style="color:#b91c1c;">login disabled</span>`);
    }
  }

  openCadetDossier(cadetId) {
    const cadet = this.store.data.cadets.find(c => c.id === cadetId);
    if (!cadet) return;

    const user = this.store.currentUser;
    const modalTitle = document.getElementById("modal-cadet-title");
    const modalBody = document.getElementById("modal-cadet-body");

    modalTitle.innerHTML = `<i class="fa-solid fa-address-card"></i> Service Dossier: ${cadet.name}`;

    const cadetReports = (this.store.data.reports || []).filter(
      r => r.regimentalNo.toLowerCase() === cadet.regimentalNo.toLowerCase()
    );
    const cadetPhotos = (this.store.data.gallery || []).filter(
      p =>
        (p.uploaderRegNo || "").toLowerCase() === cadet.regimentalNo.toLowerCase() ||
        (p.taggedCadets && p.taggedCadets.some(t => t.toLowerCase() === cadet.name.toLowerCase()))
    );

    modalBody.innerHTML = `
      <div style="display: flex; gap: 1.5rem; align-items: center; margin-bottom: 1.5rem; border-bottom: 1px solid var(--border-light); padding-bottom: 1.25rem;">
        <img src="${cadet.avatar}" alt="${cadet.name}" style="width: 90px; height: 90px; border-radius: 50%; object-fit: cover; border: 3px solid var(--gold-accent);" />
        <div>
          <h3 style="font-size: 1.4rem; color: var(--navy-deep);">${cadet.name}</h3>
          <div style="font-family: monospace; font-size: 0.95rem; color: var(--gold-primary); font-weight: 700; margin-bottom: 0.25rem;">
            ${cadet.regimentalNo}
          </div>
          <div style="font-size: 0.85rem; color: var(--text-muted);">
            <strong>Rank:</strong> ${cadet.rank} &bull; <strong>Division:</strong> ${cadet.division}
          </div>
          ${cadet.alumni ? `<div style="margin-top: 0.35rem;"><span class="achv-pill Approved"><i class="fa-solid fa-ship"></i> Alumni &bull; NCC completed${cadet.completedOn ? " on " + cadet.completedOn : ""}${cadet.commissionedAs ? " &bull; " + cadet.commissionedAs : ""}</span></div>` : ""}
          <div style="font-size: 0.85rem; color: var(--text-muted);">
            <strong>Unit/School:</strong> ${cadet.institution} &bull; <strong>Blood Group:</strong> ${cadet.bloodGroup || "—"}
          </div>
        </div>
      </div>

      ${user && user.role === "admin" ? this.buildOfficerPanel(cadet, cadetReports) : ""}

      <div style="margin-bottom: 1.5rem;">
        <h4 style="font-size: 1rem; color: var(--navy-deep); margin-bottom: 0.5rem;"><i class="fa-solid fa-quote-left"></i> Cadet Profile:</h4>
        <p style="font-size: 0.9rem; color: var(--text-main); background: #f8fafc; padding: 0.75rem 1rem; border-radius: var(--radius-sm); border-left: 3px solid var(--navy-accent);">
          ${cadet.bio}
        </p>
      </div>

      <div style="margin-bottom: 1.5rem;">
        <h4 style="font-size: 1rem; color: var(--navy-deep); margin-bottom: 0.5rem;"><i class="fa-solid fa-tents" style="color: var(--navy-accent);"></i> Camps Attended (${cadet.camps.length})</h4>
        <ul style="list-style: none; display: flex; flex-direction: column; gap: 0.4rem;">
          ${cadet.camps.length > 0 ? cadet.camps.map(c => `
            <li style="font-size: 0.85rem; padding: 0.45rem 0.75rem; background: #f1f5f9; border-radius: 4px; display: flex; align-items: center; gap: 0.5rem;">
              <i class="fa-solid fa-circle-check" style="color: var(--emerald-green);"></i> ${c}
            </li>
          `).join("") : `<li style="font-size: 0.85rem; color: var(--text-muted);">No camps recorded yet.</li>`}
        </ul>
      </div>

      <div style="margin-bottom: 1.5rem;">
        <h4 style="font-size: 1rem; color: var(--navy-deep); margin-bottom: 0.5rem;"><i class="fa-solid fa-medal" style="color: var(--gold-accent);"></i> Awards &amp; Medals (${cadet.awards.length})</h4>
        <div style="display: flex; flex-wrap: wrap; gap: 0.4rem;">
          ${cadet.awards.length > 0 ? cadet.awards.map(a => `
            <span class="tag-badge tag-award" style="font-size: 0.8rem; padding: 0.35rem 0.75rem;">
              <i class="fa-solid fa-award"></i> ${a}
            </span>
          `).join("") : `<span style="font-size: 0.85rem; color: var(--text-muted);">No awards recorded yet.</span>`}
        </div>
      </div>

      ${cadetPhotos.length > 0 ? `
        <div style="margin-bottom: 1.5rem;">
          <h4 style="font-size: 1rem; color: var(--navy-deep); margin-bottom: 0.5rem;"><i class="fa-solid fa-camera"></i> Photographs (${cadetPhotos.length})</h4>
          <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 0.65rem;">
            ${cadetPhotos.map(p => {
              const canDelete = user && (user.role === "admin" || (p.uploaderRegNo || "").toLowerCase() === (user.regimentalNo || "").toLowerCase());
              return `
                <div style="position: relative;">
                  <img src="${p.imageUrl}" alt="${p.title}" style="width: 100%; height: 90px; object-fit: cover; border-radius: 6px; cursor: pointer;" onclick="app.openLightboxById('${p.id}')" />
                  ${canDelete ? `
                    <button onclick="app.handleDeleteGalleryPhoto('${p.id}', event, '${cadet.id}')" style="position:absolute; top:4px; right:4px; background:rgba(239,68,68,0.92); color:#fff; border:none; border-radius:4px; padding:2px 6px; font-size:0.7rem; cursor:pointer;" title="Delete photo">
                      <i class="fa-solid fa-trash"></i>
                    </button>
                  ` : ""}
                </div>
              `;
            }).join("")}
          </div>
        </div>
      ` : ""}

      ${cadetReports.length > 0 ? `
        <div style="margin-bottom: 1.5rem;">
          <h4 style="font-size: 1rem; color: var(--navy-deep); margin-bottom: 0.5rem;"><i class="fa-solid fa-file-image"></i> Submitted Camp Reports (${cadetReports.length})</h4>
          <div style="display: grid; grid-template-columns: repeat(2, 1fr); gap: 0.75rem;">
            ${cadetReports.map(r => `
              <div style="background: #f8fafc; padding: 0.65rem; border-radius: var(--radius-sm); border: 1px solid var(--border-light); font-size: 0.82rem;">
                ${r.reportPhotoUrl ? `
                  <img src="${r.reportPhotoUrl}" alt="${r.campName}" style="width: 100%; height: 110px; object-fit: cover; border-radius: 4px; cursor: pointer; margin-bottom: 0.4rem; border: 1px solid var(--border-subtle);" onclick="app.openReportLightbox('${r.id}')" />
                ` : ""}
                ${r.reportFileData ? `
                  <div style="margin-bottom: 0.4rem;">
                    <a href="${r.reportFileData}" download="${r.reportFileName || 'report-file'}" class="btn btn-sm btn-outline-dark" style="width: 100%; font-size: 0.75rem;">
                      <i class="fa-solid fa-file-arrow-down"></i> ${r.reportFileName || 'Download File'}
                    </a>
                  </div>
                ` : ""}
                <strong>${r.campName}</strong><br />
                <span>${r.reportType} &bull; <strong style="color: ${r.status === 'Approved' ? 'var(--emerald-green)' : (r.status === 'Resubmission Requested' ? 'var(--crimson-red)' : 'var(--gold-primary)')};">${r.status}</strong></span>
                ${r.status !== "Approved" && r.adminRemarks ? `<div style="color: #b91c1c; margin-top: 0.25rem;"><strong>Remark:</strong> ${r.adminRemarks}</div>` : ""}
              </div>
            `).join("")}
          </div>
        </div>
      ` : ""}

      <div style="text-align: right; margin-top: 1.5rem;">
        <button onclick="app.closeModal('modal-cadet-profile')" class="btn btn-outline-dark">Close Dossier</button>
      </div>
    `;

    if (user && user.role === "admin") this.loadOfficerDetails(cadet);

    this.openModal("modal-cadet-profile");
  }

  // --- PAGE 4: GALLERY (Filter by Camp, Upload & Role-Based Delete) ---

  handleGalleryFilterChange() {
    const sel = document.getElementById("gallery-camp-filter");
    this.galleryCampFilter = sel ? sel.value : "All";
    this.renderGallery();
  }

  renderGallery() {
    const container = document.getElementById("gallery-grid-container");
    if (!container) return;

    const filter = this.galleryCampFilter;
    const photos = this.store.getPhotosByCamp(filter);
    const user = this.store.currentUser;

    if (photos.length === 0) {
      container.innerHTML = `
        <div style="grid-column: 1 / -1; text-align: center; padding: 4rem; background: #fff; border-radius: var(--radius-lg);">
          <i class="fa-solid fa-images" style="font-size: 2.5rem; color: #94a3b8; margin-bottom: 1rem;"></i>
          <p style="font-size: 1.1rem; color: var(--navy-deep); font-weight: 700;">No photos for this camp</p>
          <p style="color: var(--text-muted); font-size: 0.9rem;">No photographs uploaded yet for "${filter}".</p>
          <button onclick="app.openPostPhotoModal()" class="btn btn-gold btn-sm" style="margin-top: 1rem;">
            <i class="fa-solid fa-cloud-arrow-up"></i> Post Photo Now
          </button>
        </div>
      `;
      return;
    }

    container.innerHTML = photos
      .map(photo => {
        const canDelete =
          user &&
          (user.role === "admin" ||
            (photo.uploaderRegNo || "").toLowerCase() === (user.regimentalNo || "").toLowerCase());

        return `
          <div class="gallery-card" onclick="app.openLightboxById('${photo.id}')">
            ${canDelete ? `
              <button
                type="button"
                class="gallery-delete-btn"
                onclick="app.handleDeleteGalleryPhoto('${photo.id}', event)"
                title="${user.role === 'admin' ? 'Delete photo (Admin)' : 'Delete your photo'}"
              >
                <i class="fa-solid fa-trash"></i> Delete
              </button>
            ` : ""}
            <img src="${photo.imageUrl}" alt="${photo.title}" class="gallery-img" />
            <div class="gallery-overlay">
              <span class="gallery-camp-badge"><i class="fa-solid fa-tents"></i> ${photo.campName.split(" - ")[0]}</span>
              <div class="gallery-title">${photo.title}</div>
              <div class="gallery-uploader">
                <i class="fa-solid fa-camera"></i> ${photo.uploaderName} (${photo.uploaderRegNo}) &bull; ${photo.date}
              </div>
            </div>
          </div>
        `;
      })
      .join("");
  }

  handleDeleteGalleryPhoto(photoId, event, refreshDossierCadetId = null) {
    if (event) event.stopPropagation();

    if (!confirm("Are you sure you want to delete this camp photo?")) {
      return;
    }

    const res = this.store.deleteGalleryPhoto(photoId);
    if (res.success) {
      this.showToast("Camp photo deleted successfully.", "success");
      this.renderGallery();
      if (refreshDossierCadetId) {
        this.openCadetDossier(refreshDossierCadetId);
      }
      if (this.currentPage === "admin") {
        this.renderAdminActivityLogs();
      }
    } else {
      this.showToast(res.message, "error");
    }
  }

  openPostPhotoModal() {
    const user = this.store.currentUser;
    if (!user) {
      this.showToast("Please sign in to upload camp photographs.", "info");
      this.navigateTo("login");
      return;
    }

    this.pendingPhotoBase64 = null;
    const previewBox = document.getElementById("photo-preview-box");
    if (previewBox) previewBox.style.display = "none";

    const form = document.getElementById("post-photo-form");
    if (form) form.reset();

    const customWrap = document.getElementById("photo-custom-camp-wrap");
    if (customWrap) customWrap.style.display = "none";

    this.openModal("modal-post-photo");
  }

  handleImageFileSelect(event) {
    const file = event.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = e => {
      this.pendingPhotoBase64 = e.target.result;
      const previewBox = document.getElementById("photo-preview-box");
      const previewImg = document.getElementById("photo-preview-img");
      if (previewBox && previewImg) {
        previewImg.src = e.target.result;
        previewBox.style.display = "block";
      }
    };
    reader.readAsDataURL(file);
  }

  handleImageUrlInput(url) {
    if (url && url.startsWith("http")) {
      const previewBox = document.getElementById("photo-preview-box");
      const previewImg = document.getElementById("photo-preview-img");
      if (previewBox && previewImg) {
        previewImg.src = url;
        previewBox.style.display = "block";
      }
    }
  }

  async handlePostPhotoSubmit(event) {
    event.preventDefault();
    const user = this.store.currentUser;
    if (!user) return;

    let campName = document.getElementById("photo-camp-select").value;
    if (campName === "__CUSTOM__") {
      campName = (document.getElementById("photo-custom-camp")?.value || "").trim();
      if (!campName) {
        this.showToast("Please enter the camp name.", "error");
        return;
      }
    }

    const title = document.getElementById("photo-title").value.trim();
    const urlInput = document.getElementById("photo-url").value.trim();
    const caption = document.getElementById("photo-caption").value.trim();
    const tagsInput = document.getElementById("photo-tags").value.trim();

    if (!this.pendingPhotoBase64 && !urlInput) {
      this.showToast("Please select an image file or provide an image URL.", "error");
      return;
    }

    const imageUrl = this.pendingPhotoBase64 || urlInput;
    const taggedList = tagsInput ? tagsInput.split(",").map(s => s.trim()) : [user.name];

    const submitBtn = event.target.querySelector('button[type="submit"]');
    this.setBusy(submitBtn, true, "Uploading...");
    const res = await this.store.addGalleryPhoto({
      campName,
      title,
      imageUrl,
      caption,
      taggedCadets: taggedList
    });
    this.setBusy(submitBtn, false);
    if (!res.success) {
      this.showToast(res.message, "error");
      return;
    }

    this.populateCampDropdowns();
    this.closeModal("modal-post-photo");
    this.showToast("Camp photo published to Gallery.", "success");
    this.renderGallery();
  }

  openLightboxById(photoId) {
    const photo = (this.store.data.gallery || []).find(p => p.id === photoId);
    if (!photo) return;
    const caption = `${photo.title} — ${photo.campName}${photo.caption ? '<br><small style="color:#cbd5e1;font-weight:400;">' + photo.caption + "</small>" : ""}`;
    this.openLightbox(photo.imageUrl, caption);
  }

  openReportLightbox(reportId) {
    const rep = (this.store.data.reports || []).find(r => r.id === reportId);
    if (!rep) return;
    const caption = `${rep.reportType} — ${rep.campName}<br><small style="color:#cbd5e1;font-weight:400;">Submitted by ${rep.cadetName} (${rep.regimentalNo}) on ${rep.submissionDate}</small>`;
    this.openLightbox(rep.reportPhotoUrl, caption);
  }

  openLightbox(url, caption) {
    const imgEl = document.getElementById("lightbox-img");
    const capEl = document.getElementById("lightbox-caption");
    if (imgEl) imgEl.src = url;
    if (capEl) capEl.innerHTML = `<strong><i class="fa-solid fa-camera"></i> ${caption}</strong>`;
    this.openModal("modal-lightbox");
  }

  // --- PASSWORD VISIBILITY TOGGLE ("Can see when entering it") ---

  togglePasswordVisibility(inputId, buttonEl) {
    const input = document.getElementById(inputId);
    if (!input) return;

    if (input.type === "password") {
      input.type = "text";
      if (buttonEl) buttonEl.innerHTML = `<i class="fa-solid fa-eye-slash" style="color: var(--gold-primary);"></i>`;
    } else {
      input.type = "password";
      if (buttonEl) buttonEl.innerHTML = `<i class="fa-solid fa-eye"></i>`;
    }
  }

  toggleAllSignupPasswords(show) {
    const pass1 = document.getElementById("signup-password");
    const pass2 = document.getElementById("signup-confirm-password");
    const newType = show ? "text" : "password";
    if (pass1) pass1.type = newType;
    if (pass2) pass2.type = newType;
    document.querySelectorAll("#signup-form .btn-toggle-eye").forEach(btn => {
      btn.innerHTML = show
        ? `<i class="fa-solid fa-eye-slash" style="color: var(--gold-primary);"></i>`
        : `<i class="fa-solid fa-eye"></i>`;
    });
  }

  toggleLoginPassCheckbox(show) {
    const pass = document.getElementById("login-password");
    if (pass) pass.type = show ? "text" : "password";
    const btn = document.querySelector("#login-form .btn-toggle-eye");
    if (btn) {
      btn.innerHTML = show
        ? `<i class="fa-solid fa-eye-slash" style="color: var(--gold-primary);"></i>`
        : `<i class="fa-solid fa-eye"></i>`;
    }
  }

  // --- PAGE 5: SIGN-UP (NO automatic attendance marking) ---

  async handleSignupSubmit(event) {
    event.preventDefault();

    const name = document.getElementById("signup-name").value.trim();
    const regimentalNo = document.getElementById("signup-reg").value.trim();
    const email = document.getElementById("signup-email").value.trim();
    const division = document.getElementById("signup-division").value;
    const rank = document.getElementById("signup-rank").value;
    const institution = document.getElementById("signup-institution").value.trim();
    const password = document.getElementById("signup-password").value;
    const confirmPassword = document.getElementById("signup-confirm-password").value;

    if (password !== confirmPassword) {
      this.showToast("Passwords do not match.", "error");
      return;
    }

    if (password.length < 6) {
      this.showToast("Password must be at least 6 characters long.", "error");
      return;
    }

    const submitBtn = event.target.querySelector('button[type="submit"]');
    this.setBusy(submitBtn, true, "Registering...");
    const res = await this.store.signup({
      name,
      regimentalNo,
      email,
      division,
      rank,
      institution,
      password
    });

    this.setBusy(submitBtn, false);
    if (res.success && res.needsConfirmation) {
      this.showToast("Registration received. Check your email and click the confirmation link, then log in.", "success");
      this.navigateTo("login");
    } else if (res.success) {
      this.showToast(`Registration complete for ${this.escapeHtml(name)} (Chanakya University NCC Naval Wing).`, "success");
      this.updateHeaderAuth();
      this.navigateTo("home");
    } else {
      this.showToast(res.message, "error");
    }
  }

  // Disable a button + show a busy label while an async action runs
  setBusy(btn, busy, label = "Please wait...") {
    if (!btn) return;
    if (busy) {
      btn.dataset.label = btn.innerHTML;
      btn.disabled = true;
      btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> ${label}`;
    } else {
      btn.disabled = false;
      if (btn.dataset.label) btn.innerHTML = btn.dataset.label;
    }
  }

  // --- PAGE 6: LOG-IN (NO automatic attendance marking) ---

  async handleLoginSubmit(event) {
    event.preventDefault();

    const identifier = document.getElementById("login-identifier").value.trim();
    const password = document.getElementById("login-password").value.trim();

    const submitBtn = event.target.querySelector('button[type="submit"]');
    this.setBusy(submitBtn, true, "Signing in...");
    const res = await this.store.login(identifier, password);
    this.setBusy(submitBtn, false);

    if (res.success) {
      this.showToast(
        res.role === "admin"
          ? `Signed in as Officer Commanding (${res.user.name}).`
          : `Signed in as ${res.user.name} (${res.user.regimentalNo}).`,
        "success"
      );
      this.updateHeaderAuth();
      if (res.role === "admin") {
        this.navigateTo("admin");
      } else {
        this.navigateTo("home");
      }
    } else {
      this.showToast(res.message, "error");
    }
  }

  // --- MY PROFILE ---

  escapeHtml(str) {
    return String(str == null ? "" : str).replace(/[&<>"']/g, ch => (
      { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]
    ));
  }

  renderProfile() {
    const rec = this.store.getOwnRecord();
    if (!rec) {
      this.showToast("Please sign in to view your profile.", "info");
      this.navigateTo("login");
      return;
    }
    this.pendingAvatarBase64 = null;
    const set = (id, val) => { const el = document.getElementById(id); if (el) el.value = window.nccUnesc(val || ""); };
    const text = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = window.nccUnesc(val || "") || "—"; };
    const fallback = "https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=200";

    document.getElementById("prof-avatar-img").src = rec.avatar || fallback;
    text("prof-side-name", rec.name);
    text("prof-side-reg", rec.regimentalNo);
    text("prof-side-rank", rec.rank);
    text("prof-side-division", rec.division);
    set("prof-name", rec.name);
    set("prof-reg", rec.regimentalNo);
    set("prof-email", rec.email);
    set("prof-phone", rec.phone);
    const phoneBtn = document.getElementById("prof-phone-btn");
    if (phoneBtn) {
      phoneBtn.innerHTML = rec.phone
        ? '<i class="fa-solid fa-pen"></i> Change'
        : '<i class="fa-solid fa-plus"></i> Add';
    }
    set("prof-institution", rec.institution);
    set("prof-blood", rec.bloodGroup);

    const isAdminRec = rec.role === "admin";
    const divSel = document.getElementById("prof-division");
    if (divSel) {
      const div = window.nccUnesc(rec.division || "");
      if (div && !Array.from(divSel.options).some(o => o.value === div)) {
        divSel.insertAdjacentHTML("beforeend", `<option value="${this.escapeHtml(div)}">${this.escapeHtml(div)}</option>`);
      }
      divSel.value = div;
      divSel.disabled = isAdminRec;
    }
    [["name", "prof-name-pending", "prof-name-req-btn"], ["regimental_no", "prof-reg-pending", "prof-reg-req-btn"]].forEach(([field, noteId, btnId]) => {
      const pend = this.store.getPendingChange(field);
      const note = document.getElementById(noteId);
      const btn = document.getElementById(btnId);
      if (note) {
        note.style.display = pend ? "block" : "none";
        note.textContent = pend ? `Pending Officer approval → "${window.nccUnesc(pend.newValue)}"` : "";
      }
      if (btn) {
        btn.style.display = isAdminRec ? "none" : "";
        btn.disabled = !!pend;
      }
    });
    set("prof-bio", rec.bio);
    ["prof-cur-pass", "prof-new-pass", "prof-new-pass2"].forEach(id => set(id, ""));
  }

  handleProfileAvatarSelect(event) {
    const file = event.target.files[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      this.showToast("Please choose an image file.", "error");
      return;
    }
    const reader = new FileReader();
    reader.onload = e => {
      const img = new Image();
      img.onload = () => {
        // Crop to square and shrink to 240px so it stays small in localStorage
        const size = 240;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const side = Math.min(img.width, img.height);
        const sx = (img.width - side) / 2;
        const sy = (img.height - side) / 2;
        canvas.getContext("2d").drawImage(img, sx, sy, side, side, 0, 0, size, size);
        this.pendingAvatarBase64 = canvas.toDataURL("image/jpeg", 0.85);
        document.getElementById("prof-avatar-img").src = this.pendingAvatarBase64;
        this.showToast("Photo selected. Click Save Changes to apply.", "info");
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  }

  async handleProfileSubmit(event) {
    event.preventDefault();
    const updates = {
      institution: document.getElementById("prof-institution").value.trim(),
      bloodGroup: document.getElementById("prof-blood").value,
      bio: document.getElementById("prof-bio").value.trim()
    };
    const divSelEl = document.getElementById("prof-division");
    if (divSelEl && !divSelEl.disabled) updates.division = divSelEl.value;
    if (this.pendingAvatarBase64) updates.avatar = this.pendingAvatarBase64;

    const submitBtn = event.target.querySelector('button[type="submit"]');
    this.setBusy(submitBtn, true, "Saving...");
    const res = await this.store.updateProfile(updates);
    this.setBusy(submitBtn, false);
    if (res.success) {
      this.pendingAvatarBase64 = null;
      this.updateHeaderAuth();
      this.renderProfile();
      this.showToast("Profile updated successfully.", "success");
    } else {
      this.showToast(res.message, "error");
    }
  }

  // --- OTP: add / change phone number or email (no confirmation links) ---

  normalizePhone(input) {
    const raw = (input || "").replace(/[\s\-().]/g, "");
    if (/^\+\d{8,15}$/.test(raw)) return raw;
    if (/^\d{10}$/.test(raw)) return "+91" + raw;
    if (/^0\d{10}$/.test(raw)) return "+91" + raw.slice(1);
    if (/^91\d{10}$/.test(raw)) return "+" + raw;
    return null;
  }

  openContactOtpModal(kind) {
    if (!this.store.currentUser) {
      this.showToast("Please sign in first.", "info");
      return;
    }
    this.otpKind = kind;
    this.otpTarget = "";
    clearInterval(this._otpTimer);
    const isPhone = kind === "phone";
    const rec = this.store.getOwnRecord();
    document.getElementById("otp-title").innerHTML = isPhone
      ? `<i class="fa-solid fa-phone"></i> ${rec && rec.phone ? "Change" : "Add"} Phone Number`
      : `<i class="fa-solid fa-envelope"></i> Change Email`;
    document.getElementById("otp-help-1").textContent = isPhone
      ? "Enter your mobile number. We will text a one-time password (OTP) to confirm it is yours."
      : "Enter your new email address. We will email a one-time password (OTP) to that address to confirm it.";
    document.getElementById("otp-value-label").textContent = isPhone ? "Mobile number" : "New email address";
    const input = document.getElementById("otp-value");
    input.type = isPhone ? "tel" : "email";
    input.placeholder = isPhone ? "98765 43210 or +91 98765 43210" : "name@example.com";
    input.value = "";
    document.getElementById("otp-code").value = "";
    document.getElementById("otp-step-1").style.display = "";
    document.getElementById("otp-step-2").style.display = "none";
    this.openModal("modal-contact-otp");
    setTimeout(() => input.focus(), 50);
  }

  async sendContactOtp(isResend = false) {
    const kind = this.otpKind;
    let value = this.otpTarget;
    if (!isResend) {
      const raw = document.getElementById("otp-value").value.trim();
      if (kind === "phone") {
        value = this.normalizePhone(raw);
        if (!value) {
          this.showToast("Enter a valid mobile number (10 digits, or with country code like +91…).", "error");
          return;
        }
      } else {
        value = raw.toLowerCase();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) {
          this.showToast("Enter a valid email address.", "error");
          return;
        }
      }
      const rec = this.store.getOwnRecord() || {};
      const current = window.nccUnesc(kind === "phone" ? rec.phone : rec.email) || "";
      if (current && current.toLowerCase() === value.toLowerCase()) {
        this.showToast(`That is already your ${kind === "phone" ? "phone number" : "email"}.`, "info");
        return;
      }
    }
    const btn = document.getElementById(isResend ? "otp-resend-btn" : "otp-send-btn");
    this.setBusy(btn, true, "Sending...");
    const res = await this.store.requestContactOtp(kind, value);
    this.setBusy(btn, false);
    if (!res.success) {
      this.showToast(res.message, "error");
      return;
    }
    this.otpTarget = value;
    const shown = kind === "phone" ? `${value.slice(0, 3)}•••••${value.slice(-3)}` : value;
    document.getElementById("otp-help-2").textContent =
      `We sent a one-time password to ${shown}. Enter it below to ${kind === "phone" ? "save your number" : "confirm your new email"}.`;
    document.getElementById("otp-step-1").style.display = "none";
    document.getElementById("otp-step-2").style.display = "";
    document.getElementById("otp-code").value = "";
    this.startOtpCooldown();
    setTimeout(() => document.getElementById("otp-code").focus(), 50);
    this.showToast("OTP sent.", "success");
  }

  startOtpCooldown(seconds = 60) {
    const btn = document.getElementById("otp-resend-btn");
    if (!btn) return;
    clearInterval(this._otpTimer);
    let left = seconds;
    const tick = () => {
      if (left <= 0) {
        clearInterval(this._otpTimer);
        btn.disabled = false;
        btn.textContent = "Resend OTP";
        return;
      }
      btn.disabled = true;
      btn.textContent = `Resend OTP (${left}s)`;
      left -= 1;
    };
    tick();
    this._otpTimer = setInterval(tick, 1000);
  }

  otpBack() {
    clearInterval(this._otpTimer);
    document.getElementById("otp-step-1").style.display = "";
    document.getElementById("otp-step-2").style.display = "none";
  }

  async verifyContactOtp() {
    const code = document.getElementById("otp-code").value.trim();
    if (!/^\d{6,8}$/.test(code)) {
      this.showToast("Enter the 6-digit OTP you received.", "error");
      return;
    }
    const btn = document.getElementById("otp-verify-btn");
    this.setBusy(btn, true, "Verifying...");
    const res = await this.store.verifyContactOtp(this.otpKind, this.otpTarget, code);
    this.setBusy(btn, false);
    if (!res.success) {
      this.showToast(res.message, "error");
      return;
    }
    clearInterval(this._otpTimer);
    this.closeModal("modal-contact-otp");
    this.updateHeaderAuth();
    this.renderProfile();
    this.showToast(this.otpKind === "phone" ? "Phone number verified and saved." : "Email verified and updated.", "success");
  }

  // --- JOIN NCC (public form + Officer switch) ---

  updateJoinUi() {
    const open = !!(this.store.data.settings && this.store.data.settings.joinOpen);
    const item = document.getElementById("join-nav-item");
    if (item) item.style.display = open ? "block" : "none";
    const cta = document.getElementById("home-join-cta");
    if (cta) cta.style.display = open ? "inline-flex" : "none";
  }

  renderJoin() {
    const open = !!(this.store.data.settings && this.store.data.settings.joinOpen);
    const form = document.getElementById("join-form");
    const closed = document.getElementById("join-closed");
    const success = document.getElementById("join-success");
    if (form) form.style.display = open && !this.joinSubmitted ? "" : "none";
    if (closed) closed.style.display = open ? "none" : "block";
    if (success) success.style.display = open && this.joinSubmitted ? "block" : "none";
  }

  resetJoinForm() {
    this.joinSubmitted = false;
    this.renderJoin();
  }

  async handleJoinSubmit(event) {
    event.preventDefault();
    if (document.getElementById("join-website").value) {
      // honeypot filled -> a bot; pretend it worked
      this.joinSubmitted = true;
      this.renderJoin();
      return;
    }
    const phone = this.normalizePhone(document.getElementById("join-phone").value);
    if (!phone) {
      this.showToast("Enter a valid phone number (10 digits, or with country code).", "error");
      return;
    }
    const reason = document.getElementById("join-reason").value.trim();
    if (reason.length < 10) {
      this.showToast("Please tell us a little more about why you want to join NCC.", "error");
      return;
    }
    const submitBtn = event.target.querySelector('button[type="submit"]');
    this.setBusy(submitBtn, true, "Submitting...");
    const res = await this.store.submitJoinApplication({
      name: document.getElementById("join-name").value,
      course: document.getElementById("join-course").value,
      specialization: document.getElementById("join-spec").value,
      yearSemester: document.getElementById("join-year").value,
      phone,
      email: document.getElementById("join-email").value.toLowerCase(),
      reason
    });
    this.setBusy(submitBtn, false);
    if (!res.success) {
      this.showToast(res.message, "error");
      return;
    }
    event.target.reset();
    this.joinSubmitted = true;
    this.renderJoin();
    this.showToast("Application submitted.", "success");
  }

  renderAdminJoin() {
    const tbody = document.getElementById("admin-join-body");
    if (!tbody) return;
    const open = !!(this.store.data.settings && this.store.data.settings.joinOpen);
    const toggle = document.getElementById("join-toggle");
    if (toggle) toggle.checked = open;
    const label = document.getElementById("join-toggle-label");
    if (label) {
      label.textContent = open ? "Open" : "Closed";
      label.style.color = open ? "#059669" : "var(--text-muted)";
    }
    const apps = this.store.data.joinApplications || [];
    const fresh = apps.filter(a => a.status === "New").length;
    const badge = document.getElementById("join-new-count");
    if (badge) {
      badge.textContent = fresh;
      badge.style.display = fresh ? "inline-block" : "none";
    }
    if (!apps.length) {
      tbody.innerHTML = `<tr><td colspan="7" style="text-align: center; padding: 1.5rem; color: var(--text-muted);">No applications yet.</td></tr>`;
      return;
    }
    tbody.innerHTML = apps.map(a => `
      <tr>
        <td style="white-space: nowrap;">${a.createdAt}</td>
        <td><strong>${a.name}</strong></td>
        <td>${a.course}<br /><small>${a.specialization}</small><br /><small>${a.yearSemester}</small></td>
        <td><a href="tel:${a.phone}">${a.phone}</a><br /><a href="mailto:${a.email}">${a.email}</a></td>
        <td style="max-width: 320px; white-space: pre-wrap; word-break: break-word;">${a.reason}</td>
        <td>
          <select class="form-control" style="padding: 0.35rem 0.6rem; font-size: 0.85rem;" onchange="app.handleJoinStatus('${a.id}', this.value)">
            ${["New", "Contacted", "Shortlisted", "Rejected"].map(st => `<option ${st === a.status ? "selected" : ""}>${st}</option>`).join("")}
          </select>
        </td>
        <td><button class="btn btn-sm btn-danger" title="Delete application" onclick="app.handleJoinDelete('${a.id}')"><i class="fa-solid fa-trash"></i></button></td>
      </tr>`).join("");
  }

  async handleJoinToggle(el) {
    const want = el.checked;
    el.disabled = true;
    const res = await this.store.setJoinOpen(want);
    el.disabled = false;
    if (!res.success) {
      el.checked = !want;
      this.showToast(res.message, "error");
      return;
    }
    this.updateJoinUi();
    this.renderAdminJoin();
    this.showToast(want ? "Join NCC is now OPEN to the public." : "Join NCC is now CLOSED.", "success");
  }

  handleJoinStatus(id, status) {
    const res = this.store.setJoinApplicationStatus(id, status);
    if (!res.success) this.showToast(res.message, "error");
    this.renderAdminJoin();
    this.updateHeaderAuth();
  }

  handleJoinDelete(id) {
    if (!confirm("Delete this application permanently?")) return;
    this.store.deleteJoinApplication(id);
    this.renderAdminJoin();
    this.updateHeaderAuth();
  }

  async handlePasswordChange(event) {
    event.preventDefault();
    const cur = document.getElementById("prof-cur-pass").value;
    const np = document.getElementById("prof-new-pass").value;
    const np2 = document.getElementById("prof-new-pass2").value;
    if (np !== np2) {
      this.showToast("New passwords do not match.", "error");
      return;
    }
    if (np.length < 6) {
      this.showToast("Password must be at least 6 characters long.", "error");
      return;
    }
    const submitBtn = event.target.querySelector('button[type="submit"]');
    this.setBusy(submitBtn, true, "Updating...");
    const res = await this.store.changeOwnPassword(cur, np);
    this.setBusy(submitBtn, false);
    if (res.success) {
      ["prof-cur-pass", "prof-new-pass", "prof-new-pass2"].forEach(id => (document.getElementById(id).value = ""));
      this.showToast("Password updated.", "success");
    } else {
      this.showToast(res.message, "error");
    }
  }

  async handleLogout() {
    await this.store.logout();
    this.updateHeaderAuth();
    this.showToast("Signed out of Chanakya University NCC Portal.", "info");
    this.navigateTo("home");
  }

  // --- NAME / REGIMENTAL NUMBER CHANGE REQUEST ---

  openChangeRequestModal(field) {
    const rec = this.store.getOwnRecord();
    if (!rec || rec.role === "admin") return;
    if (this.store.getPendingChange(field)) {
      this.showToast("You already have a pending request for this field.", "info");
      return;
    }
    const isName = field === "name";
    document.getElementById("change-request-field").value = field;
    document.getElementById("change-request-current").value = window.nccUnesc(isName ? rec.name : rec.regimentalNo);
    document.getElementById("change-request-title").innerHTML = `<i class="fa-solid fa-pen"></i> Request ${isName ? "Full Name" : "Regimental Number"} Change`;
    document.getElementById("change-request-new-label").textContent = isName ? "New Full Name *" : "New Regimental Number *";
    const input = document.getElementById("change-request-new");
    input.value = "";
    input.placeholder = isName ? "Your full name" : "e.g. KA/23/SDN/108921";
    this.openModal("modal-change-request");
  }

  async handleChangeRequestSubmit(event) {
    event.preventDefault();
    const field = document.getElementById("change-request-field").value;
    const value = document.getElementById("change-request-new").value.trim();
    if (field === "regimental_no" && !/^[A-Za-z0-9/_-]{3,40}$/.test(value)) {
      this.showToast("Regimental Number may only contain letters, digits, / - _ (3-40 characters).", "error");
      return;
    }
    const submitBtn = event.target.querySelector('button[type="submit"]');
    this.setBusy(submitBtn, true, "Sending...");
    const res = await this.store.requestProfileChange(field, value);
    this.setBusy(submitBtn, false);
    if (res.success) {
      this.closeModal("modal-change-request");
      this.showToast("Request sent. The Officer must approve it before it takes effect.", "success");
      this.renderProfile();
    } else {
      this.showToast(res.message, "error");
    }
  }

  // --- ADD ACHIEVEMENT (cadet; needs Officer approval) ---

  openAddAchievementModal() {
    const user = this.store.currentUser;
    if (!user) {
      this.showToast("Please sign in to add an achievement.", "info");
      this.navigateTo("login");
      return;
    }
    if (user.role === "admin") {
      this.showToast("Awards are added by cadets and approved under Admin Portal → Achievement Approvals.", "info");
      return;
    }
    const form = document.getElementById("achievement-form");
    if (form) form.reset();
    this.pendingAchievementProof = null;
    const box = document.getElementById("ach-proof-preview-box");
    if (box) box.style.display = "none";
    this.toggleAchievementKind();
    this.renderMyAchievements();
    this.openModal("modal-add-achievement");
  }

  toggleAchievementKind() {
    const kind = document.getElementById("ach-kind").value;
    const isCamp = kind === "Camp";
    document.getElementById("ach-title-label").innerHTML = isCamp
      ? `<i class="fa-solid fa-tents"></i> Camp Name *`
      : `<i class="fa-solid fa-medal"></i> Award / Medal Name *`;
    document.getElementById("ach-title").placeholder = isCamp
      ? "e.g. All India Nau Sainik Camp (NSC) - INS Chilka"
      : "e.g. Governor's Gold Medal for Best Cadet";
    const list = (isCamp ? this.store.data.campsList : this.store.data.awardsList) || [];
    document.getElementById("ach-title-list").innerHTML = list
      .map(v => `<option value="${this.escapeHtml(window.nccUnesc(v))}"></option>`).join("");
  }

  handleAchievementFileSelect(event) {
    const file = event.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = e => {
      this.pendingAchievementProof = e.target.result;
      const img = document.getElementById("ach-proof-preview-img");
      const box = document.getElementById("ach-proof-preview-box");
      if (img && box) {
        img.src = e.target.result;
        box.style.display = "block";
      }
    };
    reader.readAsDataURL(file);
  }

  async handleAchievementSubmit(event) {
    event.preventDefault();
    const submitBtn = event.target.querySelector('button[type="submit"]');
    this.setBusy(submitBtn, true, "Submitting...");
    const res = await this.store.submitAchievement({
      kind: document.getElementById("ach-kind").value,
      title: document.getElementById("ach-title").value.trim(),
      achievedOn: document.getElementById("ach-date").value,
      description: document.getElementById("ach-desc").value.trim(),
      proofUrl: this.pendingAchievementProof || ""
    });
    this.setBusy(submitBtn, false);
    if (!res.success) {
      this.showToast(res.message, "error");
      return;
    }
    this.showToast("Sent to the Officer. It will go public once approved.", "success");
    event.target.reset();
    this.pendingAchievementProof = null;
    const box = document.getElementById("ach-proof-preview-box");
    if (box) box.style.display = "none";
    this.toggleAchievementKind();
    this.renderMyAchievements();
  }

  renderMyAchievements() {
    const el = document.getElementById("my-achievements-list");
    const user = this.store.currentUser;
    if (!el || !user) return;
    const mine = (this.store.data.achievements || []).filter(a => a.cadetId === user.id);
    if (!mine.length) {
      el.innerHTML = `<p style="font-size: 0.85rem; color: var(--text-muted);">Nothing submitted yet.</p>`;
      return;
    }
    el.innerHTML = mine.map(a => `
      <div class="report-card" style="margin-bottom: 0.75rem; padding: 1rem;">
        <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 0.75rem;">
          <div>
            <strong style="color: var(--navy-deep);">${a.title}</strong>
            <div style="font-size: 0.78rem; color: var(--text-muted);">${a.kind === "Camp" ? "Camp Attended" : "Award / Medal"} &bull; ${a.createdAt}</div>
          </div>
          <span class="achv-pill ${a.status === "Pending Review" ? "" : a.status}">${a.status}</span>
        </div>
        ${a.status === "Rejected" && a.adminRemarks ? `<div class="report-admin-feedback" style="margin-top: 0.6rem;"><strong>Officer remark:</strong> ${a.adminRemarks}</div>` : ""}
        ${a.status !== "Approved" ? `<div style="text-align: right; margin-top: 0.4rem;"><button class="btn btn-sm btn-outline-dark" onclick="app.deleteMyAchievement('${a.id}')"><i class="fa-solid fa-trash"></i> Withdraw</button></div>` : ""}
      </div>`).join("");
  }

  async deleteMyAchievement(id) {
    if (!confirm("Withdraw this achievement?")) return;
    const res = await this.store.deleteAchievement(id);
    if (res.success) {
      this.showToast("Achievement withdrawn.", "info");
      this.renderMyAchievements();
    } else {
      this.showToast(res.message, "error");
    }
  }

  // --- FORGOT PASSWORD ---

  openForgotPasswordModal() {
    this.openModal("modal-forgot-password");
  }

  async handleForgotPasswordSubmit(event) {
    event.preventDefault();
    const identifier = document.getElementById("forgot-reg").value.trim();
    const submitBtn = event.target.querySelector('button[type="submit"]');
    this.setBusy(submitBtn, true, "Sending...");
    const res = await this.store.requestPasswordReset(identifier);
    this.setBusy(submitBtn, false);
    if (res.success) {
      this.closeModal("modal-forgot-password");
      this.showToast("If that account exists, a password reset link has been emailed.", "success");
    } else {
      this.showToast(res.message, "error");
    }
  }

  // Opened after the cadet follows the reset link from their email
  openRecoveryModal() {
    this.openModal("modal-recovery");
  }

  async handleRecoverySubmit(event) {
    event.preventDefault();
    const np = document.getElementById("recovery-new-pass").value;
    if (np.length < 6) {
      this.showToast("Password must be at least 6 characters long.", "error");
      return;
    }
    const submitBtn = event.target.querySelector('button[type="submit"]');
    this.setBusy(submitBtn, true, "Saving...");
    const res = await this.store.setNewPassword(np);
    this.setBusy(submitBtn, false);
    if (res.success) {
      document.getElementById("recovery-new-pass").value = "";
      this.closeModal("modal-recovery");
      this.showToast("Password updated. You are signed in.", "success");
      await this.store.refresh();
    } else {
      this.showToast(res.message, "error");
    }
  }

  // --- CAMP REPORT SUBMISSION (Photo and/or File — NO descriptive report) ---

  openSubmitReportModal(preSelectedCamp = "", resubmitReportId = "") {
    const user = this.store.currentUser;
    if (!user) {
      this.showToast("Please sign in to submit a camp report.", "info");
      this.navigateTo("login");
      return;
    }
    if (user.role === "admin") {
      this.showToast("Reports are submitted by Cadets and reviewed in the Admin Portal.", "info");
      return;
    }

    this.pendingReportPhotoBase64 = null;
    this.pendingReportFileData = null;
    this.pendingReportFileName = "";

    const previewBox = document.getElementById("report-photo-preview-box");
    if (previewBox) previewBox.style.display = "none";

    const docPreview = document.getElementById("report-doc-preview");
    if (docPreview) {
      docPreview.style.display = "none";
      docPreview.textContent = "";
    }

    const form = document.getElementById("report-submission-form");
    if (form) form.reset();

    const resubmitInput = document.getElementById("report-resubmit-id");
    if (resubmitInput) resubmitInput.value = resubmitReportId || "";

    const modalTitle = document.getElementById("modal-submit-report-title");
    if (modalTitle) {
      modalTitle.innerHTML = resubmitReportId
        ? `<i class="fa-solid fa-rotate"></i> Re-submit Camp Report (Photo / File)`
        : `<i class="fa-solid fa-file-arrow-up"></i> Submit Camp Report (Photo / File)`;
    }

    const customWrap = document.getElementById("report-custom-camp-wrap");
    if (customWrap) customWrap.style.display = "none";

    if (resubmitReportId) {
      const rep = (this.store.data.reports || []).find(r => r.id === resubmitReportId);
      if (rep) {
        preSelectedCamp = rep.campName;
        const typeSel = document.getElementById("report-type-select");
        if (typeSel) typeSel.value = rep.reportType;
      }
    }

    if (preSelectedCamp) {
      const campSelect = document.getElementById("report-camp-select");
      if (campSelect) {
        const hasOption = Array.from(campSelect.options).some(o => o.value === preSelectedCamp);
        if (hasOption) {
          campSelect.value = preSelectedCamp;
        } else {
          campSelect.value = "__CUSTOM__";
          if (customWrap) customWrap.style.display = "block";
          const customInput = document.getElementById("report-custom-camp");
          if (customInput) customInput.value = preSelectedCamp;
        }
      }
    }

    this.openModal("modal-submit-report");
  }

  handleReportImageFileSelect(event) {
    const file = event.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = e => {
      this.pendingReportPhotoBase64 = e.target.result;
      const previewBox = document.getElementById("report-photo-preview-box");
      const previewImg = document.getElementById("report-photo-preview-img");
      if (previewBox && previewImg) {
        previewImg.src = e.target.result;
        previewBox.style.display = "block";
      }
    };
    reader.readAsDataURL(file);
  }

  handleReportDocFileSelect(event) {
    const file = event.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = e => {
      this.pendingReportFileData = e.target.result;
      this.pendingReportFileName = file.name;
      const docPreview = document.getElementById("report-doc-preview");
      if (docPreview) {
        docPreview.innerHTML = `<i class="fa-solid fa-file-circle-check"></i> Attached File: ${file.name}`;
        docPreview.style.display = "block";
      }
    };
    reader.readAsDataURL(file);
  }

  handleReportImageUrlInput(url) {
    if (url && url.startsWith("http")) {
      const previewBox = document.getElementById("report-photo-preview-box");
      const previewImg = document.getElementById("report-photo-preview-img");
      if (previewBox && previewImg) {
        previewImg.src = url;
        previewBox.style.display = "block";
      }
    }
  }

  async handleReportFormSubmit(event) {
    event.preventDefault();
    const user = this.store.currentUser;
    if (!user) return;

    let campName = document.getElementById("report-camp-select").value;
    if (campName === "__CUSTOM__") {
      campName = (document.getElementById("report-custom-camp")?.value || "").trim();
      if (!campName) {
        this.showToast("Please enter the camp name.", "error");
        return;
      }
    }

    const reportType = document.getElementById("report-type-select").value;
    const urlInput = (document.getElementById("report-photo-url")?.value || "").trim();
    const reportPhotoUrl = this.pendingReportPhotoBase64 || urlInput;
    const reportFileData = this.pendingReportFileData || "";
    const reportFileName = this.pendingReportFileName || "";
    const resubmitId = (document.getElementById("report-resubmit-id")?.value || "").trim();

    if (!reportPhotoUrl && !reportFileData) {
      this.showToast("Please upload a report photo, attach a report file, or provide an image URL.", "error");
      return;
    }

    const submitBtn = event.target.querySelector('button[type="submit"]');
    this.setBusy(submitBtn, true, "Uploading...");
    const res = resubmitId
      ? await this.store.resubmitCampReport(resubmitId, { campName, reportType, reportPhotoUrl, reportFileName, reportFileData })
      : await this.store.submitCampReport({ campName, reportType, reportPhotoUrl, reportFileName, reportFileData });
    this.setBusy(submitBtn, false);
    if (!res.success) {
      this.showToast(res.message, "error");
      return;
    }
    this.showToast(
      resubmitId ? "Report re-submitted for Officer verification." : "Report submitted to the Associate NCC Officer.",
      "success"
    );

    this.populateCampDropdowns();
    this.updateHeaderAuth();
    this.closeModal("modal-submit-report");
  }

  openMyReportsModal() {
    const user = this.store.currentUser;
    if (!user || user.role === "admin") {
      this.showToast("Sign in as a Cadet to view your submitted reports.", "info");
      return;
    }

    const body = document.getElementById("modal-my-reports-body");
    if (!body) return;

    const myReports = (this.store.data.reports || []).filter(
      r => r.regimentalNo.toLowerCase() === (user.regimentalNo || "").toLowerCase()
    );

    if (myReports.length === 0) {
      body.innerHTML = `
        <div style="text-align: center; padding: 2.5rem;">
          <i class="fa-solid fa-folder-open" style="font-size: 2.5rem; color: #94a3b8; margin-bottom: 0.75rem;"></i>
          <p style="color: var(--navy-deep); font-weight: 700;">You have not submitted any camp reports yet.</p>
          <button class="btn btn-primary btn-sm" style="margin-top: 1rem;" onclick="app.closeModal('modal-my-reports'); app.openSubmitReportModal();">
            <i class="fa-solid fa-file-arrow-up"></i> Submit Report Now
          </button>
        </div>
      `;
    } else {
      body.innerHTML = myReports
        .map(r => {
          const isApproved = r.status === "Approved";
          const needsResubmit = r.status === "Resubmission Requested";
          return `
            <div class="report-card" style="margin-bottom: 1rem;">
              <div class="report-top-row">
                <div>
                  <h4 style="font-size: 1.05rem; color: var(--navy-deep);">${r.campName}</h4>
                  <div style="font-size: 0.82rem; color: var(--text-muted);">
                    ${r.reportType} &bull; Submitted: ${r.submissionDate}
                  </div>
                </div>
                <span class="activity-status-tag ${isApproved ? "Completed" : "Upcoming"}" style="${needsResubmit ? "background:#fee2e2;color:#b91c1c;" : ""}">
                  ${r.status}
                </span>
              </div>

              <div style="display: flex; gap: 1rem; align-items: center; flex-wrap: wrap; margin-bottom: 0.75rem;">
                ${r.reportPhotoUrl ? `
                  <img src="${r.reportPhotoUrl}" alt="${r.campName}" class="report-photo-thumb" style="width: 90px; height: 110px;" onclick="app.openReportLightbox('${r.id}')" />
                ` : ""}
                ${r.reportFileData ? `
                  <a href="${r.reportFileData}" download="${r.reportFileName || 'report-file'}" class="btn btn-sm btn-outline-dark">
                    <i class="fa-solid fa-file-arrow-down"></i> ${r.reportFileName || 'Download Attached File'}
                  </a>
                ` : ""}
              </div>

              ${!isApproved && r.adminRemarks ? `
                <div class="report-admin-feedback" style="background: #fef2f2; border-color: #fecaca; color: #991b1b;">
                  <strong><i class="fa-solid fa-triangle-exclamation"></i> Officer Remark (Re-submission Requested):</strong> ${r.adminRemarks}
                </div>
              ` : ""}

              ${needsResubmit ? `
                <div style="text-align: right; margin-top: 0.75rem;">
                  <button class="btn btn-sm btn-gold" onclick="app.closeModal('modal-my-reports'); app.openSubmitReportModal('', '${r.id}');">
                    <i class="fa-solid fa-rotate"></i> Re-submit Report
                  </button>
                </div>
              ` : ""}
            </div>
          `;
        })
        .join("");
    }

    this.openModal("modal-my-reports");
  }

  // --- PAGE 7: ADMIN PORTAL ---

  renderAdminPortal() {
    const user = this.store.currentUser;
    const isAdmin = !!user && user.role === "admin";
    const isLeader = !isAdmin && this.store.canMarkAttendance();
    const guard = document.getElementById("admin-auth-guard");
    const content = document.getElementById("admin-portal-content");
    if (!isAdmin && !isLeader) {
      if (guard) guard.style.display = "block";
      if (content) content.style.display = "none";
      return;
    }
    if (guard) guard.style.display = "none";
    if (content) content.style.display = "block";

    // Cadet leaders only get the attendance register; the Officer gets everything
    const show = (id, on) => { const el = document.getElementById(id); if (el) el.style.display = on ? "" : "none"; };
    show("admin-banner", isAdmin);
    show("leader-banner", isLeader);
    ["admin-section-cadets", "admin-section-achievements", "admin-section-changes",
     "admin-section-reports", "admin-section-logs", "admin-section-join"].forEach(id => show(id, isAdmin));

    this.renderAdminAttendanceRoster();
    if (isAdmin) {
      this.renderAdminCadetManagement();
      this.renderAdminAchievements();
      this.renderAdminChangeRequests();
      this.renderAdminJoin();
      this.renderAdminReports();
      this.renderAdminActivityLogs();
    }
  }

  // --- Achievement approvals (Officer) ---

  filterAdminAchievements(filter, btnEl) {
    this.adminAchievementFilter = filter;
    document.querySelectorAll("[data-ach-filter]").forEach(b => b.classList.remove("active"));
    if (btnEl) btnEl.classList.add("active");
    this.renderAdminAchievements();
  }

  renderAdminAchievements() {
    const container = document.getElementById("admin-achievements-container");
    if (!container) return;
    const all = this.store.data.achievements || [];
    const pending = all.filter(a => a.status === "Pending Review").length;
    const badge = document.getElementById("ach-pending-count");
    if (badge) {
      badge.textContent = pending;
      badge.style.display = pending ? "inline-block" : "none";
    }

    const f = this.adminAchievementFilter;
    const list = f === "All" ? all : all.filter(a => a.status === f);
    if (!list.length) {
      container.innerHTML = `
        <div style="background: #ffffff; padding: 2.5rem; text-align: center; border-radius: var(--radius-lg); border: 1px solid var(--border-light);">
          <i class="fa-solid fa-trophy" style="font-size: 2.2rem; color: #94a3b8; margin-bottom: 0.75rem;"></i>
          <p style="color: var(--navy-deep); font-weight: 700;">No achievements under: ${f}</p>
        </div>`;
      return;
    }
    container.innerHTML = list.map(a => `
      <div class="report-card">
        <div class="report-top-row">
          <div class="report-cadet-info">
            <h4>${a.title}</h4>
            <div style="font-size: 0.82rem; color: var(--text-muted);">
              ${a.kind === "Camp" ? "Camp Attended" : "Award / Medal"} &bull; ${this.cadetChip(a.regimentalNo, a.cadetName)} (<span class="regimental-code">${a.regimentalNo}</span>)
              &bull; Submitted ${a.createdAt}${a.achievedOn ? ` &bull; Date: ${a.achievedOn}` : ""}
            </div>
          </div>
          <span class="achv-pill ${a.status === "Pending Review" ? "" : a.status}">${a.status}</span>
        </div>
        ${a.description ? `<div class="report-summary-text" style="margin-bottom: 0.75rem;">${a.description}</div>` : ""}
        ${a.proofUrl ? `
          <a href="${a.proofUrl}" target="_blank" rel="noopener" style="display: inline-block; margin-bottom: 0.75rem;">
            <img src="${a.proofUrl}" alt="Proof" class="report-photo-thumb" style="width: 110px; height: 90px;" />
          </a>` : ""}
        ${a.status === "Rejected" && a.adminRemarks ? `<div class="report-admin-feedback"><strong>Remark:</strong> ${a.adminRemarks}</div>` : ""}
        ${a.status === "Pending Review" ? `
          <div style="display: flex; gap: 0.5rem; justify-content: flex-end;">
            <button class="btn btn-sm btn-primary" onclick="app.approveAchievement('${a.id}')"><i class="fa-solid fa-check"></i> Approve &amp; Publish</button>
            <button class="btn btn-sm btn-outline-dark" onclick="app.rejectAchievement('${a.id}')"><i class="fa-solid fa-xmark"></i> Reject</button>
          </div>` : ""}
      </div>`).join("");
  }

  async approveAchievement(id) {
    const res = await this.store.reviewAchievement(id, "Approved");
    if (res.success) {
      this.showToast("Achievement approved and published.", "success");
      this.populateCampDropdowns();
      this.populateAwardDropdowns();
      this.updateHeaderAuth();
      this.renderAdminAchievements();
      this.renderAdminActivityLogs();
    } else {
      this.showToast(res.message, "error");
    }
  }

  async rejectAchievement(id) {
    const remark = prompt("Reason for rejecting this achievement (shown to the cadet):", "");
    if (remark === null) return;
    const res = await this.store.reviewAchievement(id, "Rejected", remark.trim());
    if (res.success) {
      this.showToast("Achievement rejected.", "info");
      this.updateHeaderAuth();
      this.renderAdminAchievements();
      this.renderAdminActivityLogs();
    } else {
      this.showToast(res.message, "error");
    }
  }

  // --- Name / Regimental No. change requests (Officer) ---

  renderAdminChangeRequests() {
    const tbody = document.getElementById("admin-change-requests-body");
    if (!tbody) return;
    const all = [...(this.store.data.changeRequests || [])]
      .sort((a, b) => (a.status === "Pending" ? 0 : 1) - (b.status === "Pending" ? 0 : 1));
    const pending = all.filter(r => r.status === "Pending").length;
    const badge = document.getElementById("change-pending-count");
    if (badge) {
      badge.textContent = pending;
      badge.style.display = pending ? "inline-block" : "none";
    }
    if (!all.length) {
      tbody.innerHTML = `<tr><td colspan="7" style="text-align: center; padding: 1.5rem; color: var(--text-muted);">No change requests.</td></tr>`;
      return;
    }
    tbody.innerHTML = all.map(r => `
      <tr>
        <td style="white-space: nowrap;">${r.createdAt}</td>
        <td>${this.cadetChip(r.regimentalNo, r.cadetName)}</td>
        <td>${r.field === "name" ? "Full Name" : "Regimental No."}</td>
        <td>${r.oldValue}</td>
        <td><strong>${r.newValue}</strong></td>
        <td><span class="achv-pill ${r.status === "Pending" ? "" : r.status}">${r.status}</span></td>
        <td>
          ${r.status === "Pending" ? `
            <button class="btn btn-sm btn-primary" onclick="app.approveChangeRequest('${r.id}')"><i class="fa-solid fa-check"></i> Approve</button>
            <button class="btn btn-sm btn-outline-dark" onclick="app.rejectChangeRequest('${r.id}')"><i class="fa-solid fa-xmark"></i> Reject</button>
          ` : (r.adminRemarks || "—")}
        </td>
      </tr>`).join("");
  }

  async approveChangeRequest(id) {
    const req = (this.store.data.changeRequests || []).find(r => r.id === id);
    if (!req) return;
    if (!confirm(`Change ${req.field === "name" ? "Full Name" : "Regimental Number"} of ${window.nccUnesc(req.cadetName)} to "${window.nccUnesc(req.newValue)}"? This updates all of their records.`)) return;
    const res = await this.store.decideProfileChange(id, true);
    if (res.success) {
      this.showToast("Change approved and applied to all records.", "success");
      this.updateHeaderAuth();
      this.renderAdminPortal();
    } else {
      this.showToast(res.message, "error");
    }
  }

  async rejectChangeRequest(id) {
    const remark = prompt("Reason for rejecting (shown to the cadet):", "");
    if (remark === null) return;
    const res = await this.store.decideProfileChange(id, false, remark.trim());
    if (res.success) {
      this.showToast("Request rejected.", "info");
      this.updateHeaderAuth();
      this.renderAdminChangeRequests();
    } else {
      this.showToast(res.message, "error");
    }
  }

  // "1st Year", "2nd Year"... counted automatically from the date the cadet joined (to completion for alumni)
  nccYear(cadet) {
    const startStr = (cadet.createdAt || "").slice(0, 10) || `${cadet.joinYear || new Date().getFullYear()}-01-01`;
    const start = new Date(startStr);
    const end = cadet.alumni && cadet.completedOn ? new Date(cadet.completedOn) : new Date();
    const auto = Math.max(0, Math.floor((end - start) / (365.25 * 86400000))) + 1;
    // NCC runs for three years: Officer's choice wins, automatic count never goes past 3
    const years = [1, 2, 3].includes(cadet.nccYear) ? cadet.nccYear : Math.min(3, Math.max(1, auto));
    const suffix = { 1: "st", 2: "nd", 3: "rd" }[years];
    return { years, label: `${years}${suffix} Year`, manual: [1, 2, 3].includes(cadet.nccYear) };
  }

  renderAdminCadetManagement() {
    const tbody = document.getElementById("admin-cadet-management-body");
    if (!tbody) return;

    const cadets = this.store.data.cadets || [];
    const ranks = this.store.data.ranksList || [
      "Cadet (Cdt)",
      "Leading Cadet (LCdt)",
      "Petty Officer Cadet (PO Cdt)",
      "Cadet Captain (CC)",
      "Senior Cadet Captain (SCC)"
    ];

    if (cadets.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" style="text-align: center; padding: 2rem;">No cadets enrolled.</td></tr>`;
      return;
    }

    tbody.innerHTML = cadets
      .map((cadet, idx) => {
        const rankOptions = ranks.includes(cadet.rank) ? ranks : [cadet.rank, ...ranks];
        const yr = this.nccYear(cadet);
        return `
          <tr>
            <td>${idx + 1}</td>
            <td><span class="regimental-code">${cadet.regimentalNo}</span></td>
            <td style="color: var(--navy-deep);">${this.cadetChip(cadet.regimentalNo, cadet.name)}</td>
            <td style="color: var(--text-muted);">${cadet.division}</td>
            <td style="color: var(--navy-deep); white-space: nowrap;">
              ${cadet.alumni
                ? `<span class="achv-pill Approved">Commissioned</span><div style="font-size: 0.75rem; color: var(--text-muted);">Completed after ${yr.years} yr${yr.years > 1 ? "s" : ""}${cadet.commissionedAs ? ` &bull; ${cadet.commissionedAs}` : ""}</div>`
                : `<select
                    class="form-control"
                    style="padding: 0.35rem 0.6rem; font-size: 0.85rem; min-width: 110px;"
                    title="Year in NCC (1st to 3rd year)"
                    onchange="app.handleAdminYearChange('${cadet.regimentalNo}', this.value)"
                  >
                    ${[1, 2, 3].map(n => `<option value="${n}" ${n === yr.years ? "selected" : ""}>${n}${["st", "nd", "rd"][n - 1]} Year</option>`).join("")}
                  </select>`}
            </td>
            <td>
              <select
                class="form-control"
                style="padding: 0.35rem 0.6rem; font-size: 0.85rem; min-width: 210px;"
                ${cadet.alumni ? "disabled" : ""}
                onchange="app.handleAdminRankChange('${cadet.regimentalNo}', this.value)"
              >
                ${rankOptions.map(r => `<option value="${r}" ${r === cadet.rank ? "selected" : ""}>${r}</option>`).join("")}
              </select>
            </td>
            <td>
              ${cadet.alumni ? `
                <button type="button" class="btn btn-sm btn-outline-dark" onclick="app.handleAdminReinstate('${cadet.regimentalNo}')" title="Allow this cadet to log in again">
                  <i class="fa-solid fa-rotate-left"></i> Reinstate
                </button>
              ` : `
                <button type="button" class="btn btn-sm btn-outline-dark" onclick="app.handleAdminCompleteNCC('${cadet.regimentalNo}')" title="Cadet has completed NCC: login is disabled, records are kept">
                  <i class="fa-solid fa-ship"></i> Commission
                </button>
              `}
              <button
                type="button"
                class="btn btn-sm btn-danger"
                onclick="app.handleAdminRemoveCadet('${cadet.regimentalNo}')"
              >
                <i class="fa-solid fa-user-minus"></i> Remove Cadet
              </button>
            </td>
          </tr>
        `;
      })
      .join("");
  }

  handleAdminYearChange(regimentalNo, year) {
    const res = this.store.setCadetYear(regimentalNo, year);
    if (res.success) {
      this.showToast(`Year in NCC set to ${year}${["st", "nd", "rd"][year - 1]} Year for ${regimentalNo}.`, "success");
      this.renderAdminCadetManagement();
      this.renderAdminActivityLogs();
    } else {
      this.showToast(res.message, "error");
      this.renderAdminCadetManagement();
    }
  }

  handleAdminRankChange(regimentalNo, newRank) {
    const res = this.store.updateCadetRank(regimentalNo, newRank);
    if (res.success) {
      this.showToast(`Rank updated to ${newRank} for ${regimentalNo}.`, "success");
      this.renderAdminAttendanceRoster();
      this.renderAdminActivityLogs();
    } else {
      this.showToast(res.message, "error");
    }
  }

  handleAdminRemoveCadet(regimentalNo) {
    const found = this.store.data.cadets.find(c => c.regimentalNo.toLowerCase() === regimentalNo.toLowerCase());
    const cadetName = found ? window.nccUnesc(found.name) : regimentalNo;
    if (!confirm(`Remove cadet ${cadetName} (${regimentalNo}) from Chanakya University NCC Naval Wing?`)) {
      return;
    }
    const res = this.store.removeCadet(regimentalNo);
    if (res.success) {
      this.showToast(`Cadet ${cadetName} removed from sub-unit.`, "success");
      this.renderAdminCadetManagement();
      this.renderAdminAttendanceRoster();
      this.renderAdminActivityLogs();
      this.renderHome();
    } else {
      this.showToast(res.message, "error");
    }
  }

  // Cadet completed NCC ("commissioned"): login disabled, camps / awards stay on record
  async handleAdminCompleteNCC(regimentalNo) {
    const cadet = this.store.data.cadets.find(c => c.regimentalNo.toLowerCase() === regimentalNo.toLowerCase());
    if (!cadet) return;
    const name = window.nccUnesc(cadet.name);
    const detail = prompt(
      `Commission ${name} (mark NCC as completed).\n\n` +
      `- ${name} will no longer be able to log in.\n` +
      `- Camps attended, awards & medals stay on record and keep showing.\n` +
      `- They are removed from the attendance roster.\n\n` +
      `Optional: enter commission details (e.g. Sub Lieutenant, Indian Navy), then press OK. Press Cancel to abort.`,
      ""
    );
    if (detail === null) return;
    const res = await this.store.setCadetAlumni(regimentalNo, true, detail.trim());
    if (res.success) {
      this.showToast(`${name} has completed NCC. Login disabled; records kept.`, "success");
      this.renderAdminPortal();
      this.renderHome();
    } else {
      this.showToast(res.message, "error");
    }
  }

  async handleAdminReinstate(regimentalNo) {
    const cadet = this.store.data.cadets.find(c => c.regimentalNo.toLowerCase() === regimentalNo.toLowerCase());
    if (!cadet) return;
    const name = window.nccUnesc(cadet.name);
    if (!confirm(`Reinstate ${name} as an active cadet? They will be able to log in again.`)) return;
    const res = await this.store.setCadetAlumni(regimentalNo, false);
    if (res.success) {
      this.showToast(`${name} reinstated.`, "success");
      this.renderAdminPortal();
      this.renderHome();
    } else {
      this.showToast(res.message, "error");
    }
  }

  getSelectedAttendanceDate() {
    const input = document.getElementById("admin-attendance-date");
    return (input && input.value) ? input.value : this.localToday();
  }

  renderAdminAttendanceRoster() {
    const tbody = document.getElementById("admin-attendance-roster-body");
    if (!tbody) return;

    const dateStr = this.getSelectedAttendanceDate();
    const presentEntries = this.store.getAttendanceForDate(dateStr);
    const presentSet = new Set(presentEntries.map(e => e.regimentalNo.toLowerCase()));

    const cadets = this.store.activeCadets();
    if (cadets.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" style="text-align: center; padding: 2rem;">No cadets enrolled yet.</td></tr>`;
      return;
    }

    tbody.innerHTML = cadets
      .map((cadet, idx) => {
        const isPresent = presentSet.has(cadet.regimentalNo.toLowerCase());
        return `
          <tr>
            <td>${idx + 1}</td>
            <td><span class="regimental-code">${cadet.regimentalNo}</span></td>
            <td style="color: var(--navy-deep);">${this.cadetChip(cadet.regimentalNo, cadet.name)}</td>
            <td style="color: var(--text-muted);">${cadet.rank}</td>
            <td style="color: var(--text-muted);">${cadet.division}</td>
            <td>
              ${isPresent
                ? `<span style="color: #059669; font-weight: 700; background: #dcfce7; padding: 0.2rem 0.6rem; border-radius: 4px; font-size: 0.8rem;"><i class="fa-solid fa-check"></i> Present</span>`
                : `<span style="color: #b91c1c; font-weight: 700; background: #fee2e2; padding: 0.2rem 0.6rem; border-radius: 4px; font-size: 0.8rem;"><i class="fa-solid fa-xmark"></i> Absent</span>`
              }
            </td>
            <td>
              <div style="display: flex; gap: 0.4rem;">
                <button
                  type="button"
                  class="btn btn-sm att-btn-present ${isPresent ? "active" : ""}"
                  onclick="app.markCadetAttendance('${cadet.regimentalNo}', true)"
                >
                  <i class="fa-solid fa-check"></i> Present
                </button>
                <button
                  type="button"
                  class="btn btn-sm att-btn-absent ${!isPresent ? "active" : ""}"
                  onclick="app.markCadetAttendance('${cadet.regimentalNo}', false)"
                >
                  <i class="fa-solid fa-xmark"></i> Absent
                </button>
              </div>
            </td>
          </tr>
        `;
      })
      .join("");
  }

  markCadetAttendance(regimentalNo, isPresent) {
    const dateStr = this.getSelectedAttendanceDate();
    const res = this.store.setCadetAttendance(regimentalNo, isPresent, dateStr);
    if (!res.success) {
      this.showToast(res.message, "error");
      return;
    }
    this.renderAdminAttendanceRoster();
    this.renderAdminActivityLogs();
    this.updateHeaderAuth();
    this.renderHome();
    this.showToast(`${regimentalNo} marked ${isPresent ? "Present" : "Absent"} for ${dateStr}.`, "success");
  }

  handleMarkAllPresent() {
    const dateStr = this.getSelectedAttendanceDate();
    this.store.markAllPresent(dateStr);
    this.renderAdminAttendanceRoster();
    this.updateHeaderAuth();
    this.renderHome();
    this.showToast(`All Chanakya University cadets marked Present for ${dateStr}.`, "success");
  }

  handleClearAttendance() {
    const dateStr = this.getSelectedAttendanceDate();
    if (!confirm(`Clear all marked attendance for ${dateStr}?`)) return;
    this.store.clearAttendanceForDate(dateStr);
    this.renderAdminAttendanceRoster();
    this.updateHeaderAuth();
    this.renderHome();
    this.showToast(`Attendance cleared for ${dateStr}.`, "info");
  }

  filterAdminReports(filterStatus, btnEl) {
    this.adminReportFilter = filterStatus;
    document.querySelectorAll("[data-report-filter]").forEach(b => b.classList.remove("active"));
    if (btnEl) btnEl.classList.add("active");
    this.renderAdminReports();
  }

  renderAdminReports() {
    const container = document.getElementById("admin-reports-container");
    if (!container) return;

    const reports = this.store.data.reports || [];
    const filter = this.adminReportFilter;
    const filtered = filter === "All" ? reports : reports.filter(r => r.status === filter);

    if (filtered.length === 0) {
      container.innerHTML = `
        <div style="background: #ffffff; padding: 3rem; text-align: center; border-radius: var(--radius-lg); border: 1px solid var(--border-light);">
          <i class="fa-solid fa-file-circle-check" style="font-size: 2.5rem; color: #94a3b8; margin-bottom: 0.75rem;"></i>
          <p style="color: var(--navy-deep); font-weight: 700;">No report photos under status: ${filter}</p>
        </div>
      `;
      return;
    }

    container.innerHTML = filtered
      .map(rep => {
        const isApproved = rep.status === "Approved";
        const needsResubmit = rep.status === "Resubmission Requested";
        return `
          <div class="report-card">
            <div class="report-top-row">
              <div class="report-cadet-info">
                <h4>${this.cadetChip(rep.regimentalNo, rep.cadetName)} <span class="regimental-code" style="font-size: 0.85rem;">${rep.regimentalNo}</span></h4>
                <div style="font-size: 0.85rem; color: var(--text-muted); margin-top: 0.2rem;">
                  <i class="fa-solid fa-tents"></i> <strong>Camp:</strong> ${rep.campName} &bull;
                  <i class="fa-solid fa-tag"></i> <strong>Type:</strong> ${rep.reportType} &bull;
                  <i class="fa-regular fa-calendar"></i> Submitted: ${rep.submissionDate}
                </div>
              </div>
              <div>
                <span class="activity-status-tag ${isApproved ? "Completed" : "Upcoming"}" style="${needsResubmit ? "background:#fee2e2;color:#b91c1c;" : ""}">
                  ${isApproved ? '<i class="fa-solid fa-circle-check"></i>' : (needsResubmit ? '<i class="fa-solid fa-rotate"></i>' : '<i class="fa-regular fa-clock"></i>')} ${rep.status}
                </span>
              </div>
            </div>

            <div class="report-content-body">
              <div class="report-photo-box">
                ${rep.reportPhotoUrl ? `
                  <img
                    src="${rep.reportPhotoUrl}"
                    alt="Report Photo by ${rep.cadetName}"
                    class="report-photo-thumb"
                    onclick="app.openReportLightbox('${rep.id}')"
                  />
                ` : ""}
                <div style="flex: 1; min-width: 220px;">
                  <div style="font-weight: 700; color: var(--navy-deep); margin-bottom: 0.45rem;">
                    <i class="fa-solid fa-paperclip"></i> Submitted Report Attachments
                  </div>
                  <div style="display: flex; gap: 0.6rem; flex-wrap: wrap;">
                    ${rep.reportPhotoUrl ? `
                      <button type="button" class="btn btn-sm btn-outline-dark" onclick="app.openReportLightbox('${rep.id}')">
                        <i class="fa-solid fa-magnifying-glass-plus"></i> View Report Photo
                      </button>
                    ` : ""}
                    ${rep.reportFileData ? `
                      <a href="${rep.reportFileData}" download="${rep.reportFileName || 'camp-report-file'}" class="btn btn-sm btn-primary">
                        <i class="fa-solid fa-file-arrow-down"></i> Download File (${rep.reportFileName || 'Attachment'})
                      </a>
                    ` : ""}
                  </div>
                </div>
              </div>

              ${!isApproved && rep.adminRemarks ? `
                <div class="report-admin-feedback" style="background: #fef2f2; border-color: #fecaca; color: #991b1b;">
                  <strong><i class="fa-solid fa-comment-dots"></i> Remark for Re-submission:</strong> ${rep.adminRemarks}
                </div>
              ` : ""}
            </div>

            <div style="display: flex; gap: 0.75rem; justify-content: flex-end; align-items: center; border-top: 1px solid var(--border-light); padding-top: 0.75rem; flex-wrap: wrap;">
              <button onclick="app.handleDeleteReport('${rep.id}')" class="btn btn-sm btn-danger">
                <i class="fa-solid fa-trash"></i> Delete Report
              </button>
              ${!isApproved ? `
                <button onclick="app.requestReportResubmission('${rep.id}')" class="btn btn-sm btn-outline-dark">
                  <i class="fa-solid fa-rotate"></i> Add Remark &amp; Ask Re-submit
                </button>
                <button onclick="app.approveReport('${rep.id}')" class="btn btn-sm btn-primary">
                  <i class="fa-solid fa-check-double"></i> Verify &amp; Approve
                </button>
              ` : ""}
            </div>
          </div>
        `;
      })
      .join("");
  }

  handleDeleteReport(reportId) {
    if (!confirm("Delete this submitted camp report?")) return;
    const res = this.store.deleteReport(reportId);
    if (res.success) {
      this.showToast("Report deleted.", "success");
      this.renderAdminReports();
      this.renderAdminActivityLogs();
    } else {
      this.showToast(res.message, "error");
    }
  }

  approveReport(reportId) {
    // Approved reports have NO remark
    this.store.reviewReport(reportId, "Approved", "");
    this.showToast("Report verified and approved (no remarks).", "success");
    this.renderAdminReports();
    this.renderAdminActivityLogs();
  }

  requestReportResubmission(reportId) {
    const remark = prompt("Enter remark for cadet explaining why they must re-submit this report:", "Please upload a clearer photo or complete signed file.");
    if (remark !== null && remark.trim() !== "") {
      this.store.reviewReport(reportId, "Resubmission Requested", remark.trim());
      this.showToast("Remark sent and re-submission requested from cadet.", "info");
      this.renderAdminReports();
      this.renderAdminActivityLogs();
    } else if (remark !== null) {
      this.showToast("Please enter a remark when requesting re-submission.", "error");
    }
  }

  toggleAdminLogsShowAll() {
    this.adminLogsShowAll = !this.adminLogsShowAll;
    this.renderAdminActivityLogs();
  }

  filterAdminActivityLogs(typeFilter, btnEl) {
    this.adminActivityFilter = typeFilter;
    document.querySelectorAll("[data-actlog-filter]").forEach(b => b.classList.remove("active"));
    if (btnEl) btnEl.classList.add("active");
    this.renderAdminActivityLogs();
  }

  renderAdminActivityLogs() {
    const tbody = document.getElementById("admin-activity-logs-body");
    if (!tbody) return;

    const logs = this.store.data.activityLogs || [];
    const filter = this.adminActivityFilter || "All";
    const filtered =
      filter === "All"
        ? logs
        : filter === "Report Photo Submitted"
          ? logs.filter(l => l.type.includes("Report") || l.type.includes("Resubmission"))
          : logs.filter(l => l.type === filter);

    const footer = document.getElementById("admin-logs-footer");
    const LIMIT = 5;
    const showAll = !!this.adminLogsShowAll;

    if (filtered.length === 0) {
      tbody.innerHTML = `<tr><td colspan="5" style="text-align: center; padding: 2rem; color: var(--text-muted);">No cadet activities recorded under "${filter}".</td></tr>`;
      if (footer) footer.innerHTML = "";
      return;
    }

    const visible = showAll ? filtered : filtered.slice(0, LIMIT);
    if (footer) {
      footer.innerHTML = filtered.length > LIMIT
        ? `<span style="color: var(--text-muted); font-size: 0.85rem;">Showing ${visible.length} of ${filtered.length} records</span>
           <button type="button" class="btn btn-sm btn-outline-dark" onclick="app.toggleAdminLogsShowAll()">
             <i class="fa-solid ${showAll ? "fa-chevron-up" : "fa-list"}"></i> ${showAll ? "Show Latest 5" : "View All"}
           </button>`
        : `<span style="color: var(--text-muted); font-size: 0.85rem;">Showing all ${filtered.length} record${filtered.length > 1 ? "s" : ""}</span>`;
    }

    tbody.innerHTML = visible
      .map(
        log => `
        <tr>
          <td style="color: var(--text-muted); white-space: nowrap;"><i class="fa-regular fa-clock"></i> ${log.timestamp}</td>
          <td><span class="regimental-code">${log.regimentalNo}</span></td>
          <td style="color: var(--navy-deep);">${this.cadetChip(log.regimentalNo, log.cadetName)}</td>
          <td><span class="activity-category-tag">${log.type}</span></td>
          <td style="color: var(--text-main);">
            <strong>${log.title}</strong>
            <div style="font-size: 0.8rem; color: var(--text-muted);">${log.details || ""}</div>
          </td>
        </tr>
      `
      )
      .join("");
  }

  exportStrengthCSV() {
    const dateStr = this.getSelectedAttendanceDate();
    const list = this.store.getAttendanceForDate(dateStr);
    if (list.length === 0) {
      this.showToast(`No cadets marked Present for ${dateStr}.`, "info");
      return;
    }

    let csvContent = "data:text/csv;charset=utf-8,";
    csvContent += "Index,Regimental Number,Cadet Name,Rank,Division,Marked By,Date,Status\n";

    list.forEach((e, idx) => {
      csvContent += `${idx + 1},"${e.regimentalNo}","${e.name}","${e.rank}","${e.division}","${e.markedBy}","${e.date}","${e.status}"\n`;
    });

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `Chanakya_University_NCC_Attendance_${dateStr}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    this.showToast("Attendance CSV exported.", "success");
  }

  // --- MODAL UTILITIES ---

  openModal(modalId) {
    const el = document.getElementById(modalId);
    if (el) el.classList.add("active");
  }

  closeModal(modalId) {
    const el = document.getElementById(modalId);
    if (el) el.classList.remove("active");
  }

  // --- TOAST NOTIFICATIONS ---

  showToast(message, type = "info") {
    const container = document.getElementById("toast-container");
    if (!container) return;

    const toast = document.createElement("div");
    toast.className = `toast ${type}`;

    let icon = "fa-circle-info";
    if (type === "success") icon = "fa-circle-check";
    if (type === "error") icon = "fa-triangle-exclamation";

    toast.innerHTML = `<i class="fa-solid ${icon}"></i> <span>${message}</span>`;
    container.appendChild(toast);

    setTimeout(() => {
      toast.style.opacity = "0";
      toast.style.transform = "translateX(100%)";
      toast.style.transition = "all 0.3s ease";
      setTimeout(() => toast.remove(), 300);
    }, 4000);
  }
}

document.addEventListener("DOMContentLoaded", () => {
  window.app = new App();
});
