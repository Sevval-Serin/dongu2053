/** Technical requirement model — loaded from knowledge/requirements.json (reference rule set). */
import { RULESET } from '../knowledge';

export { REQUIREMENTS, REQUIREMENT_BY_ID, BUYER_SPEC_TEMPLATES, VERIFICATION_LABEL } from '../knowledge';

export const RULESET_STATUS = {
  reference: {
    label: RULESET.label,
    note: 'Standart tam metinlerine erişilemediği için hiçbir standart eşiği girilmedi; eşiği doğrulanmamış kurallar karar üretmez ("doğrulanmadı"). Tufal eşikleri alıcı spesifikasyonundan gelir. Teknik sertifikasyon değildir.',
  },
  demo: {
    label: 'Demo kural seti (varsayım eşikleri)',
    note: 'Eşikler motoru göstermek için varsayılmış yer tutuculardır; standart kabul sınırı değildir. Sonuçlar VARSAYIM olarak işaretlenir.',
  },
} as const;
