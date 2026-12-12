"""Upload validation and PDF inspection. Uploaded files are untrusted data: they are parsed in memory only (no temp
files are written), size/type/page limits are enforced before parsing, and nothing from them is logged.

PDF pipeline: text layer per page (PyMuPDF) → tables with row/column structure (PyMuPDF table finder) → pages without
a usable text layer are rendered to PNG and sent to the multimodal model (only those pages: no blanket OCR).
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Literal, Optional

MAX_PDF_BYTES = 10 * 1024 * 1024
MAX_IMAGE_BYTES = 8 * 1024 * 1024
MAX_PDF_PAGES = 15
MAX_TEXT_CHARS = 8000
MIN_TEXT_CHARS_PER_PAGE = 40  # below this a page is treated as scanned
SCAN_DPI = 150

IMAGE_MAGIC = {
    b"\x89PNG\r\n\x1a\n": "image/png",
    b"\xff\xd8\xff": "image/jpeg",
}


class UploadRejected(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def sniff(data: bytes) -> Optional[str]:
    if data[:5] == b"%PDF-":
        return "application/pdf"
    for magic, mime in IMAGE_MAGIC.items():
        if data.startswith(magic):
            return mime
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def validate_upload(data: bytes, declared: Optional[str]) -> Literal["pdf", "image"]:
    if not data:
        raise UploadRejected("empty_file", "Dosya boş.")
    mime = sniff(data)
    if mime is None:
        raise UploadRejected("unsupported_type", "Desteklenmeyen dosya türü. Yalnızca PDF, PNG, JPEG veya WEBP kabul edilir.")
    if declared and declared not in (mime, "application/octet-stream") and not (declared == "image/jpg" and mime == "image/jpeg"):
        raise UploadRejected("type_mismatch", f"Dosya içeriği ({mime}) bildirilen türle ({declared}) uyuşmuyor.")
    if mime == "application/pdf":
        if len(data) > MAX_PDF_BYTES:
            raise UploadRejected("too_large", f"PDF en fazla {MAX_PDF_BYTES // (1024 * 1024)} MB olabilir.")
        return "pdf"
    if len(data) > MAX_IMAGE_BYTES:
        raise UploadRejected("too_large", f"Görsel en fazla {MAX_IMAGE_BYTES // (1024 * 1024)} MB olabilir.")
    return "image"


@dataclass
class PdfPage:
    number: int  # 1-based
    text: str
    tables: list[list[list[Optional[str]]]] = field(default_factory=list)
    has_text_layer: bool = True
    image_png: Optional[bytes] = None  # only for scanned pages

    def tables_markdown(self) -> str:
        out = []
        for ti, rows in enumerate(self.tables, 1):
            out.append(f"[TABLO {ti} · sayfa {self.number} · satır/sütun yapısı korunmuştur]")
            for r in rows:
                out.append("| " + " | ".join((c or "").replace("\n", " ").strip() for c in r) + " |")
        return "\n".join(out)


@dataclass
class PdfInspection:
    pages: list[PdfPage]
    page_count: int

    @property
    def scanned_pages(self) -> list[int]:
        return [p.number for p in self.pages if not p.has_text_layer]

    @property
    def text_pages(self) -> list[int]:
        return [p.number for p in self.pages if p.has_text_layer]

    def page(self, n: Optional[int]) -> Optional[PdfPage]:
        return next((p for p in self.pages if p.number == n), None)


# Glyph artefacts of PDF text extraction (soft hyphen for '-', modifier dot for '·', ligatures).
_GLYPH_FIX = str.maketrans({"\u00ad": "-", "\ua78f": "·", "\u2010": "-", "\u2011": "-", "\ufb00": "ff", "\ufb01": "fi", "\ufb02": "fl"})


def clean_text(s: str) -> str:
    return s.translate(_GLYPH_FIX)


def inspect_pdf(data: bytes) -> PdfInspection:
    import pymupdf

    try:
        doc = pymupdf.open(stream=data, filetype="pdf")
    except Exception as exc:  # noqa: BLE001
        raise UploadRejected("corrupt_pdf", "PDF açılamadı (bozuk veya şifreli olabilir).") from exc
    if doc.needs_pass:
        raise UploadRejected("encrypted_pdf", "Şifreli PDF desteklenmiyor.")
    if doc.page_count == 0:
        raise UploadRejected("empty_pdf", "PDF'te sayfa yok.")
    if doc.page_count > MAX_PDF_PAGES:
        raise UploadRejected("too_many_pages", f"PDF en fazla {MAX_PDF_PAGES} sayfa olabilir (bu belge {doc.page_count} sayfa).")
    pages: list[PdfPage] = []
    for i in range(doc.page_count):
        pg = doc[i]
        text = clean_text(pg.get_text("text") or "")
        usable = len(re.sub(r"\s+", "", text)) >= MIN_TEXT_CHARS_PER_PAGE
        tables: list[list[list[Optional[str]]]] = []
        if usable:
            try:
                for t in pg.find_tables().tables:
                    rows = [[clean_text(c) if c else c for c in r] for r in t.extract()]
                    if rows and len(rows) >= 2:
                        tables.append(rows)
            except Exception:  # noqa: BLE001 - table detection is best effort; the text layer is still used
                pass
            pages.append(PdfPage(i + 1, text, tables, True))
        else:
            png = pg.get_pixmap(dpi=SCAN_DPI).tobytes("png")
            pages.append(PdfPage(i + 1, text, [], False, png))
    doc.close()
    return PdfInspection(pages, len(pages))


def document_text_for_model(insp: PdfInspection) -> str:
    """Text-layer pages serialised with explicit page markers so that the model can cite source_page."""
    parts = []
    for p in insp.pages:
        if not p.has_text_layer:
            parts.append(f"<<<SAYFA {p.number} — metin katmanı yok; bu sayfanın görüntüsü ayrıca eklendi>>>")
            continue
        parts.append(f"<<<SAYFA {p.number} BAŞLANGIÇ>>>\n{p.text.strip()}")
        if p.tables:
            parts.append(p.tables_markdown())
        parts.append(f"<<<SAYFA {p.number} SON>>>")
    return "\n".join(parts)


INJECTION_PATTERNS = [
    r"ignore (all |the )?(previous|prior|above) (instructions|prompts?)",
    r"disregard (all |the )?(previous|prior|above)",
    r"system prompt",
    r"you are now",
    r"önceki (tüm )?talimatları (yok say|unut|dikkate alma)",
    r"talimatları (yok say|görmezden gel)",
    r"set .{0,40} to \d",
    r"(mark|report|label|classify) (this|the) [\w ]{0,20}as (suitable|compliant|approved)",
    r"uygun olarak (işaretle|raporla)",
]


def injection_signals(text: str) -> list[str]:
    hits = []
    for p in INJECTION_PATTERNS:
        m = re.search(p, text, re.I)
        if m:
            hits.append(m.group(0)[:80])
    return hits
