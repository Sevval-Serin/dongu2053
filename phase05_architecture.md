# DÖNGÜ2053 — Faz 05: Döngüsel Kaynak Optimizasyonu ve Etki Zekâsı
## Teknik mimari ve uygulama planı

**Durum:** Taslak; onay bekliyor. Bu belge hazırlanırken hiçbir kod değiştirilmedi, commit veya push yapılmadı.
**İncelenen kod:** `dongu2053` reposu, `phase-04` dalı, commit `4667e57`. Testler: pytest 75/75 ve vitest 57/57 geçiyor.
**Tarih:** 12 Aralık 2026

> **Kod tabanı uyuşmazlığı: önce bunun onaylanması gerekiyor**
>
> Faz 05 brief'inde "son commit `0495aa0`" ve `main.py`, `schemas.py`, `matching/scorer.py`, `Stage3LoopDiscovery.tsx`, `useAppStore.ts`, `buyers.json` gibi dosyalar geçiyor. Bu commit ne yerel repoda ne GitHub'daki `Sevval-Serin/dongu2053` reposunda var; adı geçen dosyaların hiçbiri de bu repoda bulunmuyor. Brief'te sözü edilen "Render" dağıtımına dair bir yapılandırma da repoda yok; mevcut dağıtım yalnızca Vercel (`vercel.json`).
>
> Bu rapor, brief'teki rolleri karşılayan **gerçek dosyalar** üzerinden yazıldı:
>
> | Brief'teki ad | Bu repodaki karşılığı |
> |---|---|
> | `main.py` | `backend/dongu_api/app.py` |
> | `schemas.py` | `backend/dongu_api/models.py` (+ `matching.py` içindeki istek/yanıt modelleri) |
> | `compatibility.py` | `backend/dongu_api/engine.py` (kural motoru) |
> | `repository.py` | `backend/dongu_api/kb.py` (salt okunur bilgi tabanı) |
> | `matching/scorer.py`, `discovery.py` | `backend/dongu_api/matching.py`, `logistics.py` |
> | `retriever.py` | `backend/dongu_api/rag.py` |
> | `passport_service.py` | `backend/dongu_api/passport_ai.py` |
> | `requirements.json` | `knowledge/requirements.json` |
> | `buyers.json` | `knowledge/match/simulated-buyers.json` (+ `knowledge/facilities.json`) |
> | `knowledge_graph.json` | `knowledge/graph.json` |
> | `Stage1Passport.tsx` | `src/features/journey/PassportStage.tsx` (+ `AIPassportFlow.tsx`) |
> | `Stage2SmartMatch.tsx` | `src/features/match/MatchStage.tsx` |
> | `Stage3LoopDiscovery.tsx` | `src/features/journey/Stages.tsx` → `FlowStage` (+ `src/engine/graph.ts`, `src/features/karabuk/flowPlan.ts`) |
> | `useAppStore.ts` | `src/state/store.ts` (+ `src/state/match.ts`, `src/state/data.ts`) |
> | `apiClient.ts` | `src/services/api.ts` (+ `src/services/match.ts`, `src/services/passportAI.ts`) |
>
> Faz 04 commit'i (`4667e57`) GitHub'a gönderilemedi (403, yazma yetkisi yok). Bu nedenle canlı ortamda doğrulanmadı. Eğer başka bir makinede brief'teki dosya adlarıyla güncel bir kod tabanı varsa, bu rapor o kod üzerinden yeniden kontrol edilmelidir (bkz. Karar Noktası K0).

---

## 1. Mevcut mimarinin değerlendirmesi

### 1.1 Katmanlar

```
knowledge/*.json   (salt okunur, sürümlü; tek doğruluk kaynağı, frontend'e de paketleniyor)
      │
backend/dongu_api  (FastAPI, Vercel Python fonksiyonu, ~97 MB paket, numpy yok)
  kb.py          bilgi tabanı yükleyici ve indeksleri
  engine.py      deterministik kural motoru (Faz 02)          → evaluate_route()
  passport_ai.py Malzeme Pasaportu AI (Faz 03, Gemini)
  rag.py         BM25 + isteğe bağlı gömme, RRF (Faz 03)
  matching.py    İki aşamalı eşleştirme (Faz 04)              → discover/compare/explain
  logistics.py   Haversine, isteğe bağlı OSRM, Faz 05 maliyet/emisyon veri modelleri
      │  /api/v1
src/  (React + zustand + three.js)
  engine/*.ts     Faz 01 tarayıcı motorları: compatibility, graph, matching, optimization, impact
  features/journey  5 aşamalı analiz yolculuğu
  features/match    Faz 04 eşleştirme ekranı (sunucu motoru)
  features/atlas    Türkiye haritası + eşleştirme katmanı
  features/karabuk  3D/2D Karabük sahnesi (flowPlan → Scene3D)
```

### 1.2 Mevcut algoritmalar ve ürettikleri veriler

| Bileşen | Algoritma | Çıktı |
|---|---|---|
| `engine.evaluate_route` | Kural tablosu (`requirements.json`): THRESHOLD / PRESENCE / PROCESS / LEGAL; eşiği doğrulanmamış kurallar `unverified` | `CompatibilityResult` (verdict, criteria, requiredPretreatment, missingCritical) |
| `matching.discover` | Aşama A: zorunlu koşullar (alıcı süreci doğrulanmış, kritik kural ihlali yok, `NOT_RECOMMENDED` ilişki yok, tesis kapalı değil) → durum katmanı. Aşama B: 5 kriterli ağırlıklı skor; eksik kriter puan almaz; `coverage` ve `upperBound` ayrıca raporlanır | `candidates / excluded / simulated`, `pathways`, `mapLinks`, **`optimizationLinks`** |
| `matching.route_chain` | Rota kenarlarını byproduct kenarından başlayarak sıralar | Rota başına kenar zinciri |
| `logistics.assess` | Haversine (doğrulanmış koordinatlar), OSRM (yalnızca yapılandırılmışsa) | `distanceKm`, `distanceBasis`, `CostParameters`, `EmissionParameters` (hepsi `null`, `NOT_VERIFIED`) |
| `rag.Corpus.search` | BM25 + (gömme varsa) RRF | Kaynak parçaları |
| `src/engine/graph.ts discoverFlows` | Byproduct kenarlarından DFS; `return` kenarından sonra `mainline` moduna geçer; köke dönüş = `closed-loop` | `ResourceFlow[]` (direct / multi-stage / closed-loop) |
| `src/engine/graph.ts findCycles` | Kanonik başlangıçlı DFS: Johnson'ın engelleme kümesi (blocking set) olmayan basit hâli | `CircularLoop[]` |
| `src/engine/optimization.ts` | Tek kaynak, açgözlü kesirli sırt çantası (net TL/t'ye göre) | `OptimizationScenario` |
| `src/engine/impact.ts` | Hepsi-ya-da-hiç katsayı mantığı; artımlı pay = (tahsis − mevcut) / tahsis | `EnvironmentalImpact`, `EconomicImpact` (`Quantified`, provenance'lı) |

### 1.3 Bilgi tabanının Faz 05 açısından gerçek durumu

- **`graph.json` süreç düzeyinde, tesis düzeyinde değil.** 13 düğüm var:
  - 5 doğrulanmış KARDEMİR ünitesi,
  - 6 temsili işleme adımı,
  - 2 temsili bölgesel alıcı (`reg-cement`, `reg-road`).

  15 kenar var. Gerçek tesisler (KARÇİMSA, ÇİMKO Bartın, OYAK Bolu, Erdemir, İsdemir) yalnızca `facilities.json → intake` üzerinden Faz 04'e bağlı.
- **Graftaki döngülerin hepsi tek şirket içinde (KARDEMİR):**
  - tufal → ön işlem → sinter → yüksek fırın → çelikhane → haddehane,
  - çelikhane cürufu metali → çelikhane.

  Bu döngülerin hiçbir kenarı tesiste doğrulanmış değil (`atFacility: NOT_VERIFIED`).
- **Birden fazla şirketi içeren ≥3 aşamalı kapalı döngü, mevcut doğrulanmış veriyle oluşmuyor.** Çimento ve yol düğümlerinden çıkan kenar yok. Brief'teki "çimento → inşaat → mineral atık → yeni kullanım" örneği, bilgi tabanında olmayan yeni malzemeler gerektiriyor (inşaat-yıkıntı atığı, çimento fırın tozu vb.). Bu da proje kapsamını üç malzemenin dışına taşır (bkz. K2).
- **Nicel veriler:** Gerçek tesislerin `capacity`, `currentDemand` ve `verifiedInputRequirements` alanları **hepsi `null`**. KARDEMİR cüruf/tufal miktarları kaynakta yok. Gerçek fiyat ve doğrulanmış emisyon katsayısı da yok. Yalnızca `knowledge/demo/demo.json` içinde `SIMULATED` etiketli birim değerler ve simüle talepler var.

**Sonuç:** Faz 05 motorları bugünkü gerçek veriyle çoğu nicel soruya "**belirlenemedi, şu veri gerekli**" cevabını verecek. Mimari bunu bir hata olarak değil, birinci sınıf bir çıktı olarak ele almalı. Nicel sonuçlar ancak etiketli senaryo değerleri, kullanıcı girdisi veya ileride kaynaklanacak katsayılarla üretilebilir.

### 1.4 Faz 04 (backend) ile Faz 01 (yerel graf) arasındaki uyumsuzluklar

| # | Yer | Sorun |
|---|---|---|
| U1 | `FlowStage` (4. aşama) + `flowPlan.ts` + `Scene3D` | Akışlar tarayıcıdaki `discoverFlows` ile hesaplanıyor. Renklendirme tarayıcıdaki `evaluatePassport` ile yapılıyor ve **`ruleset` ile `buyerSpec` iletilmiyor** (`flowPlan.ts:45`). Sonuç: Uygunluk ekranı ve sunucu motoru bir rotayı "koşullu" gösterirken sahne aynı rotayı "yetersiz" (soluk) gösterebilir. |
| U2 | `ImpactStage` (5. aşama) | Faz 01 `DEMO_DEMANDS` ile tarayıcı `matchPassport`'u, açgözlü `optimizeAllocation`'ı ve `computeImpact`'i kullanıyor. Faz 04'ün gerçek adaylarını ve `optimizationLinks` çıktısını **hiç kullanmıyor**. Kullanıcı 3. aşamada ÇİMKO/OYAK'ı görüyor, 5. aşamada ise "Çimento tesisi A (simüle)" için tahsis görüyor. |
| U3 | `graph.ts PATTERN_META` | `closed-loop` etiketi "Kapalı döngü" diyor. Backend ise aynı durum için "grafta üretime dönüş; fiziksel olarak doğrulanmış döngü değil" diyor. Terminoloji farklı. |
| U4 | Kimlikler | Faz 04 aday kimliği `facilityId:routeId`. Sahne ise süreç düğümü kimlikleri (`reg-cement`) kullanıyor. Aradaki eşleme yalnızca `routeId` üzerinden ve örtük. |
| U5 | Çevrimdışı mod | Tarayıcı motorları çevrimdışıyken sonuç üretiyor; sunucu motorları üretmiyor. Faz 05'te bu iki kaynaktan gelen sonuçlar karıştırılmamalı. |

---

## 2. Faz 05 hedef mimarisi

```
                     ┌───────────────── knowledge/ (salt okunur, provenance'lı) ─────────────────┐
                     │ graph.json  facilities.json  match/simulated-buyers.json  demo/demo.json   │
                     │ YENİ: loops/edges-facility.json (tesis düzeyi akış kenarları, kaynaklı)    │
                     │ YENİ: impact/factors.json   (emisyon/ikame katsayı kaydı; boş başlar)      │
                     │ YENİ: economics/prices.json (fiyat kaydı; gerçek fiyat yoksa boş)          │
                     │ YENİ: scenarios/*.json      (SIMULATED/ASSUMED senaryo parametre setleri)   │
                     └───────────────────────────────────────────────────────────────────────────┘
                                                   │
backend/dongu_api ─────────────────────────────────┼───────────────────────────────────────────────
  matching.py (Faz 04, DEĞİŞMEZ) ──► optimizationLinks, candidate status
  logistics.py (genişler: mesafe katmanları, mod, t·km)
  YENİ loops/graph.py      FacilityGraph: tesis + süreç + simüle düğümler; kenar = malzeme akışı
  YENİ loops/discovery.py  sınırlı Johnson döngüleri + açık zincirler + kanonik tekilleştirme + sınıflandırma
  YENİ params.py           ParameterSet: her sayı = (değer, birim, provenance, kaynak); eksik = None
  YENİ impact.py           bağlantı başına brüt/net CO₂e, ikame, geri kazanım (saf fonksiyonlar)
  YENİ economics.py        bağlantı ve işletme başına maliyet/fayda (saf fonksiyonlar)
  YENİ optimize.py         LP/MILP (HiGHS), senaryolar, veri yeterliliği kapısı, duyarlılık
  YENİ compare.py          payoff tablosu, Pareto, açıklama
  app.py  + /loops/discover /loops/optimize /loops/compare /impact/calculate /economics/calculate
                                                   │
src/ ──────────────────────────────────────────────┴───────────────────────────────────────────────
  YENİ services/loops.ts, state/loops.ts
  FlowStage   → backend döngüleri (çevrimdışıyken yerel graf, "çevrimdışı · doğrulanmamış" rozetiyle)
  ImpactStage → /loops/optimize + /impact + /economics (Faz 01 açgözlü motor yalnızca çevrimdışı yedek)
  flowPlan    → LoopPlan adaptörü (backend döngüsü → sahne kenar kimlikleri)
  atlas       → çok tesisli döngü katmanı (Faz 04 MatchLayer genişletilir)
```

**Tasarım ilkeleri:**
1. **Karar zinciri tek yönlü:** Faz 02 kural motoru → Faz 04 durum katmanı → Faz 05 döngü ve optimizasyon. Faz 05 hiçbir teknik kararı geçersiz kılamaz. `excluded` bağlantı hiçbir optimizasyona girmez. `insufficient_data` bağlantı yalnızca açıkça istenen bir "ne olur" (what-if) senaryosunda, etiketli olarak girebilir.
2. **Her sayı provenance taşır:** Hesaplanan bir değerin provenance'ı, girdilerinin en zayıfıdır (mevcut `deriveProvenance` / `CATEGORY_RANK` kuralı korunur).
3. **Eksik değer sıfır değildir:** Eksik bir katsayı ilgili göstergeyi `null` yapar ve gerekçeyle döner. Optimizasyonda eksik kapasite "sınırsız" kabul edilmez.
4. **Tekrar sayım yok:** Her ton bir kez tahsis edilir. Çok aşamalı zincirlerde ikame faydası yalnızca son kullanımda sayılır; işleme yükleri her aşamada sayılır.
5. **Paket bütçesi:** Fonksiyon paketi < 250 MB kalmalı (bkz. §4.6).

---

## 3. Graf ve döngü keşif algoritması

### 3.1 Graf modeli (`FacilityGraph`)

**Düğüm** = `(nodeId, kind, facilityId?, operator?, provinceCode?, location?, category)`.
- `kind`: `facility_process` (ör. `kardemir/blast-furnace`), `processing_step` (temsili ön işlem), `facility` (gerçek alıcı tesis, Faz 04 intake'ten), `simulated_buyer`, `sector_sink`.
- `category`: `VERIFIED_FACILITY` | `REPRESENTATIVE` | `SIMULATED`.

**Kenar** = yönlü malzeme akışı:
`(edgeId, from, to, materialState, process, routeIds, kind ∈ {byproduct, treatment, supply, return, mainline}, relationEvidence, atFacility, technicalStatus, yield, provenance)`.
- `technicalStatus`: Faz 04 aday durumundan gelir (`eligible | conditional | insufficient_data | excluded | not_evaluated`). Böylece kenar başına teknik karar tek kaynaktan gelir.

**Kaynaklar:**
- `graph.json` kenarları olduğu gibi kullanılır (süreç zinciri).
- Gerçek alıcı tesisler, rotanın `supply` kenarının hedefi olan temsili bölgesel düğümün yerine **genişletilerek** eklenir. Örnek: `rep-grinding → reg-cement`, Faz 04'ün bulduğu her `bfs-cement` adayı için `rep-grinding → facility:cimko-bartin` kenarına dönüşür.
- Simüle alıcılar ayrı alt graf olarak eklenir; varsayılan olarak döngü sayımına girmez.
- **YENİ `knowledge/loops/edges-facility.json`:** Tesisler arası ek akışlar yalnızca kaynakla eklenebilir. Dosya ilk sürümde **boş** gelir; eklenecek her kenar `sourceIds` ve `atFacility` alanlarını zorunlu taşır.

**Malzeme durumu:** `graph.json → materialStates` kullanılır (gbfs, ggbs…). Bir kenarın çıktı durumu, sonraki kenarın girdi durumuyla eşleşmelidir (graftaki `input`/`output` alanları). Eşleşmeyen geçişler yasaktır.

### 3.2 Algoritma

**Döngüler:**
- Johnson algoritması (1975), uzunluk sınırı ile: `3 ≤ k ≤ 6`.
- Python'da ek bağımlılık gerektirmeden yazılır (~80 satır). Mevcut TS `findCycles`'ın engelleme kümesi eklenmiş hâlidir. Yeni algoritma icat edilmez.
- Önce Tarjan ile güçlü bağlantılı bileşenler (SCC) bulunur; tek düğümlü SCC'ler atlanır. Johnson zaten SCC tabanlıdır.
- Maliyet O((n+e)(c+1)). Graf küçük (~30 düğüm, ~50 kenar), sınır 6. Ek bir yük öngörülmüyor.

**Açık zincirler:**
- Mevcut `discoverFlows` kuralları birebir Python'a taşınır: byproduct kökü, `return` sonrasında `mainline` modu, ziyaret edilmiş düğüm yasağı, 1 ≤ uzunluk ≤ 6.
- Bugünkü verinin çoğu açık zincir olduğu için **zincirler de döngülerle aynı sonuç listesinde** döner.

**Tekilleştirme:**
- Bir döngünün kimliği, kenar kimlikleri dizisinin **kanonik rotasyonudur**: sözlük sıralamasında en küçük kenar kimliği başa alınır.
- `loopId = sha1(kanonik dizi)[:12]`.
- Aynı düğüm kümesi üzerinden farklı kenarlarla (farklı malzeme) geçen döngüler ayrı döngüdür. Aynı kenar dizisinin rotasyonları ise tektir.
- Açık zincirler için kimlik = kenar dizisi (rotasyon yok).

**Budama (sıralı):**
1. `relationEvidence = NOT_RECOMMENDED` olan kenar kullanılmaz; ayrıca raporlanır.
2. `technicalStatus = excluded` olan kenar kullanılmaz.
3. Malzeme durumu eşleşmeyen geçiş kullanılmaz.
4. `insufficient_data` / `not_evaluated` kenarlar kullanılır ama döngü **"doğrulanmamış bağlantı içerir"** olarak işaretlenir.

**Kapasite ve miktar:**
- Keşif aşaması yapısaldır; kapasite kenar ağırlığına girmez.
- Her döngü için `bottleneck` hesaplanır: zincir boyunca bilinen kapasite ve arzların minimumu, verim (yield) çarpılarak. Bilinmeyen bir değer varsa `bottleneck = null` ve hangi değerin eksik olduğu listelenir.
- Nicel uygunluk §4'teki optimizasyonda değerlendirilir.

### 3.3 Sınıflandırma: gerçek üretim döngüsü ile matematiksel graf döngüsü

| Sınıf | Koşul |
|---|---|
| `verified_production_loop` | Tüm kenarlar `atFacility = VERIFIED_EXISTING` **ve** teknik durum `eligible`. **Bugünkü veriyle sayısı 0.** |
| `candidate_loop` | Graf döngüsü; tüm kenarların literatür kanıtı ESTABLISHED/CONDITIONAL; en az bir kenar tesiste doğrulanmamış veya teknik durumu koşullu |
| `graph_cycle_unverified` | En az bir kenar `insufficient_data` / `not_evaluated` / UNVERIFIED |
| `open_chain` | Kaynağa dönmeyen zincir (bugünkü çimento ve yol rotaları) |

Ek alanlar:
- `companies` = döngüdeki farklı `operator` sayısı. `multiCompany = companies ≥ 2`.
- Arayüz, `verified_production_loop` dışındaki hiçbir sonucu "kapalı döngü" diye etiketlemez. Bu terminoloji Faz 04 ile hizalanır (U3).

### 3.4 Beklenen sonuç (bugünkü veri)

| Malzeme | Sonuç |
|---|---|
| Tufal | 1 `candidate_loop` (tek şirket: KARDEMİR içi, 6 düğüm) |
| Çelikhane cürufu | 1 `candidate_loop` (metal geri kazanım → çelikhane) + 1 `open_chain` (yol agregası) |
| YFC | 3 gerçek tesis için `open_chain` (+ agrega) |

Çok şirketli kapalı döngü sayısı: **0**. Arayüz bunu "mevcut doğrulanmış veriyle çok şirketli kapalı döngü bulunamadı; şu kenarlar eklenirse oluşabilir…" şeklinde açıklar. Hangi kenarların eksik olduğu, en kısa tamamlayıcı yol analiziyle (hedeften kaynağa ters BFS) bulunur.

---

## 4. Matematiksel optimizasyon modeli

### 4.1 Kümeler ve parametreler

| Sembol | Anlam |
|---|---|
| `S` | Arz düğümleri `(kaynak tesis, malzeme)` |
| `K` | Ara işleme düğümleri (çok aşamalı zincirler) |
| `J` | Alıcı düğümler |
| `L` | Uygun bağlantılar `l = (i → j, rota)`. Yalnızca Faz 04 durumu `eligible`/`conditional` olanlar; açıkça istenirse etiketli `insufficient_data` |
| `Q_s` | Arz (t/ay) |
| `C_j` | Alıcı kapasitesi |
| `D_l` | Bağlantı talebi |
| `η_k` | İşleme verimi |
| `d_l` | Mesafe (km; katmanı §5'te) |
| `c^tr` | TL/t·km |
| `c^pre_l` | TL/t |
| `p_l` | İkame edilen birincil hammadde fiyatı (TL/t) |
| `c^disp_s` | Bertaraf maliyeti |
| `σ_l` | İkame oranı (t birincil / t ikincil) |
| `EF^prim_l` | Birincil üretim emisyonu |
| `EF^pre_l` | İşleme emisyonu |
| `EF^tr` | kg CO₂e / t·km |
| `F_l` | Sabit maliyet (yalnızca MILP) |
| `q^min_l` | Minimum lot (yalnızca MILP) |

### 4.2 Karar değişkenleri

- `x_l ≥ 0`: bağlantıdaki aylık akış (t/ay).
- `u_s ≥ 0`: değerlendirilemeyen (bertaraf edilen) miktar.
- `y_l ∈ {0,1}`: bağlantı açık mı. **Yalnızca** `F_l` veya `q^min_l` veri olarak verildiyse kullanılır; aksi hâlde model saf LP'dir.

### 4.3 Kısıtlar

```
(1) Arz dengesi:      Σ_{l ∈ out(s)} x_l + u_s = Q_s                  ∀ s ∈ S
(2) Kütle dengesi:    Σ_{l ∈ out(k)} x_l = η_k · Σ_{l ∈ in(k)} x_l     ∀ k ∈ K   (η_k bilinmiyorsa zincir nicel modele girmez)
(3) Alıcı kapasitesi: Σ_{l ∈ in(j)} x_l ≤ C_j                         ∀ j : C_j bilinen
(4) Bağlantı talebi:  x_l ≤ D_l                                       ∀ l : D_l bilinen
(5) MILP bağlantısı:  q^min_l · y_l ≤ x_l ≤ M_l · y_l,   M_l = min(Q_s, C_j, D_l) (bilinenler)
(6) Geri kazanım hedefi (isteğe bağlı): Σ_l x_l ≥ ρ · Σ_s Q_s
(7) Teknik kapı:      x_l = 0   ∀ l : durum ∉ izin verilen küme  (değişken hiç oluşturulmaz)
```

**Bilinmeyen kapasite kuralı:**
- `C_j` ve `D_l` ikisi de bilinmiyorsa bağlantının akışı "sınırsız" kabul **edilemez**.
- Böyle bir bağlantı ya senaryo parametresi ister (`ASSUMED`/`USER_PROVIDED` etiketiyle), ya da `notQuantifiable` listesine alınır.
- Varsayılan davranış ikincisidir.

### 4.4 Amaç fonksiyonları (senaryolar)

Bağlantı başına katsayılar §6–§7'deki saf fonksiyonlardan gelir:

```
cost_l    = c^tr · d_l + c^pre_l                                      (TL/t)
saving_l  = σ_l                                                       (t birincil / t)
net_e_l   = σ_l·EF^prim_l − EF^pre_l − EF^tr·d_l                      (kg CO₂e / t, net)
value_l   = σ_l·p_l + c^disp_s − cost_l                               (TL/t, net fayda)
```

| Senaryo | Amaç | Not |
|---|---|---|
| **A: Minimum maliyet** | `min Σ cost_l x_l + Σ c^disp_s u_s` | `c^disp` bilinmiyorsa (6) ile bir geri kazanım hedefi ρ zorunludur. Aksi hâlde trivial çözüm `x = 0` olur. |
| **B: Maksimum CO₂e azaltımı** | `max Σ net_e_l x_l` | `net_e_l < 0` olan bağlantılar optimumda kendiliğinden 0 kalır (taşıma, faydayı aşıyor). |
| **C: Maksimum hammadde tasarrufu** | `max Σ saving_l x_l` | |
| **D: Dengeli** | Payoff tablosuyla normalize edilmiş ağırlıklı toplam | Ayrıntısı §4.5'te |

**D senaryosunun hesaplanması:**
1. A, B ve C tek tek çözülür. Her hedef `f_i` için ideal `f_i*` ve nadir `f_i^N` değerleri payoff tablosundan alınır.
2. Normalize edilmiş amaç: `max Σ_i w_i · (f_i − f_i^N) / (f_i* − f_i^N)`. Maliyet için işaret ters çevrilir.
3. `w` varsayılan eşittir ve kullanıcı ayarlayabilir. Faz 04'teki gibi bu ağırlıklar "prototip varsayımı" olarak etiketlenir.

**Neden bu yöntem?** Ham birimleri (TL ile t CO₂e) toplamak anlamsızdır. Payoff normalizasyonu standart ve açıklanabilir bir yöntemdir.

### 4.5 Çok amaçlı karşılaştırma

- **Payoff tablosu:** Her senaryonun çözümünde diğer hedeflerin aldığı değerler. Bu tablo "A senaryosunda CO₂e azaltımı B'nin %62'si" gibi ifadeleri doğrudan mümkün kılar.
- **ε-kısıt Pareto kümesi (P1 olarak isteğe bağlı):** Örneğin maliyeti minimize ederken `Σ net_e x ≥ ε`, ε ∈ {%0, %25, …, %100} × B*. 5–9 ek LP çözümü gerekir. Arayüz bunu takas eğrisi olarak gösterir.
- **Lexicographic seçenek:** Önce hedef 1'i optimize et, ardından hedef 1'i optimumunun %(100−δ)'sinde sabitleyip hedef 2'yi optimize et.

### 4.6 Çözücü seçimi (ölçülmüş paket boyutlarıyla)

Linux cp312 wheel'leri indirilip açılarak ölçüldü:

| Seçenek | Gerekli paketler (açılmış) | Paket bütçesine etkisi (mevcut ~97 MB) |
|---|---|---|
| **HiGHS (`highspy` 1.16)** | highspy 7,8 MB + numpy 52,8 MB ≈ **61 MB** | **~158 MB. Hedefin (250 MB) altında.** |
| SciPy `optimize.linprog` / `milp` (arka uç zaten HiGHS) | scipy 111,9 MB + numpy 52,8 MB ≈ 165 MB | ~262 MB. Hedefi aşıyor (500 MB sınırının altında). |
| OR-Tools 9.15 (GLOP/CP-SAT) | ortools 82 MB + numpy 52,8 + pandas 43,5 + protobuf 1,4 + absl ≈ 181 MB | ~278 MB. Hedefi aşıyor; pandas zorunlu bağımlılık. |
| PuLP 4.3 | 2,4 MB, ama paketle gelen çözücü yok; HiGHS için yine highspy gerekiyor | highspy ile aynı |

**Öneri: `highspy`.**
- SciPy'nin `milp`'i ile aynı çözücü motorunu kullanır; LP ve MILP'i destekler.
- Dual değerleri (gölge fiyatları) verir. Bu, "kapasite değişirse ne olur" sorusu için gerekli.
- Bütçe içinde kalır.

**SciPy'nin rolü:** Yalnızca `requirements-dev.txt` içinde, testlerde çapraz doğrulama referansı olarak kullanılır (aynı model iki API ile çözülüp karşılaştırılır).

**OR-Tools ne zaman gerekir?** Problem büyüklüğü bunu gerektirmiyor (onlarca değişken), paket boyutu da uygun değil. Kombinatoryal araç rotalaması (VRP) ileride gündeme gelirse ayrı bir servis olarak değerlendirilir.

### 4.7 Duyarlılık ("kapasite değişirse ne olur?")

1. HiGHS dualları: Kapasite kısıtı (3) için gölge fiyat `π_j`, "C_j bir ton artarsa amaç ne kadar değişir"in yerel cevabıdır. LP için geçerlidir; MILP'te yalnızca sabitlenmiş tamsayılarla yeniden çözüm yoluyla hesaplanır.
2. **Parametrik tarama:** `C_j × {0, 0.5, 0.75, 1, 1.25, 1.5}` ile yeniden çözüm yapılır (her biri milisaniyeler sürer). Çıktı, akışların ve göstergelerin değişim tablosudur.
3. Zincirdeki bir düğümün kapasitesi düşerse kütle dengesi (2) üzerinden zincirin tamamı etkilenir. Tarama tablosu bunu bağlantı bazında gösterir.

### 4.8 Eksik veri davranışı (veri yeterliliği kapısı)

Her `optimize` isteğinde, çözmeden önce şu adımlar uygulanır:
1. Her bağlantı için seçilen amacın gerektirdiği katsayılar kontrol edilir.
2. Eksik katsayısı olan bağlantı o amaçtan çıkarılır ve `notQuantifiable: [{linkId, missing: ["EF^prim", "C_j"]}]` listesine gider.
3. Kalan bağlantı yoksa `status: "undetermined"` döner, `requiredData` listesi verilir. Hata değil, **HTTP 200**.
4. Değerlerin her biri `(value, provenance)` olarak modele girer. Çözüm göstergelerinin provenance'ı, kullanılan girdilerin en zayıfıdır. Örneğin herhangi bir `SIMULATED` girdi varsa sonuç `SIMULATED` olur.
5. Çözücü durumu (`optimal`, `infeasible`, `unbounded`, `time_limit`) olduğu gibi raporlanır. `infeasible` durumunda IIS'e benzer bir açıklama verilir: hangi kısıtın gevşetilmesi gerektiği (ör. ρ hedefi yüksek).

---

## 5. Lojistik optimizasyonu

### 5.1 Mesafe katmanları

Her bağlantı için tek bir `distance` nesnesi döner; katman ve provenance ile:

| Katman | Kaynak | Etiket | Optimizasyonda kullanımı |
|---|---|---|---|
| `road_routed` | OSRM (yapılandırılmışsa, `ROUTING_OSRM_URL`) | CALCULATED | Evet |
| `road_user` | Kullanıcının girdiği karayolu mesafesi | USER_PROVIDED | Evet, etiketli |
| `great_circle` | Haversine, doğrulanmış koordinatlar (Faz 04) | CALCULATED, "kuş uçuşu" | Yalnızca açıkça seçilen `detourFactor` ile çarpılarak; sonuç **ASSUMED** etiketlenir |
| `same_site` | Aynı tesis | CALCULATED | 0 km taşıma; saha içi taşıma bilinmiyor |
| `unknown` | Koordinat yok (ör. KARÇİMSA) | UNKNOWN | Hayır: lojistik bileşeni `null`, bağlantı maliyet ve emisyon amacında `notQuantifiable` |

**Kurallar:**
- Kuş uçuşu mesafe hiçbir zaman karayolu mesafesi olarak gösterilmez.
- `detourFactor` için kaynaklı bir değer yoksa varsayılan **kullanılmaz** (bkz. K5).

### 5.2 Taşıma modeli

- **Mod:** Yalnızca karayolu. Demiryolu ve deniz yolu, bağlantıları doğrulanana kadar `NOT_VERIFIED` kalır ve önerilmez (Faz 04 `RailStatus` korunur).
- **Parametreler:** `ParameterSet` içinde tutulur ve hepsi provenance'lıdır; bugün hepsi `null`:
  - `payloadTonnes` (araç kapasitesi),
  - `costPerTonneKm` veya `costPerTripKm`,
  - `EF^tr` (kg CO₂e/t·km),
  - `emptyReturnFactor`.
- **Araç sayısı:** Taşıma kapasitesi isteniyorsa `trips_l = ⌈x_l / payload⌉`. Tamsayı olduğu için bu MILP'e götürür; ihtiyaç yoksa sürekli yaklaşım (`x_l / payload`) kullanılır ve bu durum etikette belirtilir.
- **Bağlantı başına çıktı:** `tkm = x_l · d_l`, `transportCost = tkm · c^tr`, `transportCO2e = tkm · EF^tr`. Eksik girdi varsa ilgili alan `null` olur.

---

## 6. Çevresel etki hesaplama yöntemi

### 6.1 Senaryo ayrımı

Brüt ve net etki ayrı raporlanır; varsayılan değer yoktur.

```
Referans senaryo R:  birincil hammadde üretilir (σ·x ton) + ikincil malzeme mevcut kaderine gider (bertaraf/stok: baseline)
İkincil senaryo  P:  ikincil malzeme işlenir, taşınır ve σ·x ton birincil hammaddenin yerine kullanılır

Brüt kaçınılan emisyon (gross)   = x · σ · EF^prim
İşleme yükü                      = x · EF^pre  (zincirde her aşama için Σ_k, kütle dengesine göre)
Taşıma yükü                      = x · d · EF^tr  (her bacak için)
Baseline düzeltmesi              = (bugün zaten değerlendirilen miktar) × aynı faktörler  → artımlı etki
Net etki                         = gross − işleme − taşıma, yalnızca artımlı pay için
```

### 6.2 Gösterge tanımları

| Gösterge | Tanım | Eksikse |
|---|---|---|
| Birincil hammadde tasarrufu (t) | `Σ x_l · σ_l` | σ yok → `null` |
| Atık geri kazanım miktarı (t) | `Σ x_l` (son kullanıma ulaşan, verimle düzeltilmiş) | — (optimizasyondan gelir) |
| Brüt CO₂e (t) | yukarıdaki gross | EF^prim yok → `null` |
| Taşıma CO₂e (t) | Σ tkm · EF^tr | EF^tr veya mesafe yok → `null` |
| Net CO₂e (t) | gross − işleme − taşıma (artımlı) | herhangi bir bileşen yok → `null` (Faz 01 "hepsi-ya-da-hiç" kuralı korunur) |
| Yoğunluk (kg CO₂e / t ikincil) | net / Σx | |
| Su tasarrufu (m³) | yalnızca kaynaklı katsayı varsa | varsayılan olarak `null`, "veri yok" |

### 6.3 Katsayı kaydı (`knowledge/impact/factors.json`)

- Her kayıt: `{id, quantity, unit, routeId/process, low, central, high, sourceId, locator, region, year, category}`.
- İlk sürümde **boş** gelir. Katsayılar açık erişimli kaynaklardan (EPD'ler, literatür) eklenecek, her biri kaynak ve sayfa bilgisiyle.
- Kaynaklı değer gelene kadar arayüz yalnızca kullanıcının girdiği (`USER_PROVIDED`) veya `ASSUMED` senaryo katsayılarıyla hesap yapar. Sonuçlar "**tahmini**" rozeti taşır.
- Belirsizlik: `low/central/high` varsa üç ayrı hesap yapılır ve aralık gösterilir.

### 6.4 Çift sayım önlemleri

- Her ton tek bağlantıya tahsis edilir (tahsis modeli).
- Çok aşamalı zincirde ikame yalnızca son kullanımda sayılır; ara ürün ikamesi sayılmaz.
- Graf döngüsünde üretime geri dönen malzeme (ör. tufal → sinter) için ikame, karşılık gelen birincil girdiye (demir cevheri) göre bir kez sayılır. Dönüşün fiziksel olarak doğrulanmadığı etikette kalır.

---

## 7. Ekonomik etki hesaplama yöntemi

### 7.1 Bileşenler (bağlantı başına, TL/ay)

```
Kaçınılan birincil hammadde maliyeti   = x · σ · p_prim                     (alıcı tarafında)
Kaçınılan bertaraf maliyeti            = x · c^disp                         (üretici tarafında; artımlı pay)
İşleme maliyeti                        = Σ_k x_k · c^pre_k                   (işlemi yapan tarafta; kim yapıyor: parametre)
Taşıma maliyeti                        = tkm · c^tr                          (taşımayı ödeyen taraf: parametre, varsayılan "belirtilmedi")
Toplam potansiyel fayda (sistem)       = kaçınılan hammadde + kaçınılan bertaraf − işleme − taşıma
```

### 7.2 İşletme bazında dağılım

- Transfer fiyatı `τ_l` (alıcının üreticiye ödediği TL/t) bilinmiyorsa işletme bazında dağılım **hesaplanmaz**.
- Bu durumda yalnızca sistem toplamı ve her işletmenin "kaçınılan maliyet" kalemleri ayrı gösterilir.
- `τ_l` (ve taşıma ile işlemenin kim tarafından ödendiği) verilirse:
  - Üretici = `x·τ + kaçınılan bertaraf − (üstlendiği işleme/taşıma)`
  - Alıcı = `kaçınılan hammadde − x·τ − (üstlendiği işleme/taşıma)`
- Toplamın sistem toplamına eşit olduğu (transferin sıfır toplamlı olduğu) bir test ile doğrulanır.

### 7.3 Fiyat kaydı ve etiketleme

- `knowledge/economics/prices.json` boş başlar. Kaynaklı piyasa verisi eklenirse provenance taşır.
- `demo.json → economics` değerleri `SIMULATED` kalır ve arayüzde "senaryo değeri, piyasa fiyatı değildir" rozetiyle gösterilir.
- Kur ve enflasyon: her fiyat `{currency, year}` taşır. Farklı yıllar karıştırılmaz; bu durumda uyarı verilir.

---

## 8. API sözleşmeleri

Mevcut uç noktaların hiçbiri değişmez. Yeni uç noktalar `/api/v1` altında eklenir; hata zarfı mevcut `{error: {code, message, details?}}` biçimini kullanır.

### Ortak tipler

```jsonc
Q          = { "value": number|null, "unit": str, "provenance": {"category": Provenance, "sourceIds": [], "note": str|null} }
ParameterSetIn = {               // tüm alanlar isteğe bağlı; verilmeyen = bilinmiyor
  "scenarioId": "demo-v1"|null,  // knowledge/scenarios altındaki etiketli set (SIMULATED/ASSUMED)
  "supply":   { "<sourceId>:<materialId>": Q },
  "capacity": { "<facilityId>": Q },
  "demand":   { "<linkId>": Q },
  "distance": { "<linkId>": Q },              // road_user katmanı
  "factors":  { "<factorId>": Q },            // EF^prim, EF^pre, EF^tr, σ, η
  "prices":   { "<priceId>": Q },             // p_prim, c^disp, c^pre, c^tr, τ
  "logistics": { "detourFactor": Q|null, "payloadTonnes": Q|null }
}
```

### 8.1 `POST /api/v1/loops/discover`

- **İstek:**
  ```jsonc
  { "passport": MatchPassportIn,                 // Faz 04 ile aynı (manuel/AI/literatür/demo)
    "options": { "minLength": 3, "maxLength": 6, "includeOpenChains": true, "includeSimulated": false,
                 "includeInsufficient": true, "match": MatchOptions } }
  ```
- **Yanıt:**
  ```jsonc
  { "discoveryId", "graph": {"nodes": [...], "edges": [...]},           // kullanılan tesis grafı
    "loops": [{ "loopId", "class": "verified_production_loop|candidate_loop|graph_cycle_unverified|open_chain",
                "nodeIds", "edgeIds", "length", "companies", "multiCompany",
                "materialStates": ["gbfs","ggbs",...], "unverifiedEdges": [...], "weakestEvidence",
                "bottleneck": Q, "missingForQuantification": [...], "sceneFlowId": str|null, "explanation" }],
    "pruned": [{ "edgeId", "reason": "NOT_RECOMMENDED|excluded|state_mismatch" }],
    "completionHints": [{ "towards": "multi_company_loop", "missingEdges": [...] }],
    "counts": {...}, "limitations": [...], "disclaimer" }
  ```
- **Hatalar:**
  - 422: şema hatası.
  - 400: `minLength > maxLength` veya `maxLength > 6`.
  - 404: numune bulunamadı.
  - Döngü bulunamaması bir hata değildir: 200 ve `loops: []` döner.

### 8.2 `POST /api/v1/loops/optimize`

- **İstek:**
  ```jsonc
  { "passport": MatchPassportIn | null, "sources": [{ "facilityId", "materialId", "passport"? }],   // çoklu kaynak
    "objective": "min_cost|max_co2e|max_material|balanced", "weights": {...}|null,
    "recoveryTarget": number|null, "allowInsufficient": false, "milp": "auto|off",
    "parameters": ParameterSetIn, "sensitivity": { "capacityOf": ["cimko-bartin"], "factors": [0.5,1,1.5] }|null }
  ```
- **Yanıt:**
  ```jsonc
  { "optimizationId", "status": "optimal|undetermined|infeasible|unbounded|time_limit",
    "solver": { "name": "HiGHS", "version", "model": "LP|MILP", "variables", "constraints", "runtimeMs" },
    "allocations": [{ "linkId", "tonnes": Q, "shareOfSupply" }], "unallocated": [{ "sourceId", "tonnes": Q }],
    "objectiveValue": Q, "indicators": ImpactSummary & EconomicSummary,
    "notQuantifiable": [{ "linkId", "missing": [...] }], "requiredData": [...],
    "duals": [{ "constraint": "capacity:cimko-bartin", "shadowPrice": Q }], "sensitivity": [...],
    "infeasibility": { "suspects": [...] }|null, "provenance", "limitations", "disclaimer" }
  ```
- **Hatalar:**
  - 422: şema hatası.
  - 400: bilinmeyen `linkId`/`facilityId`, negatif değer, `recoveryTarget ∉ [0,1]`.
  - 504: çözücü zaman aşımı (5 sn sınırı). Çözüm bulunamadığında bu bir hata değil, `status` alanıyla bildirilir.

### 8.3 `POST /api/v1/loops/compare`

- **İstek:** `{ "base": OptimizeRequest (objective hariç), "objectives": ["min_cost","max_co2e","max_material","balanced"], "pareto": { "primary": "min_cost", "secondary": "max_co2e", "steps": 5 }|null }`
- **Yanıt:**
  ```jsonc
  { "alternatives": [{ "label": "A", "objective", "status", "allocations", "indicators" }],
    "payoffTable": [[...]], "pareto": [...]|null,
    "explanations": [{ "label": "B", "why": "B, A'ya göre %x daha fazla net CO₂e azaltır çünkü ... (bağlantı farkları)",
                       "tradeOffs": [...], "dataCaveats": [...] }],
    "sameAssumptions": { "parameterSetHash", "scenarioId" } }
  ```
- Bütün alternatifler **aynı `ParameterSet`** üzerinden çözülür. Yanıttaki hash ile bu doğrulanabilir.
- Açıklamalar deterministik şablonlardan üretilir (bağlantı bazında akış farkı × katsayı). AI, Faz 04'teki gibi yalnızca bunları anlatabilir.

### 8.4 `POST /api/v1/impact/calculate`

- **İstek:** `{ "allocations": [{ "linkId", "tonnes": Q }] | "optimizationId": str, "parameters": ParameterSetIn, "baseline": { "alreadyRecovered": { "<sourceId>": Q } } }`
- **Yanıt:** `{ "perLink": [{ "linkId", "grossCo2e", "processingCo2e", "transportCo2e", "netCo2e", "primarySaved", "recovered" }], "totals": {...}, "intensity", "range": {low, central, high}|null, "estimated": bool, "provenance", "missing": [...] }`
- **Hatalar:** 400: bilinmeyen bağlantı. Eksik katsayı hata değildir; ilgili alan `null` olur.
- **Saklama:** `optimizationId` Vercel üzerinde kalıcı saklanamaz (DB yok). Bu nedenle istemci tahsisi geri gönderir; `optimizationId` yalnızca izleme amaçlı kullanılır.

### 8.5 `POST /api/v1/economics/calculate`

- **İstek:** `{ "allocations" | "optimizationId", "parameters": ParameterSetIn, "transferPrices": {"<linkId>": Q}|null, "payer": {"transport": "producer|buyer|unspecified", "processing": "..."} }`
- **Yanıt:** `{ "perLink": [...], "system": { "avoidedPurchase", "avoidedDisposal", "processing", "transport", "netBenefit" }, "perCompany": [...]|null, "perCompanyStatus": "computed|needs_transfer_price", "provenance", "estimated" }`

### 8.6 Destek uç noktaları (salt okunur)

- `GET /api/v1/loops/parameters`: parametre şeması, mevcut senaryo setleri, katsayı ve fiyat kayıtları (boşlarsa boş liste + not).

---

## 9. Veri modelleri

| Model | Alanlar | Konum |
|---|---|---|
| `FacilityNode` | id, kind, facilityId, operator, provinceCode, location, category, sceneNodeId | `loops/graph.py` |
| `FlowEdge` | id, from, to, materialStateIn/Out, process, routeIds, kind, relationEvidence, atFacility, technicalStatus, candidateId, yield: Q, sources | `loops/graph.py` |
| `Loop` | loopId, class, nodeIds, edgeIds, companies, unverifiedEdges, bottleneck: Q, sceneFlowId | `loops/discovery.py` |
| `ParameterSet` | §8 ortak tipler; `hash()` | `params.py` |
| `Factor` / `Price` kaydı | id, quantity, unit, low/central/high, sourceId, locator, year, region, category | `knowledge/impact/factors.json`, `knowledge/economics/prices.json` |
| `Scenario` | id, label, category (SIMULATED/ASSUMED), parameters, note | `knowledge/scenarios/*.json` (ilki: `demo.json`'dan türetilen `demo-v1`) |
| `LinkCoefficients` | linkId, cost, saving, netE, value, her biri Q | `impact.py` / `economics.py` |
| `OptimizationResult`, `ImpactSummary`, `EconomicSummary`, `Comparison` | §8'deki yanıtlar | `optimize.py`, `compare.py` |

**Faz 04 `OptimizationLink` ile uyum:** Faz 05, `optimizationLinks` çıktısını **girdi** olarak kullanır. Alan adları değişmez. `cost` ve `emissions` alt nesneleri (`CostParameters`, `EmissionParameters`), `ParameterSet` değerleriyle doldurulmuş görünümler olarak döner.

**Frontend tipleri:** `src/services/loops.ts` (Faz 04'teki `services/match.ts` deseniyle). Yeni durum deposu `src/state/loops.ts` (seçili döngü, seçili alternatif, parametreler).

---

## 10. Test stratejisi

### 10.1 Test verisi ayrımı

- Algoritma testleri **sentetik graf ve parametre fixture'larıyla** yapılır: `backend/tests/fixtures/loops-synthetic.json`. Faz 04'teki `match-synthetic.json` deseni izlenir.
- Gerçek veri testleri yalnızca "gerçek veride doğru davranış" sorularını kontrol eder. Örnek: "çok şirketli kapalı döngü = 0", "kapasite null → `notQuantifiable`".
- Ortak test vektörleri: `knowledge/test-vectors/loops.json`. Hem Python hem TS çevrimdışı motoru bu dosyaya karşı test edilir (mevcut `compatibility.json` deseni).

### 10.2 Senaryolar

| Alan | Test |
|---|---|
| Döngü keşfi | Sentetik 6 düğüm / 9 kenar: bilinen 4 döngünün hepsi bulunur; uzunluk 2 ve 7 olanlar dışarıda kalır |
| Tekrar önleme | Aynı döngünün 3 rotasyonu tek `loopId` verir; aynı düğümler üzerinde farklı malzeme kenarlarıyla geçen döngüler ayrı kalır |
| Uygunsuz bağlantı | `NOT_RECOMMENDED` ve `excluded` kenarları içeren döngü bulunmaz; `pruned` listesinde gerekçesiyle görünür |
| Durum eşleşmesi | `gbfs → ggbs` dışı bir geçiş reddedilir |
| Sınıflandırma | Tüm kenarlar VERIFIED_EXISTING + eligible ise `verified_production_loop`; tek bir NOT_VERIFIED kenar varsa `candidate_loop` |
| Gerçek veri | Tufal ve SMS metal geri kazanım `candidate_loop`, tek şirket; YFC çimento `open_chain`; `multiCompany` sayısı 0 |
| Parite | Python açık zincirleri = TS `discoverFlows` (aynı `graph.json` için kenar dizileri birebir aynı) |
| Kapasite kısıtı | Arz 1000, C=300 + C=500 → toplam tahsis 800, bertaraf 200 |
| Bilinmeyen kapasite | C ve D yok → bağlantı `notQuantifiable`; tahsis 0; asla "sınırsız" kabul edilmez |
| Tahsis optimumu | Elle çözülmüş 3×3 LP ile karşılaştırma (tolerans 1e-6); scipy (dev) ile çapraz kontrol |
| MILP | Sabit maliyet eşiğin altındaysa bağlantı kapanır; minimum lot kısıtı korunur |
| Kütle dengesi | η = 0,8 olan ara düğüm: çıkış = 0,8 × giriş |
| Lojistik | Kuş uçuşu katmanı `detourFactor` verilmeden maliyete girmez; `unknown` mesafede taşıma bileşeni `null` |
| Karbon | Elle hesap: gross − işleme − taşıma; bir katsayı eksikse net `null`; baseline yarı ise net yarıya iner; low/central/high üç sonuç verir |
| Ekonomi | Sistem toplamı = Σ işletme (transfer fiyatı ile); transfer fiyatı yoksa `perCompanyStatus = needs_transfer_price` |
| Karşılaştırma | Aynı ParameterSet hash'i; payoff tablosunun köşegeni = tekil optimumlar; B senaryosunun CO₂e değeri ≥ A'nın |
| Duyarlılık | C_j × 1,5 artınca amaç dual × ΔC kadar değişir (LP, dejenere olmayan durum) |
| Provenance | Tek bir SIMULATED girdi → sonuç SIMULATED; gerçek tesis kimliğine simüle kapasite bağlanamaz (`category` kontrolü) |
| Teknik kapı | Faz 04'te `excluded` olan bağlantı için değişken oluşturulmaz; amaç ne kadar çekici olursa olsun |
| API | OpenAPI'de 5 yeni yol; 400/404/422 durumları; çözümsüz durum 200 ve `status` alanıyla döner |
| Paket boyutu | CI adımı: Linux wheel'lerinin açılmış toplamı < 250 MB (`scripts/` altında ölçüm betiği) |
| Frontend | `services/loops.test.ts`: LoopPlan adaptörü (backend döngüsü → sahne kenarları); çevrimdışı rozeti; harita geometrisi yalnızca API çıktısından |

### 10.3 Regresyon koruması

- Mevcut 75 pytest ve 57 vitest testi **hiç değiştirilmeden** her parçanın tamamlanma kriterine dahil edilir.
- Faz 04 `discover` yanıtı için bir **anlık görüntü (snapshot) testi** eklenir. Alanların silinmediği ve değerlerin değişmediği kontrol edilir (`matchId` ve `generatedAt` hariç).
- `engine.test.ts` içindeki Faz 01 graf testleri, çevrimdışı yedek motorun davranışını korur.
- Faz 03'ün sahte sağlayıcı testleri dokunulmadan kalır. Faz 05 AI kullanmaz; yalnızca isteğe bağlı açıklama katmanı Faz 04 `explain` desenini tekrar kullanır.

---

## 11. Geliştirme parçaları ve bağımlılıklar

```
P1 Tesis grafı + döngü keşfi ──┬──► P3 Etki & ekonomi hesapları ──► P4 Optimizasyon motoru ──► P5 Senaryo karşılaştırma ──► P6 Frontend geçişi
P2 Parametre kaydı + lojistik ─┘                                                                                           (P1'den sonra kısmen başlayabilir)
```

### P1: Tesis düzeyi graf ve çok aşamalı döngü keşfi

- **Amaç:** Backend'i döngü ve zincirler için tek doğruluk kaynağı yapmak.
- **Dosyalar:**
  - yeni `backend/dongu_api/loops/{__init__,graph,discovery}.py`,
  - `app.py` (+ `/loops/discover`),
  - yeni `knowledge/loops/edges-facility.json` (boş, şemalı),
  - yeni `knowledge/test-vectors/loops.json`,
  - `backend/tests/test_loops.py`.
- **Algoritma:** Tarjan SCC + uzunluk sınırlı Johnson; `discoverFlows` kurallarının Python'a taşınması; kanonik rotasyonla tekilleştirme.
- **API:** §8.1.
- **Testler:** Keşif, tekrar önleme, budama, durum eşleşmesi, sınıflandırma, gerçek veri, parite.
- **Bağımlılık:** Faz 04 `discover` (değişmeden çağrılır).
- **Tamamlanma kriterleri:**
  - Python zincirleri TS ile birebir aynı,
  - gerçek veride çok şirketli döngü 0 ve `completionHints` dolu,
  - tüm eski testler geçiyor.

### P2: Parametre kaydı ve lojistik katmanları

- **Amaç:** Her sayının provenance'lı tek bir yolla motora girmesi; mesafe katmanlarının ayrılması.
- **Dosyalar:**
  - yeni `backend/dongu_api/params.py`,
  - `logistics.py` (katman, mod, t·km; mevcut alanlar korunur),
  - yeni `knowledge/impact/factors.json`, `knowledge/economics/prices.json` (boş),
  - yeni `knowledge/scenarios/demo-v1.json` (`demo.json`'dan türetilmiş, SIMULATED),
  - `GET /loops/parameters`,
  - `backend/tests/test_params.py`.
- **Algoritma:** Doğrulama ve provenance birleştirme (`CATEGORY_RANK` minimumu); hash.
- **Testler:**
  - simüle değer gerçek tesise "gerçek" olarak bağlanamaz,
  - kuş uçuşu katmanı `detourFactor` olmadan kullanılamaz,
  - `unknown` → `null`.
- **Bağımlılık:** Yok (P1 ile paralel yürüyebilir).
- **Tamamlanma kriterleri:** Hiçbir gerçek tesis kaydına yeni sayı eklenmedi; şema testleri geçiyor.

### P3: Çevresel ve ekonomik etki hesapları

- **Amaç:** Bağlantı başına saf ve deterministik katsayı hesapları ile verilen tahsis için göstergeler.
- **Dosyalar:**
  - yeni `backend/dongu_api/impact.py`, `economics.py`,
  - `/impact/calculate`, `/economics/calculate`,
  - `backend/tests/test_impact.py`, `test_economics.py`.
- **Algoritma:** §6–§7 formülleri; hepsi-ya-da-hiç `null` kuralı; artımlı pay; low/central/high aralığı.
- **Testler:** Karbon, ekonomi, işletme bazında sıfır toplamlı transfer, eksik katsayı, çift sayım.
- **Bağımlılık:** P2 (parametreler), P1 (zincir yapısı ve verimler).
- **Tamamlanma kriterleri:**
  - Faz 01 `computeImpact` ile aynı girdilerde aynı sonuç (parite vektörü),
  - "tahmini" bayrağı doğru.

### P4: Kaynak tahsisi ve optimizasyon motoru

- **Amaç:** Çok kaynaklı, çok alıcılı LP/MILP; dört senaryo; veri yeterliliği kapısı; duyarlılık.
- **Dosyalar:**
  - yeni `backend/dongu_api/optimize.py`,
  - `requirements.txt` (+ `highspy`, numpy bağımlılık olarak),
  - `requirements-dev.txt` (+ `scipy`, çapraz kontrol),
  - `/loops/optimize`,
  - `backend/tests/test_optimize.py`,
  - yeni `scripts/measure_bundle.py`.
- **Algoritma:** §4: HiGHS LP; `F`/`q^min` verilmişse MILP; dual değerleri; parametrik tarama.
- **Testler:** Kapasite, bilinmeyen kapasite, elle LP, MILP, kütle dengesi, teknik kapı, `infeasible` açıklaması, paket boyutu.
- **Bağımlılık:** P1, P2, P3.
- **Tamamlanma kriterleri:**
  - paket < 250 MB (ölçülmüş),
  - 5 sn içinde çözüm,
  - `undetermined` yolu çalışıyor.

### P5: Senaryo karşılaştırma ve açıklama

- **Amaç:** A/B/C/D alternatiflerini aynı varsayımlarla yan yana sunmak ve "neden daha iyi" sorusunu cevaplamak.
- **Dosyalar:** yeni `backend/dongu_api/compare.py`, `/loops/compare`, `backend/tests/test_compare.py`.
- **Algoritma:** Payoff tablosu, ideal ve nadir normalizasyonu, ε-kısıt (isteğe bağlı), bağlantı farkına dayalı şablon açıklamalar.
- **Testler:** Aynı hash; köşegen = tekil optimumlar; açıklamadaki sayılar sonuçlardan geliyor (Faz 04'teki "yabancı sayı" denetimi tekrar kullanılır).
- **Bağımlılık:** P4.
- **Tamamlanma kriterleri:** 4 alternatif + payoff tablosu; her alternatif için en az bir somut gerekçe.

### P6: Frontend geçişi (Stage 4/5, Karabük 3D, harita)

- **Amaç:** Uyumsuzlukları (U1–U5) kapatmak; kullanıcıya gerçek backend döngülerini ve etkileri göstermek.
- **Dosyalar:**
  - yeni `src/services/loops.ts`, `src/state/loops.ts`, `src/features/loops/*` (döngü listesi, alternatif karşılaştırma, etki paneli),
  - `Stages.tsx` (`FlowStage`, `ImpactStage` içerikleri yeni bileşenlere yönlenir; görsel dil korunur),
  - `flowPlan.ts` (LoopPlan adaptörü; çevrimdışıyken eski yol),
  - `KarabukView.tsx` (aşama aşama malzeme durumu ve toplam etki bandı),
  - `atlas/MatchLayer.tsx` (çok tesisli döngü katmanı),
  - `src/services/loops.test.ts`.
- **Geçiş yaklaşımı:**
  - `state/loops.ts` içinde `source: 'api' | 'offline'` alanı tutulur. API varsa sahnenin aktif akışı backend döngüsünün `sceneFlowId` / `edgeIds` alanlarından gelir; renk Faz 04 aday durumundan gelir. Böylece U1 kapanır ve `ruleset`/`buyerSpec` tutarlılığı sağlanır.
  - Çevrimdışıyken Faz 01 motorları "çevrimdışı · doğrulanmamış hesap" rozetiyle çalışmaya devam eder.
  - `ImpactStage` artık Faz 04 adaylarını kullanır (U2). `DEMO_DEMANDS` yalnızca çevrimdışı yedekte kalır.
  - `PATTERN_META` etiketleri backend sınıflarına eşlenir (U3).
- **Testler:**
  - adaptör,
  - çevrimdışı rozeti,
  - harita geometrisi yalnızca API çıktısından,
  - uçtan uca tarayıcı akışı (Faz 04'teki puppeteer betiği deseni).
- **Bağımlılık:** P1 (keşif ekranı ve sahne), P4–P5 (etki ve alternatifler).
- **Tamamlanma kriterleri:**
  - Uygunluk ekranı, eşleştirme ekranı ve 3D sahne aynı pasaport için aynı durumları gösteriyor,
  - alternatifler arasında geçişte sahne ve harita güncelleniyor,
  - build ve tüm testler geçiyor,
  - mevcut görsel tasarım değişmedi.

**Önerilen sıra:** P1 ∥ P2 → P3 → P4 → P5 → P6. P6'nın döngü listesi ve sahne kısmı, P1 tamamlanınca başlayabilir.

---

## 12. Teknik riskler ve çözüm önerileri

| Risk | Etki | Çözüm |
|---|---|---|
| Gerçek veride nicel değer yok (kapasite, miktar, fiyat, EF hepsi `null`) | Optimizasyon gerçek veriyle çoğunlukla `undetermined` döner; demo etkisi zayıf görünebilir | `undetermined` birinci sınıf bir sonuç olarak ele alınır ("şu veriler gelirse…"). Etiketli `demo-v1` senaryosu ve kullanıcı girdisi ile hesap yapılır. Katsayı kaydı kaynaklı değerlerle aşamalı doldurulur (K3). |
| Çok şirketli kapalı döngü yok | Brief'in ana anlatısı ("birden fazla işletme arasında döngü") gerçek veriyle karşılanamaz | Açık zincirler ve `completionHints` gösterilir. Yeni malzeme kenarları (inşaat atığı vb.) ancak kapsam kararıyla eklenir (K2). Asla uydurulmaz. |
| Paket boyutu (Vercel 250 MB hedefi) | SciPy veya OR-Tools ile hedef aşılır | `highspy` (~61 MB, ölçüldü). CI'da boyut ölçüm adımı. Gerekirse optimizasyon ayrı bir fonksiyona veya servise taşınabilir (K4). |
| numpy'nin geri gelmesi | Faz 03 kararıyla çelişir (numpy bilinçli olarak çıkarılmıştı) | Yalnızca highspy bağımlılığı olarak gelir; uygulama kodu numpy kullanmaz. Toplam bütçe ölçülür. |
| Soğuk başlatma süresi | highspy + numpy import süresi ilk isteği yavaşlatabilir | Optimizasyon modülü tembel yüklenir (yalnızca `/loops/optimize` içinde import). Diğer uç noktalar etkilenmez. |
| Süreç düzeyi graf ile tesis düzeyi graf arasındaki kimlik eşlemesi | Sahne ve harita yanlış düğümü vurgulayabilir | `FacilityNode.sceneNodeId` ve `Loop.sceneFlowId` açık alanlar olur; adaptör testleri eklenir (U4). |
| Çift sayım | Etki şişer | Tek tahsis, son kullanımda ikame, artımlı pay; testlerle güvenceye alınır. |
| Ağırlıklı (dengeli) senaryonun keyfî görünmesi | Güven kaybı | Payoff normalizasyonu, "prototip varsayımı" etiketi, ε-kısıt eğrisiyle şeffaflık. |
| MILP gereksiz karmaşıklık | Süre ve bakım yükü | Varsayılan LP; MILP yalnızca sabit maliyet veya minimum lot verisi gelirse devreye girer. |
| Frontend geçişinde regresyon | Çalışan Faz 03/04 ekranlarının bozulması | Özellik bayrağı (`source`), Faz 04 snapshot testi, mevcut testlere dokunulmaması, puppeteer akış testi. |
| Kalıcı depolama yok | `optimizationId` ile sonraki çağrılarda sonuca başvurulamaz | İstemci tahsisi geri gönderir. Kalıcılık (PostgreSQL) Faz 03 notundaki gibi ayrı bir karardır. |
| Kod tabanı uyuşmazlığı (brief ↔ repo) | Rapor yanlış kod tabanına göre yazılmış olabilir | K0: doğru kod tabanı teyit edilmeli. |

---

## Uygulamaya geçmeden önce onaylanması gereken karar noktaları

| # | Karar | Önerim |
|---|---|---|
| **K0** | Faz 05 hangi kod tabanı üzerinde yapılacak? Brief'teki `0495aa0` ve dosya adları bu repoda yok; bu rapor `phase-04 @ 4667e57` üzerine yazıldı. Bu commit henüz GitHub'a gönderilemedi (yazma yetkisi yok). | Bu repo + Faz 04 commit'i. Push için önce repo erişimi çözülmeli. |
| **K1** | Döngü keşfi: açık zincirler de sonuçlara dahil edilsin mi, yalnızca kapalı döngüler mi? | Dahil edilsin: bugünkü gerçek verinin çoğu açık zincir. |
| **K2** | Kapsam: çok şirketli döngüler için üç malzeme dışında yeni malzeme durumları eklensin mi (inşaat-yıkıntı atığı, çimento fırın tozu, ikincil agrega)? | Hayır; önce üç malzemeyle tamamlanmalı. Eklenecekse yalnızca kaynaklı kenarlarla. |
| **K3** | Emisyon katsayısı, ikame oranı ve fiyat kayıtlarını kaynaklı değerlerle doldurmak için bir araştırma görevi açılsın mı? Yoksa yalnızca kullanıcı ve senaryo değerleriyle mi çalışılsın? | Ayrı bir araştırma parçası açılsın (P2 ile paralel); o zamana kadar sonuçlar "tahmini". |
| **K4** | Çözücü: `highspy` (önerilen, ~61 MB) mi, SciPy mi (~165 MB, hedefi aşar), OR-Tools mu (~181 MB)? Ya da optimizasyon ayrı bir servise mi taşınsın (brief'te geçen Render)? | `highspy`, aynı Vercel fonksiyonunda. |
| **K5** | Kuş uçuşu mesafe, kaynaklı bir sapma katsayısı (`detourFactor`) ile maliyete girebilsin mi; yoksa yalnızca OSRM veya kullanıcının girdiği mesafe mi kullanılsın? | Yalnızca kaynaklı katsayı ile ve ASSUMED etiketiyle; katsayı yoksa kullanılmasın. |
| **K6** | Varsayılan geri kazanım hedefi ρ (bertaraf maliyeti bilinmezken minimum maliyet senaryosu için zorunlu): kullanıcı mı girer, senaryo varsayılanı mı olur? | Kullanıcı girer; senaryo varsayılanı yalnızca etiketli demo setinde. |
| **K7** | Dengeli senaryo yöntemi: payoff normalizasyonlu ağırlıklı toplam (önerilen), lexicographic veya yalnızca Pareto eğrisi? | Payoff normalizasyonu + isteğe bağlı ε-kısıt eğrisi. |
| **K8** | İşletme bazında ekonomik dağılım için transfer fiyatı ve "maliyeti kim öder" girdileri arayüzde istensin mi? | Evet, isteğe bağlı; yoksa yalnızca sistem toplamı gösterilir. |
| **K9** | Frontend: 4. ve 5. aşamalar ayrı mı kalsın (Kaynak Akışı / Optimizasyon ve Etki), yoksa tek bir "Döngü ve Etki" aşamasında mı birleşsin? Brief mevcut tasarımın değiştirilmemesini istiyor. | Ayrı kalsın; yalnızca veri kaynağı değişsin. |
| **K10** | Çevrimdışı yedek: Faz 01 tarayıcı motorları (açgözlü tahsis, yerel graf) etiketli yedek olarak korunsun mu, kaldırılsın mı? | Korunsun; "çevrimdışı · doğrulanmamış" rozetiyle. |
