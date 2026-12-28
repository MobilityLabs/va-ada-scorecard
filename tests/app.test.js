"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { describe, it } = require("node:test");

const app = require("../site/app.js");

const snapshot = JSON.parse(
  fs.readFileSync(path.join(__dirname, "..", "site", "data", "scorecard.json"), "utf8"),
);

describe("classifyUnscored", () => {
  it("classifies the real December 2026 snapshot accurately", () => {
    const counts = { http_403: 0, no_static_html: 0, other: 0, scored: 0 };
    for (const entity of snapshot.entities) {
      const category = app.classifyUnscored(entity);
      if (category === null) counts.scored++;
      else counts[category]++;
    }
    assert.deepEqual(counts, {
      http_403: 6,
      no_static_html: 3,
      other: 0,
      scored: 41,
    });
  });

  it("handles edge cases cleanly", () => {
    assert.equal(app.classifyUnscored({ reachable: true, status: 200, error: null }), null);
    assert.equal(app.classifyUnscored({ reachable: false, status: 403, error: "" }), "http_403");
    assert.equal(
      app.classifyUnscored({ reachable: false, status: 0, error: "blocked with HTTP 403" }),
      "http_403",
    );
    assert.equal(
      app.classifyUnscored({
        reachable: false,
        status: 200,
        error: "no scorable static HTML (not HTML, built by JavaScript, or a bot challenge)",
      }),
      "no_static_html",
    );
    assert.equal(
      app.classifyUnscored({ reachable: false, status: 500, error: "server error" }),
      "other",
    );
    assert.equal(
      app.classifyUnscored({ reachable: false, status: 0, error: "connection timed out" }),
      "other",
    );
  });
});

describe("URL filter state", () => {
  it("returns defaults for empty or invalid query strings", () => {
    assert.deepEqual(app.parseFilterState(""), app.defaultFilterState);
    assert.deepEqual(
      app.parseFilterState("?type=town&region=Mars&deadline=2030-01-01&grade=Z&sort=bogus&dir=sideways&overlay=no"),
      app.defaultFilterState,
    );
    assert.equal(app.isDefaultState(app.defaultFilterState), true);
    assert.equal(app.serializeFilterState(app.defaultFilterState), "");
  });

  it("round-trips valid filter and sort parameters", () => {
    const state = {
      q: "arlington",
      type: "city",
      region: "Central VA",
      deadline: "2027-04-26",
      grade: "N/A",
      overlay: true,
      sort: "adaScore",
      dir: "desc",
    };
    const serialized = app.serializeFilterState(state);
    assert.equal(serialized.startsWith("?"), true);
    assert.match(serialized, /type=city/);
    assert.match(serialized, /grade=N%2FA/);
    assert.match(serialized, /overlay=1/);
    assert.match(serialized, /sort=adaScore/);
    assert.match(serialized, /dir=desc/);
    assert.deepEqual(app.parseFilterState(serialized), state);
    assert.equal(app.isDefaultState(state), false);
  });

  it("accepts overlay=true and trims search text", () => {
    const parsed = app.parseFilterState("?q=%20richmond%20&overlay=true");
    assert.equal(parsed.q, "richmond");
    assert.equal(parsed.overlay, true);
  });
});

describe("filterEntities and compareEntities", () => {
  it("filters real scorecard subsets accurately", () => {
    const unscored = app.filterEntities(snapshot.entities, { ...app.defaultFilterState, grade: "N/A" });
    assert.equal(unscored.length, 9);

    const unscoredCities = app.filterEntities(snapshot.entities, {
      ...app.defaultFilterState,
      type: "city",
      grade: "N/A",
    });
    assert.deepEqual(
      unscoredCities.map((e) => e.name),
      ["City of Chesapeake", "City of Lynchburg", "City of Petersburg", "City of Roanoke"],
    );

    const overlays = app.filterEntities(snapshot.entities, { ...app.defaultFilterState, overlay: true });
    assert.equal(overlays.length, 13);

    const deadline2027 = app.filterEntities(snapshot.entities, {
      ...app.defaultFilterState,
      deadline: "2027-04-26",
    });
    assert.equal(deadline2027.length, 43);

    const deadline2028 = app.filterEntities(snapshot.entities, {
      ...app.defaultFilterState,
      deadline: "2028-04-26",
    });
    assert.equal(deadline2028.length, 7);

    const nova = app.filterEntities(snapshot.entities, {
      ...app.defaultFilterState,
      region: "Northern VA",
    });
    assert.equal(nova.length, 14);
  });

  it("keeps unscored entities last when sorting by score ascending or descending", () => {
    for (const dir of ["asc", "desc"]) {
      const sorted = app.filterEntities(snapshot.entities, {
        ...app.defaultFilterState,
        sort: "adaScore",
        dir,
      });
      const tail = sorted.slice(-9);
      assert.ok(tail.every((e) => !e.reachable), `expected N/A rows last for dir=${dir}`);
    }
  });
});

describe("CSV export and formula-injection neutralization", () => {
  it("escapes quotes, commas, and newlines per RFC 4180", () => {
    assert.equal(app.csvCell('Hello "World"'), '"Hello ""World"""');
    assert.equal(app.csvCell("a,b"), '"a,b"');
    assert.equal(app.csvCell(null), '""');
    assert.equal(app.csvCell(undefined), '""');
    assert.equal(app.csvCell(-5), '"-5"');
  });

  it("neutralizes spreadsheet formula-injection prefixes on strings", () => {
    for (const payload of [
      "=1+1",
      "+CMD|' /C calc'!A0",
      "-2+3",
      "@SUM(1+1)",
      "\t=1+1",
      "\r=1+1",
      "\n=1+1",
      "  =1+1",
      "\uFEFF=1+1",
      "-5",
    ]) {
      const cell = app.csvCell(payload);
      assert.ok(cell.startsWith("\"'"), `expected leading quote neutralization for ${JSON.stringify(payload)}, got ${cell}`);
    }
  });

  it("includes unscoredCategory and neutralizes formulas in buildCsv", () => {
    const unscored = app.filterEntities(snapshot.entities, { ...app.defaultFilterState, grade: "N/A" });
    const csv = app.buildCsv(unscored, false);
    const lines = csv.split("\r\n");
    assert.equal(lines.length, 10);
    assert.match(lines[0], /"isSampleData"/);
    assert.match(lines[0], /"unscoredCategory"/);
    assert.equal(lines.slice(1).filter((line) => line.includes('"http_403"')).length, 6);
    assert.equal(lines.slice(1).filter((line) => line.includes('"no_static_html"')).length, 3);

    const poisoned = app.buildCsv([{ ...snapshot.entities[0], name: "=HYPERLINK(\"http://evil.example\")" }], false);
    assert.ok(poisoned.includes('"\'=HYPERLINK(""http://evil.example"")"'));
  });
});

describe("safeHref and summarize", () => {
  it("accepts only http/https URLs without credentials", () => {
    assert.equal(app.safeHref("https://rva.gov/"), "https://rva.gov/");
    assert.equal(app.safeHref("http://example.org/test"), "http://example.org/test");
    assert.equal(app.safeHref("javascript:alert(1)"), null);
    assert.equal(app.safeHref("data:text/html,<script>alert(1)</script>"), null);
    assert.equal(app.safeHref("https://user:pass@example.org/"), null);
    assert.equal(app.safeHref("not a url"), null);
  });

  it("reproduces the real scorecard summary exactly", () => {
    assert.deepEqual(app.summarize(snapshot.entities), snapshot.summary);
  });
});
