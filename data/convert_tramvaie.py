#!/usr/bin/env python3
# Translate the community-curated tramvaie.csv into the unified
# vehicles.csv schema the backend expects.
#
# Upstream source:  data/tramvaie.csv
#   columns (Romanian):
#     Nr parc            — fleet number
#     Nr inmatriculare   — registration plate
#     An fabricatie      — year built
#     Subtip             — sub-model
#     Depou              — depot
#     Observatii         — notes
#     Tip                — model
#
# Output:           backend/data/vehicles.csv
#   columns (English, plus an explicit transport_type):
#     fleet_no, transport_type, model, sub_model, registration,
#     year_built, depot, notes
#
# Every output row carries transport_type=tram. If/when other classes
# acquire per-id provenance (e.g. a forum-curated bus list), they can be
# concatenated in directly without re-running this script.
#
# Operator workflow:
#   1. Replace data/tramvaie.csv with the latest upstream version
#   2. python data/convert_tramvaie.py
#   3. docker compose build backend && docker compose up -d
#
# The converted file is committed to the repo so a fresh checkout does
# not require Python on the build host.

from __future__ import annotations

import csv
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
    "registration",
    "year_built",
    "depot",
    "notes",
]

# Filler-only cells in the upstream feed — collapse to empty so we don't
# write "-" into otherwise nullable columns.
EMPTY_TOKENS = {"", "-", "—", "N/A", "n/a", "null"}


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

    written = 0
    skipped = 0
    with SRC.open(newline="", encoding="utf-8") as f_in, DST.open(
        "w", newline="", encoding="utf-8"
    ) as f_out:
        reader = csv.DictReader(f_in)
        writer = csv.DictWriter(f_out, fieldnames=OUTPUT_FIELDS)
        writer.writeheader()

        for row in reader:
            fleet_no = clean(row.get("Nr parc"))
            model = clean(row.get("Tip"))
            if not fleet_no or not model:
                skipped += 1
                continue
            writer.writerow(
                {
                    "fleet_no": fleet_no,
                    "transport_type": "tram",
                    "model": model,
                    "sub_model": clean(row.get("Subtip")),
                    "registration": clean(row.get("Nr inmatriculare")),
                    "year_built": year(row.get("An fabricatie")),
                    "depot": clean(row.get("Depou")),
                    "notes": clean(row.get("Observatii")),
                }
            )
            written += 1

    print(f"{SRC.name} -> {DST.relative_to(REPO)}: {written} rows ({skipped} skipped)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
