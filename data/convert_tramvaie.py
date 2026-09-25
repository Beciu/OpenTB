#!/usr/bin/env python3
# Translate the curated tramvaie.csv into the unified vehicles.csv
# schema the backend expects.
#
# Upstream source:  data/tramvaie.csv
#   columns (Romanian):
#     Nr parc            — fleet number
#     Nr inmatriculare   — registration plate
#     An fabricatie      — year built
#     Depou              — depot
#     Istoric            — history (rebuilds, repaints, transfers)
#     Observatii         — notes
#     Tip actual         — current model
#     Tip initial        — model before a rebuild ("-" when never rebuilt)
#   encoding: saved as ANSI (Windows-1250) but carrying stray UTF-8
#   U+FFFD sequences where diacritics were lost upstream, so it is
#   decoded as UTF-8 with a per-byte Windows-1250 fallback.
#
# Output:           backend/data/vehicles.csv
#   columns (English, plus an explicit transport_type), UTF-8:
#     fleet_no, transport_type, model, sub_model, original_model,
#     registration, year_built, depot, history, notes
#
# Every output row carries transport_type=tram. If/when other classes
# acquire per-id provenance (e.g. a forum-curated bus list), they can be
# concatenated in directly without re-running this script.
#
# Operator workflow:
#   1. Replace data/tramvaie.csv with the latest curated version
#   2. python data/convert_tramvaie.py
#   3. docker compose build backend && docker compose up -d
#
# The converted file is committed to the repo so a fresh checkout does
# not require Python on the build host.

from __future__ import annotations

import codecs
import csv
import io
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
SRC = REPO / "data" / "tramvaie.csv"
DST = REPO / "backend" / "data" / "vehicles.csv"

OUTPUT_FIELDS = [
    "fleet_no",
    "transport_type",
    "model",
    "sub_model",
    "original_model",
    "registration",
    "year_built",
    "depot",
    "history",
    "notes",
]

# Filler-only cells in the upstream feed — collapse to empty so we don't
# write "-" into otherwise nullable columns.
EMPTY_TOKENS = {"", "-", "—", "N/A", "n/a", "null"}

# "Tip actual" values that are sub-variants of a base model. The base
# model is what sprites and model attributes (AC) key on; the full value
# is kept as sub_model. Types not listed here are their own base model.
BASE_MODEL = {
    "Bucur LF - CA": "Bucur LF",
    "Bucur LF - CH": "Bucur LF",
}

# Depot spellings as they appear in the source (diacritics lost as "?",
# inconsistent hyphenation) mapped to their proper names. Depots not
# listed here are already spelled correctly.
DEPOT_NAMES = {
    "Dude?ti": "Dudești",
    "Bucure?tii-Noi": "Bucureștii Noi",
    "Bucure?tii Noi": "Bucureștii Noi",
}


def _cp1250_fallback(err: UnicodeDecodeError) -> tuple[str, int]:
    bad = err.object[err.start:err.end]
    return bad.decode("cp1250", errors="replace"), err.end


codecs.register_error("cp1250_fallback", _cp1250_fallback)


def clean(value: str | None) -> str:
    if value is None:
        return ""
    s = value.strip()
    if s in EMPTY_TOKENS:
        return ""
    return s


def year(value: str | None) -> str:
    s = clean(value)
    return s if s.isdigit() and len(s) == 4 else ""


def main() -> int:
    if not SRC.exists():
        print(f"error: source missing at {SRC}", file=sys.stderr)
        return 2

    DST.parent.mkdir(parents=True, exist_ok=True)
    text = SRC.read_bytes().decode("utf-8", errors="cp1250_fallback")

    written = 0
    skipped = 0
    with DST.open("w", newline="", encoding="utf-8") as f_out:
        reader = csv.DictReader(io.StringIO(text, newline=""))
        writer = csv.DictWriter(f_out, fieldnames=OUTPUT_FIELDS)
        writer.writeheader()

        for row in reader:
            fleet_no = clean(row.get("Nr parc"))
            current = clean(row.get("Tip actual"))
            if not fleet_no or not current:
                skipped += 1
                continue
            model = BASE_MODEL.get(current, current)
            depot = clean(row.get("Depou"))
            writer.writerow(
                {
                    "fleet_no": fleet_no,
                    "transport_type": "tram",
                    "model": model,
                    "sub_model": current if current != model else "",
                    "original_model": clean(row.get("Tip initial")),
                    "registration": clean(row.get("Nr inmatriculare")),
                    "year_built": year(row.get("An fabricatie")),
                    "depot": DEPOT_NAMES.get(depot, depot),
                    "history": clean(row.get("Istoric")),
                    "notes": clean(row.get("Observatii")),
                }
            )
            written += 1

    print(f"{SRC.name} -> {DST.relative_to(REPO)}: {written} rows ({skipped} skipped)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
