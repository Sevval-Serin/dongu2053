"""Provider-independent AI interface + the Google Gemini implementation.

- Keys come only from server-side environment variables (or a git-ignored .env next to the repo root / backend/).
- No fake answers: without a key `get_provider()` returns None and the API answers 503 `ai_not_configured`.
- Every generation is schema-constrained (JSON Schema from Pydantic) and validated with Pydantic again on receipt.
"""

from __future__ import annotations

import json
import logging
import os
from abc import ABC, abstractmethod
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Literal, Optional, TypeVar

from pydantic import BaseModel, ValidationError

log = logging.getLogger("dongu_api.ai")

T = TypeVar("T", bound=BaseModel)

DEFAULT_GEMINI_MODEL = "gemini-3.8-flash"  # stable per ai.google.dev/gemini-api/docs/models (checked 2026-12-12)
DEFAULT_GEMINI_EMBED_MODEL = "gemini-embedding-001"
EMBED_DIM = 768


class AIError(Exception):
    """Provider failure mapped to an HTTP status and a user-readable Turkish message."""

    def __init__(self, code: str, message: str, status: int = 502):
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status


@dataclass
class Part:
    kind: Literal["text", "bytes"]
    text: Optional[str] = None
    data: Optional[bytes] = None
    mime: Optional[str] = None

    @staticmethod
    def of_text(t: str) -> "Part":
        return Part("text", text=t)

    @staticmethod
    def of_bytes(b: bytes, mime: str) -> "Part":
        return Part("bytes", data=b, mime=mime)


class AIProvider(ABC):
    name: str
    model: str
    embed_model: Optional[str]

    @abstractmethod
    def generate_structured(self, *, system: str, parts: list[Part], schema: type[T], timeout_s: float = 60.0) -> T: ...

    @abstractmethod
    def embed(self, texts: list[str], *, kind: Literal["document", "query"]) -> list[list[float]]: ...


def inline_schema(schema: dict) -> dict:
    """Inline $defs/$ref and drop 'title' keys: keeps the schema inside the subset structured-output APIs accept."""
    defs = schema.get("$defs", {})

    def walk(node):
        if isinstance(node, dict):
            if "$ref" in node:
                name = node["$ref"].split("/")[-1]
                return walk(defs[name])
            return {k: walk(v) for k, v in node.items() if k not in ("title", "$defs")}
        if isinstance(node, list):
            return [walk(x) for x in node]
        return node

    return walk(schema)


class GeminiProvider(AIProvider):
    name = "google-gemini"

    def __init__(self, api_key: str, model: str, embed_model: str):
        from google import genai

        self._client = genai.Client(api_key=api_key)
        self.model = model
        self.embed_model = embed_model

    def _map_error(self, exc: Exception) -> AIError:
        from google.genai import errors

        if isinstance(exc, errors.ClientError):
            code = getattr(exc, "code", 400)
            if code == 429:
                return AIError("ai_quota", "Yapay zekâ sağlayıcısının kota veya hız sınırına ulaşıldı. Lütfen biraz sonra tekrar deneyin.", 429)
            if code in (401, 403):
                return AIError("ai_auth", "Yapay zekâ sağlayıcısı API anahtarını reddetti (sunucu yapılandırması kontrol edilmeli).", 503)
            if code == 404:
                return AIError("ai_model", f"Model bulunamadı: {self.model}. GEMINI_MODEL ayarını kontrol edin.", 503)
            return AIError("ai_bad_request", f"Yapay zekâ sağlayıcısı isteği reddetti (HTTP {code}).", 502)
        if isinstance(exc, errors.ServerError):
            return AIError("ai_upstream", "Yapay zekâ sağlayıcısında geçici hata. Lütfen tekrar deneyin.", 502)
        name = type(exc).__name__.lower()
        if "timeout" in name:
            return AIError("ai_timeout", "Yapay zekâ sağlayıcısı zamanında yanıt vermedi.", 504)
        return AIError("ai_unreachable", "Yapay zekâ sağlayıcısına erişilemedi.", 502)

    def generate_structured(self, *, system: str, parts: list[Part], schema: type[T], timeout_s: float = 60.0) -> T:
        from google.genai import types

        contents = []
        for p in parts:
            if p.kind == "text":
                contents.append(types.Part.from_text(text=p.text or ""))
            else:
                contents.append(types.Part.from_bytes(data=p.data or b"", mime_type=p.mime or "application/octet-stream"))
        config = types.GenerateContentConfig(
            system_instruction=system,
            temperature=0.0,
            max_output_tokens=12000,
            response_mime_type="application/json",
            response_json_schema=inline_schema(schema.model_json_schema()),
            http_options=types.HttpOptions(timeout=int(timeout_s * 1000)),
        )
        try:
            resp = self._client.models.generate_content(model=self.model, contents=contents, config=config)
        except Exception as exc:  # noqa: BLE001
            raise self._map_error(exc) from exc
        text = getattr(resp, "text", None)
        if not text:
            reason = None
            try:
                reason = resp.candidates[0].finish_reason  # type: ignore[index]
            except Exception:  # noqa: BLE001
                pass
            raise AIError("ai_empty", f"Yapay zekâ boş yanıt döndürdü{f' ({reason})' if reason else ''}.", 502)
        try:
            return schema.model_validate_json(text)
        except ValidationError as exc:
            log.warning("structured output failed validation: %s errors", len(exc.errors()))
            raise AIError("ai_invalid_output", "Yapay zekâ çıktısı beklenen şemaya uymadı; sonuç kullanılmadı.", 502) from exc

    def embed(self, texts: list[str], *, kind: Literal["document", "query"]) -> list[list[float]]:
        from google.genai import types

        out: list[list[float]] = []
        task = "RETRIEVAL_DOCUMENT" if kind == "document" else "RETRIEVAL_QUERY"
        for i in range(0, len(texts), 64):
            batch = texts[i:i + 64]
            try:
                resp = self._client.models.embed_content(
                    model=self.embed_model,
                    contents=batch,
                    config=types.EmbedContentConfig(task_type=task, output_dimensionality=EMBED_DIM),
                )
            except Exception as exc:  # noqa: BLE001
                raise self._map_error(exc) from exc
            out.extend(list(e.values) for e in resp.embeddings)
        return out


# ── Configuration ───────────────────────────────────────────────────────────────


def _load_dotenv() -> None:
    """Minimal .env loader (no dependency). Real environment variables always win."""
    root = Path(__file__).resolve().parent.parent.parent
    for p in (root / ".env", root / "backend" / ".env"):
        if not p.is_file():
            continue
        for line in p.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


@lru_cache(maxsize=1)
def get_provider() -> Optional[AIProvider]:
    _load_dotenv()
    provider = os.environ.get("AI_PROVIDER", "gemini").lower()
    if provider != "gemini":
        log.error("unsupported AI_PROVIDER=%s", provider)
        return None
    key = os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY")
    if not key:
        return None
    return GeminiProvider(key, os.environ.get("GEMINI_MODEL", DEFAULT_GEMINI_MODEL), os.environ.get("GEMINI_EMBED_MODEL", DEFAULT_GEMINI_EMBED_MODEL))


def status() -> dict:
    _load_dotenv()
    p = get_provider()
    return {
        "provider": "google-gemini",
        "configured": p is not None,
        "mode": "live" if p is not None else "not_configured",
        "model": p.model if p else os.environ.get("GEMINI_MODEL", DEFAULT_GEMINI_MODEL),
        "embedModel": p.embed_model if p else os.environ.get("GEMINI_EMBED_MODEL", DEFAULT_GEMINI_EMBED_MODEL),
        "message": None if p else "Yapay zekâ yapılandırılmamış: sunucuda GEMINI_API_KEY ortam değişkeni tanımlı değil. Belge/fotoğraf/metin analizi çalışmaz; sahte sonuç üretilmez.",
    }


def dumps_for_prompt(obj: object) -> str:
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"))
