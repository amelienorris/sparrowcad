"""Write city.json: this repo's files, sizes and commits per day, for sparrowcad.app's code map.

Usage:
    python .github/scripts/export-city.py . apps/app/dist/city.json

Needs the full git history (clone without --depth). Records file paths, line
counts, commit dates and how many commits came from an AI assistant. No names
or emails.
"""

import collections
import json
import re
import subprocess
import sys
from pathlib import Path

CODE = re.compile(r"\.(ts|tsx|js|mjs|cpp|cc|h|hpp|py|rs|css|md)$")
GROUPED = ("apps", "packages")
AI_AUTHORS = {"claude"}


def git(repo, *args):
    return subprocess.run(
        ["git", "-C", str(repo), *args], capture_output=True, text=True, check=True
    ).stdout


def district(path):
    parts = path.split("/")
    if len(parts) == 1:
        return "root"
    if parts[0] in GROUPED and len(parts) > 2:
        return "/".join(parts[:2])
    return parts[0]


def layout_table(repo):
    """Rows of the README's '## Layout' table, used as the page's 'before'."""
    readme = (repo / "README.md").read_text(encoding="utf-8", errors="ignore")
    m = re.search(r"^## Layout\s*\n(.*?)(?=^## |\Z)", readme, re.S | re.M)
    rows = []
    if not m:
        return rows
    for line in m.group(1).splitlines():
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if len(cells) != 2 or set(cells[0]) <= set("-: ") or cells[0] == "Path":
            continue
        rows.append([cells[0].strip("`"), cells[1]])
    return rows


def main(repo, out):
    repo = Path(repo)
    files = [
        f
        for f in git(repo, "ls-files").splitlines()
        if CODE.search(f) and not f.endswith(".d.ts") and not f.startswith(".")
    ]
    log = git(repo, "log", "--name-only", "--format=@@%ad|%an", "--date=short")
    per = collections.defaultdict(collections.Counter)
    ai = collections.Counter()
    dates = set()
    day = author = None
    for line in log.splitlines():
        if line.startswith("@@"):
            day, author = line[2:].split("|", 1)
            dates.add(day)
        elif line.strip():
            per[line][day] += 1
            if author.strip().lower() in AI_AUTHORS:
                ai[line] += 1
    days = sorted(dates)
    rows = []
    for f in files:
        try:
            loc = sum(1 for _ in open(repo / f, encoding="utf-8", errors="ignore"))
        except OSError:
            continue
        rows.append([f, district(f), loc, [per[f][d] for d in days], ai[f]])
    data = {
        "repo": "amelienorris/sparrowcad",
        "commit": git(repo, "rev-parse", "--short", "HEAD").strip(),
        "days": days,
        "layout": layout_table(repo),
        "f": rows,
    }
    Path(out).write_text(json.dumps(data, separators=(",", ":")) + "\n")
    print(f"{len(rows)} files, {len(days)} days -> {out}")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2])
