#!/usr/bin/env python3
"""Refresh watchlist.json from the image-health monitor watch list.

The file names which repositories the page asks the catalog about.
It does not contain CHI grades. The page reads those from the catalog.
"""

from __future__ import annotations

import json
from pathlib import Path

DEST = Path(__file__).resolve().parent / "watchlist.json"
CANDIDATES = (
    Path(__file__).resolve().parents[1]
    / "ACM/skills/image-health-monitor/containers-to-scan.yaml",
    Path(__file__).resolve().parents[1]
    / "ACM/skills/.claude/skills/image-health-monitor/containers-to-scan.yaml",
)
DEFAULT_REGISTRY = "registry.access.redhat.com"


def unquote(value: str) -> str:
    text = value.strip()
    if text[:1] in "\"'" and text[-1:] == text[:1]:
        return json.loads(text)
    return text


def load_watch_list(path: Path) -> dict:
    current: dict | None = None
    repositories: list[dict] = []

    def finish() -> None:
        nonlocal current
        if current and current["repository"] and current["tags"]:
            repositories.append(current)
        current = None

    for line in path.read_text(encoding="utf-8").splitlines():
        if line.startswith("  - component:"):
            finish()
            current = {
                "component": unquote(line.split(":", 1)[1]),
                "registry": DEFAULT_REGISTRY,
                "repository": "",
                "tags": [],
            }
            continue
        if current is None:
            continue
        if line.startswith("    repository:"):
            current["repository"] = unquote(line.split(":", 1)[1])
        elif line.startswith("    registry:"):
            current["registry"] = unquote(line.split(":", 1)[1])
        elif line.startswith("    versions:"):
            versions = json.loads(line.split(":", 1)[1].strip())
            seen: set[str] = set()
            tags: list[str] = []
            for version in versions:
                text = str(version).strip()
                if not text:
                    continue
                tag = text if text.lower().startswith("v") else f"v{text}"
                if tag in seen:
                    continue
                seen.add(tag)
                tags.append(tag)
            current["tags"] = tags
    finish()
    if not repositories:
        raise SystemExit(f"{path} did not contain any images")
    return {"registry": DEFAULT_REGISTRY, "repositories": repositories}


def main() -> None:
    source = next((path for path in CANDIDATES if path.is_file()), None)
    if source is None:
        raise SystemExit("containers-to-scan.yaml was not found next to this repo")
    payload = load_watch_list(source)
    DEST.write_text(json.dumps(payload, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"wrote {len(payload['repositories'])} repositories to {DEST.name}")


if __name__ == "__main__":
    main()
