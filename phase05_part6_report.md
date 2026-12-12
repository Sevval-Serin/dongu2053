# Faz 05 / Parça 6 — Ön Yüz ve Dijital İkiz Entegrasyonu · Teslim Raporu

Bu rapor, Faz 05 ilk teslim commit'inin (`aec2ace`, ayrıntılar [`phase05_final_report.md`](phase05_final_report.md)) üzerine yapılan Parça 6 çalışmasını anlatır.

> **Görev metnindeki adlar ile depodaki gerçek yapı.** Brifte geçen dosya ve alan adlarının bir kısmı bu depoda yoktur. Eşleşmeler aşağıdadır.
>
> **Dosya ve modüller**
>
> | Brifte | Depoda |
> |---|---|
> | `Stage1Passport.tsx` | `src/features/journey/PassportStage.tsx` |
> | `Stage2SmartMatch.tsx` | `src/features/match/MatchStage.tsx` |
> | `Stage3LoopDiscovery.tsx` | `src/features/circular/LoopStage.tsx` (arayüzde 4. adım "Kaynak Akışı") |
> | `Stage4Optimization.tsx` + `Stage5Impact.tsx` | `src/features/circular/OptimizationStage.tsx` (5. adım "Optimizasyon ve Etki": Tahsis / Lojistik / Etki sekmeleri) |
> | `KarabukScene3D.tsx` | `src/features/karabuk/Scene3D.tsx` (+ `Scheme2D.tsx`, `flowPlan.ts`, `KarabukView.tsx`) |
> | `useAppStore.ts` | `src/state/store.ts` (Faz 01–03) · `src/state/match.ts` (Faz 04) · `src/state/circular.ts` (Faz 05) |
> | `apiClient.ts` | `src/services/api.ts` · `match.ts` · `circular.ts` |
> | `graphEngine.ts` | `src/engine/graph.ts` (yalnızca etiketli çevrimdışı yedek) |
> | `optimizationEngine.ts`, `impactEngine.ts` | Tarayıcıda karşılığı yok. Hesaplar arka uçta yapılır; Faz 01'in açgözlü tahsis demosu yalnızca çevrimdışı yedektir |
> | `main.py` | `backend/dongu_api/app.py` |
>
> **Uç noktalar**
>
> - `POST /api/v1/buyers/discover` yoktur. Alıcı keşfinin gerçek uç noktası Faz 04'ün `POST /matches/discover` noktasıdır. Bu uç nokta zaten bağlıdır (`src/services/match.ts`), bu yüzden aynı işi yapan ikinci bir uç nokta eklenmedi.
> - `POST /matches/explain` Faz 04'ten beri bağlıdır.
>
> **Alanlar ve sınıflar**
>
> | Brifte | Gerçek API'de |
> |---|---|
> | `scene_node_id` | `sceneNodeId` (camelCase) |
> | `scene_from_node_id`, `scene_to_node_id`, `flow_status` | `sceneFromNodeId`, `sceneToNodeId`, `flowStatus`: bu çalışmada eklendi (bkz. 2) |
> | `verified_physical_closed_loop` | `verified_production_loop` |
> | `mathematical_or_unverified_cycle` | `candidate_loop` ve `graph_cycle_unverified` |
> | `multi_step_open_symbiosis` | `open_chain` |
>
> Çalışan API sözleşmesi değiştirilmedi; sınıflar arayüzde arka uçtan geldiği gibi gösterilir.

---

## 1. Değişen dosyalar

**Arka uç (yalnızca eklemeler, mevcut alanlar değişmedi)**

| Dosya | Değişiklik |
|---|---|
| `backend/dongu_api/circular/loop_discovery.py` | `LoopStep` modeline `sceneFromNodeId`, `sceneToNodeId`, `flowStatus` alanları eklendi |
| `backend/dongu_api/circular/schemas.py` | İsteğe bağlı `candidateIds` alanı: tahsisi seçilen döngünün adaylarıyla sınırlar |
| `backend/dongu_api/circular/optimizer.py` | `candidateIds` doğrulaması (bilinmeyen aday → 400) ve filtre |
| `backend/dongu_api/circular/service.py` | **Hata düzeltmesi.** `/logistics/optimize` önceden hiç sevkiyat hesaplanamayınca (ör. arz bilinmiyorken) toplamları `0` döndürüyordu. Şimdi `null` / `UNKNOWN` döndürüyor |
| `backend/tests/test_circular.py` | 3 yeni test |

**Ön yüz**

| Dosya | Değişiklik |
|---|---|
| `src/services/circular.ts` | Lojistik, etki ve ekonomi istek/yanıt tipleri ve istemci metotları; `FlowStatus`; `toAllocationIn()` |
| `src/state/circular.ts` | Yeniden yazıldı (bkz. 3) |
| `src/features/circular/LoopStage.tsx` | Adım akış durumu, "Optimizasyona aktar" düğmesi, sahne uyarısı, kaynak bağlantıları |
| `src/features/circular/OptimizationStage.tsx` | Seçilen döngü bandı, kapasite uyarısı, Lojistik sekmesi, Part 5 uç noktalarına bağlı Etki sekmesi |
| `src/features/circular/circular.css` | Yeni görünümlerin stilleri |
| `src/features/karabuk/flowPlan.ts` | `sceneStatus()`, `edgeStatus`, `sceneMismatch` |
| `src/features/karabuk/Scene3D.tsx`, `Scheme2D.tsx`, `KarabukView.tsx` | Bloklu ve simüle bağlantıların ayrı çizimi, sahne uyarısı, gösterim anahtarı |
| `src/features/circular/circular.ui.test.tsx` | 19 yeni test |
| `src/features/circular/__fixtures__/*.json` | 10 dosya. Arka ucun gerçek yanıtlarıdır; FastAPI TestClient ile üretildi, elle yazılmadı |

---

## 2. API entegrasyonları

Her çağrı `src/services/circular.ts` içindeki ortak `post()` fonksiyonundan geçer.

**Ortak davranış**

| Durum | Davranış |
|---|---|
| Zaman aşımı | Uç noktaya göre 25–45 sn, `AbortController` ile |
| JSON olmayan yanıt | "motoruna ulaşılamadı" |
| Ağ hatası | "erişilemedi" |
| Sunucu hatası | `error.message` olduğu gibi kullanıcıya gösterilir |
| Yükleniyor | Her istek store'da kendi `*Status` alanıyla (`idle` / `loading` / `done` / `error`) izlenir |

**Uç noktalar**

| Uç nokta | İstemci | İstek tipi | Yanıt tipi |
|---|---|---|---|
| `POST /loops/discover` | `circularApi.discoverLoops` | pasaport + seçenekler | `LoopDiscoverResponse` |
| `POST /loops/optimize` | `circularApi.optimize` | `circularBody` + `objective` (+ `candidateIds`) | `OptimizationResult` |
| `POST /loops/compare` | `circularApi.compare` | `circularBody` (+ `candidateIds`) | `CompareResponse` |
| `POST /logistics/optimize` | `circularApi.logistics` | + `criterion`, `allocations?` | `LogisticsResponse` |
| `POST /impact/calculate` | `circularApi.impact` | + `allocations` | `ImpactResponse` |
| `POST /economics/calculate` | `circularApi.economics` | + `allocations` | `EconomicsResponse` |
| `POST /matches/discover`, `/matches/explain` | `src/services/match.ts` (Faz 04) | değişmedi | değişmedi |

**Tiplerin doğrulanması**

- Tipler Pydantic modellerinden yazıldı.
- Test fikstürleri arka ucun gerçek yanıtlarıdır; testler bu yanıtları tiplere atayıp bileşenlerde işliyor.

---

## 3. Durum yönetimi (`src/state/circular.ts`)

Brifteki alanların gerçek karşılıkları:

| Brifte | Gerçek alan |
|---|---|
| `loopDiscoveryResult` | `loops` |
| `selectedLoopId` | `selectedLoopId` (optimizasyona aktarılan döngü) ve `sceneLoopId` (sahnede gösterilen döngü) |
| `optimizationResult`, `comparisonResult` | `comparison`, `selectedAlt` (her alternatif kendi `OptimizationResult` nesnesini taşır) |
| `logisticsResult` | `logistics` |
| `environmentalImpactResult`, `economicImpactResult` | `impact`, `economics` |
| `selectedOptimizationObjective` | `objective` |
| `selectedCapacityMode` | `capacityMode` |
| `selectedTransportMode` | `transportCriterion` (`cost` / `co2`) |
| `isOptimizing`, `isCalculatingImpact` | `compareStatus === 'loading'`, `impactStatus === 'loading'` (ayrıca `loopsStatus`, `logisticsStatus`) |
| `apiError` | Her istek için ayrı: `loopsError`, `compareError`, `logisticsError`, `impactError` |

**Taşıma modu.** Kullanıcı modu doğrudan seçmez. Uç nokta her bağlantı için **bütün** modları karşılaştırır; seçilen ölçüt yalnızca "önerilen" modu belirler. Bir mod elle zorlanamaz, çünkü uygulanamayan bir mod uydurma sonuç üretirdi.

**Gereksiz API çağrılarının önlenmesi**

- Her istek, girdilerinden üretilen bir anahtarla saklanır.
- Aşamalar arasında gidip gelmek isteği tekrarlamaz (test 18).
- Lojistik ve etki yalnızca ilgili sekme açıkken istenir.

**Eski yanıtlar.** Her isteğin bir sıra numarası vardır; geç gelen eski yanıt atılır.

**Pasaport değişimi**

- `useApp.setPassport` veya yeni bir pasaportla yapılan istek, döngü, seçim, karşılaştırma, lojistik ve etki sonuçlarını ve sahne vurgusunu temizler (test 19).
- Faz 03 store'u ve Faz 04 store'u değişmedi.

---

## 4. Aşama 3–5 entegrasyonu

**Döngü keşfi** (arayüzde 4. adım)

- Liste yalnızca `/loops/discover` sonucundan gelir.
- Yerel graf motoru yalnızca API'ye ulaşılamazsa, "Çevrimdışı · yerel graf · doğrulanmamış" etiketiyle yedek olarak gösterilir.
- Döngü kartında:
  - sınıf damgası (arka uçtan geldiği gibi, `data-class`),
  - adım zinciri (tesis ve malzeme durumu),
  - adım başına akış durumu: aktif, aday, bloklu veya simülasyon,
  - teknik durum,
  - kaynaklar (URL veya DOI varsa açılabilir bağlantı),
  - simüle alıcı etiketi.
- "Optimizasyona aktar" düğmesi döngüyü seçer ve 5. adıma geçer. Tahsis o yolun adaylarıyla sınırlanır.
- Tahsis edilebilir aday yoksa bu açıkça yazılır.
- Adımlar sahnede temsil edilmiyorsa sahne uyarısı gösterilir.

**Optimizasyon ve lojistik** (5. adım)

- Dört hedef ve üç kapasite politikası seçilebilir.
- Arz miktarı girilebilir.
- Aday başına kapasite girilebilir:
  - `user_override` modunda kapasitesi girilmemiş adaylar için "Kapasite bilinmiyor" uyarısı çıkar,
  - kullanıcı ve simülasyon değerleri veri sınıfı etiketleriyle ayrılır.
- A–D alternatif kartları ve karşılaştırma tablosu: aynı varsayımlar kullanılır, tek bir kazanan dayatılmaz.
- Tahsis tablosu.
- Lojistik sekmesi (`/logistics/optimize`):
  - her bağlantı için mod tablosu: mesafe ve veri sınıfı, sefer, maliyet, CO₂e, önerilen mod, uygulanamama gerekçesi,
  - toplamlar ve yöntem.
- Mesafesi bilinmeyen değerler "Bilinmiyor" olarak gösterilir; sıfır gösterilmez (test 11).
- MILP sürerken durum mesajı gösterilir; yeniden çözümde de durum gösterilir.

**Etki** (5. adım, Etki sekmesi)

- Seçilen alternatifin tahsisi ve optimizasyonun seçtiği taşıma modları, `/impact/calculate` ve `/economics/calculate` uç noktalarına gönderilir.
- Gösterilen 13 gösterge:
  - Çevresel (7): geri kazanılan atık, birincil hammadde tasarrufu, brüt CO₂e, işleme emisyonu, taşıma emisyonu, net CO₂e, su.
  - Ekonomik (6): kaçınılan hammadde alımı, kaçınılan bertaraf, işleme maliyeti, taşıma maliyeti, kurulum maliyeti, net potansiyel fayda.
- Her göstergede birim ve veri sınıfı etiketi bulunur. Hesaplama notu göstergenin üzerine gelindiğinde görünür.
- Katsayı kaynağı satırı: demo-v1 senaryosu (SİMÜLASYON) ya da doğrulanmış katalog.
- Ayrıca gösterilenler:
  - "Tahmini değerler … kesin kazanç değildir" bandı,
  - işletme bazında fayda ve çift sayım kontrolü,
  - bilinmeyen değerler,
  - yöntem.
- Bilinmeyen değer "Bilinmiyor" olarak gösterilir (test 15).

---

## 5. 3B dijital ikiz bağlantısı

**Arka uç alanları**

- `sceneFromNodeId` ve `sceneToNodeId` yalnızca adımın gerçekten eşlendiği sahne kenarından okunur; tahmin edilmez.
- `flowStatus` şu kurala göre belirlenir:

  | Durum | Koşul |
  |---|---|
  | `simulated` | Simüle alıcı veya simüle bağlantı |
  | `blocked` | Faz 04 kararı `insufficient_data` |
  | `active` | Tesiste doğrulanmış ilişki |
  | `candidate` | Diğer durumlar |

**Sahne**

- `flowPlan.sceneStatus()` her sahne kenarı için arka uç durumunu çıkarır. Bir kenar birden fazla yolda geçiyorsa en kullanılabilir durum seçilir.
- Çizim:

  | Durum | 3B | 2B |
  |---|---|---|
  | Bloklu | Kırmızı, ince tüp; parçacık yok | Kırmızı çizgi |
  | Simülasyon | Tel kafes tüp (maketin "gerçek değil" dili) | Kesikli çizgi |

- Tahsis modunda hat kalınlığı tonajla orantılıdır; alıcı düğümünde "t/ay" rozeti görünür.
- Sahne bandındaki A–D seçici sahneyi anında günceller.

**Eşleşme denetimi**

- Arka uç adımı sahnede yoksa (maket dışında ya da sahne grafında bulunmuyorsa) bağlantı **çizilmez**.
- Bunun yerine sahne bandında ve döngü kartında "Sahne uyarısı" gösterilir.
- Ön yüzde yeni tesis veya bağlantı üretilmez (test 5 ve 6).

---

## 6. Test sonuçları

| Paket | Sonuç |
|---|---|
| Arka uç `pytest backend/tests` | **120 geçti** (önceki 117 + 3 yeni) |
| Ön yüz `vitest run` | **88 geçti**, 6 dosya (önceki 69 + 19 yeni) |

**Yeni arka uç testleri**

- Sahne uçları ve akış durumu kuralları.
- Seçilen döngüye sınırlı optimizasyon (optimize ve compare; bilinmeyen aday → hata).
- Arz bilinmiyorken lojistik toplamlarının `null` / `UNKNOWN` dönmesi.

**Yeni ön yüz testleri** (`circular.ui.test.tsx`; bileşenler `react-dom/server` ile çizilir, yeni bağımlılık eklenmedi)

| No | Konu |
|---|---|
| 1 | Döngü listesi |
| 2 | Sınıflandırma arka uçtan geldiği gibi |
| 3 | Simülasyon ve doğrulanmış ayrımı |
| 4 | Döngü seçimi → `candidateIds` |
| 5 | Sahne uyarısı |
| 6 | Bloklu ve simüle kenar eşlemesi |
| 7 | Hedef seçimi |
| 8 | Kapasite politikası |
| 9 | User override |
| 10 | Lojistik ölçütü ve mod karşılaştırması |
| 11 | Bilinmeyen mesafe |
| 12 | Dört senaryo |
| 13 | Çevresel etki |
| 14 | Ekonomik etki |
| 15 | Null ≠ 0 |
| 16 | Etki isteği seçilen tahsisle |
| 17 | API hatası ve bağlantı kesintisi |
| 18 | Tekrarlanan istek önleme |
| 19 | Pasaport değişiminde temizlik |

**Yerel uçtan uca doğrulama** (uvicorn + Vite + headless Chrome)

Doğrulanan akış: yüksek fırın cürufu → OYAK zinciri "Optimizasyona aktar" → 1000 t/ay → tahsis yalnızca OYAK'a (500 t/ay) → lojistik → etki → tüm adaylar → 3B sahne → pasaport değişimi.

- Konsol hatası yok.
- Oturumdaki API çağrıları:

  | Uç nokta | Çağrı |
  |---|---|
  | `discover` | 2 |
  | `compare` | 4 |
  | `logistics` | 2 |
  | `impact` | 2 |
  | `economics` | 2 |

**Not:** Yerel makinede vitest birkaç kez, kod değişmeden, test çalışmadan önce `Cannot read properties of undefined (reading 'config')` hatasıyla durdu. Bu, tek satırlık deneme testinde de oldu. Kök nedeni bulunamadı. Aynı komut yeniden çalıştırıldığında bütün testler geçti; yukarıdaki sonuçlar bu başarılı çalıştırmalardandır.

---

## 7. Derleme

| Adım | Sonuç |
|---|---|
| `npx tsc --noEmit -p tsconfig.json` | Hata yok |
| `npm run build` | Başarılı |

---

## 8. Git commit bilgisi

**Commit**

- Ayrı bir commit yapıldı, dal `phase-04`, mesajı "Phase 05 part 6: frontend and digital twin integration". Önceki Faz 05 commit'i `aec2ace`'in üzerindedir.
- Bu rapor aynı commit'in içinde yer alıyor.
- `.env` dosyaları ve gizli anahtarlar commit'te yok. Anahtar taraması yapıldı.
- `package-lock.json` dosyasındaki tek satırlık `npm install` değişikliği bu işle ilgili olmadığı için commit'e alınmadı.

**`origin/main` push: ilk denemede başarısız (sonradan çözüldü, aşağıya bakın)**

```
$ git push origin HEAD:main
remote: Permission to Sevval-Serin/dongu2053.git denied to kocatekinahsen-dot.
fatal: unable to access 'https://github.com/Sevval-Serin/dongu2053.git/': The requested URL returned error: 403
```

- `kocatekinahsen-dot` hesabının bu depoya yazma yetkisi yok.
- Faz 04 (`4667e57`), Faz 05 (`aec2ace`) ve bu commit yalnızca yereldedir.
- Push yapılamadığı için Vercel'de otomatik dağıtım tetiklenmedi.

**Güncelleme (13.12.2026):** `kocatekinahsen-dot` hesabı daha sonra depoya katkıcı (collaborator) olarak eklendi. Sonrasında:

- `phase-04` dalı force kullanılmadan `origin/phase-04` dalına push'landı.
- Ardından `main` dalına fast-forward olarak aktarıldı.

Yukarıdaki 403 kaydı ilk denemelere aittir.

---

## 9. Vercel ve Render canlı doğrulaması

Yalnızca okuma amaçlı istekler yapıldı (13.12.2026):

| İstek | Sonuç |
|---|---|
| `GET https://dongu2053.vercel.app/` | 200; ön yüz yayında |
| `GET https://dongu2053.vercel.app/api/v1/health` | 200, ama yanıt **SPA'nın HTML sayfası**; API JSON'u değil |
| `POST https://dongu2053.vercel.app/api/v1/loops/discover` | **405** |

**Sonuç**

- Canlı ortamda Faz 05 arka ucu, hatta bir API fonksiyonu yanıt vermiyor.
- Canlı ön yüz bu durumda etiketli çevrimdışı moda düşer.
- Bu yüzden canlı döngü keşfi, optimizasyon, lojistik, çevresel etki ve ekonomik etki **doğrulanamadı**. Canlı ortamda gerçek veri ile simülasyon ayrımı da doğrulanamadı.
- Push yapılamadığı için (bkz. 8) Vercel'de yeni bir otomatik dağıtım da tetiklenmedi.
- **Render:** depoda Render yapılandırması ve bilinen bir Render adresi yok, sağlık kontrolü yapılamadı. Arka uç bu depoda bir Vercel Python fonksiyonu (`api/index.py`) olarak tanımlı.

---

## 10. Bilinen eksikler

**Canlı dağıtım**

- Push yetkisi yok.
- Canlı ortamda API yanıt vermiyor. Vercel projesinin Python fonksiyonunu derleyip derlemediği, proje sahibinin Vercel panelinden kontrol edilmeli.
- SciPy eklenince fonksiyon paketi yerel ölçüme göre yaklaşık 262 MB oluyor; Vercel sınırı 500 MB.

**Veri**

- Gerçek tesislerin kaynaklı kapasite, fiyat ve katsayı verileri yok.
- Bu nedenle `strict_verified` modunda tahsis yapılmıyor.
- Literatür numunelerinde (tufal, çelikhane cürufu) kritik ölçümler eksik olduğu için simülasyonda bile tahsis yapılmıyor.

**Arayüz**

- Taşıma modu elle zorlanamıyor; yalnızca öneri ölçütü seçiliyor.
- Etki değerlerinin hesaplama notu yalnızca üzerine gelindiğinde görünüyor. Dokunmatik cihazlarda notlar "Hesaplama yöntemi" ve "Bilinmeyen değerler" bölümlerinden okunabilir.

**Sahne**

- Karabük maketinde temsil edilmeyen adımlar (ör. il dışındaki gerçek alıcıya giden son bağlantı) çizilmiyor, yalnızca uyarı olarak listeleniyor.

**Testler**

- Bileşen testleri statik çizim üzerinden yapılıyor. Tıklama etkileşimleri store eylemleriyle ve yerel tarayıcı oturumunda doğrulandı, ancak DOM tabanlı etkileşim testi yok.
