#!/usr/bin/env python3
"""Serve the dashboard and a catalog snapshot.

The browser reads GET /api/dashboard. A finished catalog scan is kept on disk
and served immediately, including after a restart. A new scan runs in the
background and replaces that result when it finishes. days_left is calculated
when a request arrives, from the stored drop date and the current UTC day.
"""

from __future__ import annotations

import json
import mimetypes
import os
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

ROOT = Path(__file__).resolve().parent
WATCHLIST = ROOT / "watchlist.json"
CATALOG = "https://catalog.redhat.com/api/containers/v1"
DEFAULT_REGISTRY = "registry.access.redhat.com"
WORKERS = 12
RETRY_WORKERS = 4
SCAN_EVERY_SECONDS = 30 * 60
REQUEST_TIMEOUT = 120

mimetypes.add_type("text/css", ".css")
mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("application/json", ".json")

lock = threading.Lock()
snapshot: dict | None = None
scanning = False


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def parse_drop(value: object) -> datetime | None:
    if value is None:
        return None
    text = str(value).strip()
    if not text:
        return None
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def drop_on(value: object) -> str:
    drop = parse_drop(value)
    if drop is None:
        return ""
    return drop.date().isoformat()


def days_left(drop_day: str | None, now: datetime) -> int | None:
    if not drop_day:
        return None
    return (datetime.fromisoformat(drop_day).date() - now.astimezone(timezone.utc).date()).days


def letter_from(grade_row: dict) -> str:
    freshness = grade_row.get("freshness_grades") or []
    if not freshness or not isinstance(freshness[0], dict):
        return ""
    grade = freshness[0].get("grade")
    if grade is None or str(grade).strip() == "":
        return ""
    return str(grade).strip().upper()


def catalog_link(repository: str, repository_id: str, image_id: str) -> str:
    if not repository_id or not image_id:
        return ""
    return (
        "https://catalog.redhat.com/software/containers/"
        f"{repository}/{repository_id}?image={image_id}&container-tabs=security"
    )


def rows_for(grades: list, repo: dict, repository_id: str) -> list[dict]:
    tags = set(repo.get("tags") or [])
    grouped: dict[tuple[str, str, str], dict] = {}
    for grade_row in grades:
        if not isinstance(grade_row, dict):
            continue
        tag = str(grade_row.get("tag") or "")
        if tag not in tags:
            continue
        letter = letter_from(grade_row)
        if not letter:
            continue
        day = drop_on(grade_row.get("next_drop_date"))
        key = (tag, letter, day)
        bucket = grouped.get(key)
        if bucket is None:
            bucket = {
                "component": repo.get("component") or "",
                "repository": repo.get("repository") or "",
                "tag": tag,
                "grade": letter,
                "drop_on": day or None,
                "architectures": [],
                "image_ids": {},
            }
            grouped[key] = bucket
        architecture = str(grade_row.get("architecture") or "unknown")
        bucket["architectures"].append(architecture)
        if grade_row.get("image_id"):
            bucket["image_ids"][architecture] = str(grade_row["image_id"])
    rows = []
    for bucket in grouped.values():
        architectures = sorted(set(bucket["architectures"]))
        first = architectures[0] if architectures else ""
        image_id = bucket["image_ids"].get(first) or next(iter(bucket["image_ids"].values()), "")
        rows.append(
            {
                "component": bucket["component"],
                "repository": bucket["repository"],
                "tag": bucket["tag"],
                "grade": bucket["grade"],
                "drop_on": bucket["drop_on"],
                "architectures": ", ".join(architectures),
                "url": catalog_link(bucket["repository"], repository_id, image_id),
            }
        )
    return rows


def get_json(url: str) -> object:
    last_error: Exception | None = None
    for _attempt in range(2):
        request = urllib.request.Request(url, headers={"Accept": "application/json"})
        try:
            with urllib.request.urlopen(request, timeout=REQUEST_TIMEOUT) as response:
                return json.loads(response.read().decode("utf-8"))
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
            last_error = exc
    raise last_error or RuntimeError("Catalog request failed")


def as_list(payload: object) -> list:
    if isinstance(payload, list):
        return payload
    if isinstance(payload, dict) and isinstance(payload.get("data"), list):
        return payload["data"]
    raise RuntimeError("Catalog grades response was not a list")


def read_repository(repo: dict) -> list[dict]:
    registry = repo.get("registry") or DEFAULT_REGISTRY
    repository = repo["repository"]
    base = f"{CATALOG}/repositories/registry/{registry}/repository/{repository}"
    grades_payload = get_json(base + "/grades")
    try:
        repository_payload = get_json(base)
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, RuntimeError):
        repository_payload = None
    repository_id = ""
    if isinstance(repository_payload, dict):
        repository_id = str(repository_payload.get("_id") or "")
    return rows_for(as_list(grades_payload), repo, repository_id)


def attempt(repos: list[dict], workers: int) -> tuple[list[dict], list[dict]]:
    rows: list[dict] = []
    missed: list[dict] = []
    result_lock = threading.Lock()

    def work(repo: dict) -> None:
        try:
            result = read_repository(repo)
        except Exception:
            with result_lock:
                missed.append(repo)
            return
        with result_lock:
            rows.extend(result)

    if not repos:
        return rows, missed
    with ThreadPoolExecutor(max_workers=min(workers, len(repos))) as executor:
        list(executor.map(work, repos))
    return rows, missed


def scan_once() -> None:
    global snapshot, scanning
    with lock:
        if scanning:
            return
        scanning = True
    try:
        watch = json.loads(WATCHLIST.read_text(encoding="utf-8"))
        repos = watch.get("repositories") or []
        if not isinstance(repos, list) or not repos:
            raise RuntimeError("The watch list is empty.")
        started = utcnow()
        print(f"catalog scan started for {len(repos)} repositories", flush=True)
        rows, missed = attempt(repos, WORKERS)
        if missed:
            recovered, missed = attempt(missed, RETRY_WORKERS)
            rows.extend(recovered)
        finished = {
            "scanned_at": started.isoformat(),
            "checked": len(repos) - len(missed),
            "watch": len(repos),
            "failed": len(missed),
            "rows": rows,
        }
        with lock:
            snapshot = finished
        save_snapshot(finished)
        print(
            f"catalog scan finished: {finished['checked']} checked, {finished['failed']} failed, {len(rows)} rows",
            flush=True,
        )
    except Exception as exc:
        print(f"catalog scan failed: {exc}", flush=True)
    finally:
        with lock:
            scanning = False


def snapshot_file() -> Path:
    configured = os.environ.get("SNAPSHOT_PATH", "").strip()
    if configured:
        return Path(configured)
    return Path("/tmp/openshift-operator-health-snapshot.json")


def snapshot_document(raw: object) -> dict | None:
    if not isinstance(raw, dict) or not isinstance(raw.get("rows"), list):
        return None
    rows = [row for row in raw["rows"] if isinstance(row, dict)]
    return {
        "scanned_at": str(raw.get("scanned_at") or ""),
        "checked": int(raw.get("checked") or 0),
        "watch": int(raw.get("watch") or 0),
        "failed": int(raw.get("failed") or 0),
        "rows": rows,
    }


def load_snapshot() -> None:
    global snapshot
    path = snapshot_file()
    if not path.is_file():
        print(f"no saved snapshot at {path}", flush=True)
        return
    try:
        document = snapshot_document(json.loads(path.read_text(encoding="utf-8")))
    except (OSError, json.JSONDecodeError, TypeError, ValueError) as exc:
        print(f"could not read saved snapshot: {exc}", flush=True)
        return
    if document is None:
        print(f"saved snapshot at {path} was not usable", flush=True)
        return
    with lock:
        snapshot = document
    print(
        f"loaded saved snapshot: {len(document['rows'])} rows from {document['scanned_at']}",
        flush=True,
    )


def save_snapshot(document: dict) -> None:
    path = snapshot_file()
    temporary = path.with_suffix(path.suffix + ".tmp")
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        temporary.write_text(json.dumps(document), encoding="utf-8")
        temporary.replace(path)
    except OSError as exc:
        print(f"could not save snapshot: {exc}", flush=True)
        return
    print(f"saved snapshot to {path}", flush=True)


def scan_loop() -> None:
    while True:
        scan_once()
        time.sleep(SCAN_EVERY_SECONDS)


def dashboard_document() -> dict:
    with lock:
        current = deepcopy(snapshot)
    now = utcnow()
    if current is None:
        return {
            "status": "pending",
            "message": "Waiting for the first catalog scan.",
            "fetched_at": "",
            "checked": 0,
            "watch": 0,
            "failed": 0,
            "rows": [],
        }
    for row in current["rows"]:
        row["days_left"] = days_left(row.get("drop_on"), now)
    current["status"] = "ready"
    current["fetched_at"] = current["scanned_at"]
    current["computed_at"] = now.isoformat()
    return current


def safe_file(url_path: str) -> Path | None:
    relative = unquote(urlparse(url_path).path).lstrip("/")
    if not relative:
        relative = "index.html"
    candidate = (ROOT / relative).resolve()
    if candidate != ROOT and ROOT not in candidate.parents:
        return None
    if candidate.is_dir():
        candidate = candidate / "index.html"
    if not candidate.is_file():
        return None
    if candidate.resolve() == snapshot_file().resolve():
        return None
    return candidate


class Handler(BaseHTTPRequestHandler):
    def do_GET(self) -> None:
        if urlparse(self.path).path == "/api/dashboard":
            body = json.dumps(dashboard_document()).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)
            return
        target = safe_file(self.path)
        if target is None:
            self.send_error(404)
            return
        data = target.read_bytes()
        content_type = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, format: str, *args: object) -> None:
        print(f"{self.address_string()} {format % args}", flush=True)


def main() -> None:
    import sys

    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
    load_snapshot()
    threading.Thread(target=scan_loop, daemon=True).start()
    server = ThreadingHTTPServer(("0.0.0.0", port), Handler)
    print(f"serving dashboard on http://0.0.0.0:{port}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
