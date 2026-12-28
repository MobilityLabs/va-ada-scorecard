# Virginia Public-Sector ADA Title II & AI-Readiness Scorecard

A public-interest project by Mobility Labs.

The scorecard compares automated homepage accessibility and AI-search crawlability signals for 18 Virginia cities, 17 counties, and 15 public school divisions. The live December 22, 2026 snapshot in `site/data/scorecard.json` scores 41 homepages and documents 9 unscored (`N/A`) sites (6 HTTP 403 crawler blocks and 3 HTTP 200 responses without scorable static HTML).

Filters and sort order sync to URL query parameters (for example `?type=city&grade=N%2FA`) so filtered subsets can be shared directly and exported as formula-safe RFC 4180 CSV or JSON.

## Preview and deploy

Run `python3 -m http.server 8743 --bind 127.0.0.1 --directory site` and open `http://127.0.0.1:8743`. The data request needs an HTTP server.

Netlify publishes `site/` directly with the supplied `netlify.toml`. On GitHub Pages, publish the contents of `site/` as the deployment artifact or at the root of a Pages publishing branch. Both hosts serve the same static files with no build step.

## Run the live audit

Use Python 3.10+ and a checkout of `seo-evaluation-tool` with `inventory/batch.py`. The wrapper looks next to this project's primary checkout, including when run from a linked worktree.

```sh
python3 scripts/run_audit.py
```

Set `SEO_TOOL_PATH` to use a different checkout. Use `--targets PATH` and `--out-dir DIR` to try a smaller list or write to a different destination. The fast batch replaces `site/data/scorecard.json` after completing, and the sample banner disappears. Review collection errors and any unscored sites in the output before publishing the live snapshot.

## Sources and interpretation

- Official domains were checked against government and division sites and the [Commonwealth local government directory](https://www.virginia.gov/local-government/) and [Virginia Department of Education directory](https://www.doe.virginia.gov/about-vdoe/virginia-school-directories).
- Deadline tiers use [2020 Census populations](https://tigerweb.geo.census.gov/tigerwebmain/Files/bas25/tigerweb_bas25_county_2020_tab20_va.html). Each school division in this roster belongs to a single city or county, so its tier uses that government's population. [DOJ deadline guidance](https://www.ada.gov/resources/web-rule-first-steps/) · [Census classification of Virginia school divisions](https://www.census.gov/content/dam/Census/library/publications/2024/econ/2022ISD.pdf#page=303)
- The ADA score is on a 0–100 scale and the AI score is on a 0–10 scale. An `N/A` row indicates that the homepage could not be scored, which can include sites returning an HTTP error, an off-site redirect, or non-HTML. These rows are excluded from score averages.

## Verify

```sh
python3 -m unittest discover -s tests -v && node --check site/app.js
```
