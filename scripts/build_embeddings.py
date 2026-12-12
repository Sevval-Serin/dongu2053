"""Build the optional dense index for hybrid retrieval: knowledge/corpus/embeddings.npy + embeddings.ids.json.

Embeds every chunk of knowledge/corpus/chunks.jsonl with the configured provider (Gemini embedding model,
task RETRIEVAL_DOCUMENT, 768 dims). Without this file retrieval is BM25 only (still fully functional).
Requires GEMINI_API_KEY in backend/.env. Never prints the key.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np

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
    arr = np.asarray(vecs, dtype=np.float32)
    arr /= np.linalg.norm(arr, axis=1, keepdims=True) + 1e-9
    np.save(corpus_dir / "embeddings.npy", arr)
    (corpus_dir / "embeddings.ids.json").write_text(json.dumps({"model": provider.embed_model, "ids": [c["id"] for c in chunks]}), encoding="utf-8")
    print(f"{arr.shape[0]} parça · {arr.shape[1]} boyut · model {provider.embed_model}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
