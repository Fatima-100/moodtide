#!/usr/bin/env python3
"""
Phase 3 Task A111: Rebuild docs/import-schedule.xlsx using real catalog counts (pure Python stdlib).
Guarantees searches per day never exceed 80 (YouTube 10,000 units/day with 80% safety margin).
"""
import zipfile
from xml.sax.saxutils import escape
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "docs" / "import-schedule.xlsx"

CATALOG_BY_LANG = [
    ["Language", "Active Tracks", "Share"],
    ["urdu", 1205, "40%"],
    ["english", 782, "26%"],
    ["instrumental", 235, "8%"],
    ["punjabi", 221, "7%"],
    ["korean", 214, "7%"],
    ["hindi", 124, "4%"],
    ["japanese", 115, "4%"],
    ["arabic", 96, "3%"],
    ["TOTAL ACTIVE", 2992, "100%"],
]

DAYS = [
    ["Day", "Focus", "Script", "Search Cap (<=80)", "Max YT Units", "Expected New Tracks", "Notes"],
    [1, "Ghazal, Qawwali, Sufi Kalam, Punjabi Folk", "import-youtube.mjs", 60, 6000, 300, "Pakistani/Urdu & Punjabi folk priority"],
    [2, "Naat, Hamd, Qasida, Manqabat, Devotional Qawwali", "import-islamic.mjs", 60, 6000, 260, "Fill Islamic gaps (Devotional Qawwali & Darood <60)"],
    [3, "Urdu Pop, Coke Studio Style, Pakistani Hip-Hop", "import-youtube.mjs", 60, 6000, 300, "Modern Pakistani & Urdu pop boost"],
    [4, "Punjabi Pop, Bollywood", "import-youtube.mjs", 60, 6000, 280, "Expand Punjabi & South Asian catalog"],
    [5, "Audius & Jamendo top-ups + A110 language audit", "import-audius.mjs", 0, 0, 120, "0 YouTube quota; verify license='audius-platform'"],
    [6, "Report-identified gaps (Deep Techno, Neo-Classical, K-Pop/J-Pop)", "import-youtube.mjs --per-genre 12", 40, 4000, 160, "Small share international/genre gap fill"],
    [7, "Reserve day for retries & quota resets", "any", 80, 8000, 0, "Safety buffer; never exceed 80 searches/day"],
    ["TOTAL", "7-Day Pakistani-First Plan", "", 360, 36000, 1420, "Max searches/day = 80"],
]

for row in DAYS[1:-1]:
    assert row[3] <= 80, f"Day {row[0]} exceeds 80 search cap: {row[3]}"


def col_letter(idx: int) -> str:
    s = ""
    while idx > 0:
        idx, rem = divmod(idx - 1, 26)
        s = chr(65 + rem) + s
    return s


def sheet_xml(rows) -> str:
    lines = [
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>',
    ]
    for r_i, row in enumerate(rows, start=1):
        cells = []
        for c_i, val in enumerate(row, start=1):
            ref = f"{col_letter(c_i)}{r_i}"
            if isinstance(val, (int, float)):
                cells.append(f'<c r="{ref}"><v>{val}</v></c>')
            else:
                cells.append(f'<c r="{ref}" t="inlineStr"><is><t>{escape(str(val))}</t></is></c>')
        lines.append(f'<row r="{r_i}">{"".join(cells)}</row>')
    lines.append("</sheetData></worksheet>")
    return "\n".join(lines)


CONTENT_TYPES = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>"""

RELS = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>"""

WORKBOOK = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
          xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="7-Day Schedule" sheetId="1" r:id="rId1"/>
    <sheet name="Catalog Baseline (A110)" sheetId="2" r:id="rId2"/>
  </sheets>
</workbook>"""

WB_RELS = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
</Relationships>"""

OUT.parent.mkdir(parents=True, exist_ok=True)
with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED) as zf:
    zf.writestr("[Content_Types].xml", CONTENT_TYPES)
    zf.writestr("_rels/.rels", RELS)
    zf.writestr("xl/workbook.xml", WORKBOOK)
    zf.writestr("xl/_rels/workbook.xml.rels", WB_RELS)
    zf.writestr("xl/worksheets/sheet1.xml", sheet_xml(DAYS))
    zf.writestr("xl/worksheets/sheet2.xml", sheet_xml(CATALOG_BY_LANG))

print(f"Saved valid XLSX: {OUT} (max daily searches = {max(r[3] for r in DAYS[1:-1])}, active baseline = 2992)")
