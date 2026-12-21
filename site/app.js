"use strict";

const typeLabels = { city: "City", county: "County", school_division: "School division" };
const grades = ["A", "B", "C", "D", "F", "N/A"];
const readinessUrl = "https://mobility-labs.com/tools/ada-readiness";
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

function renderOverview(data) {
  const { entities, summary } = data;
  const counts = entities.filter((entity) => entity.reachable)
    .map((entity) => entity.pdfLinksCount).filter(Number.isFinite).sort((a, b) => a - b);
  const middle = Math.floor(counts.length / 2);
  const median = counts.length ? (counts[Math.floor((counts.length - 1) / 2)] + counts[middle]) / 2 : null;
  byId("metric-total").textContent = formatNumber(summary.totalEntities);
  byId("metric-average").textContent = summary.reachable && Number.isFinite(summary.avgAdaScore)
    ? `${formatNumber(summary.avgAdaScore)} / 100` : "N/A";
  byId("metric-deadline").textContent = formatNumber(entities.filter((entity) => entity.adaDeadline === "2027-04-26").length);
  byId("metric-overlay").textContent = formatNumber(summary.overlayDetectedCount);
  byId("metric-pdf").textContent = formatNumber(median);
  const date = data.isSampleData ? "Sample preview" : `Snapshot ${formatDate(data.generatedAt)}`;
  byId("snapshot").textContent = `${date} · ${summary.reachable} of ${summary.totalEntities} reachable`;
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
  heading.textContent = entity.name;
  detail.replaceChildren(element("p", `${typeLabels[entity.entityType]} · ${entity.region} · ${entity.domain}`));
  if (isSampleData) detail.append(element("p", "Sample data for a fictional entity.", "sample-notice"));
  const overview = [
    ["Population used for deadline", formatNumber(entity.population)],
    ["Title II deadline", formatDate(entity.adaDeadline)],
    ["Homepage reachable", yesNo(entity.reachable)],
    ["HTTP status", entity.status || "N/A"],
  ];
  if (entity.reachable) overview.push(
    ["ADA score", Number.isFinite(entity.adaScore) ? `${entity.adaScore} / 100` : "N/A"],
    ["ADA grade", entity.adaGrade],
    ["AI score", Number.isFinite(entity.aiScore) ? `${entity.aiScore} / 10` : "N/A"],
    ["CMS", entity.cms || "Unknown"],
    ["HTTPS enforced", yesNo(entity.httpsEnforced)],
    ["Accessibility overlay", entity.overlayVendor || "None detected"],
  );
  appendDetails(detail, overview);
  if (entity.error) detail.append(element("p", `Audit error: ${entity.error}`));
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
    detail.append(element("p", "Homepage checks are unavailable."));
  }

  const links = element("div", undefined, "dialog-links");
  if (!isSampleData) {
    const link = externalLink("Visit audited website", entity.finalUrl);
    if (link) links.append(link);
  }
  links.append(externalLink("Open the Mobility Labs ADA readiness estimator", readinessUrl));
  detail.append(links);
  dialog.showModal();
  heading.focus();
  dialog.scrollTop = 0;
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
    grade.append(element("span", entity.adaGrade, "grade"));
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
  "reachable", "status", "cms", "adaScore", "adaGrade", "aiScore", "overlayVendor",
  "hasAccessibilityStatement", "hasSkipLink", "hasLang", "hasMainLandmark", "viewportZoomBlocked",
  "h1Count", "headingSkips", "imagesTotal", "imagesMissingAlt", "unlabeledInputs", "emptyLinks",
  "emptyButtons", "iframesMissingTitle", "pdfLinksCount", "httpsEnforced", "issues", "error",
];

function csvCell(value) {
  let text = value == null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
  if (typeof value === "string" && /^[\s\uFEFF]*[=+\-@\t\r\n]/u.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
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

function enableResults(data) {
  const { entities, isSampleData } = data;
  const search = byId("search");
  const region = byId("region-filter");
  const deadline = byId("deadline-filter");
  const grade = byId("grade-filter");
  const overlay = byId("overlay-filter");
  const type = byId("type-filter");
  const status = byId("results-status");
  const dialog = byId("entity-dialog");
  const csv = byId("download-csv");
  const json = byId("download-json");
  const filename = isSampleData ? "virginia-scorecard-sample" : "virginia-scorecard";
  const sort = { key: "name", direction: 1 };
  let visible = [];
  let opener;

  function openDetail(entity, button) {
    opener = button;
    renderEntityDetail(entity, isSampleData);
  }

  function updateResults() {
    const query = search.value.trim().toLowerCase();
    const entityType = type.querySelector(":checked").value;
    visible = entities.filter((entity) =>
      (!query || entity.name.toLowerCase().includes(query) || entity.domain.toLowerCase().includes(query)) &&
      (!entityType || entity.entityType === entityType) &&
      (!region.value || entity.region === region.value) &&
      (!deadline.value || entity.adaDeadline === deadline.value) &&
      (!grade.value || (entity.adaGrade !== "N/A" && grade.value.includes(entity.adaGrade))) &&
      (!overlay.checked || Boolean(entity.overlayVendor)));
    visible.sort((a, b) => compareEntities(a, b, sort));
    renderRows(visible, openDetail);
    status.textContent = visible.length
      ? `Showing ${visible.length} of ${entities.length} entities.`
      : "No entities match these filters.";
    csv.disabled = json.disabled = visible.length === 0;
  }

  search.addEventListener("input", updateResults);
  for (const control of [region, deadline, grade, overlay, type]) {
    control.addEventListener("change", updateResults);
  }
  byId("close-dialog").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => opener?.focus());
  const sortButtons = [...document.querySelectorAll("[data-sort]")];
  for (const button of sortButtons) {
    button.addEventListener("click", () => {
      const key = button.dataset.sort;
      sort.direction = sort.key === key ? -sort.direction : 1;
      sort.key = key;
      for (const other of sortButtons) {
        other.closest("th").removeAttribute("aria-sort");
        other.querySelector("span").textContent = "↕";
      }
      button.closest("th").setAttribute("aria-sort", sort.direction === 1 ? "ascending" : "descending");
      button.querySelector("span").textContent = sort.direction === 1 ? "↑" : "↓";
      updateResults();
    });
  }
  csv.addEventListener("click", () => {
    const rows = visible.map((entity) => [Boolean(isSampleData), ...csvFields.map((key) => entity[key])]);
    const content = [["isSampleData", ...csvFields], ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
    download(`${filename}.csv`, "text/csv;charset=utf-8", content);
  });
  json.addEventListener("click", () => {
    const filtered = { ...data, summary: summarize(visible), entities: visible };
    download(`${filename}.json`, "application/json", JSON.stringify(filtered, null, 2));
  });
  updateResults();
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

loadScorecard();
