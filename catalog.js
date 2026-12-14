/* Reads CHI grades from the Red Hat catalog when the page opens.
   The watch list names which repositories to ask. Grades are not stored. */
(function () {
  const CATALOG = "https://catalog.redhat.com/api/containers/v1";
  const POOL = 12;

  function gradesUrl(registry, repository) {
    return CATALOG + "/repositories/registry/" + registry + "/repository/" + repository + "/grades";
  }

  function repositoryUrl(registry, repository) {
    return CATALOG + "/repositories/registry/" + registry + "/repository/" + repository;
  }

  async function getJson(url) {
    let lastError = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const response = await fetch(url, {
          cache: "no-store",
          headers: { Accept: "application/json" },
        });
        if (!response.ok) throw new Error("HTTP " + response.status);
        return await response.json();
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError || new Error("Catalog request failed");
  }

  function asList(payload) {
    if (Array.isArray(payload)) return payload;
    if (payload && Array.isArray(payload.data)) return payload.data;
    throw new Error("Catalog grades response was not a list");
  }

  function letterFrom(row) {
    const freshness = row && row.freshness_grades;
    if (!Array.isArray(freshness) || !freshness.length || !freshness[0] || typeof freshness[0] !== "object") return "";
    const grade = freshness[0].grade;
    if (grade === null || grade === undefined || String(grade).trim() === "") return "";
    return String(grade).trim().toUpperCase();
  }

  function parseDrop(value) {
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.valueOf()) ? null : date;
  }

  function utcDay(date) {
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  }

  function daysUntil(value, now) {
    const drop = parseDrop(value);
    if (!drop) return null;
    return Math.round((utcDay(drop) - utcDay(now)) / 86400000);
  }

  function catalogLink(repository, repositoryId, imageId) {
    if (!repositoryId || !imageId) return "";
    return "https://catalog.redhat.com/software/containers/" + repository + "/" + repositoryId +
      "?image=" + imageId + "&container-tabs=security";
  }

  function rowsFor(grades, repo, repositoryId, now) {
    const tags = new Set(repo.tags || []);
    const grouped = new Map();
    grades.forEach((gradeRow) => {
      const tag = String((gradeRow && gradeRow.tag) || "");
      if (!tags.has(tag)) return;
      const letter = letterFrom(gradeRow);
      if (!letter) return;
      const drop = parseDrop(gradeRow.next_drop_date);
      const dropOn = drop ? drop.toISOString().slice(0, 10) : "";
      const key = tag + "\0" + letter + "\0" + dropOn;
      let bucket = grouped.get(key);
      if (!bucket) {
        bucket = {
          component: repo.component,
          repository: repo.repository,
          tag: tag,
          grade: letter,
          days_left: daysUntil(gradeRow.next_drop_date, now),
          drop_on: dropOn || null,
          architectures: [],
          imageIds: {},
        };
        grouped.set(key, bucket);
      }
      const architecture = String(gradeRow.architecture || "unknown");
      bucket.architectures.push(architecture);
      if (gradeRow.image_id) bucket.imageIds[architecture] = String(gradeRow.image_id);
    });
    return Array.from(grouped.values()).map((row) => {
      const architectures = Array.from(new Set(row.architectures)).sort();
      const first = architectures[0] || "";
      const imageId = row.imageIds[first] || Object.values(row.imageIds)[0] || "";
      return {
        component: row.component,
        repository: row.repository,
        tag: row.tag,
        grade: row.grade,
        days_left: row.days_left,
        drop_on: row.drop_on,
        architectures: architectures.join(", "),
        url: catalogLink(row.repository, repositoryId, imageId),
      };
    });
  }

  async function readRepository(repo, now) {
    const registry = repo.registry || "registry.access.redhat.com";
    const [gradesPayload, repositoryPayload] = await Promise.all([
      getJson(gradesUrl(registry, repo.repository)),
      getJson(repositoryUrl(registry, repo.repository)).catch(() => null),
    ]);
    const repositoryId = String((repositoryPayload && repositoryPayload._id) || "");
    return rowsFor(asList(gradesPayload), repo, repositoryId, now);
  }

  async function mapPool(items, limit, worker) {
    let next = 0;
    async function run() {
      while (next < items.length) {
        const index = next;
        next += 1;
        await worker(items[index], index);
      }
    }
    const workers = Math.max(1, Math.min(limit, items.length));
    await Promise.all(Array.from({ length: workers }, run));
  }

  async function fetchOperatorHealth(hooks) {
    const onProgress = (hooks && hooks.onProgress) || function () {};
    const onUpdate = (hooks && hooks.onUpdate) || function () {};
    const watch = await getJson("watchlist.json");
    const repositories = Array.isArray(watch.repositories) ? watch.repositories : [];
    if (!repositories.length) throw new Error("The watch list is empty.");
    const now = new Date();
    const report = {
      fetched_at: now.toISOString(),
      checked: 0,
      watch: repositories.length,
      failed: 0,
      rows: [],
    };
    const missed = [];
    let sinceRender = 0;
    async function readOne(repo) {
      const rows = await readRepository(repo, now);
      report.checked += 1;
      report.rows.push.apply(report.rows, rows);
    }
    await mapPool(repositories, POOL, async (repo) => {
      try {
        await readOne(repo);
      } catch (error) {
        missed.push(repo);
      }
      report.failed = missed.length;
      onProgress(report.checked + report.failed, report.watch, report.failed);
      sinceRender += 1;
      if (report.rows.length && sinceRender >= 40) {
        sinceRender = 0;
        onUpdate(report);
      }
    });
    if (missed.length) {
      const checkedBefore = report.checked;
      await mapPool(missed, 4, async (repo) => {
        try {
          await readOne(repo);
        } catch (error) {
          /* counted below from how many retries recovered */
        }
        report.failed = missed.length - (report.checked - checkedBefore);
        onProgress(report.checked + report.failed, report.watch, report.failed);
      });
    }
    onUpdate(report);
    return report;
  }

  window.fetchOperatorHealth = fetchOperatorHealth;
})();
