"""Build the optional dense index for hybrid retrieval: knowledge/corpus/embeddings.json.

Embeds every chunk of knowledge/corpus/chunks.jsonl with the configured provider (Gemini embedding model,
task RETRIEVAL_DOCUMENT, 768 dims) and stores the unit-normalised vectors as JSON. The serverless function only
reads this file (pure Python cosine), so it needs neither numpy nor a local embedding model.
Without this file retrieval is BM25 only (still fully functional).
Requires GEMINI_API_KEY in backend/.env. Never prints the key.
"""

from __future__ import annotations

import json
import math
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    from dongu_api.ai import get_provider

    provider = get_provider()
    if provider is None:
        print("GEMINI_API_KEY tanımlı değil; gömme indeksi oluşturulmadı (arama BM25 ile çalışmaya devam eder).")
        return 2
    corpus_dir = ROOT / "knowledge" / "corpus"
    chunks = [json.loads(line) for line in (corpus_dir / "chunks.jsonl").read_text(encoding="utf-8").splitlines() if line.strip()]
    texts = [f"{c['title']} — {c.get('section') or ''}\n{c['text']}"[:6000] for c in chunks]
    vecs = provider.embed(texts, kind="document")
    rows = []
    for v in vecs:
        n = math.sqrt(math.fsum(float(x) * float(x) for x in v)) or 1e-9
        rows.append([round(float(x) / n, 6) for x in v])
    dim = len(rows[0]) if rows else 0
    out = {"model": provider.embed_model, "dim": dim, "ids": [c["id"] for c in chunks], "vectors": rows}
    (corpus_dir / "embeddings.json").write_text(json.dumps(out, separators=(",", ":")), encoding="utf-8")
    print(f"{len(rows)} parça · {dim} boyut · model {provider.embed_model}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
