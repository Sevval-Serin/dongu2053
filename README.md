# DÖNGÜ2053 — Türkiye'nin Endüstriyel Kaynak Zekâsı

> Sanayinin atığı, geleceğin ham maddesi.

DÖNGÜ2053 bir karar destek sistemidir. Demir-çelik yan ürünlerinin (yüksek fırın cürufu, çelikhane cürufu, tufal) başka üretim süreçlerinde ikincil ham madde olarak kullanılmasını analiz eder, eşleştirir ve optimize eder.

- **Faz 01:** Endüstriyel zekâ temeli.
- **Faz 02:** Bilimsel veri temeli ve endüstriyel dijital ikiz.
- **Faz 03:** Endüstriyel Malzeme Pasaportu AI ve bilimsel RAG.
- **Faz 04:** Endüstriyel eşleştirme zekâsı.
- **Faz 05:** Döngüsel kaynak optimizasyonu, lojistik, çevresel ve ekonomik etki (bu sürüm).

## Çalıştırma

```bash
npm install
npm run dev        # http://localhost:5173  (/api → 127.0.0.1:8000 vekili)
npm test           # Vitest: motor, veri bütünlüğü, ortak test vektörleri
npm run build      # tip kontrolü + production build (dist/)

# Arka uç (isteğe bağlı; çalışmıyorsa arayüz çevrimdışı demo moduna geçer)
python -m venv .venv
.venv/Scripts/pip install -r requirements-dev.txt     # Linux/macOS: .venv/bin/pip
.venv/Scripts/uvicorn dongu_api.app:app --app-dir backend --port 8000
.venv/Scripts/python -m pytest backend/tests -q
```

- **API dokümantasyonu:** `http://localhost:8000/api/v1/docs`
- **Vercel:**
  - `vercel.json`, Vite çıktısını (`dist`) ve `api/index.py` Python fonksiyonunu birlikte yayınlar.
  - `/api/v1/*` istekleri bu fonksiyona yönlenir.
  - Bilgi tabanı salt okunur JSON olarak pakete dahil edilir. SQLite veya kalıcı disk varsayılmaz.
- **Gizli anahtarlar:** Frontend'e veya depoya hiçbir gizli anahtar konmaz. `VITE_API_BASE_URL` yalnızca herkese açık API adresidir (`.env.example`).
- **Yapay zekâ:** `backend/.env` (git'e girmez) veya barındırma ortamına `GEMINI_API_KEY` eklenir. Anahtar yoksa analiz uç noktaları `503 ai_not_configured` döner ve arayüz "Yapılandırma gerekli" der; sahte sonuç üretilmez.

## Mimari

```
knowledge/              TEK DOĞRULUK KAYNAĞI: hem FastAPI hem frontend paketi bu dosyaları okur
  sources.json          kaynaklar: URL, tarih, erişim durumu, iddia → sayfa/tablo konumu
  materials.json        3 malzeme profili, alanlar (ıslak/kuru baz, toplam Fe ≠ oksitler), rotalar
  samples.json          gerçek literatür numuneleri (ölçüm başına değer, birim, yöntem, baz, konum, doğrulama)
  literature-ranges.json tipik aralıklar (kabul sınırı DEĞİL)
  requirements.json     kural seti reference-v1 + alıcı spesifikasyonu şablonları
  processes.json · facilities.json · cities.json
  graph.json            dönüşüm bilgi grafı (RAG + 3B sahne)
  demo/demo.json        simülasyon verisi ve demo eşikleri (açıkça ASSUMED/SIMULATED)
  test-vectors/         Python ve TS motorlarının birlikte geçtiği ortak test vakaları
backend/dongu_api/      FastAPI: models · kb (yükleme + bütünlük) · engine (kural motoru) · app (uç noktalar)
api/index.py            Vercel giriş noktası
src/
  knowledge/            knowledge/*.json → tipli dışa aktarımlar (çevrimdışı yedek)
  engine/               compatibility (Python motorunun ikizi) · matching · graph · optimization · impact
  services/api.ts       API istemcisi (4 sn zaman aşımı) · intelligence.ts (API varsa sunucu, yoksa tarayıcı motoru)
  state/data.ts         veri modu: live / offline; sahne grafı API'den ya da paketten
  features/karabuk/     3B dijital ikiz maketi · 2B hafif şema · malzeme paneli · ilişki ayrıntıları
```

## Bilimsel veri ilkeleri

- **Kaynak kaydı:**
  - Her ölçüm kendi kaynağına bağlıdır: yayın, tablo/sayfa, yöntem (XRF, ICP vb.) ve baz (kuru/ıslak).
  - Farklı yayınların ölçümleri tek numunede birleştirilmez.
  - Literatür ortalaması numune olarak sunulmaz.
- **KARDEMİR ayrımı:**
  - Literatür numunelerinin hepsi `isKardemir: false` etiketlidir.
  - KARDEMİR bilgisi yalnızca kaynakla doğrulanmış süreç ve tesis geneli miktarlardır (2021 Sürdürülebilirlik Raporu, sayfa numaralarıyla).
  - KARDEMİR için yan ürün bazında miktar verilmez.
- **Standartlar ve eşikler:**
  - Standartların tam metnine erişilmedi, bu nedenle standart eşikleri `null` tutulur.
  - Eşiği olmayan kural karar üretmez; sonucu "doğrulanmadı" olarak döner.
  - Tufal eşikleri, yapılandırılabilir alıcı spesifikasyonundan gelir.
- **Kural motoru:**
  - Sonuçlar: Uygun / Koşullu uygun / Uygun değil / Yetersiz bilgi.
  - Her kriter için gerekçe ve kural kaynağı verilir.
  - Teknik sertifikasyon iddiası yoktur.
- **Veri kategorileri:**
  - Kategoriler: `VERIFIED_FACILITY`, `LITERATURE_REFERENCE`, `EXPERIMENTAL_SAMPLE`, `USER_PROVIDED`, `AI_EXTRACTED`, `CALCULATED`, `SIMULATED`, `ASSUMED`, `UNKNOWN`.
  - Bir sonuç, bağımlılıklarından en zayıf olanın kategorisini alır.

## API (`/api/v1`)

| Uç nokta | Açıklama |
|---|---|
| `GET /health` | Sürüm, sayımlar, bütünlük hataları |
| `GET /materials`, `/materials/{id}` | Malzeme profilleri ve rotalar |
| `GET /samples` (`?material=`, `?format=csv`), `/samples/{id}` | Literatür numuneleri, CSV dışa aktarım |
| `GET /literature-ranges` | Tipik aralıklar |
| `GET /facilities`, `/processes`, `/cities/{code}` | Tesis, süreç ve il profilleri |
| `GET /transformations`, `/requirements` | Dönüşüm ilişkileri, kural seti ve alıcı şablonları |
| `GET /knowledge-graph` (`?format=triples`) | Dönüşüm bilgi grafı (sahne ve RAG için) |
| `GET /sources` | Kaynak kaydı |
| `POST /compatibility/check` | Kural motoru: `{materialId, routeId?, sampleId?, measurements, ruleset, buyerSpec}` |
| `GET /ai/status` | Sağlayıcı, model, bilgi tabanı sayıları, erişim yöntemi, sınırlar, gizlilik bildirimi |
| `POST /passports/extract` | PDF / fotoğraf / metin → Malzeme Pasaportu. Çok parçalı form (`file` veya `text`, `materialHint`, `consent=true`). Yanıt NDJSON: gerçek aşama olayları, sonunda `result` veya `error` |
| `POST /passports/validate` | Deterministik doğrulama (yapay zekâ yok): kullanıcı düzeltmeleri, birimler, kurallar, kritik eksikler |
| `POST /passports/explain` | Seçilen numune için RAG + kaynaklı açıklama; atıflar getirilen parçalarla denetlenir |
| `POST /knowledge/search` | Bilimsel bilgi tabanında arama (BM25; gömme indeksi varsa hibrit RRF) + bilgi grafı ilişkileri |
| `POST /matches/discover` | Faz 04 eşleştirme motoru: pasaport → aday tesisler, zorunlu koşullar, açıklanabilir skor, eksik bilgiler, lojistik, alternatif yollar, harita bağlantıları, Faz 05 bağlantı kayıtları |
| `POST /matches/compare` | 2–4 adayın kriter bazında karşılaştırması (karşılaştırılamayan kriterler ayrıca işaretlenir) |
| `POST /matches/explain` | Deterministik gerekçe + kriter katkıları; yapay zekâ yapılandırılmışsa alıntısı doğrulanan kaynaklı açıklama |
| `GET /matches/config`, `/matches/simulated-buyers` | Ağırlıklar ve kriter yöntemleri; ayrı simülasyon alıcı veri seti |
| `GET /facilities/{id}`, `/facilities/{id}/requirements` | Tesis profili; doğrulanmış girdi şartnamesi (yoksa `null`) ve genel rota kuralları |
| `GET /logistics/distance?fromId=&toId=` | Doğrulanmış koordinatlar arasında kuş uçuşu mesafe (karayolu değil) |
| `POST /loops/discover` | Faz 05: tesis düzeyinde graf; 3–6 adımlı döngüler ve açık zincirler, sınıf (doğrulanmış / aday / doğrulanmamış graf döngüsü / açık zincir), güvenilirlik, sahne kenarları |
| `POST /loops/optimize` | MILP kaynak tahsisi (SciPy `milp` / HiGHS); `objective`, `capacityMode`, `parameters`, `allowRail` |
| `POST /loops/compare` | Dört hedefi aynı arz, parametre ve bağlantı kümesiyle çözer; alternatifler A–D, ödünleşimler, tek kazanan dayatılmaz |
| `GET /loops/parameters` | Katalog (doğrulanmış katsayılar; bilinmeyenler `null`) ve senaryo listesi |
| `POST /logistics/optimize` | Bağlantı başına taşıma modları, sefer, t·km, maliyet, CO₂e |
| `POST /impact/calculate` | Verilen tahsis için brüt/net CO₂e, hammadde ve su (bilinmeyen katsayı sıfır sayılmaz) |
| `POST /economics/calculate` | Sistem net faydası ve çift sayım olmadan işletme bazında dağılım |

## Karabük dijital ikizi

- **Görsel yöntem:**
  - Prosedürel, aydınlık maket: primitifler ve örnekleme (instancing). İndirilmiş model yoktur.
  - Görsel dil: doğrulanmış KARDEMİR süreçleri boyalı ve dolu hacimlerdir. Temsili işleme adımları yarı saydam beyaz "çalışma maketi" olarak çizilir. Bölgesel potansiyel alıcılar ayrı ve kesik çizgili bir alanda yalnızca çizgi olarak görünür.
  - Yol, ray, stok sahası, konveyör ve boru köprüsü stilize çevredir. Gerçek saha planı değildir.
- **Veri bağlantısı:**
  - Düğümler, akışlar ve vurgulamalar `graph.json`'dan gelir. API varsa `/knowledge-graph`, yoksa paketlenmiş kopya kullanılır.
  - Graf dışı kenarlar (ör. çelik cürufu → beton, "önerilmiyor") sahnede çizilmez.
- **Akışlar:**
  - Kapalı döngü yalnızca malzeme kaynak sürece geri döndüğünde gösterilir.
  - Alıcıda biten yollar açık zincir olarak gösterilir.
- **Erişilebilirlik:** WebGL yoksa, düşük güçlü cihazda veya hata olursa aynı graftan çizilen 2B şema kullanılır. `prefers-reduced-motion` desteklenir.

## Faz 03 — Malzeme Pasaportu AI

- **Akış:** PDF metin katmanı ve tablolar (PyMuPDF, satır/sütun korunur) → yalnızca taranmış sayfalar görüntü olarak Gemini'ye → Gemini değerleri **belgede yazıldığı gibi**, sayfa ve birebir alıntıyla döndürür (JSON Schema) → Python: parametre eşleme, birim/baz normalizasyonu (`units.py`), alıntının sayfa metninde bulunması, aralık denetimi → kural motoru → eksik kritik alanlar → RAG ile kaynaklı açıklama.
- **Yapay zekâ ↔ deterministik ayrım:** Kararları yalnızca kural motoru verir. Kaynak metinde doğrulanmayan veya kullanıcı onaylamayan değer kurallara girmez. Eksik değerler literatürden veya tahminle doldurulmaz.
- **Bilimsel bilgi tabanı:** `knowledge/corpus/manifest.json` (17 açık erişimli belge, lisansları ile) → `scripts/build_corpus.py` → `knowledge/corpus/chunks.jsonl` (430 parça). Telifli TS EN / EN standartları indekslenmez. İsteğe bağlı gömme indeksi: `scripts/build_embeddings.py` (Gemini API ile önceden hesaplanır, `knowledge/corpus/embeddings.json` olarak saklanır; sunucu fonksiyonu numpy veya yerel model gerektirmez).
- **Atıf denetimi:** Yapay zekânın verdiği her `chunkId`, o istek için getirilen parçalarla karşılaştırılır; listede olmayanlar silinir ve sayısı raporlanır.
- **Güvenlik:** Belge içeriği güvenilmeyen veri olarak işaretlenir; talimat benzeri alıntılardan gelen değerler reddedilir (`instruction_text`). Dosyalar yalnızca bellekte işlenir, içerik günlüğe yazılmaz. IP başına saatlik sınır ve günlük bütçe (`AI_RATE_PER_HOUR`, `AI_DAILY_LIMIT`). CORS yalnızca `CORS_ORIGINS`.
- **Test belgeleri:** `backend/tests/fixtures/` — açıkça **SENTETİK** işaretli raporlar; değerler kaynağı belirtilmiş açık erişimli literatür numunelerinden (KARDEMİR değil). Beklenen değerler `expected.json`.
- **Testler:** `pytest` (sahte sağlayıcı ile deterministik boru hattı) ve `scripts/live_eval.py` (gerçek Gemini uçtan uca; anahtar gerekir). Sahte sağlayıcı testlerinin başarısı gerçek yapay zekâ başarısı değildir.
- **Kural denetimi:** `scripts/audit_rules.py` → `docs/phase-03/rule_audit.md`.

## Faz 04 — Endüstriyel Eşleştirme Zekâsı

Ayrıntılı teslim raporu: [`docs/phase-04/REPORT.md`](docs/phase-04/REPORT.md).

- **Motor:** `backend/dongu_api/matching.py` (iki aşama: zorunlu koşullar → çok kriterli sıralama), `logistics.py` (Haversine, isteğe bağlı OSRM, Faz 05 maliyet/emisyon modelleri).
- **Veri:** `knowledge/facilities.json` (gerçek, kaynaklı; kapasite/şartname bilinmiyorsa `null`), `knowledge/match/simulated-buyers.json` (ayrı simülasyon seti), `knowledge/match/config.json` (ağırlıklar).
- **Arayüz:** pasaport kartında **Uygun Tesisleri Keşfet** → `src/features/match/`; harita katmanı `src/features/atlas/MatchLayer.tsx`; Karabük sahnesinde seçilen yol (`KarabukView.tsx`).
- **Testler:** `backend/tests/test_matching.py` (12 senaryo; sentetik tesisler `backend/tests/fixtures/match-synthetic.json`), `src/services/match.test.ts`.

## Faz 05 — Döngüsel Kaynak Optimizasyonu ve Etki Zekâsı

Ayrıntılı teslim raporu: [`phase05_final_report.md`](phase05_final_report.md); mimari: [`phase05_architecture.md`](phase05_architecture.md).

- **Motor:** `backend/dongu_api/circular/` — `params.py` (veri sınıfları ve parametre çözümü: kullanıcı → doğrulanmış katalog → senaryo → bilinmiyor), `loop_discovery.py`, `optimizer.py` (MILP), `logistics.py`, `impact.py`, `economics.py`, `comparison.py`, `service.py`.
- **Veri:** `knowledge/circular/catalog.json` (doğrulanmış katsayı yoksa `null`), `knowledge/circular/scenarios/demo-v1.json` (açıkça SİMÜLASYON; gösterim amaçlı).
- **Kapasite modları:** `strict_verified` (yalnızca kaynakla doğrulanmış kapasite; gerçek tesislerde bu veri olmadığı için tahsis yapılmaz), `user_override` (kullanıcı girdisi), `scenario_simulation` (demo-v1).
- **Arayüz:** `src/features/circular/` — Aşama 4 *Kaynak Akışı* (API döngüleri; çevrimdışıyken etiketli yerel graf), Aşama 5 *Optimizasyon ve Etki*; Karabük sahnesinde döngü/tahsis vurgusu ve A–D alternatif seçici.
- **Testler:** `backend/tests/test_circular.py` (sentetik tesisler `backend/tests/fixtures/circular-synthetic.json`, elle hesaplanmış beklenen değerler), `src/services/circular.test.ts`, `src/features/circular/circular.ui.test.tsx` (arka ucun gerçek yanıtlarından üretilen fikstürlerle). Parça 6 raporu: [`phase05_part6_report.md`](phase05_part6_report.md).
- **Bağımlılık:** `scipy` (HiGHS). Vercel fonksiyon paketi bununla yerel ölçüme göre yaklaşık 260 MB'a çıkar (Vercel sınırı 500 MB); canlı dağıtımda doğrulanmadı.
