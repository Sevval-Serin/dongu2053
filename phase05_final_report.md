# Faz 05 — Döngüsel Kaynak Optimizasyonu ve Etki Zekâsı · Teslim Raporu

Dal: `phase-04` · API sürümü: `0.5.0`. Mimari gerekçe için: [`phase05_architecture.md`](phase05_architecture.md).

> **Başlangıç noktasıyla ilgili not.** Görev metni Parça 1–2'nin `d2d507c` commit'inde tamamlandığını söylüyordu. Bu commit, ilgili dosyalarla birlikte şu yerlerin hiçbirinde bulunamadı:
> - yerel depo,
> - `Sevval-Serin/dongu2053` (main, phase-02/03/04),
> - `kocatekinahsen-dot/dongu2053`.
>
> Bu nedenle Parça 1–2 (veri sınıfları, parametre kataloğu, döngü keşfi) de bu çalışmada, mevcut Faz 04 mimarisinin üzerine yeniden yazıldı.

---

## 1. Tamamlanan modüller

| Parça | Modül | Durum |
|---|---|---|
| 1 | Veri sınıfları ve parametre çözümü (`params.py`, `knowledge/circular/`) | Tamam |
| 2 | Tesis düzeyinde döngü keşfi (`loop_discovery.py`) | Tamam |
| 3 | MILP kaynak tahsisi (`optimizer.py`), 4 hedef, 3 kapasite modu | Tamam |
| 4 | Lojistik (`logistics.py`, `service.py`), MILP'ye entegre | Tamam |
| 5 | Çevresel etki (`impact.py`) ve ekonomik etki (`economics.py`) | Tamam |
| — | Senaryo karşılaştırması (`comparison.py`) | Tamam |
| 6 | Ön yüz: Aşama 4 ve Aşama 5, 3B/2B sahne bağlantısı | Tamam |

---

## 2. Değiştirilen ve eklenen dosyalar

**Yeni — arka uç**

- `backend/dongu_api/circular/`:
  - `__init__.py`
  - `params.py`
  - `schemas.py`
  - `loop_discovery.py`
  - `optimizer.py`
  - `logistics.py`
  - `impact.py`
  - `economics.py`
  - `comparison.py`
  - `service.py`
- `knowledge/circular/catalog.json`: doğrulanmış katsayı kataloğu. Kaynaklı değer olmadığı için tüm sayısal alanlar `null`.
- `knowledge/circular/scenarios/demo-v1.json`: açıkça SİMÜLASYON olarak işaretli gösterim senaryosu.
- `backend/tests/test_circular.py`: 42 test.
- `backend/tests/fixtures/circular-synthetic.json`

**Yeni — ön yüz**

- `src/services/circular.ts`
- `src/services/circular.test.ts`: 12 test.
- `src/state/circular.ts`
- `src/features/circular/`:
  - `LoopStage.tsx`
  - `OptimizationStage.tsx`
  - `DataClass.tsx`
  - `circular.css`

**Değişen dosyalar**

- `backend/dongu_api/app.py`: 7 uç nokta.
- `backend/dongu_api/__init__.py`: sürüm 0.5.0.
- `requirements.txt`: `scipy>=1.13,<2`.
- `vercel.json`: `knowledge/circular/**` eklendi.
- `src/features/journey/Journey.tsx` ve `Stages.tsx`:
  - `FlowStage` → `LocalFlowStage` (çevrimdışı yedek),
  - `ImpactStage` → `LegacyImpactStage` (çevrimdışı yedek).
- `src/features/karabuk/`:
  - `flowPlan.ts`
  - `Scene3D.tsx`
  - `Scheme2D.tsx`
  - `KarabukView.tsx`
  - `karabuk.css`
- `src/features/match/MatchStage.tsx`
- `src/state/store.ts`
- `README.md`

Commit'e alınmayanlar:

- `package-lock.json`: kullanıcı ortamındaki `npm install` kaynaklı tek satırlık değişiklik (`hasInstallScript`); bu çalışmayla ilgisi yok.
- `.venv/`, `.env*`: `.gitignore` kapsamında.

---

## 3. MILP modeli

**Çözücü ve ayarlar**

- SciPy `scipy.optimize.milp`, arka planda HiGHS.
- `mip_rel_gap = 1e-9`.
- Süre sınırı en fazla 30 sn.

**Karar değişkenleri**

| Değişken | Anlam | Aralık |
|---|---|---|
| `x_k` | Bağlantı × taşıma modu başına tonaj (t/ay) | ≥ 0 |
| `y_r` | Bağlantı başına ikili değişken: bağlantı aktif mi | {0, 1} |
| `u` | Tahsis edilmeyen miktar (stok / bertaraf) | 0 ≤ u ≤ S |

**Kısıtlar**

1. Kütle korunumu: `Σx + u = S`.
2. Kapasite: `Σ_k x_k(r) ≤ C_eff(r) · y_r`. Kapasite yalnızca seçilen kapasite moduna göre çözülmüş bir değerse kullanılır.
3. Minimum ekonomik parti: `Σ_k x_k(r) ≥ q_min · y_r`. Bu kısıt yalnızca `q_min` biliniyorsa eklenir.
4. Filo kapasitesi: `Σ x(mod) ≤ yük × azami sefer`. Yalnızca her iki değer de biliniyorsa eklenir.
5. İsteğe bağlı geri kazanım hedefi: `Σx ≥ hedef · S`.

**Hedefler**

| Hedef | Formül |
|---|---|
| `min_cost` | max B. B = (kaçınılan alım + kaçınılan bertaraf − işleme − taşıma) · x − kurulum · y |
| `max_co2_reduction` | max E. E = net CO₂e azaltımı = brüt − işleme − taşıma |
| `max_raw_material_saving` | max M. M = σ · η · x |
| `balanced` | Ödeme tablosuyla (payoff) normalize edilmiş ağırlıklı toplam |

- `balanced` için ideal değer her ölçütün kendi optimumudur. Nadir değer, ödeme tablosu sütununun ve 0'ın en küçüğüdür.
- Varsayılan ağırlıklar 1/3'tür; istekle değiştirilebilir.
- Bütün hedefler aynı değişken kümesi üzerinde, aynı kısıtlarla çözülür. Tek fark: `max_raw_material_saving` hedefi bağlantı başına tek modla çözülür (taşıma bu hedefi etkilemez).

**Kapasite modları**

| Mod | Davranış |
|---|---|
| `strict_verified` | Yalnızca `VERIFIED_FACILITY` kaynaklı kapasite kullanılır; simüle alıcılar dışlanır. Gerçek tesislerin alım kapasitesi kaynakla doğrulanmadığı için bugün sonuç `no_admissible_links` olur. Bu bir hata değil, verinin dürüst sonucudur. |
| `user_override` | Kullanıcının girdiği kapasite kullanılır (`USER_PROVIDED`). |
| `scenario_simulation` | Kullanıcı değeri, yoksa demo-v1 senaryo kapasitesi kullanılır (`SIMULATED`). |

**Uygunluk filtresi**

- Faz 04'te `excluded` olan adaylar tahsise girmez.
- `insufficient_data` olan adaylar da tahsise girmez; gerekçeleri `notAdmitted` alanında listelenir.
- Gerekli katsayılardan biri bilinmiyorsa ilgili hedef için bağlantı modele alınmaz. Bilinmeyen değer sıfır sayılmaz.

**Çözüm durumları**

- Olası durumlar: `optimal`, `no_admissible_links`, `undetermined` (ör. arz bilinmiyor), `infeasible`, `time_limit`, `solver_error`.
- `optimal` dışındaki her durumda tahsis ve etki raporlanmaz.

---

## 4. Lojistik

**Taşıma modları**

| Mod | Ne zaman | Veri sınıfı |
|---|---|---|
| Karayolu ağır vasıta (`road_hgv`) | Varsayılan | Mesafe kademesine göre |
| Tesis içi (`onsite`) | Yalnızca aynı saha | Senaryo değerleri |
| Demiryolu (`rail`) | Yalnızca `allowRail=true` ise | Bağlantı doğrulanmadığı için her zaman SİMÜLASYON |

**Mesafe kademeleri** (mesafe uydurulmaz):

1. Kullanıcı girdisi
2. OSRM karayolu (yapılandırılmışsa) → HESAPLANAN
3. Kuş uçuşu × dolanım katsayısı. Katsayı 1,3'tür (VARSAYIM) ve demo-v1 senaryosundan gelir; doğrulanmış katalogda bu değer `null`'dır. Sonuç VARSAYIM olarak etiketlenir.
4. Simüle alıcının senaryo mesafesi → SİMÜLASYON
5. Hiçbiri yoksa → Bilinmiyor

**Hesaplananlar**

- Sefer sayısı = ⌈t / yük⌉
- t·km
- Maliyet = t·km × TL/t·km
- CO₂e = t·km × kg CO₂e/t·km

**MILP ile bağlantı**

- Her (bağlantı, mod) çifti ayrı bir `x_k` değişkenidir.
- Filo kapasitesi bir kısıttır.
- Taşıma maliyeti ve emisyonu, B ve E katsayılarına girer.

**Uç nokta:** `POST /logistics/optimize`. Bağlantı başına şunları döndürür:

- mod değerlendirmeleri,
- sevkiyat planı,
- önerilen mod (maliyet veya CO₂ ölçütüne göre),
- uygulanabilirlik ve sorunlar,
- toplamlar.

---

## 5. Çevresel etki yöntemi (`impact.py`)

**Hesap zinciri**

1. İkincil ürün = x · η (geri kazanım verimi).
2. Birincil hammadde tasarrufu = x · η · σ (ikame oranı).
3. Brüt CO₂e = tasarruf × birincil üretim emisyon katsayısı.
4. İşleme emisyonu = x × kWh/t × şebeke katsayısı.
5. Taşıma emisyonu = lojistik modülünden.
6. Net CO₂e = brüt − işleme − taşıma.

**Kurallar**

- Bir katsayı bilinmiyorsa ilgili satır ve toplam "Bilinmiyor" olur. Hiçbir değer sıfırla doldurulmaz.
- Su tasarrufu katsayısı ne katalogda ne senaryoda var. Bu yüzden su her zaman "Bilinmiyor" gösterilir.
- Sonucun veri sınıfı en zayıf girdinin sınıfıdır. Tüm girdiler doğrulanmışsa sonuç HESAPLANAN olur.
- Literatür numune ölçümleri, kullanıcı numunesinin ölçümü gibi kullanılmaz. Uygunluk kararını Faz 04 verir; etki katsayıları ayrı tutulur.

---

## 6. Ekonomik yöntem (`economics.py`)

**Sistem net faydası**

> kaçınılan hammadde alımı + kaçınılan bertaraf − işleme − taşıma − kurulum

**İşletme bazında dağılım**

- Dağılım yalnızca maliyet üstlenme bilgisi (`costBearer`) ve transfer fiyatı biliniyorsa yapılır.
- Bu bilgiler yoksa durum `needs_cost_bearer` veya `needs_transfer_price` olarak döner ve yalnızca sistem toplamı gösterilir.

**Çift sayımın önlenmesi**

- Transfer bedeli üreticiye (+) ve alıcıya (−) aynı tutarla yazılır; toplamda birbirini götürür.
- Üretici ile alıcı aynı işletmeyse tek satır döner (`producer_and_buyer`).
- `doubleCountingCheck` alanı işletmelerin toplamının sistem faydasına eşit olduğunu doğrular.

**Piyasa fiyatı**

- Doğrulanmış katalogda hiçbir fiyat yok.
- Gösterilen tüm fiyatlar demo-v1 senaryosundan gelir ve SİMÜLASYON etiketlidir.

---

## 7. Uç noktalar (`/api/v1`)

| Uç nokta | İşlev |
|---|---|
| `POST /loops/discover` | Döngü ve zincir keşfi, sınıflandırma, budanan kenarlar, tamamlama ipuçları |
| `POST /loops/optimize` | Tek hedef için MILP çözümü, etki ve ekonomik sonuç |
| `POST /loops/compare` | Dört hedef, ortak bağlantı kümesi, A–D alternatifleri, karşılaştırma tablosu, ödeme tablosu. `recommendation.single` her zaman `null` |
| `POST /logistics/optimize` | Bağlantı ve mod düzeyinde lojistik |
| `POST /impact/calculate` | Verilen tahsis için çevresel etki. Kütle korunumu ve aday durumu doğrulanır |
| `POST /economics/calculate` | Verilen tahsis için ekonomik etki |
| `GET /loops/parameters` | Katalog ve senaryo listesi |

**Hata yanıtları**

| Kod | Durum |
|---|---|
| 422 | Şema hatası |
| 404 | Bilinmeyen aday, tesis veya rota |
| 400 | Kütle korunumu ihlali, dışlanmış aday vb. |
| 503 | Çözücü yüklenemedi |

**Uyumluluk**

- Faz 04 uç noktaları değişmedi.
- Gemini entegrasyonuna dokunulmadı.
- CORS, mevcut `CORS_ORIGINS` ortam değişkeniyle aynı kaldı.

---

## 8. Ön yüz

**Aşama 4 · Kaynak Akışı** (`LoopStage.tsx`)

- Döngüler `/loops/discover` yanıtından gelir.
- Özet kutucukları: doğrulanmış döngü, aday döngü, açık zincir.
- Çok işletmeli döngü yoksa tamamlama ipucu gösterilir.
- Döngü kartlarında: sınıf damgası, adım zinciri, işletmeler, güvenilirlik, teknik durum, adımlar ve kaynaklar, "Sahnede göster" düğmesi.
- API'ye ulaşılamazsa yerel graf gösterilir ve "Çevrimdışı · yerel graf · doğrulanmamış" olarak etiketlenir.

**Aşama 5 · Optimizasyon ve Etki** (`OptimizationStage.tsx`)

- Kontroller:
  - kapasite modu (açıklamasıyla),
  - arz miktarı,
  - demiryolu senaryosu,
  - aday başına kapasite girişi.
- Hedef seçimi ve A–D alternatif kartları.
- Tahsis görünümü:
  - dağılım çubuğu,
  - tablo (tesis, tonaj, kapasite ve veri sınıfı, mod, mesafe ve veri sınıfı, sefer, maliyet),
  - "neden öne çıkıyor" açıklaması ve ödünleşimler,
  - karşılaştırma tablosu,
  - tahsis yapılmayan adaylar ve gerekçeleri,
  - model, kısıtlar ve çözücü bilgisi.
- Etki görünümü:
  - çevresel ve ekonomik KPI'lar, her biri veri sınıfı etiketiyle,
  - işletme bazında fayda ve çift sayım kontrolü,
  - bilinmeyen değerler ve yöntem.
- Çözüm başarısızsa tahsis ve etki gösterilmez; gerekli veri listelenir.
- API'ye ulaşılamazsa Faz 01 demo tahsisi etiketli çevrimdışı yedek olarak açılır.

**Veri sınıfı görselleri**

- Mevcut `.ptag` diline eşlendi: doğrulanmış dolu, simülasyon ve varsayım kesikli, kullanıcı girdisi elmas işaret, bilinmeyen soluk.
- Yeni renk veya panel eklenmedi. Türkiye haritası değişmedi.

---

## 9. 3B / 2B dijital ikiz

- `flowPlan.ts` sahneyi iki şekilde besler:
  - seçilen API döngüsü (`sceneLoopId`),
  - seçilen alternatifin tahsisi (`sceneAllocation`).
- `loopsToFlows()` arka uç döngülerini sahne kenarlarına eşler. Sahnede temsil edilmeyen bağlantı çizilmez.
- Tahsis modunda:
  - hat kalınlığı tonajla orantılıdır (3B: 0,08 + 0,16·w; 2B: 0,25 + 0,55·w),
  - tonaj taşımayan kenarlar soluk çizilir,
  - alıcı düğümünde "t/ay" rozeti görünür.
- Sahne bandı (`ScenePlanBanner`, mevcut `.scenepath` stili):
  - **Döngü için:** sınıf, adımlar ve malzeme durumları, işletmeler, "graf döngüsü ≠ fiziksel döngü" notu.
  - **Tahsis için:** A–D seçici (sahne anında güncellenir), tahsisler, net CO₂e, net fayda, veri sınıfı, simülasyon payı.
- Faz 04 pathway vurgusu korunur. Bir vurgu seçildiğinde diğeri temizlenir.
- Tarayıcıda doğrulandı (yerel puppeteer, headless Chrome): alternatif değiştirildiğinde sahne ve bant güncellendi; konsol hatası yok.

---

## 10. Gerçek, hesaplanan ve simüle veri

| Veri | Durum |
|---|---|
| Tesis kimliği ve konumu | Faz 04'ün kaynaklı tesis kaydından. Yeni tesis üretilmedi |
| Alım kapasitesi | Gerçek tesisler için kaynak yok, bilinmiyor. Yalnızca kullanıcı girdisi veya demo-v1 (SİMÜLASYON) |
| Mesafe | OSRM (HESAPLANAN), kuş uçuşu × 1,3 (VARSAYIM) veya simüle alıcı (SİMÜLASYON) |
| Fiyat, emisyon katsayıları, verim, ikame oranı | Doğrulanmış katalogda `null`. Gösterimde demo-v1 (SİMÜLASYON) |
| Su katsayısı | Yok, her zaman "Bilinmiyor" |
| Uygunluk | Faz 04 kural motoru (kaynaklı kurallar ve pasaport ölçümleri) |

Test ile güvenceye alınan noktalar:

- `factorSet=verified` iken senaryo değerleri hiçbir zaman kullanılmaz.
- Katalogda kaynaksız sayı yoktur.

Tarayıcıda gözlenen sonuçlar:

- **Yüksek fırın cürufu, literatür numunesi, 1000 t/ay, simülasyon modu:** ÇİMKO 600 + OYAK 400 t/ay; net CO₂e 736,7 t/ay; net fayda 194.658 TL/ay. Tahsis %100 simülasyona dayanır.
- **Aynı numune, doğrulanmış kapasite modu:** "Tahsis yapılabilecek bağlantı yok".
- **Tufal ve çelikhane cürufu literatür numuneleri:** yağ oranı ve kirletici analizi gibi kritik ölçümler eksik olduğu için adaylar `insufficient_data` durumunda. Simülasyon modunda bile tahsis yapılmaz.
- **Döngü keşfi:** mevcut veriyle çok işletmeli kapalı döngü bulunamadı. Tufal ve çelikhane cürufu için KARDEMİR içi döngüler "doğrulanmamış graf döngüsü" olarak sınıflandırıldı.

---

## 11. Testler

| Paket | Sonuç |
|---|---|
| `pytest backend/tests` (tamamı) | **117 geçti**, bunların 42'si Faz 05 |
| `vitest run` (tamamı) | **69 geçti**, bunların 12'si Faz 05 |

**Faz 05 arka uç testleri**

- MILP, elle hesaplanmış beklenen değerlerle:
  - tahsis A 300 / B 500 / u 200,
  - B = 304.000, E = 633,2,
  - kütle dengesi, kapasite, minimum parti, kurulum ikilisi,
  - katı mod, kullanıcı girdisi, senaryo, veri yetersizliği, bilinmeyen arz, olurlu çözüm yok (infeasible), bilinmeyen katsayı,
  - dengeli hedef, determinizm.
- Lojistik: 12 sefer, 3000 t·km, 6000 TL, 0,3 t CO₂e, filo kısıtı, demiryolu simülasyonu.
- Etki: 240 / 1,5 / 0,3 / 238,2.
- Ekonomi: dağılım, çift sayım, aynı işletme.
- Karşılaştırma, döngü keşfi ve sınıflandırma, veri dürüstlüğü, API hata kodları, Faz 04 regresyonu.

**Faz 05 ön yüz testleri**

- İstek gövdesi ve hata, zaman aşımı mesajları.
- Store: hedef ve kapasite modu, eski yanıtın düşürülmesi, sahne vurgusunun tekliği.
- `loopsToFlows` ve `sceneAllocation` eşlemesi.
- Bilinmeyen değerin sıfır gösterilmemesi.

Testler sırasında bulunup düzeltilen hata: bir pasaport için ilk karşılaştırma isteği, önceden girilmiş kapasiteleri siliyordu.

---

## 12. Derleme

| Adım | Sonuç |
|---|---|
| `npx tsc --noEmit -p tsconfig.json` | Hata yok |
| `npm run build` | Başarılı |

`Scene3D` parçası 974 kB (gzip 259 kB). Bu önceki fazlardan gelen bir durumdur.

**Python paketi**

- `scipy` ve `numpy` Vercel fonksiyonunu büyütür. Yerel ölçüme göre fonksiyon paketi yaklaşık 97 MB'tan yaklaşık 262 MB'a çıkar.
- Bu, Vercel'in 500 MB sınırının altında, ancak önceki 250 MB hedefinin üstünde.
- Canlı dağıtımda doğrulanmadı.

---

## 13. Git commit ve push

Commit ve push sonucu bu bölümün sonunda, gerçek komut çıktısına göre yazılmıştır.

**Commit**

- Yerelde tek commit yapıldı, dal `phase-04`, mesajı "Phase 05: circular resource optimization, logistics and impact intelligence".
- Bu rapor aynı commit'in içinde yer alıyor.
- `.env` dosyaları ve gizli anahtarlar commit'te yok: `.gitignore` kapsamındalar ve eklenen dosyalarda anahtar taraması yapıldı.

**Push: ilk denemede başarısız (sonradan çözüldü, aşağıya bakın)**

```
remote: Permission to Sevval-Serin/dongu2053.git denied to kocatekinahsen-dot.
fatal: unable to access 'https://github.com/Sevval-Serin/dongu2053.git/': The requested URL returned error: 403
```

- `kocatekinahsen-dot` hesabının `Sevval-Serin/dongu2053` deposuna yazma yetkisi yok.
- Bu nedenle Faz 04 commit'i `4667e57` ve bu Faz 05 commit'i yalnızca yerelde bulunuyor.
- Çözüm için iki yol var:
  - depo sahibi bu hesabı katkıcı (collaborator) olarak ekler,
  - ya da çatal (fork) üzerinden pull request açılır.

**Güncelleme (13.12.2026):** `kocatekinahsen-dot` hesabı daha sonra depoya katkıcı (collaborator) olarak eklendi. Sonrasında:

- `phase-04` dalı force kullanılmadan `origin/phase-04` dalına push'landı.
- Ardından `main` dalına fast-forward olarak aktarıldı.

Yukarıdaki 403 kaydı ilk denemelere aittir.

---

## 14. Canlı dağıtım doğrulaması

**Yapılmadı.** Bu çalışmada canlı (Vercel) dağıtım tetiklenmedi ve canlı URL üzerinde test edilmedi. Depoda Render yapılandırması da yok; arka uç Vercel Python fonksiyonu olarak çalışıyor.

Doğrulama yalnızca yerelde yapıldı:

- `uvicorn` ile arka uç ve Vite geliştirme sunucusu,
- headless Chrome ile uçtan uca akış.

---

## 15. Bilinen eksikler ve Faz 06

**Veri**

- Gerçek tesislerin kaynaklı alım kapasitesi yok.
- Kaynaklı fiyat, emisyon katsayısı, verim ve su katsayısı yok.
- Doğrulanmış modda gerçek bir tahsis yapılabilmesi için bu verilerin kaynaklı olarak `catalog.json` dosyasına girilmesi gerekir.

**Döngüler**

- Çok işletmeli kapalı döngü için alıcı tesislerin çıktılarının KARDEMİR'e veya başka bir işletmeye geri döndüğünü gösteren kaynaklı ilişkiler eksik.
- Döngü araması uzunluk sınırlı DFS ile yapılıyor (3–6 adım). Johnson algoritması uzunluk sınırıyla birlikte doğru çalışmadığı için kullanılmadı.

**Model**

- Tek dönemli, aylık, tek kaynaklı model.
- Eksik olanlar: çok dönemli stok, çok kaynaklı ağ, belirsizlik (stokastik veya sağlam optimizasyon), Pareto cephesinin tamamı.

**Lojistik**

- Gerçek demiryolu bağlantısı ve tarifeleri yok.
- OSRM yapılandırılmazsa karayolu mesafesi varsayımdır.

**Dağıtım**

- Vercel paket boyutu canlıda doğrulanmalı.
- Gerekirse çözücü ayrı bir servise taşınabilir veya `highspy` gibi daha küçük bir paket değerlendirilebilir.

**Faz 06 önerisi**

- Kaynaklı katsayı ve kapasite toplama iş akışı (kullanıcı veya tesis beyanı, belge doğrulaması).
- Çok dönemli ve çok kaynaklı optimizasyon.
- Canlı dağıtım ve izleme.
