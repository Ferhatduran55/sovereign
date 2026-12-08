# 0013 — Açılış hatası artık boş ekran değil (boot smoke + FrameLoop)

Tarih: 2026-12-08 · Kapsam: `scripts/smoke/dom.ts` (yeni), `scripts/smoke/boot.ts` (yeni),
`scripts/smoke/frameloop.ts` (yeni), `src/ui/FatalScreen.ts` (yeni),
`src/render/scene/FrameLoop.ts` (yeni), `src/render/scene/RenderInitError.ts` (yeni),
`src/shared/util/resilience.ts` (yeni), `src/game/Game.ts`, `src/render/scene/SceneManager.ts`,
`src/App.tsx`, `src/main.ts`, `src/shared/i18n/locales/{en,tr}.ts`, `src/index.css`,
`scripts/verify.sh`

## Sorun (kullanıcı bildirimi)

Kullanıcı uygulamayı kendi makinesinde açtığında **tek renkli boş ekran** gördü:

```
Uncaught Error: THREE.WebGLRenderer: Error creating WebGL context
  at new SceneManager (src/render/scene/SceneManager.ts:226)
  at new Game (src/game/Game.ts:93)
  at startGame (src/game/Game.ts:41)
  at App.tsx:10
```

Üç ayrı kusur üst üste binmişti:

1. **Guard yok**: `new THREE.WebGLRenderer()` doğrudan çağrılıyordu. WebGL yoksa (donanım
   hızlandırma kapalı, sürücü engelli, uzak masaüstü) fırlatıyor.
2. **Kurtarma yok**: `startGame` bu hatayı yakalamıyordu; React ağacı boşaldı, geriye yalnızca
   `#0b1822` arka planı kaldı. Kullanıcı için "dondu" ile "hiç açılmadı" ayırt edilemez.
3. **Kare döngüsü tehlikeli**: `frame()` içinde `try/catch` yoktu. GPU oturum ortasında düşerse
   hata **her karede** `window.onerror`'a kaçıyor, döngü kendini yeniden planlamaya devam ediyordu
   → konsol saniyede onlarca aynı hatayla doluyor, sebep görünmüyordu.

### Neden hiçbir test yakalamadı

`tsc`, `vite build`, `determinism`, `simcheck`, `victoryprobe` … hiçbiri **Three.js'i veya DOM'u
çalıştırmıyor**. Simülasyon kafasız Node'da dönüyor; render katmanı hiç kurulmuyor. Yani "kapı
yeşil" ifadesi bu sınıf hata hakkında hiçbir şey söylemiyordu.

## Değişiklik

### 1. Ölçüm: jsdom + sahte WebGL

`scripts/smoke/dom.ts` — gerçek tarayıcı olmadan kabuğu (App → Game → SceneManager → HUD) ayağa
kaldıran ortam. Sahte GL bağlamı three.js'in gerçekten kullandığı yüzeyi taklit eder
(`getParameter` sabitleri, `getShaderPrecisionFormat`, `getProgramParameter(ACTIVE_UNIFORMS)`,
`getActiveUniform`), ayrıca 2B bağlam, `Worker`, `ResizeObserver`, `matchMedia`, `rAF`,
`localStorage`. Dört mod:

| Mod | Ne olur | Beklenen davranış |
|---|---|---|
| `ok` | Sahte GL bağlamı verilir | Menü çizilir, **hiç** konsol hatası yok |
| `null` | `getContext` → `null` | Açıklayıcı ekran, boş sayfa yok |
| `throw` | `getContext` fırlatır | Açıklayıcı ekran, boş sayfa yok |
| `stall` | Başlangıç iyi, sonra çizim hata verir | "3B görünüm yanıt vermiyor" uyarısı, döngü kendini durdurur |

`scripts/smoke/boot.ts` uygulamayı **Vite'ın kendi dönüşüm hattından** (`ssrLoadModule`) yükler;
böylece `?worker&inline` gibi Vite'a özel import'lar build'deki gibi çözülür.

### 2. Zarif düşüş

- `RenderInitError` (tipli) — mesaj ayrıştırmadan "WebGL yok" ayırt edilir.
- `startGame()` **artık fırlatmıyor**: yakalar, `FatalScreen` ile okunabilir ekran basar
  (başlık + gövde + donanım hızlandırma ipucu + "Sayfayı yenile" + katlanır teknik ayrıntı).
  Metinler TR+EN, aynı commit'te.
- `Game` ctor'u yarıda kalırsa `dispose()` ile ne varsa geri alır (canvas, worker, ses).
- `dispose()` idempotent — React StrictMode'ın çift mount'una karşı.
- `App.tsx` effect'i `useRef` ile korunuyor: yeniden mount ikinci bir renderer kurmuyor;
  `main.ts` artık `StrictMode` ile açılıyor (çift mount gerçek bir teardown testi olsun diye).

### 3. Kare döngüsü ayrı ve test edilebilir

`render/scene/FrameLoop.ts` — Three.js bilmeyen, scheduler'ı enjekte edilebilen döngü:

- `step` istisnası yakalanır, **ilk** hata raporlanır,
- 3 ardışık hatadan sonra döngü kendini durdurur (kare bütçesini yakmaz),
- tek hata sayacı sıfırlar, `stop()`/`start()` idempotent.

`SceneManager.dispose()` artık **her adımı ayrı ayrı** yutuyor (`attempt()`): bağlam öldüğünde
`geometry.dispose()` fırlatıyor ve yıkım yarıda kalıyordu — sahne, worker ve DOM sızıyordu. Bu,
`stall` modunda gerçekten yakalandı.

## Doğrulama

```
bootcheck  ok    ✓ 5/5  (menü çizildi, 0 konsol hatası)
bootcheck  null  ✓ 3/3  (okunabilir ekran)
bootcheck  throw ✓ 3/3  (okunabilir ekran)
bootcheck  stall ✓ 3/3  (uyarı göründü, döngü durdu)
frameloop        ✓ 11/11
```

Kapı 12 adıma çıktı ve **hataları artık gizlemiyor**: her adım `bash -c "… | tail"` yerine
`run_ts` fonksiyonuyla çalışıyor. Eski biçimde `pipefail` alt kabukta kayboluyordu; bu yüzden
**var olmayan `scripts/simprobe.ts`** dosyası aylarca "✓ simprobe" olarak göründü. Doğrulandı:
olmayan bir script artık adımı kırmızıya çeviriyor. Gerçek dosya adı `scripts/siegeprobe.ts`.

| Kapı | Önce | Sonra |
|---|---|---|
| Adım sayısı | 10 | 12 |
| DOM/render kapsamı | yok | 4 mod + 11 birim kontrolü |
| WebGL yoksa | boş ekran + uncaught | okunabilir TR/EN ekran |
| GPU düşerse | her karede hata | 1 rapor + döngü durur + yıkım tamamlanır |

## Regresyon kontrolü

Simülasyona **dokunulmadı**: determinizm `87fd613211206e70` (değişmedi), `simcheck 30y`,
`victoryprobe`, `armyprobe` sayıları öncekiyle aynı. `SceneManager` 1492 → 1449 satır
(dosya-boyutu bütçesi 1450; `FrameLoop` ve `RenderInitError` ayrı dosyalara çıkarıldı).

## Kalan risk

Bu harness **gerçek GPU'yu çalıştırmıyor**: three.js'in shader derleme yolları sahte GL'de
atlanıyor. Gerçek donanımda derleme hatası olursa artık boş ekran yerine "3B görünüm yanıt
vermiyor" görünür, ama shader'ın kendisi burada doğrulanamaz. Tarayıcı ikilisi bu sandbox'ta
kurulamadı (playwright indirmesi ağ allowlist'ine takıldı, `@sparticuz/chromium` `libnss3` eksik).
