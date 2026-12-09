# 0018 — Kıyı hattı: deniz gerçek su çizgisinde bitiyor, kumsal kafes çizgisinde değil

Tarih: 2026-12-09 · Kapsam: `src/render/scene/Coastline.ts` (yeni),
`src/render/scene/{SceneManager,TerrainMeshBuilder,TerrainShader,WaterAndWeather}.ts`,
`scripts/smoke/scene.ts`

## Şikâyet

> "Nehir ağızlarında ve kıyılarda su kare kare duruyor; kumsalda kare toprak yamaları var."

İki ayrı hata vardı ve ikisi de aynı kökten geliyordu: **kıyı, kafesin (heightfield hücresinin)
kenarına eşitlenmişti**, gerçek su çizgisine değil.

## Kök neden 1 — deniz örgüsü hücre kafesiydi

Deniz, her heightfield düğümünde bir tepe noktası olan bir kafes olarak çiziliyordu
(`buildSeaGeometry`). `h ≤ 0` olan her hücre tamamen suydu, olmayan her hücre tamamen karaydı, arası
yoktu. Sonuç: denizin görünen kenarı, gerçek sıfır eşyükseltisine göre ortalama **9,6 m**, en kötü
**12,0 m** kayıyordu — 5 m'lik hücrelerde bu iki hücreye kadar demek. Kıyı boyunca her yerde
"kare kare" görünen şey buydu.

Çözüm: `Coastline.ts` su çizgisini gerçekten çıkarıyor. `surface − ground` alanı üzerinde marching
squares; kesişim noktası **zemin yüksekliği ile su seviyesi arasında** enterpole ediliyor (derinlik
oranıyla değil — derinlik oranı ıslak köşeye yaslanıp denizi kumsaldan birkaç metre geriye çekiyordu).
Tepe noktaları köşe/kenar anahtarıyla kaynatılıyor, böylece örgü indeksli ve çatlaksız.

## Kök neden 2 — kumsal yükseklikten boyanıyordu

`TerrainShader` kumsalı `h < ~2 m` testiyle boyuyordu. Kıyıya 12 m mesafedeki **her** kara üçgeni
aynı anda soluk kuma dönüyordu; üçgen sınırları düz olduğu için ortaya kare yamalar çıkıyordu.

Çözüm: kumsal artık bir **mesafe**: `Coastline` aynı çıkarımdan bir doku üretiyor (R = suya dm
cinsinden mesafe, G = dm cinsinden derinlik) ve shader `smoothstep(2.2, 3.4 + 1.2·n0, shoreDist)` ile
sabit genişlikte, kıyıyı takip eden bir bant boyuyor.

## Ölçüm

| Ölçüm | Önce | Sonra |
| --- | --- | --- |
| Kıyı kenarı hatası (ortalama / en kötü) | 9,58 m / 11,98 m | **2,19 m / 3,54 m** (teorik sınır: yarım hücre) |
| Su üstünde kara (painted land) tepe noktası | 43 % aşağıda | **0** (en kötü 0,00 m) |
| Tamamen ıslak hücre kapsaması | — | **4.782 / 4.782**, örtülmeyen 0 |
| Tamamen kuru hücre taşması | 38 | **0 / 6.455** |
| Nehir şeridi kıyı taşması | %85,6 | **%8,3** (kalan: dik yamaçtaki yukarı yaka) |
| Deniz örgüsü | 48.422 tepe / 93.782 üçgen (kafes) | 48.469 tepe / 93.766 üçgen (kontur) |
| `buildWaterline` + `buildWaterGeometry` | — | 46 ms + 183 ms |
| `dist` | 2.766,54 kB / 857,04 kB gzip | 2.766,45 kB / 857,03 kB |

## Bulunan gerçek bug'lar

1. **Marching-squares durum 11 yanlış kenarı kesiyordu.** A, C, D ıslak + B kuru durumunda kesişim
   B–C ve C–D'ye konuyordu — oysa kuru köşe **B**, yani kesim A–B ve B–C olmalı. Bu hata her tek-kuru
   köşeli hücrede **kuru köşeyi tepe noktası olarak kullanıyordu**: su kıyıya tırmanıyordu. Kapsama
   sayımı bunu yakalayamadı (ıslak/kuru sayısı doğru kalır); "hiçbir tepe noktası çevresindeki sudan
   yüksek olamaz" kontrolü yakaladı.
2. **Chamfer mesafesi iki geçişi karıştırıyordu** (ileri geçişte satırın bir kısmı ham ızgaradan
   okunuyordu) → düz kıyı satırlarında 5 m'lik bayat raf. İki geçiş artık yalnızca önceki satırı okuyor.
3. **Nehir profili su örtüsü sanılıyordu.** `carveRiver` nehir düğümlerine *inen* bir seviye yazıyor
   (5,02 → 3,86 → 2,65 → …). Hücre başına düz bir örtü, bu profili 0,7 m'lik kumsalın üstünde 5 m'lik
   su basamağına çeviriyordu. Nehir düğümleri (heightfield'ın `flow` vektörüyle zaten işaretli) artık
   örtüye girmiyor; nehir şeridi onları izliyor. Bu, simülasyonla da tutarlı: `Pathfinder` nehri
   kendi özelliği sayar, "su" saymaz.

## Doğrulama

`npm run verify -- --fast` **PASS** · determinizm `e9dc750842175f85` (123456/5 yıl, iki koşu aynı;
ikinci seed `a8b8945c0c9433b9`) — **değişmedi**, çünkü bu iş tamamen render katmanında.
`scene smoke` 18 kontrol (5'i kıyı: doku ızgarası, tepe noktası seviyesi, kara üstünde su yok,
kırpılmış örgü, kuru düğüm 0 okumaz).
