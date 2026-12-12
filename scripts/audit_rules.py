"""Audit the technical rules (knowledge/requirements.json) against their sources and the indexed corpus.

For every rule: verification class, cited source, whether that source's full text is indexed (open access), is only
represented by catalogue claim records, or is not accessible (e.g. copyrighted standards), plus the best-matching
indexed evidence chunk (BM25) for context. Writes docs/phase-03/rule_audit.md. Deterministic, no AI.
"""

from __future__ import annotations

import json
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

VERIFICATION_TR = {
    "VERIFIED_FROM_SOURCE": "Kaynakta doğrulandı",
    "METHODOLOGY": "Yöntem kuralı (ölçüm var mı?) — eşik yok",
    "NOT_ACCESSIBLE": "Standart tam metni erişilemedi — eşik uygulanmıyor",
    "BUYER_SPEC_REQUIRED": "Alıcı şartnamesi gerekli — eşik kullanıcıdan",
    "SCOPE_FROM_TITLE": "Kapsam standardın başlığından",
    "LITERATURE_GUIDANCE": "Literatür kılavuzu (kabul sınırı değil)",
}


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    from dongu_api.kb import load
    from dongu_api.rag import corpus

    kb = load()
    c = corpus()
    indexed_docs = {ch.sourceId for ch in c.chunks if ch.kind == "document"}
    claim_only = {ch.sourceId for ch in c.chunks if ch.kind == "claim"} - indexed_docs
    rows, issues = [], []
    stats: Counter = Counter()
    for r in kb.requirements:
        src_ids = [s.sourceId for s in (r.sourceRef if isinstance(r.sourceRef, list) else [r.sourceRef]) if s] if r.sourceRef else []
        src_ids = [getattr(s, "sourceId", s) for s in src_ids]
        access = []
        for sid in src_ids:
            s = kb.source(sid)
            if sid in indexed_docs:
                access.append(f"{sid}: tam metin indekste")
            elif sid in claim_only:
                access.append(f"{sid}: yalnızca katalog iddiası")
            else:
                access.append(f"{sid}: indekslenmedi ({s.license if s else 'kaynak yok'})")
        stats[r.verification] += 1
        has_threshold = r.value is not None and not isinstance(r.value, bool) and r.operator in ("<=", ">=", "<", ">")
        if has_threshold and r.verification in ("NOT_ACCESSIBLE",):
            issues.append(f"{r.id}: erişilemeyen standarttan sayısal eşik var")
        if r.verification == "VERIFIED_FROM_SOURCE" and not any("tam metin" in a or "katalog" in a for a in access):
            issues.append(f"{r.id}: 'doğrulandı' ama kaynağı indekste değil")
        hit = c.search(f"{r.label} {r.property}", material=r.materialId, k=1)["results"]
        ev = (f"{hit[0]['title'][:60]} ({hit[0].get('year')})" + (f" s.{hit[0]['page']}" if hit[0].get('page') else "") + (f" § {hit[0]['section'][:40]}" if hit[0].get('section') else "")) if hit else "— ilgili parça bulunamadı"
        rows.append(f"| {r.id} | {r.label} | {'evet' if r.critical else 'hayır'} | {VERIFICATION_TR.get(r.verification, r.verification)} | "
                    f"{r.operator or ''} {'' if r.value is None else r.value} {r.unit or ''} | {'; '.join(access) or '—'} | {ev} |")
    out = ROOT / "docs" / "phase-03" / "rule_audit.md"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(
        "# Teknik kural denetimi (Faz 03)\n\n"
        f"{len(kb.requirements)} kural · " + " · ".join(f"{VERIFICATION_TR.get(k, k)}: {v}" for k, v in stats.most_common()) + "\n\n"
        "Kural motoru yalnızca kaynakta doğrulanan eşikleri uygular; telifli standartlardan (TS EN / EN) eşik çıkarılmaz. "
        "Literatür aralıkları kabul sınırı olarak kullanılmaz. Yapay zekâ kuralları değiştiremez.\n\n"
        "| Kural | Etiket | Kritik | Doğrulama | Eşik | Kaynak erişimi | En yakın indeks kanıtı (BM25, bağlam) |\n|---|---|---|---|---|---|---|\n"
        + "\n".join(rows)
        + "\n\n## Bulgular\n\n" + ("\n".join(f"- {i}" for i in issues) if issues else "- Tutarsızlık bulunmadı.") + "\n",
        encoding="utf-8",
    )
    print(f"{len(rows)} kural denetlendi · {len(issues)} bulgu → {out.relative_to(ROOT)}")
    for i in issues:
        print(" -", i)


if __name__ == "__main__":
    main()
