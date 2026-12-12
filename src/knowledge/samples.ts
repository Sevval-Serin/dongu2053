import type { LiteratureSample, MaterialMeasurement, MaterialPassport } from '../domain/models';
import { prov } from '../domain/provenance';

/**
 * Turn a real literature sample into a passport. Every measurement keeps its own provenance (EXPERIMENTAL_SAMPLE, or
 * CALCULATED with its inputs), the source id and the table/page it was read from. Quantity is UNKNOWN on purpose:
 * a literature sample says nothing about any plant's tonnage.
 */
export function sampleToPassport(s: LiteratureSample): MaterialPassport {
  const measurements: MaterialMeasurement[] = s.measurements.map((m) => ({
    key: m.key,
    value: m.value,
    unit: m.unit,
    method: m.method ?? undefined,
    basis: m.basis,
    locator: m.locator ?? undefined,
    qualifier: m.qualifier,
    note: m.note,
    sampleId: s.id,
    provenance:
      m.provenance === 'CALCULATED'
        ? { ...prov('CALCULATED', [s.sourceId], `Hesaplanan; girdiler: ${(m.derivedFrom ?? []).join(', ')}`, m.locator ?? undefined), derivedFrom: ['EXPERIMENTAL_SAMPLE'] }
        : prov('EXPERIMENTAL_SAMPLE', [s.sourceId], undefined, m.locator ?? undefined),
  }));
  return {
    id: `lit-${s.id}`,
    isDemo: false,
    sample: { id: s.id, materialId: s.materialId, label: s.label, provenance: prov('EXPERIMENTAL_SAMPLE', [s.sourceId]) },
    quantity: { value: null, unit: 't/ay', provenance: prov('UNKNOWN', [], 'Literatür numunesi; tesis miktarı içermez.') },
    measurements,
    attachments: [],
    createdAt: new Date().toISOString(),
  };
}
