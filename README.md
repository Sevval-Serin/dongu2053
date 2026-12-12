# DÖNGÜ2053 — Türkiye'nin Endüstriyel Kaynak Zekâsı

> Sanayinin atığı, geleceğin ham maddesi.

Demir-çelik yan ürünlerinin (yüksek fırın cürufu, çelikhane cürufu, tufal) başka üretim süreçlerinde ikincil ham madde
olarak kullanılmasını analiz eden, eşleştiren ve optimize eden karar destek sistemi. **Phase 01 — Industrial Intelligence Foundation.**

## Çalıştırma

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # Vitest — algoritma, veri bütünlüğü, harita geometrisi
npm run build      # tip kontrolü + production build (dist/)
```

Vercel: framework “Vite”, build `npm run build`, çıktı `dist`. Ortam değişkeni gerekmez.
Gizli anahtar frontend'e konmaz; `VITE_INTELLIGENCE_API_URL` yalnızca Faz 2 servisinin herkese açık adresidir (`.env.example`).

## Mimari

```
src/
  domain/      models.ts (merkezi veri modelleri) · provenance.ts (veri güvenilirliği)
  data/        provinces (81 il) · sources · materials (+rotalar) · requirements (demo kural seti)
               facilities (+il profilleri) · karabuk-network (graf) · demo (simülasyon) · geo/*.topo.json
  engine/      compatibility · matching · graph · optimization · impact   ← saf fonksiyonlar, UI'dan bağımsız
  services/    intelligence.ts — Local (kural motoru) / Remote (FastAPI) adaptörü
  state/       store.ts (Zustand)
  features/    atlas (harita) · province (keşif modu) · karabuk (3B/2B sahne) · journey (5 aşama)
  ui/          provenance etiketleri, medya kancaları
scripts/build-geo.mjs   Natural Earth → TopoJSON (81 il, plaka kodu doğrulaması)
```

- **Harita:** SVG + d3-geo (Mercator) + TopoJSON. Erişilebilir (ok tuşları, Enter, `/` ile arama), WebGL gerektirmez.
- **Karabük:** React Three Fiber sahnesi yalnızca pilot açıldığında tembel yüklenir. WebGL yoksa, hata olursa veya düşük güçlü dokunmatik cihazda
  aynı graftan çizilen 2B şemaya düşer. `prefers-reduced-motion` desteklenir.
- **Derin bağlantı:** `#/il/78`, `#/il/34` …

## Veri güvenilirliği

Her değer bir `DataProvenance` taşır: doğrulanmış tesis · ikincil kaynak · literatür · numune · kullanıcı · AI çıkarımı · hesaplanan ·
varsayım · simülasyon · bilinmiyor. Hesaplanan sonuçlar girdilerinin **en zayıf** kategorisini devralır (`deriveProvenance`):
simüle girdiden doğrulanmış görünen sonuç çıkamaz. Bilinmeyen değerler `null` tutulur ve “Bilinmiyor” gösterilir; asla sıfır değildir.

| Veri | Durum | Kaynak |
|---|---|---|
| 81 il sınırları | Kamu malı veri | Natural Earth 1:10m Admin-1 |
| KARDEMİR unvan, adres | Doğrulanmış | KAP şirket özeti |
| KARDEMİR çubuk-kangal haddehanesi | Doğrulanmış | kardemir.com |
| KARDEMİR yüksek fırın, konverter, sinter | İkincil kaynak | Sektör haberleri |
| Erdemir (Karadeniz Ereğli) yüksek fırın + çelikhane | Doğrulanmış | erdemir.com.tr |
| İsdemir (Payas) kok-sinter-YF-çelikhane-sıcak hadde, granüle cüruf | Doğrulanmış | isdemir.com.tr |
| Teknik kural eşikleri | **Varsayım (demo)** | Standart aileleri referans; sürüm/madde Faz 2 |
| Demo pasaportlar, alıcılar, ekonomik birim değerler | **Simülasyon** | — |
| Emisyon katsayıları | **Bilinmiyor** | Doğrulanmış katsayı yok; kullanıcı girebilir |

Hiçbir gerçek şirkete yan ürün miktarı, laboratuvar sonucu, kapasite tahmini veya ticari ilişki atanmamıştır.

## Algoritmalar

- **Uygunluk (`engine/compatibility`)**: kritik kriter ihlali → *Uygun değil*; kritik ölçüm eksik → *Yetersiz bilgi*;
  kritik olmayan sapma → *Koşullu uygun* (+gereken ön işlem); aksi halde *Uygun*. Türetilmiş büyüklükler (ör. (CaO+MgO)/SiO₂).
- **Eşleştirme (`engine/matching`)**: yalnızca teknik olarak kabul edilebilir talepler sıralanır; `aiSimilarity` kural ihlalini aşamaz (testli).
- **Döngü keşfi (`engine/graph`)**: yan ürün kenarından başlayan DFS; malzeme modu → `return` kenarından sonra ana hat modu.
  Kaynak sürece geri dönüş = *kapalı döngü*; alıcıda biten = *açık zincir* (çimentoya ulaşmak döngü sayılmaz); tek adım = *doğrudan*.
  Ayrıca elemanter çevrim bulucu.
- **Optimizasyon (`engine/optimization`)**: tek kaynak, doğrusal değer, kapasite kısıtı → net değere göre açgözlü doldurma (bu yapı için optimal).
- **Etki (`engine/impact`)**: her ton tek alıcıya → çift sayım yok; yeni katkı = önerilen − mevcut durum; eksik katsayı → bilinmiyor.

## Faz 2 entegrasyon noktaları

- `services/intelligence.ts → RemoteIntelligenceService`: `POST /v1/passports/extract` (multimodal PDF/fotoğraf çıkarımı),
  `/v1/compatibility`, `/v1/matches`. Python/FastAPI; anahtarlar sunucuda.
- `data/requirements.ts`: demo eşikler → standart + sürüm + madde referanslı kurallar (RAG bilgi tabanı: EUROSLAG, JRC BREF, FHWA, TS EN …).
- `data/facilities.ts`: EAF tesisleri, çimento tesisi il envanteri (TÇMB / resmi kayıtlar), sinter/pelet tesisleri.
- `engine/optimization.ts`: çok kaynaklı LP/MILP, kütle dengesi, lojistik.
- `engine/impact.ts`: doğrulanmış emisyon katsayıları (kaynaklı `EmissionFactors`).
