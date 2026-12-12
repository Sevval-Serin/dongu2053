"""Request models of the Phase 05 endpoints (responses are defined next to their engines)."""

from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, Field, model_validator

from ..matching import DiscoverRequest
from .params import CapacityMode, FactorSet, Mode, ParameterOverrides

Objective = Literal["min_cost", "max_co2_reduction", "max_raw_material_saving", "balanced"]
OBJECTIVES: tuple[str, ...] = ("min_cost", "max_co2_reduction", "max_raw_material_saving", "balanced")
OBJECTIVE_LABEL = {
    "min_cost": "En düşük net maliyet",
    "max_co2_reduction": "En yüksek net CO₂e azaltımı",
    "max_raw_material_saving": "En yüksek hammadde tasarrufu",
    "balanced": "Dengeli optimizasyon",
}


class BalancedWeights(BaseModel):
    cost: float = Field(default=1 / 3, ge=0, le=1)
    co2: float = Field(default=1 / 3, ge=0, le=1)
    material: float = Field(default=1 / 3, ge=0, le=1)

    @model_validator(mode="after")
    def _nonzero(self) -> "BalancedWeights":
        if self.cost + self.co2 + self.material <= 0:
            raise ValueError("Dengeli optimizasyon ağırlıklarından en az biri sıfırdan büyük olmalı.")
        return self

    def normalized(self) -> dict[str, float]:
        s = self.cost + self.co2 + self.material
        return {"cost": self.cost / s, "co2": self.co2 / s, "material": self.material / s}


class CircularRequest(DiscoverRequest):
    """Passport + Phase 04 options (technical filter) + Phase 05 data assumptions."""

    capacityMode: CapacityMode = "strict_verified"
    factorSet: Optional[FactorSet] = Field(default=None, description="verified: yalnızca doğrulanmış katalog + kullanıcı değerleri; scenario: + demo-v1 simülasyon değerleri. Boş: scenario_simulation modunda scenario, diğerlerinde verified.")
    scenarioId: Literal["demo-v1"] = "demo-v1"
    parameters: ParameterOverrides = Field(default_factory=ParameterOverrides)
    allowRail: bool = Field(default=False, description="Demiryolu senaryosunu değerlendir (bağlantı doğrulanmadı; sonuç SIMULATED).")
    candidateIds: Optional[list[str]] = Field(default=None, min_length=1, max_length=50,
                                              description="İsteğe bağlı: tahsisi bu adaylarla sınırla (ör. Aşama 4'te seçilen döngünün adayları). Boş: tüm adaylar.")

    def factor_set(self) -> str:
        return self.factorSet or ("scenario" if self.capacityMode == "scenario_simulation" else "verified")


class OptimizeRequest(CircularRequest):
    objective: Objective = "balanced"
    balancedWeights: BalancedWeights = Field(default_factory=BalancedWeights)
    recoveryTarget: Optional[float] = Field(default=None, ge=0, le=1, description="Arzın en az bu oranı tahsis edilmeli (isteğe bağlı).")
    timeLimitSeconds: float = Field(default=10.0, gt=0, le=30)


class LoopsCompareRequest(CircularRequest):
    objectives: list[Objective] = Field(default_factory=lambda: list(OBJECTIVES), min_length=2, max_length=4)
    balancedWeights: BalancedWeights = Field(default_factory=BalancedWeights)
    recoveryTarget: Optional[float] = Field(default=None, ge=0, le=1)
    timeLimitSeconds: float = Field(default=10.0, gt=0, le=30)


class AllocationIn(BaseModel):
    candidateId: str = Field(max_length=120)
    tonnes: float = Field(ge=0, le=10_000_000, description="t/ay")
    mode: Optional[Mode] = None


class ImpactRequest(CircularRequest):
    allocations: list[AllocationIn] = Field(min_length=1, max_length=50)


class EconomicsRequest(ImpactRequest):
    pass


class LogisticsRequest(CircularRequest):
    allocations: Optional[list[AllocationIn]] = Field(default=None, max_length=50, description="Boşsa her aday için arz miktarının tamamı değerlendirilir.")
    criterion: Literal["cost", "co2"] = "cost"


class LoopDiscoverRequest(DiscoverRequest):
    minLength: int = Field(default=3, ge=2, le=6)
    maxLength: int = Field(default=6, ge=2, le=6)
    includeOpenChains: bool = True

    @model_validator(mode="after")
    def _range(self) -> "LoopDiscoverRequest":
        if self.minLength > self.maxLength:
            raise ValueError("minLength, maxLength değerinden büyük olamaz.")
        return self
