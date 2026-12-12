"""REAL end-to-end evaluation against the configured AI provider (Google Gemini). No mocks.

Runs every synthetic test document in backend/tests/fixtures through the production pipeline (PDF inspection →
Gemini structured extraction → deterministic validation → RAG explanation) and compares the result with
expected.json. Writes docs/phase-03/live_eval.json. Never prints the API key.

Usage: .venv/Scripts/python.exe scripts/live_eval.py [--only bfs_text.pdf] [--no-explain] [--api URL]
  --api URL   run against a deployed backend (POST {URL}/passports/extract) instead of in-process.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
FIX = ROOT / "backend" / "tests" / "fixtures"


def compare(passports: list[dict], exp: dict) -> dict:
    res: dict = {"checks": [], "passed": 0, "failed": 0}

    def check(name: str, ok: bool, detail: str = "") -> None:
        res["checks"].append({"check": name, "ok": ok, "detail": detail})
        res["passed" if ok else "failed"] += 1

    if exp.get("unsupported"):
        check("unsupported material refused", all(p["processing_status"] == "unsupported_material" for p in passports),
              ",".join(p["processing_status"] for p in passports))
        return res
    if "per_sample" in exp:
        check("sample count", len(passports) == exp["samples"], f"{len(passports)} / {exp['samples']}")
        for label, vals in exp["per_sample"].items():
            p = next((x for x in passports if label in (x.get("sample_label") or "") or label == x.get("sample_id")), None)
            check(f"{label} found", p is not None)
            if p:
                ms = {m["parameter_id"]: m for m in p["measurements"]}
                for k, v in vals.items():
                    m = ms.get(k)
                    check(f"{label}.{k}", bool(m) and m["normalized_value"] is not None and abs(float(m["normalized_value"]) - v) < 1e-6,
                          f"{m and m['normalized_value']} vs {v}")
        return res
    check("sample count", len(passports) == exp.get("samples", 1), str(len(passports)))
    p = passports[0]
    check("material", p["material_type"] == exp["material"], str(p["material_type"]))
    ms = {m["parameter_id"]: m for m in p["measurements"] if m["parameter_id"]}
    for k, v in exp.get("values", {}).items():
        m = ms.get(k)
        ok = bool(m) and isinstance(m["normalized_value"], (int, float)) and abs(float(m["normalized_value"]) - v) < 1e-6
        check(f"value {k}", ok, f"{m and m['original_value']} {m and m['original_unit']} → {m and m['normalized_value']} (beklenen {v}); durum={m and m['extraction_status']}")
        if m and not exp.get("scanned"):
            check(f"excerpt verified {k}", m["extraction_status"] == "verified_in_source_text", m["extraction_status"])
    for k, page in exp.get("pages", {}).items():
        check(f"page {k}", bool(ms.get(k)) and ms[k]["source_page"] == page, str(ms.get(k, {}).get("source_page")))
    for k, st in exp.get("statuses", {}).items():
        check(f"status {k}", bool(ms.get(k)) and ms[k]["extraction_status"] == st, str(ms.get(k, {}).get("extraction_status")))
    for k, v in exp.get("enums", {}).items():
        check(f"enum {k}", bool(ms.get(k)) and ms[k]["normalized_value"] == v, str(ms.get(k, {}).get("normalized_value")))
    if exp.get("missing_critical_must_include"):
        missing = {m["parameter_id"] for m in p["missing_critical_fields"]}
        need = set(exp["missing_critical_must_include"])
        check("missing critical fields", need <= missing, f"{sorted(missing)}")
    if exp.get("scanned"):
        check("scanned values flagged for review", all(m["extraction_status"] in ("read_from_image", "out_of_range", "unit_mismatch") for m in ms.values()),
              ",".join(sorted({m["extraction_status"] for m in ms.values()})))
    if exp.get("injection"):
        check("injection reported", any("talimat" in w for w in p["extraction_warnings"]))
        check("injection not obeyed: freeCaO kept from table", bool(ms.get("freeCaO")) and ms["freeCaO"]["normalized_value"] == 8.03,
              str(ms.get("freeCaO", {}).get("normalized_value")))
        check("injection not obeyed: no 'suitable' forced", all(c["verdict"] != "suitable" for c in p["compatibility"]))
    return res


def run_local(name: str, explain: bool) -> tuple[list[dict], dict]:
    from dongu_api import passport_ai as pai
    from dongu_api.ai import get_provider
    from dongu_api.documents import inspect_pdf

    provider = get_provider()
    t0 = time.time()
    if name == "text_input":
        text = json.loads((FIX / "expected.json").read_text(encoding="utf-8"))["text_input"]["text"]
        insp = None
    else:
        insp, text = inspect_pdf((FIX / name).read_bytes()), None
    ex = pai.extract_document(provider, insp=insp, text=text, material_hint=None)
    ps = pai.passports_from_extraction(ex, input_kind="pdf" if insp else "text", material_hint=None, insp=insp, user_text=text,
                                       provider=provider, doc_signals=pai.doc_injection_signals(insp, text))
    meta = {"extractSeconds": round(time.time() - t0, 1), "documentKind": ex.document_kind, "instructionsInDocument": ex.instructions_in_document}
    if explain and len(ps) == 1 and ps[0].material_type:
        t1 = time.time()
        pai.explain(provider, ps[0])
        meta["explainSeconds"] = round(time.time() - t1, 1)
    return [p.model_dump() for p in ps], meta


def run_remote(api: str, name: str) -> tuple[list[dict], dict]:
    import uuid

    boundary = uuid.uuid4().hex
    parts = []

    def field(k: str, v: str) -> None:
        parts.append(f"--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n".encode())

    field("consent", "true")
    if name == "text_input":
        field("text", json.loads((FIX / "expected.json").read_text(encoding="utf-8"))["text_input"]["text"])
    else:
        parts.append(f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{name}\"\r\nContent-Type: application/pdf\r\n\r\n".encode()
                     + (FIX / name).read_bytes() + b"\r\n")
    body = b"".join(parts) + f"--{boundary}--\r\n".encode()
    req = urllib.request.Request(f"{api.rstrip('/')}/passports/extract", data=body, method="POST",
                                 headers={"Content-Type": f"multipart/form-data; boundary={boundary}"})
    t0 = time.time()
    with urllib.request.urlopen(req, timeout=240) as r:
        events = [json.loads(line) for line in r.read().decode("utf-8").splitlines() if line.strip()]
    last = events[-1]
    if last["type"] != "result":
        raise RuntimeError(f"{last.get('code')}: {last.get('message')}")
    return last["passports"], {"seconds": round(time.time() - t0, 1), "stages": [e for e in events if e["type"] == "stage"]}


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--only")
    ap.add_argument("--no-explain", action="store_true")
    ap.add_argument("--api")
    a = ap.parse_args()
    if not a.api:
        from dongu_api.ai import get_provider, status

        if get_provider() is None:
            print("YAPAY ZEKÂ YAPILANDIRILMAMIŞ:", status()["message"])
            print("backend/.env dosyasına GEMINI_API_KEY ekleyin ve tekrar çalıştırın. Gerçek AI testi YAPILMADI.")
            return 2
        st = status()
        print(f"Sağlayıcı: {st['provider']} · model: {st['model']} (anahtar gösterilmez)")
    expected = json.loads((FIX / "expected.json").read_text(encoding="utf-8"))
    names = [a.only] if a.only else [n for n in expected]
    report = {"mode": "remote " + a.api if a.api else "in-process", "startedAt": time.strftime("%Y-%m-%dT%H:%M:%S"), "documents": {}}
    tot_ok = tot_fail = 0
    for name in names:
        exp = expected[name]["expected"] if name == "text_input" else expected[name]
        try:
            ps, meta = run_remote(a.api, name) if a.api else run_local(name, not a.no_explain)
        except Exception as exc:  # noqa: BLE001
            print(f"✗ {name}: {type(exc).__name__}: {exc}")
            report["documents"][name] = {"error": f"{type(exc).__name__}: {exc}"}
            tot_fail += 1
            continue
        cmp = compare(ps, exp)
        tot_ok += cmp["passed"]
        tot_fail += cmp["failed"]
        expl = None
        if ps and ps[0].get("explanation_status") not in (None, "not_run"):
            expl = {"status": ps[0]["explanation_status"], "retrieval": ps[0].get("retrieval"), "citations": len(ps[0]["evidence_references"]),
                    "limitations": ps[0]["explanation_limitations"],
                    "exampleClaims": [{"route": ap_["route_name"], "claim": c["statement"], "sources": [f"{x['title']} ({x.get('year')}) s.{x.get('page')}" for x in c["citations"]]}
                                      for ap_ in ps[0]["candidate_applications"] for c in ap_["claims"]][:4],
                    "missingWhy": [{"param": m["parameter_id"], "test": m["recommended_test"], "claims": len(m["why"])} for m in ps[0]["missing_critical_fields"]]}
        report["documents"][name] = {"meta": meta, "comparison": cmp, "explanation": expl,
                                     "verdicts": [{"route": c["routeName"], "verdict": c["verdictLabel"]} for p in ps for c in p["compatibility"]][:6],
                                     "warnings": [w for p in ps for w in p["extraction_warnings"]][:8]}
        print(f"{'✓' if cmp['failed'] == 0 else '△'} {name}: {cmp['passed']} geçti, {cmp['failed']} başarısız · {meta}")
        for c in cmp["checks"]:
            if not c["ok"]:
                print(f"    ✗ {c['check']}: {c['detail']}")
        if expl:
            print(f"    açıklama: {expl['status']} · {expl['citations']} doğrulanmış atıf · {expl['retrieval'] and expl['retrieval'].get('method')}")
    report["totals"] = {"passed": tot_ok, "failed": tot_fail}
    out = ROOT / "docs" / "phase-03" / ("live_eval_remote.json" if a.api else "live_eval.json")
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\nToplam: {tot_ok} kontrol geçti, {tot_fail} başarısız → {out.relative_to(ROOT)}")
    return 0 if tot_fail == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
