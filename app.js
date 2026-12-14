(function () {
  const $ = (id) => document.getElementById(id);
  let report = { fetched_at: "", checked: 0, watch: 0, failed: 0, rows: [] };
  let entries = [];
  let byId = new Map();
  const PAGE_SIZE = 15;
  const NAME_LIMIT = 4;
  const NEXT_GRADE = { A: "B", B: "C", C: "D", D: "E", E: "F", F: "F" };
  const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
  const percentFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
  const scopes = ["all", "eus", "non-eus"];
  const sortKeys = ["component", "release", "chi", "next"];
  const filterChoices = {
    health: [..."ABCDEF", "unknown"],
    drop: ["passed", "soon", "later", "unknown"],
  };
  const defaults = {
    page: 1,
    scope: "all",
    release: "all",
    sort: "next",
    direction: "asc",
    health: "all",
    risk: "all",
    drop: "all",
    horizon: "all",
    search: "",
  };
  const dropLabels = {
    passed: "Drop date passed",
    soon: "Drops within 7 days",
    later: "Drops after 7 days",
    unknown: "No drop date",
  };
  const chiLabels = {
    soon: "C within 7 days",
    fortnight: "C in 8–14 days",
    later: "C after 14 days",
    unknown: "No predicted date",
  };

  let state = { ...defaults };
  let pageCount = 1;
  let renderedGroups = new Map();
  let dismissedNotice = null;

  function applyReport(next) {
    report = next;
    entries = report.rows.map(normalize);
    byId = new Map(entries.map((entry) => [entry.id, entry]));
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[char]));
  }

  function imageName(repository) {
    return String(repository || "").replace(/^openshift[45]\//, "");
  }

  function versionParts(tag) {
    return String(tag || "").replace(/^v/i, "").split(".").map((part) => parseInt(part, 10) || 0);
  }

  function releaseType(tag) {
    const parts = versionParts(tag);
    const minor = parts.length > 1 ? parts[1] : 0;
    return minor % 2 === 0 ? "eus" : "non-eus";
  }

  function splitComponent(name) {
    const text = String(name || "Unknown");
    const slash = text.indexOf(" / ");
    if (slash === -1) return { area: text, component: text };
    return { area: text.slice(0, slash), component: text.slice(slash + 3) };
  }

  function normalize(row, index) {
    const names = splitComponent(row.component);
    const days = row.days_left === null || row.days_left === undefined || row.days_left === ""
      ? null
      : Number(row.days_left);
    const finite = Number.isFinite(days) ? days : null;
    const nextAt = row.drop_on || null;
    return {
      id: "i" + index,
      area: names.area,
      component: names.component,
      repository: row.repository || "",
      release: row.tag || "",
      release_type: releaseType(row.tag),
      grade: row.grade || "",
      architectures: row.architectures || "",
      url: row.url || "",
      days_remaining: finite,
      next_at: nextAt,
      next_grade: finite === null || !nextAt ? null : (NEXT_GRADE[row.grade] || null),
    };
  }

  function memberLabel(entry) {
    return entry.component !== entry.area ? entry.component : imageName(entry.repository);
  }

  function showNotice(message, tone, dismissible) {
    if (dismissible === undefined) dismissible = true;
    if (!dismissible || message !== dismissedNotice) dismissedNotice = null;
    $("notice-message").textContent = message;
    $("notice").className = "alert alert-" + tone + " border" + (dismissible ? " alert-dismissible" : "");
    $("notice-close").hidden = !dismissible;
    $("notice").hidden = dismissible && message === dismissedNotice;
  }

  function readState() {
    const params = new URLSearchParams(location.search);
    state = { ...defaults };
    Object.keys(defaults).forEach((key) => {
      const value = params.get(key);
      if (value !== null) state[key] = value;
    });
    const page = Number(state.page);
    state.page = Number.isSafeInteger(page) && page > 0 ? page : 1;
    if (!scopes.includes(state.scope)) state.scope = "all";
    if (!sortKeys.includes(state.sort)) state.sort = defaults.sort;
    if (!["asc", "desc"].includes(state.direction)) state.direction = defaults.direction;
    Object.keys(filterChoices).forEach((key) => {
      state[key] = normalizeSelection(key, state[key]);
    });
    if (!["soon", "14days"].includes(state.risk)) state.risk = "all";
    if (state.horizon !== "14") state.horizon = "all";
    $("search").value = state.search;
  }

  function normalizeSelection(key, value) {
    const values = String(value).split(",");
    if (values.includes("all")) return "all";
    return filterChoices[key].filter((choice) => values.includes(choice)).join(",") || "all";
  }

  function saveState() {
    const params = new URLSearchParams();
    Object.entries(state).forEach(([key, value]) => {
      if (String(value) !== String(defaults[key])) params.set(key, value);
    });
    const next = params.size ? "?" + params.toString() : location.pathname;
    history.replaceState(null, "", next);
  }

  function dateLabel(value) {
    if (!value) return "";
    const date = new Date(String(value).length === 10 ? value + "T00:00:00Z" : value);
    if (Number.isNaN(date.valueOf())) return "";
    return new Intl.DateTimeFormat("en-GB", {
      day: "2-digit", month: "short", year: "numeric", timeZone: "UTC",
    }).format(date);
  }

  function scanLabel() {
    const date = new Date(report.fetched_at);
    if (Number.isNaN(date.valueOf())) return "Unknown scan time";
    return dateLabel(report.fetched_at) + " at " + date.toISOString().slice(11, 16) + " UTC";
  }

  function safeLink(url, label) {
    if (!url) return "";
    try {
      const parsed = new URL(url, location.origin);
      if (!["https:", "http:"].includes(parsed.protocol)) return "";
      return '<a href="' + escapeHtml(parsed.href) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(label) + "</a>";
    } catch {
      return "";
    }
  }

  function badge(grade) {
    const tone = grade === "A" ? "success" : grade === "B" ? "warning" : grade ? "danger" : "secondary";
    return '<span class="badge grade text-' + tone + '-emphasis bg-' + tone + '-subtle">' + escapeHtml(grade || "Unknown") + "</span>";
  }

  function releaseTypeLabel(type) {
    return { eus: "EUS", "non-eus": "Non-EUS" }[type] || "Unknown release type";
  }

  function dropCategory(entry) {
    const days = entry.days_remaining;
    if (days === null) return "unknown";
    if (days < 0) return "passed";
    if (days <= 7) return "soon";
    return "later";
  }

  function chiCategory(entry) {
    if (entry.grade !== "B") return null;
    const days = entry.days_remaining;
    if (days === null || days < 0) return "unknown";
    if (days <= 7) return "soon";
    if (days <= 14) return "fortnight";
    return "later";
  }

  function inScope(entry) {
    return state.scope === "all" || entry.release_type === state.scope;
  }

  function matches(entry) {
    if (!inScope(entry)) return false;
    if (state.release !== "all" && entry.release !== state.release) return false;
    if (state.health !== "all" && !state.health.split(",").includes(entry.grade || "unknown")) return false;
    if (state.drop !== "all" && !state.drop.split(",").includes(dropCategory(entry))) return false;
    if (state.horizon === "14" && (entry.days_remaining === null || entry.days_remaining < 0 || entry.days_remaining > 14)) return false;
    const riskDays = state.risk === "14days" ? 14 : 7;
    if (state.risk !== "all") {
      if (entry.grade !== "B" || entry.days_remaining === null || entry.days_remaining < 0 || entry.days_remaining > riskDays) {
        return false;
      }
    }
    const needle = state.search.trim().toLowerCase();
    if (!needle) return true;
    return [entry.component, entry.area, entry.release, entry.repository, imageName(entry.repository)]
      .join(" ")
      .toLowerCase()
      .includes(needle);
  }

  function releaseOptions(scoped) {
    const versions = [...new Set(scoped.map((entry) => entry.release))]
      .sort((a, b) => collator.compare(b.replace(/^v/i, ""), a.replace(/^v/i, "")));
    if (state.release !== "all" && !versions.includes(state.release)) {
      state.release = "all";
      state.page = 1;
      saveState();
    }
    const select = $("release");
    const nextValues = ["all"].concat(versions).join("|");
    if (select.dataset.values !== nextValues) {
      select.innerHTML = '<option value="all">All versions</option>' + versions.map((version) => {
        return '<option value="' + escapeHtml(version) + '">' + escapeHtml(version) + "</option>";
      }).join("");
      select.dataset.values = nextValues;
    }
    if (select.value !== state.release) select.value = state.release;
  }

  function sortValue(entry) {
    if (state.sort === "component") return entry.component;
    if (state.sort === "release") return entry.release.replace(/^v/i, "");
    if (state.sort === "chi") return entry.grade || null;
    if (!entry.next_at) return null;
    const value = Date.parse(entry.next_at.length === 10 ? entry.next_at + "T00:00:00Z" : entry.next_at);
    return Number.isNaN(value) ? null : value;
  }

  function compareEntries(a, b) {
    const left = sortValue(a);
    const right = sortValue(b);
    if (left == null && right != null) return 1;
    if (right == null && left != null) return -1;
    let comparison = 0;
    if (left != null) {
      comparison = typeof left === "number" ? left - right : collator.compare(left, right);
    }
    return comparison * (state.direction === "asc" ? 1 : -1) ||
      collator.compare(a.component, b.component) ||
      collator.compare(a.release, b.release) ||
      collator.compare(a.id, b.id);
  }

  function dayKey(value) {
    if (!value) return null;
    return String(value).slice(0, 10);
  }

  function groupEntries(list) {
    const groups = new Map();
    list.forEach((entry) => {
      const key = JSON.stringify([
        entry.area,
        entry.release_type,
        entry.grade,
        entry.next_grade,
        entry.days_remaining,
        dayKey(entry.next_at),
      ]);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(entry);
    });
    return [...groups.values()];
  }

  function transitionMarkup(entry) {
    if (entry.days_remaining === null || !entry.next_grade) {
      const text = entry.grade === "A" ? "No scheduled drop" : "No forecast available";
      return '<span class="text-body-secondary">' + text + "</span>";
    }
    const days = entry.days_remaining;
    let label;
    let tone = "";
    if (days < 0) {
      const count = Math.abs(days);
      label = entry.next_grade + " drop passed " + count + " day" + (count === 1 ? "" : "s") + " ago";
      tone = "text-danger";
    } else if (days === 0) {
      label = entry.next_grade + " drops today";
      tone = "text-warning-emphasis fw-semibold";
    } else {
      label = entry.next_grade + " in " + (days === 1 ? "1 day" : days + " days");
      if (days <= 7) tone = "text-warning-emphasis fw-semibold";
    }
    const date = entry.next_at ? '<div class="small text-body-secondary">' + escapeHtml(dateLabel(entry.next_at)) + "</div>" : "";
    return '<span class="' + tone + '">' + escapeHtml(label) + "</span>" + date;
  }

  function nameList(names) {
    const unique = [...new Set(names)].sort((a, b) => collator.compare(a, b));
    const shown = unique.slice(0, NAME_LIMIT);
    const extra = unique.length - shown.length;
    return shown.map((name) => "<span>" + escapeHtml(name) + "</span>").join("") +
      (extra ? '<span class="more">and ' + extra + " more</span>" : "");
  }

  function detailMarkup(entry) {
    const catalog = safeLink(entry.url, "Catalog");
    const catalogButton = catalog
      ? '<div class="health-catalog-action">' + catalog.replace("</a>", ' <span aria-hidden="true">↗</span></a>') + "</div>"
      : "";
    const arches = entry.architectures
      ? escapeHtml(entry.architectures)
      : "Unavailable";
    return '<section class="health-image-detail"><header class="health-detail-header"><h4>Image details</h4>' + catalogButton + "</header>" +
      '<dl class="health-image-metadata">' +
      '<div class="health-meta-repository"><dt>Repository</dt><dd><code>' + escapeHtml(entry.repository || "Unavailable") + "</code></dd></div>" +
      "<div><dt>Release</dt><dd><code>" + escapeHtml(entry.release || "Unavailable") + "</code></dd></div>" +
      "<div><dt>Architectures</dt><dd>" + arches + "</dd></div>" +
      "<div><dt>CHI grade</dt><dd>" + badge(entry.grade) + "</dd></div>" +
      '<div class="health-meta-digest"><dt>Next degradation</dt><dd>' + transitionMarkup(entry) + "</dd></div>" +
      "</dl></section>";
  }

  function rowMarkup(entry) {
    const subtitle = entry.component !== entry.area ? entry.area : imageName(entry.repository);
    const link = safeLink(entry.url, "Catalog");
    return "<tr><td><button type=\"button\" class=\"btn btn-link image-name\" data-image=\"" + entry.id + "\" aria-expanded=\"false\" aria-controls=\"detail-" + entry.id + "\">" +
      escapeHtml(memberLabel(entry)) + '</button><div class="small text-body-secondary">' + escapeHtml(subtitle) + "</div></td>" +
      '<td><div class="health-group-releases"><span>' + escapeHtml(entry.release) + '</span></div><div class="small text-body-secondary">' +
      escapeHtml(releaseTypeLabel(entry.release_type)) + "</div></td><td>" + badge(entry.grade) +
      '</td><td class="transition-summary">' + transitionMarkup(entry) +
      '</td><td><div class="d-flex flex-column gap-1">' + (link || "—") + "</div></td></tr>" +
      '<tr id="detail-' + entry.id + '" class="image-detail" hidden><td colspan="5"></td></tr>';
  }

  function groupedRowMarkup(members, index) {
    if (members.length === 1) return rowMarkup(members[0]);
    const entry = members[0];
    const id = "health-group-" + index;
    renderedGroups.set(id, members);
    const releases = [...new Set(members.map((member) => member.release))]
      .sort((a, b) => collator.compare(b, a));
    return '<tr class="health-group-row"><td><button type="button" class="btn btn-link image-name health-group-toggle" data-health-group="' + id +
      '" aria-expanded="false" aria-controls="' + id + '">' + escapeHtml(entry.area) +
      '</button><div class="small text-body-secondary health-group-components">' +
      nameList(members.map(memberLabel)) + "</div></td><td><div class=\"health-group-releases\">" +
      releases.map((release) => "<span>" + escapeHtml(release) + "</span>").join("") +
      '</div><div class="small text-body-secondary">' + escapeHtml(releaseTypeLabel(entry.release_type)) +
      "</div></td><td>" + badge(entry.grade) + '</td><td class="transition-summary">' + transitionMarkup(entry) +
      '</td><td><button type="button" class="btn btn-link health-group-link" data-health-group="' + id +
      '" aria-expanded="false" aria-controls="' + id + '">View ' + members.length + " images</button></td></tr>" +
      '<tr id="' + id + '" class="image-detail health-group-detail" hidden><td colspan="5"></td></tr>';
  }

  function groupDetailMarkup(members) {
    const ordered = members.slice().sort((a, b) =>
      collator.compare(memberLabel(a), memberLabel(b)) || collator.compare(a.release, b.release) || collator.compare(a.repository, b.repository));
    return '<div class="health-group-members">' + ordered.map((entry) =>
      '<details class="health-group-member"><summary><span><strong>' + escapeHtml(memberLabel(entry)) +
      '</strong><span class="health-member-release">' + escapeHtml(entry.release) +
      '</span><span class="health-member-release">' + escapeHtml(entry.repository) +
      '</span></span></summary><div class="health-member-content">' + detailMarkup(entry) + "</div></details>"
    ).join("") + "</div>";
  }

  function renderFilterButtons() {
    document.querySelectorAll("[data-filter]").forEach((group) => {
      const values = state[group.dataset.filter].split(",");
      group.querySelectorAll("[data-value]").forEach((button) => {
        button.setAttribute("aria-pressed", String(values.includes(button.dataset.value)));
      });
    });
    document.querySelectorAll("[data-risk]").forEach((button) => {
      button.setAttribute("aria-pressed", String(state.risk === button.dataset.risk));
    });
    const dirty = ["release", "health", "risk", "drop", "horizon", "search"].some((key) => state[key] !== defaults[key]);
    $("reset").hidden = !dirty;
  }

  function renderSortHeaders() {
    document.querySelectorAll("[data-sort]").forEach((button) => {
      const active = button.dataset.sort === state.sort;
      button.closest("th").setAttribute("aria-sort", active ? (state.direction === "asc" ? "ascending" : "descending") : "none");
      button.querySelector(".sort-indicator").textContent = active ? (state.direction === "asc" ? "↑" : "↓") : "↕";
    });
  }

  function bars(id, items, total, kind) {
    $(id).innerHTML = items.map(([label, count, tone, category]) => {
      const share = total ? count / total * 100 : 0;
      const noun = count === 1 ? "image" : "images";
      return '<div class="health-summary-row"><div class="d-flex justify-content-between align-items-baseline gap-2 mb-2">' +
        '<span class="d-inline-flex align-items-center flex-wrap gap-2">' + escapeHtml(label) +
        '<button type="button" class="btn btn-outline-secondary health-export" data-report-kind="' + kind +
        '" data-report-category="' + category + '" aria-label="Download ' + escapeHtml(label) + ' report (CSV)" title="Download ' +
        escapeHtml(label) + ' report (CSV)"' + (count ? "" : " disabled") + '><span aria-hidden="true">↓</span> CSV</button></span>' +
        '<span class="health-summary-value d-inline-flex align-items-baseline gap-3 text-nowrap"><span><strong>' + count +
        '</strong> <span class="text-body-secondary">' + noun + '</span></span><span class="health-summary-percent text-body-secondary">' +
        percentFormat.format(share) + "%</span></span></div>" +
        '<div class="progress" aria-hidden="true"><div class="progress-bar ' + tone + '" style="width:' + share + '%"></div></div></div>';
    }).join("");
  }

  function renderSummary(scoped) {
    const drop = { passed: 0, soon: 0, later: 0, unknown: 0 };
    const chi = { soon: 0, fortnight: 0, later: 0, unknown: 0, total: 0 };
    scoped.forEach((entry) => {
      drop[dropCategory(entry)] += 1;
      const category = chiCategory(entry);
      if (!category) return;
      chi.total += 1;
      chi[category] += 1;
    });
    $("drop-summary-total").textContent = scoped.length + (scoped.length === 1 ? " image" : " images");
    $("chi-summary-total").textContent = chi.total + " grade B images";
    bars("drop-summary-bars", [
      [dropLabels.passed, drop.passed, "bg-danger", "passed"],
      [dropLabels.soon, drop.soon, "bg-warning", "soon"],
      [dropLabels.later, drop.later, "health-bar-future", "later"],
    ], scoped.length, "drop");
    bars("chi-summary-bars", [
      [chiLabels.soon, chi.soon, "bg-danger", "soon"],
      [chiLabels.fortnight, chi.fortnight, "bg-warning", "fortnight"],
      [chiLabels.later, chi.later, "health-bar-future", "later"],
    ], chi.total, "chi");
    const dropNotes = [];
    if (drop.unknown) {
      dropNotes.push(drop.unknown + (drop.unknown === 1 ? " image has" : " images have") + " no drop date.");
    }
    $("drop-summary-note").textContent = scoped.length
      ? (dropNotes.join(" ") || "Every image in this release tab has a drop date.")
      : "No images in these releases.";
    $("chi-summary-note").textContent = !chi.total
      ? "No grade B images in these releases."
      : chi.unknown
        ? chi.unknown + " grade B " + (chi.unknown === 1 ? "image has" : "images have") + " no predicted date for grade C."
        : "All grade B images have a predicted date for grade C.";
    $("health-summary-scope").textContent = {
      all: "All releases",
      eus: "EUS releases",
      "non-eus": "Non-EUS releases",
    }[state.scope];
  }

  const GRADE_CARDS = [
    { grade: "D", label: "Grade D", hint: "Act on these first", tone: "tone-d" },
    { grade: "C", label: "Grade C", hint: "Needs a newer image", tone: "tone-c" },
    { grade: "B", label: "Grade B", hint: "Grade will drop", tone: "tone-b" },
    { grade: "A", label: "Grade A", hint: "Healthy", tone: "tone-a" },
  ];

  function renderKpi(scoped) {
    const counts = { A: 0, B: 0, C: 0, D: 0, E: 0, F: 0, soon: 0 };
    scoped.forEach((entry) => {
      if (counts[entry.grade] !== undefined) counts[entry.grade] += 1;
      if (entry.days_remaining !== null && entry.days_remaining >= 0 && entry.days_remaining <= 14) counts.soon += 1;
    });
    const cards = GRADE_CARDS.map((card) => Object.assign({}, card, { value: counts[card.grade] || 0 })).concat([
      { horizon: "14", label: "Drop within 14 days", hint: "Any grade", value: counts.soon, tone: "" },
    ]);
    $("kpis").innerHTML = cards.map((card) => {
      const active = card.grade
        ? state.health === card.grade && state.risk === "all" && state.drop === "all" && state.horizon === "all"
        : state.horizon === "14" && state.health === "all" && state.risk === "all" && state.drop === "all";
      return '<button type="button" class="kpi ' + card.tone + (active ? " is-active" : "") + '" data-grade="' +
        (card.grade || "") + '" data-horizon="' + (card.horizon || "") + '">' +
        '<span class="kpi-label">' + card.label + "</span>" +
        '<span class="kpi-value">' + card.value.toLocaleString() + "</span>" +
        '<span class="kpi-hint">' + card.hint + "</span></button>";
    }).join("");
    const components = new Set(scoped.map((entry) => entry.area)).size;
    const scopeLabel = { all: "all releases", eus: "EUS releases", "non-eus": "Non-EUS releases" }[state.scope];
    $("summary-kicker").textContent = scoped.length.toLocaleString() + " images across " + components +
      " components on " + scopeLabel + ". " + report.checked + " of " + report.watch +
      " mapped repositories returned grades.";
  }

  function render() {
    $("dashboard").hidden = false;
    const scoped = entries.filter(inScope);
    releaseOptions(scoped);
    renderSortHeaders();
    renderFilterButtons();
    document.querySelectorAll("[data-scope]").forEach((tab) => {
      const selected = tab.dataset.scope === state.scope;
      tab.classList.toggle("active", selected);
      if (selected) tab.setAttribute("aria-current", "page");
      else tab.removeAttribute("aria-current");
    });
    renderKpi(scoped);
    renderSummary(scoped);
    const matched = entries.filter(matches).sort(compareEntries);
    const groups = groupEntries(matched);
    $("result-count").textContent = matched.length.toLocaleString() + (matched.length === 1 ? " image" : " images");
    pageCount = Math.max(1, Math.ceil(groups.length / PAGE_SIZE));
    if (state.page > pageCount) {
      state.page = pageCount;
      saveState();
    }
    const offset = (state.page - 1) * PAGE_SIZE;
    renderedGroups = new Map();
    $("image-rows").innerHTML = groups.slice(offset, offset + PAGE_SIZE)
      .map((members, index) => groupedRowMarkup(members, offset + index))
      .join("");
    const from = groups.length ? offset + 1 : 0;
    const to = Math.min(offset + PAGE_SIZE, groups.length);
    $("page-range").textContent = "Showing " + from + "–" + to + " of " + groups.length.toLocaleString() +
      (groups.length === 1 ? " row" : " rows") + " · " + matched.length.toLocaleString() +
      (matched.length === 1 ? " image" : " images");
    $("page-label").textContent = "Page " + state.page + " of " + pageCount;
    $("page-first").disabled = $("page-prev").disabled = state.page === 1;
    $("page-last").disabled = $("page-next").disabled = state.page === pageCount;
    $("pagination").hidden = matched.length === 0;
    $("empty").hidden = matched.length > 0;
    $("updated").textContent = "CHI grades read from the Red Hat catalog at " + scanLabel() + ".";
  }

  function csvCell(value) {
    let text = String(value ?? "");
    if (typeof value !== "number" && /^[\s\u0000-\u001f]*[=+@-]/.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  }

  function downloadReport(kind, category) {
    const labels = kind === "chi" ? chiLabels : dropLabels;
    if (!labels[category]) return;
    const matched = entries.filter((entry) => inScope(entry) && (kind === "chi" ? chiCategory(entry) : dropCategory(entry)) === category)
      .sort((a, b) => collator.compare(a.release, b.release) || collator.compare(a.area, b.area) ||
        collator.compare(memberLabel(a), memberLabel(b)) || collator.compare(a.repository, b.repository));
    if (!matched.length) return;
    const headers = [
      "Release", "Release type", "Product", "Image / component", "Repository", "CHI grade", "Category",
      "Next grade", "Next drop date (UTC)", "Days to drop (negative = overdue)", "Architectures", "Catalog URL", "Catalog scan (UTC)",
    ];
    const rows = matched.map((entry) => [
      entry.release,
      releaseTypeLabel(entry.release_type),
      entry.area,
      memberLabel(entry),
      entry.repository,
      entry.grade,
      labels[category],
      entry.next_grade || "",
      entry.next_at || "",
      entry.days_remaining === null ? "" : entry.days_remaining,
      entry.architectures,
      entry.url,
      report.fetched_at || "",
    ]);
    const csv = "\uFEFF" + [headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "image-health-" + kind + "-" + category + "-" + state.scope + "-" + new Date().toISOString().slice(0, 10) + ".csv";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  $("release-tabs").addEventListener("click", (event) => {
    const tab = event.target.closest("[data-scope]");
    if (!tab || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (tab.dataset.scope === state.scope) return;
    state.scope = tab.dataset.scope;
    state.page = 1;
    saveState();
    render();
  });
  $("filters").addEventListener("submit", (event) => event.preventDefault());
  $("search").addEventListener("input", () => {
    state.search = $("search").value;
    state.page = 1;
    saveState();
    render();
  });
  $("release").addEventListener("change", () => {
    state.release = $("release").value;
    state.page = 1;
    saveState();
    render();
  });
  document.querySelectorAll("[data-filter]").forEach((group) => {
    group.addEventListener("click", (event) => {
      const button = event.target.closest("[data-value]");
      if (!button) return;
      const key = group.dataset.filter;
      const value = button.dataset.value;
      const values = new Set(state[key] === "all" ? [] : state[key].split(","));
      if (value === "all") values.clear();
      else if (values.has(value)) values.delete(value);
      else values.add(value);
      state[key] = values.size ? normalizeSelection(key, [...values].join(",")) : "all";
      state.page = 1;
      saveState();
      render();
    });
  });
  document.querySelectorAll("[data-risk]").forEach((button) => {
    button.addEventListener("click", () => {
      state.risk = state.risk === button.dataset.risk ? "all" : button.dataset.risk;
      state.page = 1;
      saveState();
      render();
    });
  });
  $("image-columns").addEventListener("click", (event) => {
    const button = event.target.closest("[data-sort]");
    if (!button) return;
    const sort = button.dataset.sort;
    state.direction = state.sort === sort && state.direction === "asc" ? "desc" : "asc";
    state.sort = sort;
    state.page = 1;
    saveState();
    render();
  });
  [
    ["page-first", () => 1],
    ["page-prev", () => state.page - 1],
    ["page-next", () => state.page + 1],
    ["page-last", () => pageCount],
  ].forEach(([id, target]) => {
    $(id).addEventListener("click", () => {
      state.page = Math.max(1, Math.min(pageCount, target()));
      saveState();
      render();
      $("image-table").focus({ preventScroll: true });
      $("image-table").scrollIntoView({ block: "nearest" });
    });
  });
  $("kpis").addEventListener("click", (event) => {
    const card = event.target.closest("button");
    if (!card) return;
    state.page = 1;
    if (card.dataset.horizon === "14") {
      const on = state.horizon === "14" && state.health === "all" && state.risk === "all" && state.drop === "all";
      state.horizon = on ? "all" : "14";
      state.health = "all";
      state.risk = "all";
      state.drop = "all";
    } else {
      const grade = card.dataset.grade;
      const on = state.health === grade && state.risk === "all" && state.drop === "all" && state.horizon === "all";
      state.health = on ? "all" : grade;
      state.risk = "all";
      state.drop = "all";
      state.horizon = "all";
    }
    saveState();
    render();
  });
  $("reset").addEventListener("click", () => {
    state = { ...defaults, scope: state.scope };
    $("search").value = "";
    saveState();
    render();
  });
  $("refresh").addEventListener("click", () => {
    if (usingServer) loadFromServer();
    else location.reload();
  });
  $("notice-close").addEventListener("click", () => {
    if ($("notice-close").hidden) return;
    dismissedNotice = $("notice-message").textContent;
    $("notice").hidden = true;
  });
  $("health-summary").addEventListener("click", (event) => {
    const button = event.target.closest("[data-report-kind]");
    if (!button || button.disabled) return;
    downloadReport(button.dataset.reportKind, button.dataset.reportCategory);
  });
  $("image-rows").addEventListener("click", (event) => {
    const groupButton = event.target.closest("[data-health-group]");
    if (groupButton) {
      const id = groupButton.dataset.healthGroup;
      const detail = $(id);
      if (!detail) return;
      const open = detail.hidden;
      detail.hidden = !open;
      $("image-rows").querySelectorAll('[data-health-group="' + id + '"]').forEach((button) => {
        button.setAttribute("aria-expanded", String(open));
      });
      if (open && detail.firstElementChild && !detail.firstElementChild.hasChildNodes()) {
        detail.firstElementChild.innerHTML = groupDetailMarkup(renderedGroups.get(id) || []);
      }
      return;
    }
    const button = event.target.closest("[data-image]");
    if (!button) return;
    const detail = $("detail-" + button.dataset.image);
    if (!detail) return;
    const open = detail.hidden;
    detail.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
    if (open) detail.firstElementChild.innerHTML = detailMarkup(byId.get(button.dataset.image));
  });
  window.addEventListener("popstate", () => {
    readState();
    render();
  });

  let usingServer = false;
  let serverTimer = null;

  function showReport(next, fresh) {
    applyReport(next);
    render();
    if (next.failed) {
      const when = fresh ? "just now" : "during the latest catalog scan";
      showNotice(
        next.failed + " of " + next.watch + " repositories did not return a grade. Shown grades were read from the catalog " + when + ".",
        "warning",
        true
      );
    } else {
      $("notice").hidden = true;
    }
  }

  function loadFromBrowser() {
    usingServer = false;
    const loading = "Reading current CHI grades from the Red Hat catalog.";
    showNotice(loading, "secondary", false);
    if (typeof fetchOperatorHealth !== "function") {
      showNotice("The catalog reader did not load. Reload the page.", "danger", false);
      return;
    }
    fetchOperatorHealth({
      onProgress(done, total, failed) {
        const failures = failed ? " " + failed + " did not answer." : "";
        showNotice(loading + " " + done + " of " + total + " repositories." + failures, "secondary", false);
      },
      onUpdate(next) {
        applyReport(next);
        render();
      },
    }).then((next) => {
      showReport(next, true);
    }).catch((error) => {
      showNotice(
        "Could not read CHI grades from the catalog. " + (error && error.message ? error.message : "Reload the page."),
        "danger",
        false
      );
    });
  }

  function loadFromServer() {
    usingServer = true;
    clearTimeout(serverTimer);
    fetch("/api/dashboard", { cache: "no-store" }).then((response) => {
      if (response.status === 404) {
        loadFromBrowser();
        return null;
      }
      if (!response.ok) throw new Error("Server returned HTTP " + response.status);
      return response.json();
    }).then((data) => {
      if (!data || !usingServer) return;
      if (data.status !== "ready") {
        showNotice(data.message || "Waiting for the first catalog scan.", "secondary", false);
        serverTimer = setTimeout(loadFromServer, 5000);
        return;
      }
      showReport(data, false);
    }).catch((error) => {
      if (!usingServer) return;
      showNotice(
        "Unable to load the catalog snapshot. " + (error && error.message ? error.message : "Retrying."),
        "warning",
        false
      );
      serverTimer = setTimeout(loadFromServer, 5000);
    });
  }

  readState();
  loadFromServer();
})();
