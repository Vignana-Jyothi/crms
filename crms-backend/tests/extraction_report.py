#!/usr/bin/env python3
"""Accuracy report for timetable_ocr.py.

Runs the extractor over a timetable document and reports, per check, what was
extracted, what was expected, whether it is correct, a confidence, and - when it
is wrong - why. Structural checks (periods, days, merged cells, lunch, course
codes, rooms, faculty) run on any document; value checks run when an
expectations file is supplied.

    python3 extraction_report.py TIMETABLE.docx
    python3 extraction_report.py TIMETABLE.docx --expect expected.json
    python3 extraction_report.py TIMETABLE.pdf --page 1

expected.json is a list, one object per class timetable in the document, e.g.
    [{"academic_year": "2026-27", "branch": "CSE-IoT", "section": "A",
      "main_room_number": "E-339", "semester": "IV",
      "rows": [{"Day": "Monday", "Subject": "OS LAB", "Start Time": "10:00",
                "End Time": "12:00", "Classroom": "E-301 / E-302"}]}]
Only the keys present are checked, and "rows" entries are matched on Day+Subject.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src" / "modules" / "timetable"))
import timetable_ocr as tt  # noqa: E402

DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
CODE_RE = re.compile(r"^\d{2}[A-Z]{2}\d[A-Z]{2}\d{3}$", re.I)
ROOM_RE = re.compile(r"^(?:[A-Z]{1,3}-\d{2,4}|\d{2,4}|[A-Z][A-Za-z. ]{2,20})$")


class Report:
    def __init__(self):
        self.rows = []

    def check(self, name, actual, expected, ok, confidence, reason=""):
        self.rows.append(dict(check=name, actual=actual, expected=expected,
                              status="CORRECT" if ok else "INCORRECT",
                              confidence=confidence, reason="" if ok else reason))

    def render(self):
        w = [max(len(str(r[k])) for r in self.rows + [{"check": "CHECK", "actual": "ACTUAL",
                                                       "expected": "EXPECTED", "status": "STATUS",
                                                       "confidence": "CONF", "reason": "REASON"}])
             for k in ("check", "actual", "expected", "status", "confidence", "reason")]
        w = [min(x, 46) for x in w]
        cut = lambda s, n: (str(s)[: n - 1] + "\u2026") if len(str(s)) > n else str(s)
        line = "  ".join("-" * x for x in w)
        head = ("CHECK", "ACTUAL", "EXPECTED", "STATUS", "CONF", "REASON")
        out = [line, "  ".join(cut(h, x).ljust(x) for h, x in zip(head, w)), line]
        for r in self.rows:
            vals = (r["check"], r["actual"], r["expected"], r["status"], r["confidence"], r["reason"])
            out.append("  ".join(cut(v, x).ljust(x) for v, x in zip(vals, w)))
        out.append(line)
        bad = sum(1 for r in self.rows if r["status"] == "INCORRECT")
        out.append(f"{len(self.rows) - bad}/{len(self.rows)} correct, {bad} incorrect")
        return "\n".join(out)


class Opts:
    """The extractor's CLI defaults, without argparse."""
    lang, psm, debug = "eng", 6, False
    year = dept = section = room = None
    year_fmt = "num"
    merge_options = per_period = split_faculty = False
    out = "."


def audit_page(rep, page, idx, expect, warnings):
    tag = f"p{idx}"
    hdr = page.get("header", {})
    rows = page.get("rows", [])
    tts = page.get("timetables", [])

    # --- 1. header fields -----------------------------------------------------
    for key in ("academic_year", "regulation", "programme", "branch", "section",
                "class_year", "semester", "effective_date", "main_room_number"):
        got = hdr.get(key, "")
        want = (expect or {}).get(key)
        if want is None:
            rep.check(f"{tag} header.{key}", got or "(blank)", "(not asserted)", bool(got),
                      "high" if got else "low", "field not found in the document header")
        else:
            rep.check(f"{tag} header.{key}", got or "(blank)", want, got == want,
                      "high" if got == want else "low",
                      "extracted value differs from the expected one")

    # --- 2. periods and days --------------------------------------------------
    cols = tts[0]["columns"] if tts else []
    periods = [c["period"] for c in cols if not c["is_break"]]
    rep.check(f"{tag} periods detected", periods or "(none)", "[1, 2, 3, 4, 5, 6]",
              periods == [1, 2, 3, 4, 5, 6], "high" if periods == [1, 2, 3, 4, 5, 6] else "low",
              "the period header row was not read as six numbered columns")
    breaks = [c for c in cols if c["is_break"]]
    rep.check(f"{tag} lunch column", f"{len(breaks)} break column(s)", "1 break column",
              len(breaks) == 1, "high" if len(breaks) == 1 else "medium",
              "the lunch column was not recognised as a break")

    days = list(tts[0]["days"].keys()) if tts else []
    rep.check(f"{tag} days detected", ", ".join(days) or "(none)", ", ".join(DAYS),
              days == DAYS, "high" if days == DAYS else "low", "day column misread")

    # --- 3. lunch must never become a class ----------------------------------
    lunch = [r["Subject"] for r in rows if re.sub(r"\s", "", r["Subject"]).upper().startswith("LUNCH")]
    rep.check(f"{tag} lunch not a subject", lunch or "(none)", "(none)", not lunch,
              "high", "the merged LUNCH cell leaked into the class rows")

    # --- 4. merged cells ------------------------------------------------------
    multi = [e for t in tts for es in t["days"].values() for e in es if len(e["periods"]) > 1]
    rep.check(f"{tag} merged (multi-period) cells", f"{len(multi)} found",
              ">= 1 (labs span periods)", bool(multi), "high" if multi else "low",
              "a subject spanning several periods was split or dropped")
    bad_span = [f"{e['subject']} {e['start']}-{e['end']}" for e in multi
                if tt._mins(e["start"]) is not None and tt._mins(e["end"]) is not None
                and tt._mins(e["end"]) <= tt._mins(e["start"])]
    rep.check(f"{tag} merged cell time ranges", bad_span or "all increasing", "all increasing",
              not bad_span, "high", "a merged block ends before it starts")

    # --- 5. course codes ------------------------------------------------------
    codes = sorted({c for ct in page["course_tables"] for tbl in ct["tables"] for rec in tbl
                    for k, c in rec.items() if re.search(r"code", k, re.I) and c.strip()})
    broken = [c for c in codes if not CODE_RE.match(c.replace(" ", ""))]
    rep.check(f"{tag} course codes well formed", f"{len(codes)} codes, {len(broken)} broken",
              "0 broken", not broken, "high" if not broken else "low",
              f"not reconstructed across line breaks: {broken[:3]}")
    row_codes = {r["Course Code"] for r in rows if r["Course Code"]}
    rep.check(f"{tag} codes carried onto rows", f"{len(row_codes)} distinct", ">= 1",
              bool(row_codes), "high" if row_codes else "low",
              "course codes were not attached to the timetable rows")

    # --- 6. rooms -------------------------------------------------------------
    room_vals = sorted({p.strip() for r in rows if r["Classroom"]
                        for p in r["Classroom"].split("/")})
    odd = [v for v in room_vals if not ROOM_RE.match(v)]
    rep.check(f"{tag} room values plausible", f"{len(room_vals)} distinct, {len(odd)} odd",
              "0 odd", not odd, "high" if not odd else "medium",
              f"these do not look like rooms: {odd[:3]}")
    as_code = [v for v in room_vals if CODE_RE.match(v.replace(" ", "").replace("-", ""))]
    rep.check(f"{tag} no course code read as a room", as_code or "(none)", "(none)", not as_code,
              "high", "a course code ended up in the classroom column")
    prefixed = [v for v in room_vals if re.match(r"^[A-Z]{1,3}-\d", v)]
    rep.check(f"{tag} room prefixes kept", f"{len(prefixed)}/{len(room_vals)} keep a block letter",
              "most rooms keep theirs", bool(prefixed) or not room_vals,
              "high" if prefixed else "low", "the 'E-' prefix was stripped")
    # A course the table puts in two rooms at once must reach the rows as one row per
    # room, since a row carries a single room. Checked against the course table, not
    # against a '/' left in the row, which is what used to be emitted.
    idx, labels = tt._course_index(page)
    want_rooms = {}
    for key, info in idx.items():
        untagged = [r for r, t in tt._parse_rooms(info.get("room", "")) if not t]
        if len(set(untagged)) > 1:
            want_rooms[key] = len(set(untagged))
    short_miss = []
    for key, want in want_rooms.items():
        got = {r["Classroom"] for r in rows if tt._norm(r["Subject"]) == key}
        if got and len(got) < want:
            short_miss.append(f"{labels.get(key, key)}: {len(got)} of {want} rooms")
    joined = [r["Classroom"] for r in rows if "/" in r["Classroom"]]
    ok_rooms = not short_miss and not joined
    rep.check(f"{tag} multi-room courses split per room",
              f"{len(want_rooms)} such course key(s), {len(short_miss) + len(joined)} unsplit",
              "one row per room", ok_rooms, "high" if want_rooms else "medium",
              f"still joined or missing a room: {(short_miss + joined)[:3]}")

    # --- 7. faculty -----------------------------------------------------------
    activity = {"LIBRARY", "SPORTS", "MTP", "ECA", "CCA", "SL", "LUNCH"}
    teaching = [r for r in rows if r["Subject"].upper() not in activity]
    missing = sorted({r["Subject"] for r in teaching if not r["Faculty"]})
    rep.check(f"{tag} faculty on every class", f"{len(teaching) - len([r for r in teaching if not r['Faculty']])}"
              f"/{len(teaching)} rows", "all teaching rows", not missing,
              "high" if not missing else "medium",
              f"no course-table match for: {sorted(missing)[:4]}")
    multi_fac = [r for r in rows if " / " in r["Faculty"]]
    rep.check(f"{tag} multi-faculty courses kept whole", f"{len(multi_fac)} row(s)",
              ">= 1 for a lab", bool(multi_fac), "high" if multi_fac else "medium",
              "a course taught by several staff lost names or was split into duplicate rows")
    truncated = sorted({f for r in rows for f in r["Faculty"].split(" / ")
                        if f and (len(f) < 4 or f.endswith("."))})
    rep.check(f"{tag} faculty names complete", truncated or "(none)", "(none)", not truncated,
              "high" if not truncated else "medium", f"looks cut off: {truncated[:3]}")

    # --- 8. duplicate rows ----------------------------------------------------
    # The room is part of the key: a lab running in two rooms at once is deliberately
    # two rows, one per room, and is not the same class emitted twice.
    keys = [(r["Day"], r["Start Time"], r["Subject"], r["Classroom"]) for r in rows]
    dupes = sorted({k for k in keys if keys.count(k) > 1})
    rep.check(f"{tag} no duplicate class rows", dupes or "(none)", "(none)", not dupes,
              "high", f"the same class was emitted more than once: {dupes[:2]}")

    # --- 9. expected rows -----------------------------------------------------
    for want in (expect or {}).get("rows", []):
        got = next((r for r in rows if r["Day"] == want["Day"]
                    and r["Subject"].upper() == want["Subject"].upper()), None)
        label = f"{tag} {want['Day']} {want['Subject']}"
        if not got:
            rep.check(label, "(row missing)", json.dumps(want), False, "low",
                      "no row for this day and subject")
            continue
        for k, v in want.items():
            if k in ("Day", "Subject"):
                continue
            rep.check(f"{label} [{k}]", got.get(k, ""), v, got.get(k, "") == v,
                      "high" if got.get(k, "") == v else "low", "value differs")

    page_warn = [w for w in warnings if w]
    rep.check(f"{tag} extractor warnings", f"{len(page_warn)} raised", "reported, not hidden",
              True, "high")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("doc")
    ap.add_argument("--expect", help="JSON file of expected values (list, one per timetable)")
    ap.add_argument("--page", type=int, help="only audit this timetable (1-based)")
    ap.add_argument("--json", action="store_true", help="print the report as JSON")
    a = ap.parse_args()

    expected = json.loads(Path(a.expect).read_text()) if a.expect else []
    results = tt.extract(Path(a.doc), Opts())
    warnings = []
    for r in results:
        r["rows"] = tt.build_rows(r, Opts(), warnings)

    rep = Report()
    for i, page in enumerate(results, 1):
        if a.page and i != a.page:
            continue
        audit_page(rep, page, i, expected[i - 1] if i <= len(expected) else None, warnings)

    if a.json:
        print(json.dumps(rep.rows, indent=2))
    else:
        print(f"Document: {a.doc}\nTimetables found: {len(results)}\n")
        print(rep.render())
        if warnings:
            print("\nExtractor warnings:")
            for w in dict.fromkeys(warnings):
                print(f"  [check] {w}")
    return 1 if any(r["status"] == "INCORRECT" for r in rep.rows) else 0


if __name__ == "__main__":
    sys.exit(main())
