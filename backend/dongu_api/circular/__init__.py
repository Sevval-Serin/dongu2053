"""Phase 05 — Circular Resource Optimization & Impact Intelligence.

Modules (dependency order):
  params          data catalog + scenario + user overrides → labelled quantities (Q)
  loop_discovery  facility-level graph, bounded multi-step loop / open-chain discovery
  logistics       transport modes, distance tiers, trips, t·km, cost, CO₂e
  impact          environmental indicators (gross / net CO₂e, substitution, water)
  economics       economic indicators and per-company split (no double counting)
  optimizer       resource allocation MILP (scipy.optimize.milp → HiGHS)
  comparison      same-assumption scenario comparison and explanations

Every number carries a data class (VERIFIED, CALCULATED, USER_PROVIDED, ASSUMED, SIMULATED, UNKNOWN). Unknown values
are never replaced by zero; Phase 02 technical decisions and Phase 04 candidate statuses are never overridden.
"""
