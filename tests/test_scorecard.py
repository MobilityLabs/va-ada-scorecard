import json
import re
import subprocess
import unittest
from collections import Counter
from datetime import datetime
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit


ROOT = Path(__file__).resolve().parents[1]
TYPES = {"city": 18, "county": 17, "school_division": 15}
REGIONS = {"Northern VA", "Central VA", "Hampton Roads", "Piedmont & Valley", "Southwest VA"}
TARGET_FIELDS = {"id", "name", "entityType", "region", "population", "adaDeadline", "domain"}
BOOL_FIELDS = {
    "reachable", "hasAccessibilityStatement", "hasSkipLink", "hasLang", "hasMainLandmark",
    "viewportZoomBlocked", "httpsEnforced",
}
INT_FIELDS = {
    "status", "adaScore", "aiScore", "h1Count", "headingSkips", "imagesTotal", "imagesMissingAlt",
    "unlabeledInputs", "emptyLinks", "emptyButtons", "iframesMissingTitle", "pdfLinksCount",
}
ENTITY_FIELDS = TARGET_FIELDS | BOOL_FIELDS | INT_FIELDS | {
    "finalUrl", "cms", "adaGrade", "overlayVendor", "issues", "error",
}
GRADES = {"A", "B", "C", "D", "F", "N/A"}


def read_json(path):
    return json.loads((ROOT / path).read_text(encoding="utf-8"))


class DataTests(unittest.TestCase):
    def check_target(self, target):
        self.assertEqual(TARGET_FIELDS - target.keys(), set())
        self.assertRegex(target["id"], r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
        self.assertTrue(target["name"].strip())
        self.assertIn(target["entityType"], TYPES)
        self.assertIn(target["region"], REGIONS)
        self.assertIs(type(target["population"]), int)
        self.assertGreater(target["population"], 0)
        date = "2027-04-26" if target["population"] >= 50_000 else "2028-04-26"
        self.assertEqual(target["adaDeadline"], date)
        self.assertRegex(target["domain"], r"^(?:[a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$")

    def test_target_roster(self):
        targets = read_json("data/targets.json")
        self.assertEqual(len(targets), 50)
        for key in ("id", "domain"):
            self.assertEqual(len({target[key] for target in targets}), 50, key)
        self.assertEqual(Counter(target["entityType"] for target in targets), TYPES)
        for target in targets:
            with self.subTest(entity=target["id"]):
                self.assertEqual(target.keys(), TARGET_FIELDS)
                self.check_target(target)
                self.assertFalse(target["domain"].endswith(".example"))

    def test_snapshot_contract(self):
        snapshot = read_json("site/data/scorecard.json")
        required = {"generatedAt", "methodologyVersion", "disclaimer", "summary", "entities"}
        self.assertEqual(snapshot.keys() - {"isSampleData"}, required)
        datetime.strptime(snapshot["generatedAt"], "%Y-%m-%dT%H:%M:%SZ")
        self.assertEqual(snapshot["methodologyVersion"], "1.0")
        self.assertIn("WCAG 2.1 Level AA", snapshot["disclaimer"])
        sample = snapshot.get("isSampleData", False)
        self.assertIs(type(sample), bool)
        entities = snapshot["entities"]
        self.assertTrue(entities)
        if not sample:
            targets = read_json("data/targets.json")
            self.assertEqual(
                [{field: entity[field] for field in TARGET_FIELDS} for entity in entities],
                targets,
            )
        for entity in entities:
            with self.subTest(entity=entity["id"]):
                self.assertEqual(entity.keys(), ENTITY_FIELDS)
                self.check_target(entity)
                self.assertEqual(entity["domain"].endswith(".example"), sample)
                self.assertIn(entity["adaGrade"], GRADES)
                self.assertEqual(entity["adaGrade"] == "N/A", not entity["reachable"])
                for field in BOOL_FIELDS:
                    self.assertIs(type(entity[field]), bool, field)
                for field in INT_FIELDS:
                    self.assertIs(type(entity[field]), int, field)
                    self.assertGreaterEqual(entity[field], 0, field)
                self.assertLessEqual(entity["adaScore"], 100)
                self.assertLessEqual(entity["aiScore"], 10)
                for field in ("finalUrl", "cms"):
                    self.assertIsInstance(entity[field], str)
                for field in ("overlayVendor", "error"):
                    self.assertIsInstance(entity[field], (str, type(None)))
                if entity["finalUrl"]:
                    self.assertIn(urlsplit(entity["finalUrl"]).scheme, ("https", "http"))
                self.assertIsInstance(entity["issues"], list)
                for issue in entity["issues"]:
                    self.assertEqual(issue.keys(), {"code", "wcag", "severity", "title", "count", "detail"})
                    for field in ("code", "wcag", "severity", "title", "detail"):
                        self.assertIsInstance(issue[field], str)
                    self.assertIs(type(issue["count"]), int)
                    self.assertGreater(issue["count"], 0)

    def test_summary_excludes_unscored_entities_from_averages(self):
        snapshot = read_json("site/data/scorecard.json")
        entities = snapshot["entities"]
        reachable = [entity for entity in entities if entity["reachable"]]
        summary = snapshot["summary"]
        grade_counts = {grade: sum(entity["adaGrade"] == grade for entity in entities) for grade in GRADES}
        for key, field in (("avgAdaScore", "adaScore"), ("avgAiScore", "aiScore")):
            expected = round(sum(entity[field] for entity in reachable) / len(reachable), 1) if reachable else 0.0
            self.assertEqual(summary[key], expected)
        self.assertEqual(summary["totalEntities"], len(entities))
        self.assertEqual(summary["reachable"], len(reachable))
        self.assertEqual(summary["overlayDetectedCount"], sum(bool(entity["overlayVendor"]) for entity in reachable))
        self.assertEqual(summary["gradeCounts"], grade_counts)


class StartTags(HTMLParser):
    def __init__(self):
        super().__init__()
        self.tags = []
        self.headings = []
        self.json_ld_blocks = []
        self._in_json_ld = False
        self._json_ld_buf = []
        self._in_faq = False
        self._faq_text = []

    def handle_starttag(self, tag, attrs):
        attr_map = dict(attrs)
        self.tags.append((tag, attr_map))
        if tag in {"h1", "h2", "h3", "h4", "h5", "h6"}:
            self.headings.append(int(tag[1]))
        if tag == "script" and attr_map.get("type") == "application/ld+json":
            self._in_json_ld = True
            self._json_ld_buf = []
        if tag == "section" and attr_map.get("id") == "faq":
            self._in_faq = True

    def handle_endtag(self, tag):
        if tag == "script" and self._in_json_ld:
            self._in_json_ld = False
            self.json_ld_blocks.append("".join(self._json_ld_buf))
        if tag == "section" and self._in_faq:
            self._in_faq = False

    def handle_data(self, data):
        if self._in_json_ld:
            self._json_ld_buf.append(data)
        if self._in_faq:
            self._faq_text.append(data)

    @property
    def faq_text(self):
        return " ".join("".join(self._faq_text).split()).replace("\u2019", "'")


class SiteTests(unittest.TestCase):
    def setUp(self):
        self.html = (ROOT / "site" / "index.html").read_text(encoding="utf-8")
        self.script = (ROOT / "site" / "app.js").read_text(encoding="utf-8")
        self.snapshot = read_json("site/data/scorecard.json")
        self.parser = StartTags()
        self.parser.feed(self.html)

    def test_accessibility_structure(self):
        tags = self.parser.tags
        self.assertIn(("html", {"lang": "en"}), tags)
        self.assertTrue({"header", "nav", "main", "footer", "dialog", "caption", "thead"} <= {tag for tag, _ in tags})
        self.assertIn(("main", {"id": "main-content", "class": "wrap", "tabindex": "-1"}), tags)
        self.assertIn(("a", {"class": "skip-link", "href": "#main-content"}), tags)
        self.assertEqual(sum("data-sort" in attrs for _, attrs in tags), 8)
        self.assertEqual(sum(tag == "th" and attrs.get("scope") == "col" for tag, attrs in tags), 8)
        self.assertIn("aria-sort", self.script)
        for live_id in ("load-status", "results-status", "export-status"):
            attrs = next(attrs for tag, attrs in tags if attrs.get("id") == live_id)
            self.assertEqual(attrs.get("aria-live"), "polite", live_id)
            self.assertEqual(attrs.get("role"), "status", live_id)
        self.assertTrue(any(tag == "section" and attrs.get("id") == "unscored" for tag, attrs in tags))
        self.assertTrue(any(tag == "button" and attrs.get("id") == "filter-unscored" for tag, attrs in tags))
        self.assertTrue(any(tag == "option" and attrs.get("value") == "N/A" for tag, attrs in tags))
        self.assertEqual(self.parser.headings[0], 1)
        for prev, curr in zip(self.parser.headings, self.parser.headings[1:]):
            self.assertLessEqual(curr, prev + 1, f"Skipped heading level h{prev} -> h{curr}")

    def test_dom_safety_and_content_security_policy(self):
        self.assertNotRegex(self.script, r"\b(?:innerHTML|outerHTML|insertAdjacentHTML)\b")
        for tag, attrs in self.parser.tags:
            self.assertFalse(any(re.fullmatch(r"on\w+", attr) for attr in attrs))
            if tag == "script":
                if attrs.get("type") == "application/ld+json":
                    self.assertNotIn("src", attrs)
                else:
                    self.assertTrue(attrs.get("src", "").startswith("./"))
            if tag == "a" and not attrs["href"].startswith("#"):
                self.assertIn(urlsplit(attrs["href"]).scheme, ("http", "https"))
                self.assertEqual(attrs["target"], "_blank")
                self.assertEqual(set(attrs["rel"].split()), {"noopener", "noreferrer"})
        csp = next(attrs["content"] for tag, attrs in self.parser.tags
                   if tag == "meta" and attrs.get("http-equiv") == "Content-Security-Policy")
        self.assertEqual(set(csp.split("; ")), {
            "default-src 'none'", "script-src 'self'", "style-src 'self'", "connect-src 'self'",
            "base-uri 'none'", "form-action 'none'", "object-src 'none'",
        })

    def test_seo_geo_metadata_and_json_ld(self):
        tags = self.parser.tags
        canonical = [attrs.get("href") for tag, attrs in tags if tag == "link" and attrs.get("rel") == "canonical"]
        self.assertEqual(len(canonical), 1)
        self.assertEqual(urlsplit(canonical[0]).scheme, "https")

        meta_names = {attrs.get("name"): attrs.get("content") for tag, attrs in tags if tag == "meta" and "name" in attrs}
        meta_props = {attrs.get("property"): attrs.get("content") for tag, attrs in tags if tag == "meta" and "property" in attrs}
        for key in ("description", "twitter:card", "twitter:title", "twitter:description"):
            self.assertTrue(meta_names.get(key), key)
        for key in ("og:type", "og:site_name", "og:title", "og:description", "og:url"):
            self.assertTrue(meta_props.get(key), key)

        self.assertEqual(len(self.parser.json_ld_blocks), 1)
        ld = json.loads(self.parser.json_ld_blocks[0])
        self.assertEqual(ld["@context"], "https://schema.org")
        by_type = {item["@type"]: item for item in ld["@graph"]}
        self.assertEqual(set(by_type), {"WebPage", "Dataset", "FAQPage"})

        summary = self.snapshot["summary"]
        entities = self.snapshot["entities"]
        http_403 = sum(not e["reachable"] and e["status"] == 403 for e in entities)
        no_html = sum(not e["reachable"] and e["status"] == 200 for e in entities)
        deadline_2027 = sum(e["adaDeadline"] == "2027-04-26" for e in entities)
        deadline_2028 = sum(e["adaDeadline"] == "2028-04-26" for e in entities)

        dataset = by_type["Dataset"]
        self.assertEqual(dataset["dateModified"], self.snapshot["generatedAt"])
        self.assertEqual(dataset["version"], self.snapshot["methodologyVersion"])
        for token in (
            f"{summary['totalEntities']} Virginia public-sector entities",
            f"{summary['reachable']} entities were scored",
            f"average ADA score {summary['avgAdaScore']}",
            f"average AI score {summary['avgAiScore']}",
            f"{summary['overlayDetectedCount']} accessibility overlays detected",
            f"{summary['gradeCounts']['N/A']} were unscored",
            f"{http_403} HTTP 403 crawler blocks",
            f"{no_html} HTTP 200 responses without scorable static HTML",
            f"{deadline_2027} entities face the April 26, 2027",
            f"{deadline_2028} face the April 26, 2028",
        ):
            self.assertIn(token, dataset["description"])

        faq_text = self.parser.faq_text
        questions = by_type["FAQPage"]["mainEntity"]
        self.assertGreaterEqual(len(questions), 3)
        for item in questions:
            self.assertEqual(item["@type"], "Question")
            self.assertIn(item["name"], faq_text)
            answer = item["acceptedAnswer"]["text"].replace("\u2019", "'")
            self.assertIn(answer, faq_text)

    def test_javascript_syntax(self):
        subprocess.run(["node", "--check", "site/app.js"], cwd=ROOT, check=True)

    def test_javascript_helpers(self):
        subprocess.run(["node", "--test", "tests/app.test.js"], cwd=ROOT, check=True)
