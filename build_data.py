#!/usr/bin/env python3
"""Refresh data.js from the image health monitor report."""

from __future__ import annotations

import json
from pathlib import Path

REFERENCES = (
    Path(__file__).resolve().parents[1]
    / "ACM/skills/.claude/skills/image-health-monitor/references"
)
REPORT = REFERENCES / "grades-including-a.json"
if not REPORT.exists():
    REPORT = REFERENCES / "grade-b-or-worse.json"
DEST = Path(__file__).resolve().parent / "data.js"


def main() -> None:
    doc = json.loads(REPORT.read_text(encoding="utf-8"))
    rows = []
    for row in doc["rows"]:
        drop = row.get("next_drop_date") or ""
        rows.append(
            {
                "component": row["component"],
                "repository": row["repository"],
                "tag": row["tag"],
                "grade": row["grade"],
                "days_left": row.get("days_left"),
                "drop_on": drop[:10] if drop else None,
                "architectures": ", ".join(row.get("architectures") or []),
                "url": row.get("catalog_url") or "",
            }
        )
    payload = {
        "fetched_at": doc["fetched_at"],
        "checked": doc["repositories_checked"],
        "watch": doc["repositories_in_watch_list"],
        "failed": len(doc.get("errors") or []),
        "rows": rows,
    }
    DEST.write_text(
        "window.IMAGE_HEALTH = " + json.dumps(payload, separators=(",", ":")) + ";\n",
        encoding="utf-8",
    )
    print(f"wrote {len(rows)} rows to {DEST}")


if __name__ == "__main__":
    main()
