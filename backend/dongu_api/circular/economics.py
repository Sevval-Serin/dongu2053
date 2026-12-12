"""Phase 05 economic impact engine (pure functions).

Per allocated flow x on route r (TL per month):
  avoided primary purchase  = x · η · σ · p_primary      (accrues to the buyer)
  avoided disposal          = x · c_disposal             (accrues to the by-product producer)
  processing cost           = x · c_processing
  transport cost            = x · d · c_transport         (from the logistics engine)
  setup cost                = F_r (monthly amortisation), only if the line is active
  net system benefit        = avoided purchase + avoided disposal − processing − transport − setup

Per-company split: who pays processing / transport / setup and the transfer price τ (buyer → producer) must be given
by the user or be an explicit scenario assumption; otherwise only the system total is reported. The transfer payment
cancels between the two companies, so the sum of company benefits always equals the system benefit (no double counting).
If producer and buyer are the same company (same site), a single row is reported.
"""

from __future__ import annotations

from typing import Any, Optional

from pydantic import BaseModel

from .impact import AllocationItem
from .params import CLASS_LABEL, Q, ParameterSet, calc, combine, q, sum_q, weakest


class EconomicLine(BaseModel):
    candidateId: str
    facilityName: str
    routeId: str
    tonnes: Q
    avoidedPurchase: Q
    avoidedDisposal: Q
    processingCost: Q
    transportCost: Q
    setupCost: Q
    netBenefit: Q


class CompanyBenefit(BaseModel):
    companyId: str
    name: str
    role: str
    benefit: Q
    components: dict[str, Optional[float]]


class EconomicResult(BaseModel):
    lines: list[EconomicLine]
    totals: dict[str, Q]
    perCompany: Optional[list[CompanyBenefit]]
    perCompanyStatus: str
    costBearer: Optional[dict[str, Any]]
    costBearerClass: str
    doubleCountingCheck: Optional[dict[str, Any]]
    dataClass: str
    estimated: bool
    missing: list[str]
    method: list[str]
    disclaimer: str


METHOD = [
    "Kaçınılan hammadde alımı = tahsis × verim × ikame oranı × birincil hammadde fiyatı (alıcı tarafında).",
    "Kaçınılan bertaraf = tahsis × bertaraf maliyeti (üretici tarafında).",
    "Net sistem faydası = kaçınılan alım + kaçınılan bertaraf − işleme − taşıma − kurulum. Bilinmeyen bir kalem sıfır sayılmaz; net değer hesaplanmaz.",
    "İşletme bazlı dağılım yalnızca maliyeti kimin üstlendiği ve transfer fiyatı belirtilmişse hesaplanır; transfer ödemesi iki işletme arasında birbirini götürür, toplam fayda iki kez sayılmaz.",
]

DISCLAIMER = ("Ekonomik göstergeler gerçek piyasa fiyatı değildir: doğrulanmış fiyat verisi olmadığında değerler kullanıcı girdisi, varsayım veya "
              "simülasyondur ve öyle etiketlenir. Yatırım kararı için kullanılamaz.")


def line(item: AllocationItem, params: ParameterSet) -> EconomicLine:
    r, x = item.routeId, item.tonnes
    eta, sigma, price = params.route(r, "recoveryYield"), params.route(r, "substitutionRatio"), params.route(r, "primaryPricePerTonne")
    avoided = calc(lambda a, b, c, p: a * b * c * p, "TL/ay", x, eta, sigma, price, note="Kaçınılan hammadde alımı")
    disposal = calc(lambda a, c: a * c, "TL/ay", x, params.disposal(item.materialId), note="Kaçınılan bertaraf maliyeti")
    proc = calc(lambda a, c: a * c, "TL/ay", x, params.route(r, "processingCostPerTonne"), note="İşleme maliyeti")
    setup_q = params.route(r, "setupCostPerMonth")
    setup = setup_q if item.active else q(0.0, "TL/ay", "CALCULATED", "Hat aktif değil")
    if item.active and setup.known:
        setup = Q(value=setup.value, unit="TL/ay", dataClass=setup.dataClass, sourceIds=setup.sourceIds, note="Kurulum maliyeti (aylık)")
    net = calc(lambda a, d, p, t, s: a + d - p - t - s, "TL/ay", avoided, disposal, proc, item.transportCost, setup, note="Net ekonomik fayda")
    return EconomicLine(candidateId=item.candidateId, facilityName=item.facilityName, routeId=r, tonnes=x, avoidedPurchase=avoided,
                        avoidedDisposal=disposal, processingCost=proc, transportCost=item.transportCost, setupCost=setup, netBenefit=net)


def calculate(items: list[AllocationItem], params: ParameterSet, producer: dict[str, Any]) -> EconomicResult:
    used = [i for i in items if (i.tonnes.value or 0) > 0]
    by_id = {i.candidateId: i for i in used}
    lines = [line(i, params) for i in used]
    keys = ("avoidedPurchase", "avoidedDisposal", "processingCost", "transportCost", "setupCost", "netBenefit")
    totals = {k: sum_q([getattr(ln, k) for ln in lines], "TL/ay") for k in keys}
    missing = sorted({f"{ln.facilityName}: {getattr(ln, k).note}" for ln in lines for k in keys if not getattr(ln, k).known})

    bearer, bearer_cls = params.cost_bearer()
    per: Optional[list[CompanyBenefit]] = None
    status = "computed"
    check = None
    if not lines:
        status = "no_allocation"
    elif bearer is None:
        status = "needs_cost_bearer"
    elif not totals["netBenefit"].known:
        status = "incomplete_data"
    else:
        tau = bearer.get("transferPricePerTonne")
        if tau is None:
            status = "needs_transfer_price"
        else:
            acc: dict[str, dict[str, Any]] = {}

            def add(cid: str, name: str, role: str, key: str, v: float, cls: str) -> None:
                row = acc.setdefault(cid, {"name": name, "roles": set(), "comp": {}, "classes": []})
                row["roles"].add(role)
                row["comp"][key] = row["comp"].get(key, 0.0) + v
                row["classes"].append(cls)

            pid, pname = producer.get("facilityId") or "source", producer.get("name") or "Atık üreticisi"
            for ln in lines:
                it = by_id[ln.candidateId]
                bid = it.facilityId
                bname = it.facilityName
                t = ln.tonnes.value or 0.0
                pay = {"producer": (pid, pname, "producer"), "buyer": (bid, bname, "buyer")}
                add(bid, bname, "buyer", "avoidedPurchase", ln.avoidedPurchase.value, ln.avoidedPurchase.dataClass)  # type: ignore[arg-type]
                add(pid, pname, "producer", "avoidedDisposal", ln.avoidedDisposal.value, ln.avoidedDisposal.dataClass)  # type: ignore[arg-type]
                for key, comp in (("processing", ln.processingCost), ("transport", ln.transportCost), ("setup", ln.setupCost)):
                    who = pay[bearer[key]]
                    add(who[0], who[1], who[2], key + "Cost", -(comp.value or 0.0), comp.dataClass)
                add(pid, pname, "producer", "transferIn", t * tau, bearer_cls)
                add(bid, bname, "buyer", "transferOut", -t * tau, bearer_cls)
            per = []
            for cid, row in acc.items():
                total = sum(row["comp"].values())
                role = "producer_and_buyer" if len(row["roles"]) > 1 else next(iter(row["roles"]))
                per.append(CompanyBenefit(companyId=cid, name=row["name"], role=role,
                                          benefit=q(total, "TL/ay", combine(*row["classes"], bearer_cls), "İşletmenin potansiyel net kazancı"),
                                          components={k: round(v, 2) for k, v in row["comp"].items()}))
            per.sort(key=lambda c: (c.role != "producer", c.name))
            s = sum(c.benefit.value or 0.0 for c in per)
            sysv = totals["netBenefit"].value or 0.0
            check = {"systemNetBenefit": round(sysv, 2), "sumOfCompanies": round(s, 2), "consistent": abs(s - sysv) <= 1e-6 * max(1.0, abs(sysv)),
                     "note": "Transfer ödemesi üretici için gelir, alıcı için gider olarak yazılır ve toplamda birbirini götürür."}
    classes = [v.dataClass for v in totals.values() if v.known]
    cls = weakest(classes) if classes else "UNKNOWN"
    return EconomicResult(lines=lines, totals=totals, perCompany=per, perCompanyStatus=status, costBearer=bearer, costBearerClass=bearer_cls,
                          doubleCountingCheck=check, dataClass=cls, estimated=cls != "CALCULATED" and cls != "VERIFIED", missing=missing,
                          method=METHOD + [f"Maliyet üstlenme bilgisi: {CLASS_LABEL[bearer_cls].lower()}."], disclaimer=DISCLAIMER)


def per_tonne(route_id: str, material_id: str, params: ParameterSet, transport_cost_per_t: Q) -> dict[str, Q]:
    one = q(1.0, "t", "CALCULATED")
    eta, sigma, price = params.route(route_id, "recoveryYield"), params.route(route_id, "substitutionRatio"), params.route(route_id, "primaryPricePerTonne")
    avoided = calc(lambda a, b, c, p: a * b * c * p, "TL/t", one, eta, sigma, price)
    proc = params.route(route_id, "processingCostPerTonne")
    # Net cost per tonne of the flow, excluding avoided disposal (it applies to the unallocated remainder in the model).
    net_cost = calc(lambda p, t, a: p + t - a, "TL/t", proc, transport_cost_per_t, avoided)
    return {"avoidedPurchasePerTonne": avoided, "processingCostPerTonne": proc, "netCostPerTonne": net_cost,
            "disposalCostPerTonne": params.disposal(material_id), "setupCostPerMonth": params.route(route_id, "setupCostPerMonth")}
