# Teknik kural denetimi (Faz 03)

31 kural · Yöntem kuralı (ölçüm var mı?) — eşik yok: 11 · Standart tam metni erişilemedi — eşik uygulanmıyor: 9 · Alıcı şartnamesi gerekli — eşik kullanıcıdan: 6 · Kaynakta doğrulandı: 3 · Kapsam standardın başlığından: 1 · Literatür kılavuzu (kabul sınırı değil): 1

Kural motoru yalnızca kaynakta doğrulanan eşikleri uygular; telifli standartlardan (TS EN / EN) eşik çıkarılmaz. Literatür aralıkları kabul sınırı olarak kullanılmaz. Yapay zekâ kuralları değiştiremez.

| Kural | Etiket | Kritik | Doğrulama | Eşik | Kaynak erişimi | En yakın indeks kanıtı (BM25, bağlam) |
|---|---|---|---|---|---|---|
| r-bfs-c-gran | Su ile granüle edilmiş olmalı | evet | Kapsam standardın başlığından | = True  | ts-en-15167-1: indekslenmedi (Ücretli standart) | User Guidelines for Waste and Byproduct Materials in Pavemen (1997) § Current Management Options |
| r-bfs-c-cao | CaO ölçülmüş olmalı | evet | Yöntem kuralı (ölçüm var mı?) — eşik yok | present  % | — | Yusslee & Beskhyroun 2023 — One-part alkali-activated mortar (2023) § Result and discussion › Compressive stre |
| r-bfs-c-sio2 | SiO₂ ölçülmüş olmalı | evet | Yöntem kuralı (ölçüm var mı?) — eşik yok | present  % | — | Effects of Fineness and Chemical Composition of Blast Furnac (2019) s.3 § 2 Materials and Methods |
| r-bfs-c-mgo-p | MgO ölçülmüş olmalı | evet | Yöntem kuralı (ölçüm var mı?) — eşik yok | present  % | — | Effects of Fineness and Chemical Composition of Blast Furnac (2019) s.2 § 1 Introduction |
| r-bfs-c-glass | Camsı faz oranı (alt sınır) | evet | Standart tam metni erişilemedi — eşik uygulanmıyor | >=  % | ts-en-197-1: indekslenmedi (Ücretli standart) | User Guidelines for Waste and Byproduct Materials in Pavemen (1997) § Material Properties |
| r-bfs-c-basic | (CaO+MgO)/SiO₂ oranı (alt sınır) | evet | Standart tam metni erişilemedi — eşik uygulanmıyor | >   | ts-en-197-1: indekslenmedi (Ücretli standart) | Effect of Chemical Composition of Granulated Blast Furnace S (2026) s.5 § 3.1 Analysis of Slag Composition |
| r-bfs-c-mgo | MgO (üst sınır) | hayır | Standart tam metni erişilemedi — eşik uygulanmıyor | <=  % | ts-en-15167-1: indekslenmedi (Ücretli standart) | Effects of Fineness and Chemical Composition of Blast Furnac (2019) s.2 § 1 Introduction |
| r-bfs-c-sulfide | Sülfür (üst sınır) | hayır | Standart tam metni erişilemedi — eşik uygulanmıyor | <=  % | ts-en-15167-1: indekslenmedi (Ücretli standart) | User Guidelines for Waste and Byproduct Materials in Pavemen (1997) § Material Properties |
| r-bfs-c-moist | Nem (öğütme öncesi) | hayır | Standart tam metni erişilemedi — eşik uygulanmıyor | <=  % | ts-en-15167-1: indekslenmedi (Ücretli standart) | User Guidelines for Waste and Byproduct Materials in Pavemen (1997) § Material Processing Requirements |
| r-bfs-c-fine | İncelik (alt sınır) | hayır | Standart tam metni erişilemedi — eşik uygulanmıyor | >=  m²/kg | ts-en-15167-1: indekslenmedi (Ücretli standart) | Effects of Fineness and Chemical Composition of Blast Furnac (2019) s.6 § 2 Materials and Methods |
| r-bfs-c-act | 28 günlük aktivite indeksi (alt sınır) | hayır | Standart tam metni erişilemedi — eşik uygulanmıyor | >=  % | ts-en-15167-1: indekslenmedi (Ücretli standart) | Effect of Chemical Composition of Granulated Blast Furnace S (2026) s.6 § 3.2 Compressive Strength and Activity In |
| r-bfs-a-cool | Hava ile soğutulmuş olmalı | evet | Kaynakta doğrulandı | = Hava ile soğutma  | fhwa-rd-97-148-bfs: tam metin indekste | — ilgili parça bulunamadı |
| r-bfs-a-leach | Sızma testi raporu mevcut olmalı | evet | Yöntem kuralı (ölçüm var mı?) — eşik yok | = True  | fhwa-rd-97-148-bfs: tam metin indekste | Effects of Fineness and Chemical Composition of Blast Furnac (2019) s.2 § 1 Introduction |
| r-bfs-a-s | Sülfür (üst sınır) | hayır | Standart tam metni erişilemedi — eşik uygulanmıyor | <=  % | ts-en-13242: indekslenmedi (Ücretli standart) | User Guidelines for Waste and Byproduct Materials in Pavemen (1997) § Material Properties |
| r-sms-m-route | Üretim yöntemi (BOF/EAF) bilinmeli | evet | Yöntem kuralı (ölçüm var mı?) — eşik yok | present   | — | Brand & Fanijo 2020 — çelik fırını cürufu türlerine ilişkin  (2020) s.8 § 4 Discussion of SFS Variability |
| r-sms-m-fe-p | Metalik demir ölçülmüş olmalı | evet | Yöntem kuralı (ölçüm var mı?) — eşik yok | present  % | fhwa-rd-97-148-ss: tam metin indekste | Application of Steel Slag for Degraded Land Remediation (2022) s.10 § 3.2 Soil Amendment and Nutrient Source |
| r-sms-m-fe | Metalik demir (işletme eşiği) | hayır | Alıcı şartnamesi gerekli — eşik kullanıcıdan | >=  % | — | Application of Steel Slag for Degraded Land Remediation (2022) s.10 § 3.2 Soil Amendment and Nutrient Source |
| r-sms-m-size | Tane boyutu üst sınır (ayırma hattı girdisi) | hayır | Alıcı şartnamesi gerekli — eşik kullanıcıdan | <=  mm | — | Application of Steel Slag for Degraded Land Remediation (2022) § Table 1, s. 4 |
| r-sms-r-route | Üretim yöntemi (BOF/EAF) bilinmeli | evet | Yöntem kuralı (ölçüm var mı?) — eşik yok | present   | — | Brand & Fanijo 2020 — çelik fırını cürufu türlerine ilişkin  (2020) s.8 § 4 Discussion of SFS Variability |
| r-sms-r-fcao-p | Serbest CaO ölçülmüş olmalı | evet | Kaynakta doğrulandı | present  % | fhwa-rd-97-148-ss: tam metin indekste | Brand & Fanijo 2020 — çelik fırını cürufu türlerine ilişkin  (2020) § Metin, derleme bölümü |
| r-sms-r-exp-p | Hacim genleşmesi deneyi yapılmış olmalı | evet | Kaynakta doğrulandı | present  % | fhwa-rd-97-148-ss: tam metin indekste | Brand & Fanijo 2020 — çelik fırını cürufu türlerine ilişkin  (2020) s.13 § 6 Recommendations |
| r-sms-r-exp-g | Genleşme ≤ %1 (ASTM D4792, 7 gün — literatür önerisi) | hayır | Literatür kılavuzu (kabul sınırı değil) | <= 1 % | fhwa-rd-97-148-ss: tam metin indekste | Brand & Fanijo 2020 — çelik fırını cürufu türlerine ilişkin  (2020) s.11 § 5.4 Expansion Potential |
| r-sms-r-fcao | Serbest CaO (üst sınır) | hayır | Standart tam metni erişilemedi — eşik uygulanmıyor | <=  % | ts-en-13242: indekslenmedi (Ücretli standart) | Brand & Fanijo 2020 — çelik fırını cürufu türlerine ilişkin  (2020) § Metin, derleme bölümü |
| r-sms-r-leach | Sızma testi raporu mevcut olmalı | evet | Yöntem kuralı (ölçüm var mı?) — eşik yok | = True  | fhwa-rd-97-148-ss: tam metin indekste | Vollprecht & Wohlmuth 2022 — BOF slag (voestalpine Donawitz) (2022) s.3 § 2.2.3 Chemical Characterization |
| r-ms-fe-p | Toplam Fe ölçülmüş olmalı | evet | Yöntem kuralı (ölçüm var mı?) — eşik yok | present  % | — | Characterization of Iron Powder Produced by Reduction of Hot (2022) s.3 § 2.2 Reduction process |
| r-ms-fe | Toplam Fe (alıcı alt sınırı) | evet | Alıcı şartnamesi gerekli — eşik kullanıcıdan | >=  % | — | Characterization of Iron Powder Produced by Reduction of Hot (2022) s.3 § 2.2 Reduction process |
| r-ms-oil-p | Yağ oranı ölçülmüş olmalı | evet | Yöntem kuralı (ölçüm var mı?) — eşik yok | present  % | — | — ilgili parça bulunamadı |
| r-ms-oil | Yağ oranı (alıcı üst sınırı) | hayır | Alıcı şartnamesi gerekli — eşik kullanıcıdan | <=  % | — | — ilgili parça bulunamadı |
| r-ms-moist | Nem (alıcı üst sınırı) | hayır | Alıcı şartnamesi gerekli — eşik kullanıcıdan | <=  % | — | Characterization of Iron Powder Produced by Reduction of Hot (2022) s.2 § 2.1 Material and procedure |
| r-ms-size | Tane boyutu (alıcı üst sınırı) | hayır | Alıcı şartnamesi gerekli — eşik kullanıcıdan | <=  mm | — | The Effect of Temperature and Milling Process on Steel Scale (2020) § 1. Introduction |
| r-ms-cont | Kirletici analizi raporu mevcut olmalı | evet | Yöntem kuralı (ölçüm var mı?) — eşik yok | = True  | — | — ilgili parça bulunamadı |

## Bulgular

- Tutarsızlık bulunmadı.
