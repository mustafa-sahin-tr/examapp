"""Card-size webp covers + manifest for the UI (issue #1406).

  python3 -I build_assets.py <codes.tsv> <out dir> <jobs.json>:<png dir> [<jobs.json>:<png dir> ...]

codes.tsv: "<key>\t<code>" lines from the DB the covers were made for (empty code = seed row without a MEB code, matched
by id). Keys are topic-N / subtopic-N (the id in that DB), general-* (subject level) or general-deneme-* (mixed tests).
Writes <out dir>/<key>.webp (640x400) and <out dir>/manifest.json; the API reads the same manifest to map covers to
this environment's ids by code, and to validate a picked cover.
"""

import json
import sys
from pathlib import Path

from PIL import Image

SIZE = (640, 400)
QUALITY = 74


def kind_of(key: str) -> str:
    if key.startswith("subtopic-"):
        return "subtopic"
    if key.startswith("topic-"):
        return "topic"
    if key.startswith("general-deneme-"):
        return "deneme"
    return "general"


def main():
    codes_path, out_dir, *sets = sys.argv[1:]
    codes = {}
    for line in Path(codes_path).read_text().splitlines():
        if line.strip():
            key, _, code = line.partition("\t")
            codes[key.strip()] = code.strip() or None

    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    covers, total = [], 0
    for spec in sets:
        jobs_path, _, png_dir = spec.partition(":")
        for job in json.loads(Path(jobs_path).read_text()):
            key = job["key"]
            png = Path(png_dir) / f"{key}.png"
            if not png.exists():
                print(f"skip {key}: no png", file=sys.stderr)
                continue
            kind = kind_of(key)
            entry = {"key": key, "kind": kind, "subject": job["subject"], "name": job["name"]}
            if kind == "subtopic" and job.get("topic"):
                entry["topic"] = job["topic"]
            if kind in ("topic", "subtopic"):
                if key not in codes:
                    print(f"skip {key}: not in codes.tsv", file=sys.stderr)
                    continue
                entry["id"] = int(key.split("-")[1])
                if codes[key]:
                    entry["code"] = codes[key]
            target = out / f"{key}.webp"
            Image.open(png).convert("RGB").resize(SIZE, Image.LANCZOS).save(target, "WEBP", quality=QUALITY, method=6)
            total += target.stat().st_size
            covers.append(entry)

    order = {"deneme": 0, "general": 1, "topic": 2, "subtopic": 3}
    covers.sort(key=lambda e: (e["subject"], order[e["kind"]], e.get("topic", ""), e["name"]))
    (out / "manifest.json").write_text(json.dumps({"version": 1, "covers": covers}, ensure_ascii=False, indent=1) + "\n")
    print(f"{len(covers)} covers, {total / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
