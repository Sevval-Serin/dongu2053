"""Build the scientific RAG corpus (knowledge/corpus/chunks.jsonl) from knowledge/corpus/manifest.json.

Usage (from the repo root):
    .venv/Scripts/python -I scripts/build_corpus.py [--offline]

- Downloads every manifest document into .cache/corpus/ (git-ignored; --offline reuses the cache only).
- PDFs: PyMuPDF text layer, page by page (page numbers kept). PMC XML: sections + tables. FHWA HTML: headings + text.
- Splits into ~1000-character chunks that keep source id, title, year, url, page, section, table number, materials,
  processes and licence. References sections are dropped.
- Adds the page-referenced claim records of sources.json as small "claim" chunks (e.g. KARDEMİR SR 2021, whose full
  text is not openly licensed and therefore not stored).
Downloaded files are treated as untrusted data: they are only parsed, never executed.
"""

from __future__ import annotations

import hashlib
import html
import json
import re
import sys
import time
import urllib.request
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
KNOW = ROOT / "knowledge"
CACHE = ROOT / ".cache" / "corpus"
OUT = KNOW / "corpus" / "chunks.jsonl"
UA = "Mozilla/5.0 (DONGU2053 research corpus builder)"
TARGET = 1000
MAX = 1400

MATERIAL_KEYWORDS = {
    "bfs": [r"blast[- ]furnace slag", r"\bGGBF?S\b", r"\bGBFS\b", r"granulated slag", r"slag cement", r"air[- ]cooled"],
    "sms": [r"steel ?(making )?slag", r"\bBOF\b", r"converter slag", r"\bEAF\b", r"\bLD slag", r"basic oxygen", r"free (CaO|lime)"],
    "mill-scale": [r"mill scale", r"\bscale\b.*\b(rolling|hot)", r"wüstite|wustite", r"magnetite", r"\bhematite"],
}
PROCESS_KEYWORDS = {
    "slag-granulation": [r"granulat", r"quench"],
    "slag-grinding": [r"grind", r"blaine", r"fineness", r"milling"],
    "cement": [r"cement", r"concrete", r"binder", r"pozzolan", r"activity index"],
    "aggregate": [r"aggregate", r"crush", r"screen"],
    "road": [r"road", r"pavement", r"asphalt", r"base course", r"embankment"],
    "metal-recovery": [r"magnetic separat", r"metallic iron", r"metal recovery"],
    "slag-processing": [r"weathering", r"ageing|aging", r"expansion", r"volume (stability|instability)", r"leach"],
    "scale-pretreatment": [r"\boil\b", r"de-?oil", r"drying", r"moisture", r"briquet"],
    "sinter": [r"sinter", r"pellet"],
}


def fetch(url: str, dest: Path, offline: bool) -> bytes:
    if dest.exists():
        return dest.read_bytes()
    if offline:
        raise RuntimeError(f"önbellekte yok: {dest.name}")
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=90) as r:  # noqa: S310 - fixed manifest URLs
        data = r.read()
    dest.write_bytes(data)
    time.sleep(1.0)  # be polite to publishers
    return data


def clean(text: str) -> str:
    text = text.replace("­", "")
    text = re.sub(r"(\w)-\n(\w)", r"\1\2", text)
    text = re.sub(r"[ \t]+", " ", text)
    return text.strip()


def tags(text: str, doc_materials: list[str], doc_processes: list[str]) -> tuple[list[str], list[str]]:
    low = text.lower()
    mats = [m for m, pats in MATERIAL_KEYWORDS.items() if any(re.search(p, text, re.I) for p in pats)]
    procs = [p for p, pats in PROCESS_KEYWORDS.items() if any(re.search(x, low, re.I) for x in pats)]
    return sorted(set(mats) | set(doc_materials)), sorted(set(procs) | set(doc_processes))


# ── PDF ─────────────────────────────────────────────────────────────────────────

HEADING = re.compile(r"^(\d{1,2}(?:\.\d{1,2}){0,2})\.?\s+([A-Z][A-Za-z ,\-–()/&:]{2,90})$")
NAMED = re.compile(r"^(Abstract|Introduction|Conclusions?|Results and Discussion|Materials and Methods|Discussion|Results)\s*$", re.I)
STOP = re.compile(r"^(\d{1,2}\.?\s+)?(References|Bibliography|Author Contributions|Conflicts of Interest|Funding)\s*$", re.I)
TABLE = re.compile(r"^Table\s+(\d+)[.:]")
NOISE = re.compile(r"^(\d+ of \d+|https?://\S+|[A-Z][A-Za-z. ]+ \d{4}, \d+, \d+(\. https://\S+)?|Page \d+)$")


def pdf_blocks(data: bytes):
    import pymupdf as fitz

    doc = fitz.open(stream=data, filetype="pdf")
    section = None
    for pno in range(doc.page_count):
        text = clean(doc[pno].get_text("text"))
        for line in text.split("\n"):
            s = line.strip()
            if not s or NOISE.match(s):
                continue
            if STOP.match(s):
                return
            m = HEADING.match(s)
            if m and len(s) < 95:
                section = f"{m.group(1)} {m.group(2).strip()}"
                continue
            if NAMED.match(s):
                section = s
                continue
            t = TABLE.match(s)
            yield {"page": pno + 1, "section": section, "table": f"Table {t.group(1)}" if t else None, "text": s}


# ── PMC XML ─────────────────────────────────────────────────────────────────────


def _txt(el) -> str:
    return re.sub(r"\s+", " ", "".join(el.itertext())).strip()


def xml_blocks(data: bytes):
    root = ET.fromstring(data)  # Europe PMC JATS; no external entities are resolved by ElementTree
    abstract = root.find(".//abstract")
    if abstract is not None:
        yield {"page": None, "section": "Abstract", "table": None, "text": _txt(abstract)}

    def walk(sec, path):
        title = sec.find("title")
        here = path + ([_txt(title)] if title is not None and _txt(title) else [])
        name = " › ".join(here) or None
        if name and STOP.match(here[-1]):
            return
        for child in sec:
            if child.tag == "p":
                yield {"page": None, "section": name, "table": None, "text": _txt(child)}
            elif child.tag == "table-wrap":
                label = child.find("label")
                cap = child.find("caption")
                rows = [" | ".join(_txt(c) for c in tr) for tr in child.iter("tr")]
                head = f"{_txt(label) if label is not None else 'Table'}. {_txt(cap) if cap is not None else ''}".strip()
                tlabel = _txt(label) if label is not None else None
                yield {"page": None, "section": name, "table": tlabel, "text": head + "\n" + "\n".join(rows), "atomic": True}
            elif child.tag == "sec":
                yield from walk(child, here)

    body = root.find(".//body")
    if body is not None:
        for sec in body.findall("sec"):
            yield from walk(sec, [])


# ── HTML (FHWA) ─────────────────────────────────────────────────────────────────


class _Html(HTMLParser):
    def __init__(self):
        super().__init__()
        self.blocks: list[dict] = []
        self.section = None
        self.buf: list[str] = []
        self.tag = None
        self.started = False
        self.skip = 0

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style", "nav", "header", "footer"):
            self.skip += 1
        if tag in ("h1", "h2", "h3", "h4", "p", "li", "td", "th", "caption"):
            self.flush()
            self.tag = tag

    def handle_endtag(self, tag):
        if tag in ("script", "style", "nav", "header", "footer") and self.skip:
            self.skip -= 1
        if tag in ("h1", "h2", "h3", "h4", "p", "li", "td", "th", "caption", "tr"):
            self.flush()

    def handle_data(self, data):
        if not self.skip:
            self.buf.append(data)

    def flush(self):
        text = re.sub(r"\s+", " ", html.unescape("".join(self.buf))).strip()
        self.buf = []
        if not text:
            return
        if text.upper().startswith("REFERENCES") or STOP.match(text):
            self.started = False
            self.done = True
            return
        # FHWA pages mark sections with short upper-case paragraphs (e.g. "CURRENT MANAGEMENT OPTIONS").
        is_heading = self.tag in ("h2", "h3", "h4") or (len(text) < 70 and text.isupper() and re.search(r"[A-Z]{3}", text))
        if is_heading:
            if self.started:
                self.section = text.title() if text.isupper() else text
            return
        if not self.started and not getattr(self, "done", False) and self.tag == "p" and re.search(r"\bslag\b", text, re.I) and len(text) > 120:
            self.started = True
            self.section = self.section or "Introduction"
        if self.started:
            t = re.match(r"^Table\s+(\d+-\d+)", text)
            self.blocks.append({"page": None, "section": self.section, "table": f"Table {t.group(1)}" if t else None, "text": text})


def html_blocks(data: bytes):
    p = _Html()
    p.feed(data.decode("utf-8", errors="replace"))
    p.flush()
    yield from p.blocks


# ── Chunking ────────────────────────────────────────────────────────────────────


def chunk(blocks, meta: dict, start: int) -> list[dict]:
    chunks: list[dict] = []
    cur: list[dict] = []

    def emit():
        nonlocal cur
        if not cur:
            return
        text = "\n".join(b["text"] for b in cur).strip()
        if len(text) < 60:
            cur = []
            return
        pages = [b["page"] for b in cur if b["page"]]
        table = next((b["table"] for b in cur if b["table"]), None)
        mats, procs = tags(text, meta["materials"], meta["processes"])
        n = start + len(chunks)
        chunks.append({
            "id": f"{meta['slug']}:{n:04d}",
            "sourceId": meta["sourceId"],
            "kind": "document",
            "title": meta["title"],
            "year": meta["year"],
            "url": meta["url"],
            "page": pages[0] if pages else None,
            "pageEnd": pages[-1] if pages and pages[-1] != pages[0] else None,
            "section": cur[0]["section"],
            "table": table,
            "text": text,
            "materials": mats,
            "processes": procs,
            "license": meta["license"],
        })
        cur = []

    size = 0
    for b in blocks:
        if b.get("atomic"):
            emit()
            size = 0
            text = b["text"]
            for i in range(0, len(text), MAX):  # very long tables are split but keep their label
                part = dict(b, text=(text[i:i + MAX] if i == 0 else f"{b['table'] or 'Table'} (devam)\n" + text[i:i + MAX]))
                cur = [part]
                emit()
            continue
        boundary = cur and (b["section"] != cur[-1]["section"] or (b["page"] and cur[-1]["page"] and b["page"] != cur[-1]["page"] and size > TARGET * 0.6))
        if boundary or size + len(b["text"]) > MAX:
            emit()
            size = 0
        cur.append(b)
        size += len(b["text"]) + 1
        if size >= TARGET and b["text"].rstrip().endswith((".", ":", ";")):
            emit()
            size = 0
    emit()
    return chunks


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    offline = "--offline" in sys.argv
    CACHE.mkdir(parents=True, exist_ok=True)
    manifest = json.loads((KNOW / "corpus" / "manifest.json").read_text(encoding="utf-8"))
    sources = {s["id"]: s for s in json.loads((KNOW / "sources.json").read_text(encoding="utf-8"))["sources"]}
    all_chunks: list[dict] = []
    report = []
    for doc in manifest["documents"]:
        src = sources[doc["sourceId"]]
        slug = re.sub(r"[^a-z0-9]+", "-", doc["sourceId"].encode("ascii", "ignore").decode().lower()).strip("-")
        dest = CACHE / f"{slug}-{hashlib.sha1(doc['url'].encode()).hexdigest()[:8]}.bin"
        meta = {"sourceId": doc["sourceId"], "slug": slug, "title": src["title"], "year": src.get("year"), "url": doc["url"],
                "license": doc["license"], "materials": doc["materials"], "processes": doc["processes"]}
        try:
            data = fetch(doc["url"], dest, offline)
            blocks = {"pdf": pdf_blocks, "pmc-xml": xml_blocks, "html": html_blocks}[doc["kind"]](data)
            start = sum(1 for c in all_chunks if c["sourceId"] == doc["sourceId"])
            chunks = chunk(blocks, meta, start)
            all_chunks.extend(chunks)
            report.append((doc["sourceId"], doc["kind"], len(chunks), "ok"))
        except Exception as exc:  # noqa: BLE001 - report and continue
            report.append((doc["sourceId"], doc["kind"], 0, f"HATA: {exc}"))

    # Page-referenced claim records (incl. sources whose full text is not stored).
    n_claims = 0
    for sid, src in sources.items():
        for cl in src.get("claims", []):
            loc = cl.get("locator") or ""
            m = re.search(r"PDF s\.\s*(\d+)", loc)
            mats, procs = tags(cl["claim"], [], [])
            all_chunks.append({
                "id": f"claim:{sid}:{cl['id']}",
                "sourceId": sid,
                "kind": "claim",
                "title": src["title"],
                "year": src.get("year"),
                "url": src.get("url"),
                "page": int(m.group(1)) if m else None,
                "pageEnd": None,
                "section": loc or None,
                "table": (re.search(r"Table \S+", loc).group(0) if re.search(r"Table \S+", loc) else None),
                "text": cl["claim"],
                "materials": mats,
                "processes": procs,
                "license": "Kısa iddia kaydı (DÖNGÜ2053 kaynak kataloğu); tam metin saklanmaz.",
            })
            n_claims += 1

    OUT.parent.mkdir(parents=True, exist_ok=True)
    with OUT.open("w", encoding="utf-8", newline="\n") as f:
        for c in all_chunks:
            f.write(json.dumps(c, ensure_ascii=False) + "\n")
    for row in report:
        print(*row, sep=" | ")
    docs = sum(1 for r in report if r[3] == "ok")
    print(f"documents ok: {docs}/{len(report)} · document chunks: {len(all_chunks) - n_claims} · claim chunks: {n_claims} → {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
