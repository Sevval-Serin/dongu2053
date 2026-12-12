# DÖNGÜ2053 — Faz 04: Endüstriyel Eşleştirme Zekâsı · Teslim raporu

Tarih: 12 Aralık 2026 · API sürümü 0.4.0

## 1. Eşleştirme algoritması

`backend/dongu_api/matching.py`. Pasaportun malzemesindeki her rota için, rotanın hedef sürecine sahip olan her **gerçek tesis** (`facilities.json` → `intake`) ve her **simüle alıcı** (ayrı veri seti) bir aday üretir. Aday iki aşamadan geçer:

- **Aşama A, zorunlu koşullar:** Aday bu aşamada elenir veya bir durum katmanına (uygun / koşullu / yetersiz bilgi) yerleşir.
- **Aşama B, çok kriterli skor:** Yalnızca elenmeyen adaylar skorlanır.

Sıralama önce durum katmanına, sonra skora göre yapılır. Bu yüzden yüksek skorlu ama kritik verisi eksik bir aday, teknik olarak daha tam bir adayın önüne geçemez.

Yapay zekâ durum, filtre veya skor üretmez; yalnızca açıklar (`/matches/explain`).

## 2. Teknik filtreler (Aşama A)

| Koşul | Eleyici mi | Kaynak |
|---|---|---|
| Alıcı süreci (çimento, sinter, çelikhane…) kaynakla doğrulandı | Evet | `facilities.json` → `processes[].provenance` |
| Kritik teknik ve yasal kural ihlali yok | Evet | Faz 02 kural motoru (`evaluate_route`) |
| Rota zincirinde literatürde "önerilmiyor" ilişki yok | Evet | `graph.json` |
| Tesis kapalı değil | Evet | `operatingStatus` |
| Kritik ölçümler mevcut | Hayır → **yetersiz bilgi** | Kural motoru |
| Tesisin malzemeyi kabul ettiği doğrulandı | Hayır → **koşullu** | `intake[].acceptance` |

Erişilemeyen standartların eşikleri `null` kalır. Bu kurallar karar üretmez ve teknik skora girmez; durum eksik bilgi olarak raporlanır.

## 3. Skor hesaplama (Aşama B)

| Kriter | Ağırlık | Yöntem |
|---|---|---|
| Teknik uyumluluk | 0,45 | Karar üreten kurallar içinde sağlananların oranı |
| Bilimsel kanıt | 0,20 | Graf zincirinin en zayıf kanıt düzeyi ile getirilen bağımsız kaynak sayısının ortalaması |
| Lojistik avantaj | 0,15 | 1 / (1 + d / 100 km), d = kuş uçuşu mesafe |
| Ön işlem avantajı | 0,10 | Tamamlanmış ön işlem adımlarının oranı |
| Alıcı kapasitesi | 0,10 | Kaynaklı kapasite / arz (en fazla 1) |

- Ağırlıklar `knowledge/match/config.json` dosyasında ve istekte (`options.weights`) ayarlanabilir; toplamları 1'e normalize edilir.
- Ağırlıklar prototip varsayımıdır, kalibre edilmemiştir.
- Skor, bilimsel uygunluk olasılığı değildir.

## 4. Eksik veri yönetimi

- Verisi olmayan bir kriter sıfır, ortalama veya uydurma bir değer almaz: `assessed: false`, `points: null`.
- `score`, yalnızca verisi olan kriterlerden kazanılan puandır. Ayrıca şu alanlar verilir:
  - `coverage`: değerlendirilebilen kriterlerin ağırlık payı,
  - `upperBound`: eksik kriterler en iyi değeri alsaydı ulaşılabilecek skor.
- Arayüzde dolu çubuk kazanılan skoru, taralı kısım belirsizliği gösterir.
- Ardışık iki adayda öndekinin skoru arkadakinin üst sınırından düşükse veya veri kapsamları farklıysa, sıralamanın kesin olmadığı `rankingNotes` içinde açıklanır.
- Durumu belirtilmeyen ön işlem "gerekli" sayılır (muhafazakâr yaklaşım).
- Yapay zekâ pasaportlarında yalnızca kaynakta doğrulanan veya kullanıcının onayladığı değerler kullanılır; bekleyen değerler listelenir.

## 5. Tesis veri seti

`knowledge/facilities.json` (veri tarihi 2026-12-12):

| Tesis | İl | Konum | Rota / kabul durumu |
|---|---|---|---|
| KARDEMİR | Karabük | OSM saha poligonu | Kaynak tesis; sinter ve çelikhane: doğrulanmadı |
| KARÇİMSA | Karabük | **null** (koordinat doğrulanamadı) | YFC → çimento: şirket beyanı / planlanan yatırım |
| ÇİMKO Bartın | Bartın | OSM | YFC → çimento: doğrulanmadı |
| OYAK Bolu | Bolu | KAP adresi + OSM | YFC → çimento: doğrulanmadı |
| Erdemir | Zonguldak | OSM | Çelikhane (metal geri kazanım): doğrulanmadı |
| İsdemir | Hatay | OSM | Sinter ve çelikhane: doğrulanmadı |

Hiçbir gerçek tesise kapasite, mevcut talep, girdi şartnamesi veya ticari teklif atanmadı; bu alanların hepsi `null`. KARÇİMSA haberindeki "1 milyon ton" bilgisi planlanan yatırıma ait olduğu için kapasite olarak kullanılmadı.

## 6. Gerçek ve simülasyon verilerinin ayrımı

- **Simüle alıcılar:** `knowledge/match/simulated-buyers.json`. Bunlar:
  - yanıtta ayrı listede (`simulated`) döner,
  - `category: SIMULATED` etiketini taşır,
  - haritada gösterilmez,
  - gerçek aday sıralamasına girmez.
- **Test tesisleri:** `backend/tests/fixtures/match-synthetic.json` dosyasındadır ve yalnızca testlerde motora enjekte edilir.

## 7. Örnek sonuçlar (literatür numuneleri, KARDEMİR kaynak)

| Malzeme | Aday | Durum | Skor / kapsam | Kuş uçuşu |
|---|---|---|---|---|
| YFC (Chen 2026 S1) | ÇİMKO Bartın | Koşullu | 70,5 / %90 | 57,9 km |
| | OYAK Bolu | Koşullu | 69,1 / %90 | 85,7 km |
| | KARÇİMSA | Koşullu | 61,0 / %75 | konum yok |
| Çelikhane cürufu (Díaz-Piloneta 0–20) | KARDEMİR (aynı saha) | Yetersiz bilgi (metalik Fe yok) | 41,0 / %45 | 0 |
| | Erdemir | Yetersiz bilgi | 33,4 / %45 | 102,1 km |
| | İsdemir | Yetersiz bilgi | 28,2 / %45 | 582,6 km |
| | Yol agregası (simüle) | Yetersiz bilgi (hacim genleşmesi ve sızma testi yok) | n/a | n/a |
| Tufal (Ovčačíková 2020) | KARDEMİR sinter | Yetersiz bilgi (yağ oranı yok) | 27,7 / %45 | 0 |
| | İsdemir sinter | Yetersiz bilgi | 14,9 / %45 | 582,6 km |

Granüle olmayan bir YFC girildiğinde üç çimento adayının üçü de elenir ve haritadaki bağlantılar kaybolur.

## 8. Bilimsel kaynaklar

- **Sıralamada:** Deterministik BM25 araması kullanılır (`route_evidence`, sağlayıcı çağrısı yok). Kaynak, açık erişimli Faz 03 bilgi tabanıdır (17 belge, 430 parça).
- **Açıklamada:** Hibrit arama kullanılır (gömme indeksi ve anahtar varsa BM25 + gömme). Yapay zekânın her iddiası iki denetimden geçmelidir:
  1. Yalnızca o istekte getirilen parçalara atıf yapabilir.
  2. Parçadan **birebir alıntı** vermelidir.

  Alıntı parçada bulunmazsa veya iddiadaki sayı kaynakta yoksa iddia gösterilmez ve nedeniyle birlikte `droppedClaims` altında raporlanır. Özet metin motorun üretmediği bir sayı içerirse özet de gizlenir.

## 9. Harita entegrasyonu

Pasaport analizinden sonra "Türkiye haritasında göster" seçildiğinde:
- Harita, kaynak ve adayları kapsayacak şekilde yakınlaşır.
- Kaynak tesis nabız efektiyle vurgulanır.
- Aday illerin sınırı çizilir.
- Doğrulanmış saha koordinatları ◇, yalnızca il düzeyindeki konumlar ○ ile işaretlenir.
- Bağlantılar animasyonlu kesikli yaylar olarak çizilir ve her birinde "şematik, gerçekleşmiş transfer değil" etiketi bulunur.

İşaretçiye tıklandığında sağ panelde gerekçe, skor, mesafe ve ön işlem bilgisi açılır. Haritadaki her öğe motorun `mapLinks` çıktısından üretilir (`matchGeometry.ts`, testli).

## 10. Karabük 3D entegrasyonu

Bir adayın dönüşüm yolundan "Karabük 3B sahnesinde göster" seçildiğinde:
- Bilgi grafındaki ilgili akış etkinleşir; diğer süreçler soluklaşır, kamera akışa odaklanır.
- Malzeme kaynaktan hedefe animasyonla akar.
- Bir bant zinciri ve gerçek aday tesisi gösterir.
- Akış "açık zincir" veya "grafta üretime dönüş" olarak etiketlenir. İkincisi için fiziksel olarak doğrulanmış bir döngü olmadığı açıkça yazılır.

## 11. API

| Uç nokta | Açıklama |
|---|---|
| `POST /api/v1/matches/discover` | Aday tesisleri bulur |
| `POST /api/v1/matches/compare` | 2–4 adayı karşılaştırır |
| `POST /api/v1/matches/explain` | Açıklama üretir |
| `GET /api/v1/matches/config` | Ağırlıklar ve kriter yöntemleri |
| `GET /api/v1/matches/simulated-buyers` | Simülasyon alıcı veri seti |
| `GET /api/v1/facilities/{id}` | Tesis profili |
| `GET /api/v1/facilities/{id}/requirements` | Girdi gereksinimleri |
| `GET /api/v1/logistics/distance` | Kuş uçuşu mesafe |

OpenAPI: `/api/v1/openapi.json`.

## 12. Testler

- **Backend:** `pytest` ile 75 test geçti. Faz 04 için 20 test yazıldı (`test_matching.py`); brief'teki 12 senaryonun tamamı ve API sözleşmesi kapsandı.
- **Frontend:** `vitest` ile 57 test geçti (`match.test.ts`: pasaport dönüşümü, motor çıktısından harita geometrisi).
- **Production build:** `npm run build` başarılı.
- **Uçtan uca tarayıcı denetimi:** Üç malzeme için çalıştırıldı (pasaport → eşleştirme → ayrıntılar → karşılaştırma → 3D → harita); konsol hatası yok.

## 13. Bilinen eksikler

- **AI anahtarı:** Gerçek yapay zekâ anahtarı yapılandırılmadıysa `/matches/explain` yalnızca deterministik açıklama döner (`ai.status = not_configured`). Bu durum arayüzde açıkça belirtilir.
- **Eşik kararları:** Standart eşiklerine erişilemediği için birçok kural karar üretmiyor. Bu yüzden gerçek verilerde "uygun" (eligible) durumu henüz oluşmuyor.
- **Mesafe:** Karayolu mesafesi için OSRM servisi (`ROUTING_OSRM_URL`) yapılandırılmadı; yalnızca kuş uçuşu mesafe var.
- **Tesis araştırması:** KARÇİMSA'nın koordinatı doğrulanamadı. Agrega/yol ve metal geri kazanım rotaları için gerçek tesis bulunamadı.
- **Çevrimdışı mod:** API'ye erişilemezse eşleştirme yapılmaz; yalnızca etiketli Faz 01 simülasyon tablosu gösterilir.

## 14. Faz 05 entegrasyon noktaları

`DiscoverResponse.optimizationLinks` her aday bağlantı için şu alanları içerir:
- `sourceId`, `targetId`, `materialId`, `routeId`
- `technicalStatus`, `candidateStatus`
- `maxSupply`, `maxDemand` (bilinmiyorsa `null`)
- `distanceKm`, `distanceBasis`
- `pretreatment`
- `conversionYield`
- `cost` ve `emissions` (`logistics.CostParameters` / `EmissionParameters`; doğrulanmadıkça `null`)
- `dataReliability`

LP/MILP aşaması bu kayıtları doğrudan tüketebilir. `null` alanlar varsayılan değerle doldurulmamalıdır.
