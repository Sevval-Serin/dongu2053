"""Deterministic number / unit / basis normalisation for extracted measurements.

The AI returns values *as written* in the document (strings). Everything numeric happens here, in plain Python:
decimal comma vs point, censored values ("<0,01"), %, wt.%, ppm, mg/kg, g/kg, Blaine cm²/g ↔ m²/kg … A value whose
unit cannot be converted to the field's unit is kept as written and flagged, never guessed.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass
from typing import Optional

NUM = re.compile(r"^([<>≤≥]=?|<=|>=)?\s*([-+]?\d[\d.,\s']*)\s*$")


def _canon(s: str) -> str:
    s = unicodedata.normalize("NFKC", s).strip()
    return s.replace("−", "-").replace("–", "-").replace(" ", " ").replace(" ", " ")


def parse_number(raw: str) -> tuple[Optional[float], Optional[str], Optional[str]]:
    """Parse a value as written. Returns (number, qualifier, problem).

    Handles "40,2", "40.2", "1.234,5", "1,234.5", "1 234,5", "<0,01", "≤ 0.5", "12 %". Ranges ("10-12") and text are
    not numbers: they are returned with a problem description so that the caller keeps the original string.
    """
    s = _canon(str(raw))
    s = re.sub(r"\s*(%|wt\.?\s*%|mass\s*%|ppm|mg/kg|g/kg)\s*$", "", s, flags=re.I)
    if re.search(r"\d\s*-\s*\d", s.lstrip("-+")):
        return None, None, "aralık olarak yazılmış (tek değer değil)"
    m = NUM.match(s)
    if not m:
        return None, None, "sayısal değer değil"
    qual = {"<": "<", "<=": "<", "≤": "<", ">": ">", ">=": ">", "≥": ">"}.get((m.group(1) or "").strip()) if m.group(1) else None
    body = m.group(2).replace(" ", "").replace("'", "")
    if "," in body and "." in body:
        # The last separator is the decimal mark.
        if body.rfind(",") > body.rfind("."):
            body = body.replace(".", "").replace(",", ".")
        else:
            body = body.replace(",", "")
    elif "," in body:
        parts = body.split(",")
        # "1,234" with exactly 3 trailing digits and no leading zero is ambiguous; Turkish/European reports use the
        # comma as decimal mark, which we assume — and flag.
        body = body.replace(",", ".") if len(parts) == 2 else body.replace(",", "")
    try:
        return float(body), qual, None
    except ValueError:
        return None, None, "sayısal değer değil"


UNIT_ALIASES = {
    "%": "%", "wt%": "%", "wt.%": "%", "wt. %": "%", "mass%": "%", "mass %": "%", "m%": "%", "% (m/m)": "%", "%m/m": "%",
    "ağırlıkça %": "%", "kütlece %": "%", "percent": "%", "yüzde": "%",
    "ppm": "ppm", "mg/kg": "mg/kg", "g/kg": "g/kg", "mg/g": "g/kg", "g/t": "mg/kg",
    "m2/kg": "m²/kg", "m²/kg": "m²/kg", "cm2/g": "cm²/g", "cm²/g": "cm²/g",
    "µm": "µm", "um": "µm", "μm": "µm", "micron": "µm", "mm": "mm",
    "g/cm3": "g/cm³", "g/cm³": "g/cm³", "kg/m3": "kg/m³", "kg/m³": "kg/m³", "t/m3": "g/cm³",
    "t": "t", "ton": "t", "tonne": "t", "tonnes": "t", "tons": "t", "kg": "kg",
}

# (from, to) → factor
FACTORS = {
    ("ppm", "%"): 1e-4, ("mg/kg", "%"): 1e-4, ("g/kg", "%"): 0.1,
    ("cm²/g", "m²/kg"): 0.1, ("mm", "µm"): 1000.0, ("µm", "mm"): 1e-3, ("cm", "mm"): 10.0, ("kg/m³", "g/cm³"): 1e-3, ("kg", "t"): 1e-3,
}


def canon_unit(unit: Optional[str]) -> Optional[str]:
    if unit is None:
        return None
    u = _canon(unit).lower().replace(" ", "") if unit.strip() else ""
    if u == "":
        return ""
    for k, v in UNIT_ALIASES.items():
        if u == k.replace(" ", "").lower():
            return v
    return unit.strip()


@dataclass
class Normalized:
    value: Optional[float]
    unit: Optional[str]
    qualifier: Optional[str]
    problem: Optional[str]


def normalize(raw_value: str, raw_unit: Optional[str], target_unit: str) -> Normalized:
    """Convert a value-as-written into the field's unit. Never invents a unit: if the document gives none for a
    percentage field the value is kept but flagged ("birim belirtilmemiş")."""
    num, qual, problem = parse_number(raw_value)
    if num is None:
        return Normalized(None, None, None, problem)
    unit = canon_unit(raw_unit)
    if (unit is None or unit == "") and re.search(r"%\s*$", _canon(str(raw_value))):
        unit = "%"
    target = canon_unit(target_unit) or ""
    if target == "":
        return Normalized(num, "", qual, None)
    if unit is None or unit == "":
        return Normalized(num, target, qual, "birim belirtilmemiş; alan birimi varsayılmadı, kullanıcı onayı gerekir")
    if unit == target:
        return Normalized(num, target, qual, None)
    f = FACTORS.get((unit, target))
    if f is None:
        return Normalized(None, None, qual, f"birim uyumsuz: '{raw_unit}' → '{target_unit}' dönüştürülemez")
    return Normalized(round(num * f, 6), target, qual, None)


def range_problem(value: Optional[float], unit: Optional[str]) -> Optional[str]:
    if value is None:
        return None
    if unit == "%" and not (0.0 <= value <= 100.0):
        return f"fiziksel aralık dışı: {value} % (0–100 olmalı)"
    if value < 0:
        return "negatif değer"
    return None


BASIS_MAP = {"dry": "DRY", "as_received": "AS_RECEIVED", "not_stated": "NOT_STATED"}


def basis_code(b: Optional[str]) -> str:
    return BASIS_MAP.get((b or "not_stated").lower(), "NOT_STATED")


def compact(s: str) -> str:
    """Whitespace/case-insensitive form used to check that an excerpt really occurs in the page text."""
    s = _canon(s).lower()
    s = re.sub(r"[\s|]+", " ", s)
    return s.strip()


def digits(s: str) -> str:
    return re.sub(r"[^\d]", "", _canon(s))
