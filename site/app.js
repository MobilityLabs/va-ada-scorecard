"use strict";

const typeLabels = { city: "City", county: "County", school_division: "School division" };
const grades = ["A", "B", "C", "D", "F", "N/A"];
const readinessUrl = "https://mobility-labs.com/tools/ada-readiness";
const VALID_TYPES = new Set(Object.keys(typeLabels));
const VALID_REGIONS = new Set([
  "Northern VA",
  "Central VA",
  "Hampton Roads",
  "Piedmont & Valley",
  "Southwest VA",
]);
const VALID_DEADLINES = new Set(["2027-04-26", "2028-04-26"]);
const VALID_GRADES = new Set(["AB", "A", "B", "C", "DF", "D", "F", "N/A"]);
const VALID_SORTS = new Set([
  "name", "entityType", "adaDeadline", "adaScore", "adaGrade", "aiScore", "pdfLinksCount", "overlayVendor",
]);
const defaultFilterState = Object.freeze({
  q: "",
  type: "",
  region: "",
  deadline: "",
  grade: "",
  overlay: false,
  sort: "name",
  dir: "asc",
});
const unscoredMeta = {
  http_403: {
    title: "Blocked automated crawler (HTTP 403)",
    shortLabel: "HTTP 403 — crawler or WAF block",
    explanation: "The server rejected the automated request with HTTP 403 (typically a web application firewall or bot filter). Strict blocks also prevent AI answer engines and automated accessibility monitors from reading public pages.",
  },
  no_static_html: {
    title: "No scorable static HTML (HTTP 200)",
    shortLabel: "HTTP 200 — JS-only shell or bot challenge",
    explanation: "The server responded HTTP 200, but returned no scorable static HTML — usually a client-rendered JavaScript shell or an interstitial bot challenge. Crawlers that do not execute JavaScript or solve challenges cannot index content or audit accessibility barriers.",
  },
  other: {
    title: "Other fetch or parsing error",
    shortLabel: "Unreachable or non-HTML response",
    explanation: "The homepage could not be parsed due to a network error, redirect, or unsupported HTTP response. These entities are excluded from score averages until a re-scan succeeds.",
  },
};

const byId = (id) => document.getElementById(id);
const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const dateFormat = new Intl.DateTimeFormat("en-US", {
  month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
});
const numberFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
const formatNumber = (value) => Number.isFinite(value) ? numberFormat.format(value) : "N/A";
const formatDate = (value) => {
  const date = new Date(value);
  return value && Number.isFinite(date.getTime()) ? dateFormat.format(date) : "N/A";
};
const yesNo = (value) => value === true ? "Yes" : value === false ? "No" : "N/A";

function element(tag, content, className) {
  const node = document.createElement(tag);
  if (content !== undefined) node.textContent = content;
  if (className) node.className = className;
  return node;
}

function safeHref(value) {
  try {
    const url = new URL(value);
    if (["https:", "http:"].includes(url.protocol) && !url.username && !url.password) {
      return url.href;
    }
  } catch {
    return null;
  }
  return null;
}

function externalLink(label, value) {
  const href = safeHref(value);
  if (!href) return null;
  const link = element("a", label);
  link.href = href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.append(element("span", " (opens in a new tab)", "visually-hidden"));
  return link;
}

function mean(entities, key) {
  const values = entities.map((entity) => entity[key]).filter(Number.isFinite);
  return values.length ? Math.round(10 * values.reduce((sum, value) => sum + value, 0) / values.length) / 10 : 0;
}

function classifyUnscored(entity) {
  if (!entity || entity.reachable) return null;
  const errorText = typeof entity.error === "string" ? entity.error : "";
  if (entity.status === 403 || /\bHTTP\s*403\b/i.test(errorText)) return "http_403";
  if (entity.status === 200 && /no scorable static html|javascript|bot challenge|not html/i.test(errorText)) {
    return "no_static_html";
  }
  return "other";
}

function summarize(entities) {
  const reachable = entities.filter((entity) => entity.reachable);
  const gradeCounts = Object.fromEntries(grades.map((grade) => [grade, 0]));
  for (const entity of entities) gradeCounts[entity.adaGrade]++;
  return {
    totalEntities: entities.length,
    reachable: reachable.length,
    avgAdaScore: mean(reachable, "adaScore"),
    avgAiScore: mean(reachable, "aiScore"),
    overlayDetectedCount: reachable.filter((entity) => entity.overlayVendor).length,
    gradeCounts,
  };
}

function parseFilterState(search) {
  const params = search instanceof URLSearchParams ? search : new URLSearchParams(search || "");
  const q = (params.get("q") || "").trim();
  const type = params.get("type") || "";
  const region = params.get("region") || "";
  const deadline = params.get("deadline") || "";
  const grade = params.get("grade") || "";
  const overlayRaw = (params.get("overlay") || "").toLowerCase();
  const sort = params.get("sort") || "";
  const dir = (params.get("dir") || "").toLowerCase();
  return {
    q,
    type: VALID_TYPES.has(type) ? type : "",
    region: VALID_REGIONS.has(region) ? region : "",
    deadline: VALID_DEADLINES.has(deadline) ? deadline : "",
    grade: VALID_GRADES.has(grade) ? grade : "",
    overlay: overlayRaw === "1" || overlayRaw === "true",
    sort: VALID_SORTS.has(sort) ? sort : defaultFilterState.sort,
    dir: dir === "desc" ? "desc" : defaultFilterState.dir,
  };
}

function serializeFilterState(state) {
  const params = new URLSearchParams();
  const q = typeof state.q === "string" ? state.q.trim() : "";
  if (q) params.set("q", q);
  if (VALID_TYPES.has(state.type)) params.set("type", state.type);
  if (VALID_REGIONS.has(state.region)) params.set("region", state.region);
  if (VALID_DEADLINES.has(state.deadline)) params.set("deadline", state.deadline);
  if (VALID_GRADES.has(state.grade)) params.set("grade", state.grade);
  if (state.overlay) params.set("overlay", "1");
  const sort = VALID_SORTS.has(state.sort) ? state.sort : defaultFilterState.sort;
  const dir = state.dir === "desc" ? "desc" : defaultFilterState.dir;
  if (sort !== defaultFilterState.sort) params.set("sort", sort);
  if (dir !== defaultFilterState.dir) params.set("dir", dir);
  const query = params.toString();
  return query ? `?${query}` : "";
}

function buildShareUrl(origin, pathname, state, hash) {
  return `${origin || ""}${pathname || ""}${serializeFilterState(state)}${hash || ""}`;
}

function isDefaultState(state) {
  return serializeFilterState(state) === "";
}

const sortableValue = (entity, key) => {
  if (key === "entityType") return typeLabels[entity.entityType];
  if (key === "adaGrade") return entity.adaGrade === "N/A" ? null : entity.adaGrade;
  if (key === "overlayVendor") return entity.reachable ? entity.overlayVendor || "None detected" : null;
  if (["adaScore", "aiScore", "pdfLinksCount"].includes(key) && !entity.reachable) return null;
  return entity[key];
};

function compareEntities(a, b, { key, direction }) {
  const left = sortableValue(a, key);
  const right = sortableValue(b, key);
  if (left == null && right != null) return 1;
  if (right == null && left != null) return -1;
  const difference = typeof left === "number" && typeof right === "number"
    ? left - right : collator.compare(left ?? "", right ?? "");
  return difference * direction || collator.compare(a.name, b.name);
}

function filterEntities(entities, state) {
  const query = (state.q || "").trim().toLowerCase();
  const filtered = entities.filter((entity) => {
    const matchesQuery = !query ||
      entity.name.toLowerCase().includes(query) ||
      entity.domain.toLowerCase().includes(query);
    const matchesGrade = !state.grade ||
      (state.grade === "N/A"
        ? entity.adaGrade === "N/A"
        : entity.adaGrade !== "N/A" && state.grade.includes(entity.adaGrade));
    return matchesQuery &&
      (!state.type || entity.entityType === state.type) &&
      (!state.region || entity.region === state.region) &&
      (!state.deadline || entity.adaDeadline === state.deadline) &&
      matchesGrade &&
      (!state.overlay || Boolean(entity.overlayVendor));
  });
  const key = VALID_SORTS.has(state.sort) ? state.sort : defaultFilterState.sort;
  const direction = state.dir === "desc" ? -1 : 1;
  return filtered.sort((a, b) => compareEntities(a, b, { key, direction }));
}

function renderOverview(data) {
  const { entities, summary } = data;
  const counts = entities.filter((entity) => entity.reachable)
    .map((entity) => entity.pdfLinksCount).filter(Number.isFinite).sort((a, b) => a - b);
  const middle = Math.floor(counts.length / 2);
  const median = counts.length ? (counts[Math.floor((counts.length - 1) / 2)] + counts[middle]) / 2 : null;
  const unscoredCount = summary.totalEntities - summary.reachable;
  byId("metric-total").textContent = formatNumber(summary.totalEntities);
  byId("metric-average").textContent = summary.reachable && Number.isFinite(summary.avgAdaScore)
    ? `${formatNumber(summary.avgAdaScore)} / 100` : "N/A";
  byId("metric-deadline").textContent = formatNumber(entities.filter((entity) => entity.adaDeadline === "2027-04-26").length);
  byId("metric-overlay").textContent = formatNumber(summary.overlayDetectedCount);
  byId("metric-pdf").textContent = formatNumber(median);
  const date = data.isSampleData ? "Sample preview" : `Snapshot ${formatDate(data.generatedAt)}`;
  byId("snapshot").textContent = `${date} · ${summary.reachable} scored · ${unscoredCount} unscored`;
}

function renderIssueBreakdown(entities) {
  const reachable = entities.filter((entity) => entity.reachable);
  const totals = new Map();
  for (const entity of reachable) {
    const byCode = new Map(entity.issues.map((issue) => [issue.code, issue.title]));
    for (const [code, title] of byCode) {
      const entry = totals.get(code) ?? { title, count: 0 };
      entry.count++;
      totals.set(code, entry);
    }
  }
  const mostCommon = [...totals.values()].sort((a, b) => b.count - a.count || collator.compare(a.title, b.title)).slice(0, 6);
  if (!mostCommon.length) {
    const message = reachable.length ? "No issues flagged by these checks." : "No reachable homepages in this snapshot.";
    byId("issue-breakdown").replaceChildren(element("p", message));
    return;
  }
  const list = element("ul", undefined, "issue-bars");
  for (const issue of mostCommon) {
    const item = element("li");
    const label = element("div", undefined, "bar-label");
    label.append(element("span", issue.title), element("span", `${issue.count} of ${reachable.length}`));
    const bar = element("meter");
    bar.min = 0;
    bar.max = reachable.length;
    bar.value = issue.count;
    bar.setAttribute("aria-hidden", "true");
    item.append(label, bar);
    list.append(item);
  }
  byId("issue-breakdown").replaceChildren(list);
}

function renderUnscoredBreakdown(entities, openDetail) {
  const groups = { http_403: [], no_static_html: [], other: [] };
  for (const entity of entities) {
    const category = classifyUnscored(entity);
    if (category) groups[category].push(entity);
  }
  const totalUnscored = groups.http_403.length + groups.no_static_html.length + groups.other.length;
  const summary = byId("unscored-summary");
  const container = byId("unscored-breakdown");
  const filterButton = byId("filter-unscored");

  if (!totalUnscored) {
    summary.textContent = "All homepages in this snapshot were reachable and scored.";
    container.replaceChildren();
    filterButton.hidden = true;
    return;
  }

  summary.textContent = `${totalUnscored} of ${entities.length} homepages returned N/A and are excluded from score averages. Blocking automated crawlers or serving empty JavaScript shells reduces both AI-search visibility and automated accessibility auditing.`;
  filterButton.hidden = false;

  const cards = [];
  for (const key of ["http_403", "no_static_html", "other"]) {
    const items = groups[key].sort((a, b) => collator.compare(a.name, b.name));
    if (!items.length) continue;
    const meta = unscoredMeta[key];
    const card = element("article", undefined, "unscored-card");
    const header = element("div", undefined, "unscored-card-header");
    header.append(
      element("h3", meta.title),
      element("span", `${items.length}`, "unscored-count"),
    );
    card.append(header, element("p", meta.explanation));
    const list = element("ul", undefined, "unscored-entities");
    for (const entity of items) {
      const li = element("li");
      const button = element("button", entity.name, "entity-name");
      button.type = "button";
      button.setAttribute("aria-haspopup", "dialog");
      button.addEventListener("click", () => openDetail(entity, button));
      li.append(button, element("span", ` (${typeLabels[entity.entityType]} · ${entity.region})`, "unscored-meta"));
      list.append(li);
    }
    card.append(list);
    cards.push(card);
  }
  container.replaceChildren(...cards);
}

function appendDetails(container, pairs) {
  const list = element("dl", undefined, "details");
  for (const [label, value] of pairs) {
    const item = element("div");
    item.append(element("dt", label), element("dd", value));
    list.append(item);
  }
  container.append(list);
}

function renderEntityDetail(entity, isSampleData) {
  const dialog = byId("entity-dialog");
  const heading = byId("entity-heading");
  const detail = byId("entity-detail");
  const unscoredCategory = classifyUnscored(entity);
  heading.textContent = entity.name;
  detail.replaceChildren(element("p", `${typeLabels[entity.entityType]} · ${entity.region} · ${entity.domain}`));
  if (isSampleData) detail.append(element("p", "Sample data for a fictional entity.", "sample-notice"));
  const overview = [
    ["Population used for deadline", formatNumber(entity.population)],
    ["Title II deadline", formatDate(entity.adaDeadline)],
    ["Homepage reachable", yesNo(entity.reachable)],
    ["HTTP status", entity.status || "N/A"],
  ];
  if (entity.reachable) {
    overview.push(
      ["ADA score", Number.isFinite(entity.adaScore) ? `${entity.adaScore} / 100` : "N/A"],
      ["ADA grade", entity.adaGrade],
      ["AI score", Number.isFinite(entity.aiScore) ? `${entity.aiScore} / 10` : "N/A"],
      ["CMS", entity.cms || "Unknown"],
      ["HTTPS enforced", yesNo(entity.httpsEnforced)],
      ["Accessibility overlay", entity.overlayVendor || "None detected"],
    );
  } else if (unscoredCategory) {
    overview.push(["Unscored classification", unscoredMeta[unscoredCategory].shortLabel]);
  }
  appendDetails(detail, overview);
  if (entity.error) {
    const note = element("div", undefined, "unscored-note");
    note.append(element("p", `Audit error: ${entity.error}`));
    if (unscoredCategory) note.append(element("p", unscoredMeta[unscoredCategory].explanation));
    detail.append(note);
  }
  if (entity.reachable) {
    detail.append(element("h3", "Homepage checks"));
    appendDetails(detail, [
      ["Accessibility statement found", yesNo(entity.hasAccessibilityStatement)],
      ["Skip link found", yesNo(entity.hasSkipLink)],
      ["Page language declared", yesNo(entity.hasLang)],
      ["Main landmark found", yesNo(entity.hasMainLandmark)],
      ["Viewport zoom blocked", yesNo(entity.viewportZoomBlocked)],
      ["H1 headings", formatNumber(entity.h1Count)],
      ["Heading levels skipped", formatNumber(entity.headingSkips)],
      ["Images", formatNumber(entity.imagesTotal)],
      ["Images missing alt attributes", formatNumber(entity.imagesMissingAlt)],
      ["Unlabeled inputs", formatNumber(entity.unlabeledInputs)],
      ["Empty links", formatNumber(entity.emptyLinks)],
      ["Empty buttons", formatNumber(entity.emptyButtons)],
      ["Iframes missing titles", formatNumber(entity.iframesMissingTitle)],
      ["PDF links", formatNumber(entity.pdfLinksCount)],
    ]);
    detail.append(element("h3", "Flagged findings"));
    if (entity.issues.length) {
      const list = element("ul", undefined, "detail-issues");
      for (const issue of entity.issues) {
        const item = element("li");
        const criteria = Array.isArray(issue.wcag) ? issue.wcag.join(", ") : issue.wcag;
        const criterion = criteria && criteria !== "advisory" ? `WCAG ${criteria}` : "Advisory";
        const metadata = [issue.code, criterion, issue.severity, `Count ${issue.count}`];
        item.append(element("strong", issue.title), element("p", metadata.filter(Boolean).join(" · ")));
        if (issue.detail) item.append(element("p", issue.detail));
        list.append(item);
      }
      detail.append(list);
    } else {
      detail.append(element("p", "No issues flagged by these checks."));
    }
  } else {
    detail.append(element("p", "Homepage checks are unavailable for this snapshot."));
  }

  const links = element("div", undefined, "dialog-links");
  if (!isSampleData) {
    const link = externalLink("Visit audited website", entity.finalUrl);
    if (link) links.append(link);
  }
  const estimatorLink = externalLink("Open the Mobility Labs ADA readiness estimator", readinessUrl);
  if (estimatorLink) links.append(estimatorLink);
  detail.append(links);
  dialog.showModal();
  heading.focus();
  dialog.scrollTop = 0;
}

function renderRows(entities, openDetail) {
  const rows = document.createDocumentFragment();
  for (const entity of entities) {
    const row = element("tr");
    const name = element("th");
    name.scope = "row";
    const button = element("button", entity.name, "entity-name");
    button.type = "button";
    button.setAttribute("aria-haspopup", "dialog");
    button.addEventListener("click", () => openDetail(entity, button));
    name.append(button, element("span", entity.domain, "entity-domain"));

    const grade = element("td");
    const gradeClass = entity.adaGrade === "N/A" ? "grade grade-na" : "grade";
    grade.append(element("span", entity.adaGrade, gradeClass));
    const adaScore = sortableValue(entity, "adaScore");
    const aiScore = sortableValue(entity, "aiScore");
    row.append(name,
      element("td", typeLabels[entity.entityType]),
      element("td", formatDate(entity.adaDeadline)),
      element("td", Number.isFinite(adaScore) ? `${formatNumber(adaScore)} / 100` : "N/A"),
      grade,
      element("td", Number.isFinite(aiScore) ? `${formatNumber(aiScore)} / 10` : "N/A"),
      element("td", formatNumber(sortableValue(entity, "pdfLinksCount"))),
      element("td", sortableValue(entity, "overlayVendor") ?? "N/A"));
    rows.append(row);
  }
  byId("result-rows").replaceChildren(rows);
}

const csvFields = [
  "id", "name", "entityType", "region", "population", "adaDeadline", "domain", "finalUrl",
  "reachable", "status", "unscoredCategory", "cms", "adaScore", "adaGrade", "aiScore", "overlayVendor",
  "hasAccessibilityStatement", "hasSkipLink", "hasLang", "hasMainLandmark", "viewportZoomBlocked",
  "h1Count", "headingSkips", "imagesTotal", "imagesMissingAlt", "unlabeledInputs", "emptyLinks",
  "emptyButtons", "iframesMissingTitle", "pdfLinksCount", "httpsEnforced", "issues", "error",
];

function csvCell(value) {
  let text = value == null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
  if (typeof value !== "number" && /^[\s\uFEFF]*[=+\-@\t\r\n]/u.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

function buildCsv(entities, isSampleData) {
  const header = ["isSampleData", ...csvFields];
  const rows = entities.map((entity) => [
    Boolean(isSampleData),
    ...csvFields.map((key) => key === "unscoredCategory" ? (classifyUnscored(entity) || "") : entity[key]),
  ]);
  return [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
}

function download(filename, contentType, content) {
  const url = URL.createObjectURL(new Blob([content], { type: contentType }));
  const anchor = element("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function syncSortHeaders(sortButtons, state) {
  for (const button of sortButtons) {
    const th = button.closest("th");
    const indicator = button.querySelector("span");
    if (button.dataset.sort === state.sort) {
      th.setAttribute("aria-sort", state.dir === "asc" ? "ascending" : "descending");
      indicator.textContent = state.dir === "asc" ? "↑" : "↓";
    } else {
      th.removeAttribute("aria-sort");
      indicator.textContent = "↕";
    }
  }
}

function enableResults(data) {
  const { entities, isSampleData } = data;
  const search = byId("search");
  const region = byId("region-filter");
  const deadline = byId("deadline-filter");
  const grade = byId("grade-filter");
  const overlay = byId("overlay-filter");
  const type = byId("type-filter");
  const status = byId("results-status");
  const exportStatus = byId("export-status");
  const resetButton = byId("reset-filters");
  const unscoredButton = byId("filter-unscored");
  const copyLinkButton = byId("copy-link");
  const dialog = byId("entity-dialog");
  const csv = byId("download-csv");
  const json = byId("download-json");
  const sortButtons = [...document.querySelectorAll("[data-sort]")];
  const filename = isSampleData ? "virginia-scorecard-sample" : "virginia-scorecard";
  let state = parseFilterState(window.location.search);
  let visible = [];
  let opener;

  function openDetail(entity, button) {
    opener = button;
    renderEntityDetail(entity, isSampleData);
  }

  function applyStateToControls() {
    search.value = state.q;
    region.value = state.region;
    deadline.value = state.deadline;
    grade.value = state.grade;
    overlay.checked = state.overlay;
    const radio = type.querySelector(`input[value="${state.type}"]`) || type.querySelector('input[value=""]');
    if (radio) radio.checked = true;
  }

  function readStateFromControls() {
    const checked = type.querySelector(":checked");
    state = {
      ...state,
      q: search.value,
      type: checked ? checked.value : "",
      region: region.value,
      deadline: deadline.value,
      grade: grade.value,
      overlay: overlay.checked,
    };
  }

  function syncUrl() {
    const nextQuery = serializeFilterState(state);
    const nextUrl = `${window.location.pathname}${nextQuery}${window.location.hash}`;
    const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (nextUrl !== currentUrl) {
      try {
        window.history.replaceState(null, "", nextUrl);
      } catch {
        // Ignore history errors in restricted browser contexts.
      }
    }
  }

  function updateResults({ syncControls = false, syncHistory = true } = {}) {
    if (syncControls) applyStateToControls();
    visible = filterEntities(entities, state);
    renderRows(visible, openDetail);
    syncSortHeaders(sortButtons, state);
    if (syncHistory) syncUrl();
    status.textContent = visible.length
      ? `Showing ${visible.length} of ${entities.length} entities.`
      : "No entities match these filters.";
    csv.disabled = json.disabled = visible.length === 0;
    resetButton.disabled = isDefaultState(state);
  }

  function onControlChange() {
    readStateFromControls();
    exportStatus.textContent = "";
    updateResults();
  }

  renderUnscoredBreakdown(entities, openDetail);

  search.addEventListener("input", onControlChange);
  for (const control of [region, deadline, grade, overlay, type]) {
    control.addEventListener("change", onControlChange);
  }
  resetButton.addEventListener("click", () => {
    state = { ...defaultFilterState };
    exportStatus.textContent = "";
    updateResults({ syncControls: true });
    search.focus();
  });
  unscoredButton.addEventListener("click", () => {
    state = { ...defaultFilterState, grade: "N/A" };
    exportStatus.textContent = "";
    updateResults({ syncControls: true });
    const resultsHeading = byId("results-heading");
    resultsHeading.setAttribute("tabindex", "-1");
    const reducedMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    resultsHeading.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth" });
    resultsHeading.focus({ preventScroll: true });
  });
  byId("close-dialog").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (event) => {
    if (event.target !== dialog || event.detail === 0) return;
    const rect = dialog.getBoundingClientRect();
    if (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    ) {
      dialog.close();
    }
  });
  dialog.addEventListener("close", () => opener?.focus());
  for (const button of sortButtons) {
    button.addEventListener("click", () => {
      const key = button.dataset.sort;
      const dir = state.sort === key && state.dir === "asc" ? "desc" : "asc";
      state = { ...state, sort: key, dir };
      exportStatus.textContent = "";
      updateResults();
    });
  }
  copyLinkButton.addEventListener("click", async () => {
    const shareUrl = buildShareUrl(
      window.location.origin,
      window.location.pathname,
      state,
      window.location.hash,
    );
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      try {
        await navigator.clipboard.writeText(shareUrl);
        exportStatus.textContent = "Shareable link copied to clipboard.";
        return;
      } catch {
        // Fall through to showing the URL directly.
      }
    }
    exportStatus.textContent = `Copy this link from your address bar: ${shareUrl}`;
  });
  window.addEventListener("popstate", () => {
    state = parseFilterState(window.location.search);
    exportStatus.textContent = "";
    updateResults({ syncControls: true, syncHistory: false });
  });
  csv.addEventListener("click", () => {
    download(`${filename}.csv`, "text/csv;charset=utf-8", buildCsv(visible, isSampleData));
    exportStatus.textContent = `Exported ${visible.length} rows to ${filename}.csv.`;
  });
  json.addEventListener("click", () => {
    const filtered = { ...data, summary: summarize(visible), entities: visible };
    download(`${filename}.json`, "application/json", JSON.stringify(filtered, null, 2));
    exportStatus.textContent = `Exported ${visible.length} rows to ${filename}.json.`;
  });

  updateResults({ syncControls: true });
}

async function loadScorecard() {
  byId("load-status").textContent = "Loading scorecard…";
  try {
    const response = await fetch("./data/scorecard.json");
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    renderOverview(data);
    renderIssueBreakdown(data.entities);
    enableResults(data);
    byId("sample-notice").hidden = !data.isSampleData;
    byId("dashboard").hidden = false;
    byId("load-status").textContent = "";
  } catch {
    byId("load-status").textContent = "The scorecard could not be loaded. Reload the page to try again.";
  }
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    classifyUnscored,
    csvCell,
    buildCsv,
    buildShareUrl,
    defaultFilterState,
    parseFilterState,
    serializeFilterState,
    isDefaultState,
    filterEntities,
    safeHref,
    summarize,
  };
}

if (typeof document !== "undefined") {
  loadScorecard();
}
