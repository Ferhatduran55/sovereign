# 0016 — Asset Factory'de üretim bitti: modeller, yazı ve arma artık repo dosyası

Tarih: 2026-12-08 · Kapsam: `src/render/assets/{AssetFactory,heraldry,font,kits}.ts`,
`src/render/assets/banner.png`, `src/render/scene/{SceneManager,CityInteriorView,TerrainMeshBuilder}.ts`,
`src/ui/*` (arma çağrıları aynı API'de kaldı), `scripts/{assetprobe,smoke/scene,architecture-check}`,
`docs/adr/0006-assets-are-repo-files.md`

## Direktif

> "Asset Factory içerisinden üretim olmayacak." — tüm model, grafik ve dosyalar repoda asset olarak
> duracak ve ilgili mimari katmanın **kodu içinden import** edilerek kullanılacak.

Önceki durum tam tersiydi: `AssetFactory` dünyayı çizmiyor, **kuruyordu**.

| Ne | Nasıl üretiliyordu | Nerede |
|---|---|---|
| 24 yerleşim modeli | `GeoBuilder` + `mergeGeometries` ile primitif birleştirme | `AssetFactory.buildSettlement` |
| 48 birlik modeli (gövde + takım) | aynı yöntem, kültür başına palet | `buildUnit` |
| köprü (2), ağaç (2) | aynı yöntem | `buildBridge`, `buildTree` |
| şehir içi 8 parça × 8 kültür | her açılışta yeniden birleştirme | `CityInteriorView.build` |
| bayrak | `document.createElement('canvas')` → `toDataURL`/`CanvasTexture` | `bannerTexture` |
| arma (HUD/menü/harita) | aynı canvas, `toDataURL()` | `crestDataUrl` |
| harita yazısı | tarayıcı fontuyla geçici canvas + `CanvasTexture` | `buildLabelMesh` |

## Yapılan

### 1. Modeller: `src/render/assets/kits.ts` (veri)

196 kit: 8 kültür × (3 yerleşim + 6 birlik × 2 parça + 8 şehir içi parçası) + 2 ağaç + 2 köprü +
8 tek parça prop. Her kit nicemlenmiş:

- `s` ölçeğinde int16 pozisyon (dünya birimi = saklanan / `s`), int8 normal, palet indeksi;
- `vi`: (pozisyon indeksi, palet indeksi) çiftleri, signed-LEB128 → base64;
- `n`: vertex sayısı (varint uzunluğundan türetilemez).

`AssetFactory` artık yalnızca **çözer + önbelleğe alır**. Eksik anahtar sessiz yedek üretmez:

```ts
kit('settlement.does.not.exist')  // → missing asset "…" — add it to src/render/assets/kits.ts
```

### 2. Yazı: `src/render/assets/font.ts` (veri)

DejaVu Serif Bold, ASCII 32–126, 19 px'te bir kez rasterize edilmiş 256×120 alfa atlası; başlık `GLY1`,
boyutlar + glif başına `(x, y, w, h, adv)` LEB128, ardından atlas. `buildLabelMesh` glif başına tek dörtgen
kurar ve `DataTexture` kullanır — font ölçümü, canvas, tarayıcı fontu yok. Harf şekli artık makineye göre
değişmiyor.

### 3. Arma/bayrak: `src/render/assets/heraldry.ts` (markup)

`BannerDesign` zaten kapalı kümelerden oluşan veri (`pattern`, `emblem`, `border`). Aynı tasarım SVG
olarak ifade edildi:

- `crestSvg` / `crestDataUrl` → HUD, menü, harita sayaçları, diplomasi ekranı (aynı imza, çağrı yerleri
  değişmedi);
- bayrak kumaşı `banner.png` (nötr bez + fildişi kenar, alfa kesim) ve sahip rengi/amblem materyalde:
  **tüm bayraklar tek dokuyu paylaşıyor**.

### 4. Tek parça objeler de asset

Seçim küresi, ateş, sal, savaş halkası, kılıç, bayrak direği/kumaşı `prop.*` olarak `kits.ts`'te. Sahne
kodu primitif kurmuyor (`SceneManager`/`CityInteriorView` içinde `new THREE.XGeometry` yok).

## Ölçüm

| Ölçüm | Önce | Sonra |
|---|---|---|
| `dist/index.html` | 3.199 kB | **2.756 kB** (−%14) |
| Üretim kodu (`GeoBuilder` + birleştirme) | 668 satır `AssetFactory` | silindi (0) |
| Runtime canvas dokusu | bayrak + arma + harita yazısı | **0** |
| Asset kaynağı | kod içinde gömülü | `kits.ts` (196 kit) + `font.ts` (95 glif) + `banner.png` |
| Kit çözme maliyeti | her oturumda yeniden kurma | istek üzerine bir kez, önbellekte |

## Kalıcı kapılar

- `scripts/architecture-check.sh`: `assets-not-generated` (render katmanı mesh kurmaz) ve
  `assets-no-canvas` (`CanvasTexture`/`toDataURL` yok — arma markup, model kit).
- `scripts/assetprobe.ts` (**yeni**, `verify` adımı 17): 10 kontrol — render katmanında geometri kurma yok,
  asset modülünde prosedürel kurucu ve DOM/canvas yok, 8 kültür × 23 kit + prop + ağaç/köprü eksiksiz,
  paletler tam, şehir pinleri/torch'ları veri, boş/bozuk kit yok, arma SVG ve tasarımı taşıyor.
- `scripts/smoke/scene.ts` (**yeni**, `verify` adımı 6): menü testi dünyayı hiç açmıyordu; bu probe
  Vite üzerinden gerçek asset modüllerini yükleyip kit çözmeyi, NaN'siz dünya birimi koordinatları,
  eksik-asset hatasını, önbelleği, arma SVG'sini ve glif atlasından kurulan yazı mesh'ini doğrular.

## Bilinçli kararlar / sınırlar

- **Üretici commit edilmedi.** Kalan bir `_genkits.ts`, runtime üretimin başka adı olurdu; dosya silindi,
  `kits.ts`'in başlığı "elle/tool ile üretilir, kodla üretilmez" diyor.
- Şehir içi yerleşimi (hangi parça nerede) **kod** olarak kaldı: bu bir *sahne düzeni*, model değil.
  Modellerin kendisi asset.
- Bayrak amblemi shader'da iki aileye (disk / baklava) indirgendi; arma SVG'si 12 amblemin tamamını
  taşımaya devam ediyor. Geometri birebir korunuyor, amblem çeşitliliği HUD/arma tarafında tam.
- `prop.*` objeleri primitif şekillerdir ama artık **veri**: sahnede `new THREE.SphereGeometry` yok.
