"""DÖNGÜ2053 domain models (Pydantic v2).

These mirror `src/domain/models.ts` and the JSON files under `knowledge/`. Every value that can reach a user carries a
provenance category so that verified facility data, literature, samples, user input, AI extraction, calculations,
simulations and assumptions never mix silently.
"""

from __future__ import annotations

from enum import Enum
from typing import Any, Literal, Optional, Union

from pydantic import BaseModel, ConfigDict, Field


class ProvenanceCategory(str, Enum):
    VERIFIED_FACILITY = "VERIFIED_FACILITY"
    LITERATURE_REFERENCE = "LITERATURE_REFERENCE"
    EXPERIMENTAL_SAMPLE = "EXPERIMENTAL_SAMPLE"
    USER_PROVIDED = "USER_PROVIDED"
    AI_EXTRACTED = "AI_EXTRACTED"
    CALCULATED = "CALCULATED"
    SIMULATED = "SIMULATED"
    ASSUMED = "ASSUMED"
    UNKNOWN = "UNKNOWN"


# Lower rank = more trustworthy. Must match CATEGORY_META in src/domain/provenance.ts.
CATEGORY_RANK: dict[ProvenanceCategory, int] = {
    ProvenanceCategory.VERIFIED_FACILITY: 0,
    ProvenanceCategory.EXPERIMENTAL_SAMPLE: 1,
    ProvenanceCategory.LITERATURE_REFERENCE: 2,
    ProvenanceCategory.USER_PROVIDED: 3,
    ProvenanceCategory.AI_EXTRACTED: 4,
    ProvenanceCategory.CALCULATED: 5,
    ProvenanceCategory.ASSUMED: 6,
    ProvenanceCategory.SIMULATED: 7,
    ProvenanceCategory.UNKNOWN: 8,
}

MaterialId = Literal["bfs", "sms", "mill-scale"]
Scalar = Union[bool, float, int, str]


class _Model(BaseModel):
    model_config = ConfigDict(extra="allow", populate_by_name=True)


class DataProvenance(_Model):
    category: ProvenanceCategory
    sourceIds: list[str] = Field(default_factory=list)
    locator: Optional[str] = None
    note: Optional[str] = None
    derivedFrom: Optional[list[ProvenanceCategory]] = None


# ── Sources ──────────────────────────────────────────────────────────────────


class SourceClaim(_Model):
    id: str
    claim: str
    locator: str


class DataSource(_Model):
    id: str
    title: str
    authors: list[str] = Field(default_factory=list)
    publisher: str
    published: Optional[str] = None
    year: Optional[int] = None
    kind: str
    doi: Optional[str] = None
    url: Optional[str] = None
    license: Optional[str] = None
    accessStatus: Literal["READ", "PARTIAL", "IDENTIFIED", "NOT_ACCESSIBLE"]
    note: Optional[str] = None
    claims: list[SourceClaim] = Field(default_factory=list)


# ── Materials ────────────────────────────────────────────────────────────────


class MeasurementFieldDef(_Model):
    key: str
    label: str
    unit: str
    kind: Literal["number", "enum", "boolean"]
    group: Literal["kimyasal", "fiziksel", "proses"]
    options: Optional[list[str]] = None
    hint: Optional[str] = None
    basisRequired: bool = False


class MaterialType(_Model):
    id: MaterialId
    name: str
    nameEn: str
    origin: str
    color: str
    summary: str
    routeIds: list[str]
    fields: list[MeasurementFieldDef]


class TransformationRoute(_Model):
    id: str
    materialId: MaterialId
    name: str
    targetSector: str
    targetProcess: str
    steps: list[str]
    pretreatment: list[str]
    standardRefs: list[str]


class MaterialMeasurement(_Model):
    key: str
    value: Scalar
    unit: str = ""
    method: Optional[str] = None
    basis: Literal["DRY", "AS_RECEIVED", "NOT_STATED"] = "NOT_STATED"
    locator: Optional[str] = None
    qualifier: Optional[Literal["<", ">"]] = None
    provenance: Optional[ProvenanceCategory] = None
    derivedFrom: Optional[list[str]] = None
    note: Optional[str] = None


class SampleOrigin(_Model):
    plant: Optional[str] = None
    region: Optional[str] = None
    country: Optional[str] = None
    process: Optional[str] = None


class MaterialSample(_Model):
    id: str
    materialId: MaterialId
    label: str
    sampleCode: Optional[str] = None
    origin: SampleOrigin
    sampledAt: Optional[str] = None
    sourceId: str
    isKardemir: bool
    provenance: ProvenanceCategory
    verification: Literal["CHECKED_AGAINST_SOURCE_TEXT", "AUTO_TRANSCRIBED"]
    expertReviewed: bool
    notes: str = ""
    derivedFromSampleId: Optional[str] = None
    measurements: list[MaterialMeasurement]


class LiteratureRange(_Model):
    id: str
    materialId: MaterialId
    key: str
    min: Optional[float] = None
    max: Optional[float] = None
    mean: Optional[float] = None
    unit: str
    context: str
    sourceId: str
    locator: str


class MaterialPassport(_Model):
    """A sample + its measurements + quantity, as assembled by a user (Phase 03: from lab reports)."""

    id: str
    isDemo: bool
    materialId: MaterialId
    label: str
    tonnesPerMonth: Optional[float] = None
    measurements: list[MaterialMeasurement]


# ── Industry ─────────────────────────────────────────────────────────────────


class ProductionProcess(_Model):
    kind: str
    name: str
    description: str
    inputs: list[str]
    outputs: list[str]
    byproducts: list[str]
    sourceIds: list[str]


class FacilityProcess(_Model):
    kind: str
    provenance: DataProvenance


class FacilityFact(_Model):
    label: str
    value: str
    provenance: DataProvenance


class FacilityQuantity(_Model):
    id: str
    label: str
    value: float
    unit: str
    year: int
    sourceId: str
    locator: str
    category: ProvenanceCategory
    note: Optional[str] = None


class IndustrialFacility(_Model):
    id: str
    name: str
    operator: str
    provinceCode: int
    district: Optional[str] = None
    provenance: DataProvenance
    processes: list[FacilityProcess]
    facts: list[FacilityFact]
    quantities: list[FacilityQuantity] = Field(default_factory=list)


class MaterialRole(_Model):
    role: Literal["producer", "potential-user", "producer-and-user", "no-data"]
    basis: str
    provenance: DataProvenance


class CityIndustrialProfile(_Model):
    provinceCode: int
    mode: Literal["pilot", "discovery"]
    identity: Optional[str] = None
    sectors: list[str]
    facilityIds: list[str]
    provenance: DataProvenance
    materialRoles: dict[str, MaterialRole]
    scenes: Optional[dict[str, Any]] = None


# ── Requirements & transformations ──────────────────────────────────────────


class SourceRef(_Model):
    sourceId: str
    locator: Optional[str] = None


class TechnicalRequirement(_Model):
    id: str
    materialId: MaterialId
    routeId: str
    targetProcess: str
    property: str
    label: str
    kind: Literal["PROCESS", "PRESENCE", "THRESHOLD", "GUIDANCE", "LEGAL", "SAFETY"]
    operator: Literal[">=", "<=", ">", "<", "=", "present"]
    value: Optional[Scalar] = None
    unit: str = ""
    critical: bool
    configurable: bool = False
    methodScope: Optional[str] = None
    pretreatment: Optional[str] = None
    sourceRef: Optional[SourceRef] = None
    standardVersion: Optional[str] = None
    verification: Literal[
        "VERIFIED_FROM_SOURCE", "SCOPE_FROM_TITLE", "LITERATURE_GUIDANCE", "NOT_ACCESSIBLE", "BUYER_SPEC_REQUIRED", "METHODOLOGY"
    ]
    note: Optional[str] = None


class YieldInfo(_Model):
    value: Optional[float] = None
    unit: str
    note: Optional[str] = None
    context: Optional[str] = None


class TransformationPath(_Model):
    """A relation of the transformation knowledge graph (input material state → output, via a process)."""

    id: str
    source_node: str = Field(alias="from")
    target_node: str = Field(alias="to")
    kind: Literal["mainline", "byproduct", "treatment", "supply", "return"]
    carrier: str
    input: str
    output: str
    process: str
    materials: list[MaterialId]
    routeIds: list[str]
    pretreatment: list[str]
    requirementIds: list[str]
    risks: list[str]
    legal: list[str]
    yield_: Optional[YieldInfo] = Field(default=None, alias="yield")
    evidence: Literal["ESTABLISHED", "CONDITIONAL", "NOT_RECOMMENDED", "UNVERIFIED"]
    atFacility: Literal["VERIFIED_EXISTING", "NOT_VERIFIED", "PROPOSED"]
    scene: bool = True
    sources: list[SourceRef]


class GraphNode(_Model):
    id: str
    label: str
    short: str
    kind: str
    zone: Literal["plant", "processing", "regional"]
    evidence: Literal["verified", "representative", "external-potential"]
    facilityId: Optional[str] = None
    position: tuple[float, float]
    method: str
    outputs: list[str]
    needs: list[str]
    provenance: DataProvenance


# ── Supply / demand (demo in Phase 02) ──────────────────────────────────────


class ResourceSupply(_Model):
    id: str
    passportId: str
    materialId: MaterialId
    tonnesPerMonth: Optional[float]
    provenance: DataProvenance


class ResourceDemand(_Model):
    id: str
    buyer: str
    routeId: str
    location: str
    capacityTonnes: Optional[float]
    distanceKm: Optional[float]
    isExternal: bool
    provenance: DataProvenance


# ── Compatibility ────────────────────────────────────────────────────────────

Verdict = Literal["suitable", "conditional", "unsuitable", "insufficient"]
CriterionStatus = Literal["pass", "fail", "missing", "unverified"]


class MeasurementIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    key: str = Field(min_length=1, max_length=64)
    value: Scalar
    unit: str = ""
    method: Optional[str] = Field(default=None, max_length=200)
    basis: Literal["DRY", "AS_RECEIVED", "NOT_STATED"] = "NOT_STATED"
    qualifier: Optional[Literal["<", ">"]] = None
    provenance: ProvenanceCategory = ProvenanceCategory.USER_PROVIDED


class CompatibilityRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    materialId: MaterialId
    routeId: Optional[str] = Field(default=None, description="Boşsa malzemenin tüm rotaları değerlendirilir.")
    sampleId: Optional[str] = Field(default=None, description="Bilgi tabanındaki gerçek bir numunenin ölçümlerini kullan.")
    measurements: list[MeasurementIn] = Field(default_factory=list, max_length=200)
    ruleset: Literal["reference", "demo"] = "reference"
    buyerSpec: dict[str, float] = Field(default_factory=dict, description="Ayarlanabilir kurallar için alıcı eşikleri (requirementId → değer).")


class RuleSource(BaseModel):
    sourceId: Optional[str]
    locator: Optional[str]
    verification: str
    standardVersion: Optional[str]


class CriterionResult(BaseModel):
    requirementId: str
    label: str
    kind: str
    status: CriterionStatus
    critical: bool
    property: str
    operator: str
    observed: Optional[Scalar] = None
    threshold: Optional[Scalar] = None
    thresholdOrigin: Optional[Literal["RULESET", "DEMO_ASSUMPTION", "BUYER_SPEC", "LITERATURE_GUIDANCE"]] = None
    unit: str = ""
    pretreatment: Optional[str] = None
    reasoning: str
    ruleSource: RuleSource


class Dependency(BaseModel):
    kind: Literal["measurement", "requirement"]
    ref: str
    category: ProvenanceCategory
    sourceIds: list[str] = Field(default_factory=list)


class CompatibilityResult(BaseModel):
    materialId: MaterialId
    routeId: str
    routeName: str
    verdict: Verdict
    verdictLabel: str
    summary: str
    criteria: list[CriterionResult]
    missingCritical: list[str]
    unverifiedThresholds: list[str]
    requiredPretreatment: list[str]
    rulesetId: str
    provenance: DataProvenance
    dependencies: list[Dependency]


class CompatibilityResponse(BaseModel):
    materialId: MaterialId
    sampleId: Optional[str] = None
    results: list[CompatibilityResult]
    disclaimer: str
