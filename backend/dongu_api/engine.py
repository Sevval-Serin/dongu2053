"""Rule-based technical compatibility engine.

Mirrors `src/engine/compatibility.ts`; both implementations are checked against the shared vectors in
`knowledge/test-vectors/compatibility.json`.

Criterion status:
  pass        the measurement satisfies the rule
  fail        the measurement violates the rule
  missing     the measurement needed by the rule is absent
  unverified  the measurement exists but the rule cannot decide (acceptance threshold unknown / not accessible,
              buyer specification not entered, or measured with a method outside the rule's scope)

Verdict precedence:
  1. any critical criterion fails                       → unsuitable    (Uygun değil)
  2. any critical measurement is missing                → insufficient  (Yetersiz bilgi)
  3. any criterion is not "pass" (soft fail / missing / unverified) → conditional (Koşullu uygun)
  4. otherwise                                          → suitable      (Uygun)

The engine never certifies anything; "suitable" only means "no rule in this rule set objects".
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Optional

from .kb import KnowledgeBase
from .models import (
    CATEGORY_RANK,
    CompatibilityResult,
    CriterionResult,
    DataProvenance,
    Dependency,
    MaterialMeasurement,
    ProvenanceCategory,
    RuleSource,
    Scalar,
    TechnicalRequirement,
)

DISCLAIMER = (
    "Bu sonuç kural tabanlı bir ön değerlendirmedir; teknik sertifikasyon, standart uygunluk beyanı veya yasal izin "
    "değildir. Kabul eşiği doğrulanmamış kurallar karar üretmez."
)

VERDICT_LABEL = {
    "suitable": "Uygun",
    "conditional": "Koşullu uygun",
    "unsuitable": "Uygun değil",
    "insufficient": "Yetersiz bilgi",
}

DERIVED_INPUTS = {"basicity": ("CaO", "MgO", "SiO2")}


@dataclass
class Obs:
    value: Scalar
    method: Optional[str]
    qualifier: Optional[str]
    category: ProvenanceCategory
    source_ids: list[str]


def _num(v: object) -> Optional[float]:
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        return None
    return float(v)


def observe(prop: str, by_key: dict[str, Obs]) -> Optional[Obs]:
    if prop == "basicity":
        parts = [by_key.get(k) for k in DERIVED_INPUTS["basicity"]]
        if any(p is None or _num(p.value) is None or p.qualifier for p in parts):
            return None
        cao, mgo, sio2 = (_num(p.value) for p in parts)  # type: ignore[union-attr]
        if not sio2:
            return None
        worst = max((p.category for p in parts), key=lambda c: CATEGORY_RANK[c])  # type: ignore[union-attr]
        return Obs(round((cao + mgo) / sio2, 2), None, None, worst, sorted({s for p in parts for s in p.source_ids}))  # type: ignore[operator,union-attr]
    obs = by_key.get(prop)
    if obs is None or obs.value == "" or obs.value == "Bilinmiyor":
        return None
    return obs


def _compare(observed: float, op: str, threshold: float) -> bool:
    return {
        ">=": observed >= threshold,
        "<=": observed <= threshold,
        ">": observed > threshold,
        "<": observed < threshold,
    }[op]


def _fmt(v: object) -> str:
    if isinstance(v, bool):
        return "evet" if v else "hayır"
    if isinstance(v, float):
        return f"{v:g}".replace(".", ",")
    return str(v)


def resolve_threshold(rule: TechnicalRequirement, ruleset: str, buyer_spec: dict[str, float], demo_thresholds: dict[str, float]):
    if rule.configurable and rule.id in buyer_spec:
        return buyer_spec[rule.id], "BUYER_SPEC"
    if rule.value is not None:
        return rule.value, ("LITERATURE_GUIDANCE" if rule.kind == "GUIDANCE" else "RULESET")
    if ruleset == "demo" and rule.id in demo_thresholds:
        return demo_thresholds[rule.id], "DEMO_ASSUMPTION"
    return None, None


def evaluate_rule(rule: TechnicalRequirement, by_key: dict[str, Obs], ruleset: str, buyer_spec: dict[str, float], demo_thresholds: dict[str, float]) -> CriterionResult:
    threshold, origin = resolve_threshold(rule, ruleset, buyer_spec, demo_thresholds)
    obs = observe(rule.property, by_key)
    src = RuleSource(
        sourceId=rule.sourceRef.sourceId if rule.sourceRef else None,
        locator=rule.sourceRef.locator if rule.sourceRef else None,
        verification=rule.verification,
        standardVersion=rule.standardVersion,
    )
    base = dict(
        requirementId=rule.id, label=rule.label, kind=rule.kind, critical=rule.critical, property=rule.property,
        operator=rule.operator, unit=rule.unit, pretreatment=rule.pretreatment, ruleSource=src,
        threshold=threshold if rule.operator != "present" else None, thresholdOrigin=origin if rule.operator != "present" else None,
    )
    if obs is None:
        return CriterionResult(**base, status="missing", reasoning=f"{rule.label}: gerekli ölçüm ({rule.property}) yok.")
    observed = obs.value
    if rule.operator == "present":
        return CriterionResult(**base, status="pass", observed=observed, reasoning=f"{rule.property} ölçülmüş: {_fmt(observed)} {rule.unit}".strip() + ".")
    if rule.operator == "=":
        ok = observed == threshold
        return CriterionResult(
            **base, status="pass" if ok else "fail", observed=observed,
            reasoning=f"Gözlenen '{_fmt(observed)}', beklenen '{_fmt(threshold)}'" + (" — koşul sağlanıyor." if ok else " — koşul sağlanmıyor."),
        )
    if threshold is None:
        why = {
            "NOT_ACCESSIBLE": "kabul eşiği doğrulanmadı (standardın tam metnine erişilemedi)",
            "BUYER_SPEC_REQUIRED": "alıcı spesifikasyonu girilmedi",
        }.get(rule.verification, "kabul eşiği bilinmiyor")
        return CriterionResult(**base, status="unverified", observed=observed, reasoning=f"Ölçüm var ({_fmt(observed)} {rule.unit}) ancak {why}; karar verilmedi.")
    if rule.methodScope and rule.methodScope.lower() not in (obs.method or "").lower():
        return CriterionResult(
            **base, status="unverified", observed=observed,
            reasoning=f"Kural yalnızca {rule.methodScope} yöntemiyle ölçülen değere uygulanır; ölçüm yöntemi '{obs.method or 'belirtilmedi'}'. Karşılaştırma yapılmadı.",
        )
    value, limit = _num(observed), _num(threshold)
    if value is None or limit is None:
        return CriterionResult(**base, status="unverified", observed=observed, reasoning="Sayısal olmayan değer eşikle karşılaştırılamadı.")
    if obs.qualifier:
        # "<x" satisfies an upper limit only when x itself is within the limit; anything else is undecidable.
        if obs.qualifier == "<" and rule.operator in ("<=", "<") and value <= limit:
            return CriterionResult(**base, status="pass", observed=observed, reasoning=f"Ölçüm '<{_fmt(value)}' ve sınır {rule.operator} {_fmt(limit)} — koşul sağlanıyor.")
        return CriterionResult(**base, status="unverified", observed=observed, reasoning="Sansürlü ölçüm (<, >) bu sınırla karşılaştırılamadı.")
    ok = _compare(value, rule.operator, limit)
    origin_txt = {"BUYER_SPEC": "alıcı spesifikasyonu", "DEMO_ASSUMPTION": "demo varsayımı", "LITERATURE_GUIDANCE": "literatür önerisi", "RULESET": "kural seti"}[origin or "RULESET"]
    return CriterionResult(
        **base, status="pass" if ok else "fail", observed=observed,
        reasoning=f"{_fmt(value)} {rule.unit} {rule.operator} {_fmt(limit)} {rule.unit} ({origin_txt})".replace("  ", " ") + (" — sağlanıyor." if ok else " — sağlanmıyor."),
    )


def derive_category(cats: list[ProvenanceCategory]) -> tuple[ProvenanceCategory, list[ProvenanceCategory]]:
    unique = sorted(set(cats), key=lambda c: CATEGORY_RANK[c])
    weakest = max(unique, key=lambda c: CATEGORY_RANK[c]) if unique else ProvenanceCategory.CALCULATED
    if CATEGORY_RANK[weakest] <= CATEGORY_RANK[ProvenanceCategory.CALCULATED]:
        weakest = ProvenanceCategory.CALCULATED
    return weakest, unique


THRESHOLD_CATEGORY = {
    "BUYER_SPEC": ProvenanceCategory.USER_PROVIDED,
    "DEMO_ASSUMPTION": ProvenanceCategory.ASSUMED,
    "LITERATURE_GUIDANCE": ProvenanceCategory.LITERATURE_REFERENCE,
    "RULESET": ProvenanceCategory.LITERATURE_REFERENCE,
}


def evaluate_route(
    kb: KnowledgeBase,
    route_id: str,
    measurements: list[MaterialMeasurement],
    *,
    ruleset: str = "reference",
    buyer_spec: Optional[dict[str, float]] = None,
    default_category: ProvenanceCategory = ProvenanceCategory.USER_PROVIDED,
    sample_source_ids: Optional[list[str]] = None,
) -> CompatibilityResult:
    route = kb.route(route_id)
    if route is None:
        raise KeyError(route_id)
    buyer_spec = buyer_spec or {}
    demo_thresholds: dict[str, float] = kb.demo["demoRuleset"]["thresholds"]
    by_key: dict[str, Obs] = {
        m.key: Obs(m.value, m.method, m.qualifier, m.provenance or default_category, list(sample_source_ids or []))
        for m in measurements
    }
    rules = [r for r in kb.requirements if r.routeId == route_id]
    criteria = [evaluate_rule(r, by_key, ruleset, buyer_spec, demo_thresholds) for r in rules]

    crit_fail = [c for c in criteria if c.critical and c.status == "fail"]
    missing_critical = [c.label for c in criteria if c.critical and c.status == "missing"]
    soft = [c for c in criteria if c.status != "pass"]
    if crit_fail:
        verdict = "unsuitable"
    elif missing_critical:
        verdict = "insufficient"
    elif soft:
        verdict = "conditional"
    else:
        verdict = "suitable"

    unverified = [c.label for c in criteria if c.status == "unverified"]
    pretreat = list(dict.fromkeys(c.pretreatment for c in criteria if c.status == "fail" and not c.critical and c.pretreatment))

    # Dependencies: every measurement a rule looked at + every threshold that actually decided something.
    deps: list[Dependency] = []
    used_keys: list[str] = []
    for r in rules:
        for k in DERIVED_INPUTS.get(r.property, (r.property,)):
            if k in by_key and k not in used_keys:
                used_keys.append(k)
    for k in used_keys:
        deps.append(Dependency(kind="measurement", ref=k, category=by_key[k].category, sourceIds=by_key[k].source_ids))
    for c in criteria:
        if c.status in ("pass", "fail") and c.thresholdOrigin:
            deps.append(Dependency(
                kind="requirement", ref=c.requirementId, category=THRESHOLD_CATEGORY[c.thresholdOrigin],
                sourceIds=[c.ruleSource.sourceId] if c.ruleSource.sourceId else [],
            ))
    category, derived_from = derive_category([d.category for d in deps])
    source_ids = sorted({s for d in deps for s in d.sourceIds})

    summary = {
        "unsuitable": "Kritik koşul sağlanmıyor: " + ", ".join(c.label for c in crit_fail) + ".",
        "insufficient": "Karar için kritik ölçüm eksik: " + ", ".join(missing_critical) + ".",
        "conditional": (
            "Kritik engel yok; ancak "
            + "; ".join(
                part for part in [
                    f"{len(unverified)} kuralın kabul eşiği doğrulanmadı/girilmedi" if unverified else "",
                    "ön işlem gerekli: " + ", ".join(pretreat) if pretreat else "",
                    f"{sum(1 for c in criteria if c.status == 'missing')} kritik olmayan ölçüm eksik" if any(c.status == "missing" for c in criteria) else "",
                ] if part
            )
            + "."
        ),
        "suitable": "Bu kural setindeki tüm koşullar sağlanıyor (sertifikasyon değildir).",
    }[verdict]

    return CompatibilityResult(
        materialId=route.materialId,
        routeId=route.id,
        routeName=route.name,
        verdict=verdict,  # type: ignore[arg-type]
        verdictLabel=VERDICT_LABEL[verdict],
        summary=summary,
        criteria=criteria,
        missingCritical=missing_critical,
        unverifiedThresholds=unverified,
        requiredPretreatment=pretreat,
        rulesetId=kb.ruleset_id if ruleset == "reference" else kb.demo["demoRuleset"]["id"],
        provenance=DataProvenance(category=category, sourceIds=source_ids, derivedFrom=derived_from, note="Kural tabanlı değerlendirme."),
        dependencies=deps,
    )
