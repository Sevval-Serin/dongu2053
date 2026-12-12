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
import os
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))


PER_MINUTE = int(os.environ.get("EMBED_PER_MINUTE", "90"))  # free tier counts each text as one request (limit 100/min)


def embed_throttled(provider, texts: list[str]) -> list[list[float]]:
    from dongu_api.ai import AIError

    out: list[list[float]] = []
    for i in range(0, len(texts), PER_MINUTE):
        group = texts[i:i + PER_MINUTE]
        started = time.monotonic()
        for attempt in range(5):
            try:
                out.extend(provider.embed(group, kind="document"))
                break
            except AIError as exc:
                if exc.code != "ai_quota" or attempt == 4:
                    raise
                print(f"  kota sınırı; 60 sn bekleniyor (deneme {attempt + 1}/5)")
                time.sleep(60)
        print(f"  {len(out)}/{len(texts)}")
        if i + PER_MINUTE < len(texts):
            time.sleep(max(0.0, 61 - (time.monotonic() - started)))
    return out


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
    vecs = embed_throttled(provider, texts)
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
