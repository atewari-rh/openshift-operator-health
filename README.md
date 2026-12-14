# OpenShift Operator Health

A static dashboard of production catalog image health for every watched OpenShift operator. It shows each image’s CHI freshness grade, when that grade is scheduled to drop, and which releases are EUS.

The layout follows the telco operator health dashboard: a dark sidebar, release tabs, deadline forecasts, and a grouped image table. The data is the universal image-health scan, so the page covers all operators on the watch list. It does not include CVE fix-delivery targets, a stage-to-production security matrix, or Konflux pull requests. Those need advisory dates, stage images, and pipeline data that this scan does not contain.

## What the page shows

- **Grade totals.** Counts for grades D, C, B, and A, plus how many images drop within 14 days. Selecting a total filters the table. The line above the totals reports how many watched repositories returned a grade.
- **Release tabs.** All releases, EUS, and Non-EUS. An even minor (4.12, 4.14, 5.0) is EUS. An odd minor is Non-EUS. These tabs change both the totals and the table.
- **Next grade drop.** Images whose drop date has passed, images that drop within 7 days, and images that drop after 7 days. Each bar can be downloaded as CSV.
- **Grade B → C forecast.** Grade B images that reach C within 7 days, in 8–14 days, or after 14 days.
- **Production images.** Search, release version, CHI grade, B → C windows, and drop windows. Filters combine. The grade totals stay on the selected release tab and do not follow the table filters.
- **Grouped rows.** Images that share a product, release type, CHI grade, and next drop date share one row. A row expands to the repository, architectures, grade, drop date, and catalog link. The table lists 15 rows per page.

Days left are whole UTC days from the scan time until the catalog `next_drop_date`. A passed date does not mean a replacement image is already published. Grade A is healthy. Grades B, C, and worse need a newer image before the grade drops again. CHI grading is described in [Red Hat knowledge base 2803031](https://access.redhat.com/kb/2803031).

## How the data is built

`build_data.py` reads the image-health monitor report and writes `data.js`.

1. It prefers `grades-including-a.json`.
2. If that file is missing, it uses `grade-b-or-worse.json`.
3. Both files are expected under `../ACM/skills/.claude/skills/image-health-monitor/references`, relative to this directory.

Each report row becomes one dashboard record: component, repository, release tag, grade, days left, drop date, architectures, and catalog URL. The payload also keeps the scan time, how many repositories were checked, how many are on the watch list, and how many lookups failed.

```bash
python3 build_data.py
```

Open index.html in a browser, or serve this directory so the scripts load reliably:
```bash
python3 -m http.server 8756
```
Refresh in the page reloads the current data.js. It does not run a new catalog scan.

<img width="2558" height="1318" alt="image" src="https://github.com/user-attachments/assets/2c9d8ce3-752d-47dc-8ca1-a226cae5c6d2" />
