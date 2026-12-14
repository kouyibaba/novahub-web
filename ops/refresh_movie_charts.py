"""Refresh the dated offline movie charts. Run sync_web_assets.py afterwards."""
import json
from pathlib import Path
import re
import time
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
SEED = ROOT / "seed_data.js"
MARKER = "window.__NH_MOVIE_CHARTS__ = "
BASE = "https://movie.douban.com/"


def fetch_chart(genre):
    url = BASE + f"j/chart/top_list?type={genre}&interval_id=100:90&action=&start=0&limit=100"
    request = urllib.request.Request(url, headers={
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        "Referer": BASE,
    })
    with urllib.request.urlopen(request, timeout=12) as response:
        rows = json.loads(response.read(512 * 1024))
    ordered = sorted(rows, key=lambda row: (-float(row["score"]), -int(row["vote_count"])))
    seen = set()
    rows = []
    for row in ordered:
        if row.get("title") and row["id"] not in seen and 0 < float(row["score"]) <= 10:
            seen.add(row["id"])
            rows.append(row)
            if len(rows) == 10:
                break
    if len(rows) != 10:
        raise ValueError("incomplete chart")
    return [{key: row[key] for key in ("id", "title", "score", "cover_url",
                                       "release_date", "regions", "vote_count")} for row in rows]


def main():
    genres = json.loads(re.search(r"const MOVIE_GENRES = (\[.*?\]);",
                                 (ROOT / "local_engine.js").read_text("utf8"), re.S)[1])
    existing = SEED.read_text("utf8")
    header, _, saved = existing.partition(MARKER)
    charts = json.loads(saved.strip().rstrip(";")) if saved else {}
    for code, genre in genres:
        try:
            rows = fetch_chart(code)
            charts[str(code)] = {"at": int(time.time() * 1000), "items": rows}
            print(genre, len(rows), flush=True)
        except (OSError, KeyError, ValueError, TypeError) as error:
            print(genre, type(error).__name__, "keeping previous data", flush=True)
        time.sleep(1.5)
    if not charts:
        raise SystemExit("No chart data available")
    snapshot = json.dumps(charts, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
    SEED.write_text(header + MARKER + snapshot + ";\n", encoding="utf8", newline="\n")
    print(len(charts), "charts available")


if __name__ == "__main__":
    main()
