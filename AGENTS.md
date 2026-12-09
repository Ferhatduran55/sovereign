# AGENTS.md — Project Sovereign

Bu dosya, bu repoda çalışan **her** geliştirici ve AI ajanı için bağlayıcı sözleşmedir.
Kod yazmadan önce oku; commit atmadan önce §5'i çalıştır.

> Kısa hüküm: **simülasyon deterministik ve katman sınırları kutsaldır.** İkisinden biri
> bozulursa oyun sessizce farklılaşır ve save/benchmark altyapısı işe yaramaz hale gelir.

---

## 1. Ne bu proje

Tarayıcıda çalışan 3D grand strategy. `three.js` + TypeScript, Vite ile tek dosya bundle.
Simülasyon **Web Worker'da** 10 TPS (tick/sn) çalışır, oyun durumunun tek sahibidir; ana thread
yalnızca delta paketlerini uygular ve çizer.

```
worker (deterministik sim)  ──delta packets──▶  ClientWorld (mirror)  ──▶  render / ui
        ▲                                                            │
        └──────────────────── Command ◀──────────────────────────────┘
```

---

## 2. Katman sınırları (ihlal = build fail)

| Katman | Sorumluluk | İzinli bağımlılıklar | **Yasak** |
|---|---|---|---|
| `src/shared/` | tipler, saf util, RNG, i18n | (hiçbiri) | DOM, React, `engine/` |
| `src/data/` | oyun tanımları (birim, bina, kültür, edict, doctrine) | `shared/` | DOM, React, `engine/`, hesaplama |
| `src/engine/content/` | denge/ayar sabitleri (`balance/*`, `presets/*`) | `shared/`, `data/` | DOM, React |
| `src/engine/` | deterministik sim, kurallar, worker girişi | `shared/`, `data/`, `content/` | **React, DOM, `window`, `document`, `ui/`, `app/`, `render/`** |
| `src/render/` | sahne, terrain, kamera, ses, asset | `shared/`, `data/`, `engine/` (read-only) | `ui/`, `app/` |
| `src/ui/` | sunum (HUD, paneller, modaller, `GameApi`) | `shared/`, `data/`, `engine/` (read-only) | `render/` (sahneyi mutasyona uğratmak yasak; yalnız `GameApi` üzerinden) |
| `src/app/` | kompozisyon kökü: Game orkestrasyonu, input, persistence, React kabuğu | her şey | — |

`npm run arch` bu tabloyu otomatik denetler. Kural eklemek istiyorsan `scripts/architecture-check.sh`
içine ekle.

---

## 3. Determinizm garantileri (simülasyon için)

**Yasak (engine/ altında):**
- `Math.random()` — istisnasız. RNG yalnızca `SimContext.rng` (`Rng` sınıfı) üzerinden.
- `Date.now()`, `new Date()`, `performance.now()` — sim zamanı `world.tick`'tir. (İstisna:
  `SimWorker` kayıt metadata'sındaki `savedAt` — simülasyon sonucunu etkilemez.)
- `crypto.*`, `localStorage`, `fetch`, `WebSocket` — sim I/O yapmaz.
- Map/Set iterasyon sırasına dayanan oyun kararı (JS'te insertion-order deterministik olsa da
  `structuredClone`/JSON geçişinde sıra kayabilir). Sıralı dizi kullan.
- **Modül seviyesinde mutable state** (`let`, `new Map` top-level). Tüm mutate edilebilir sim
  durumu `WorldState` içinde olmalı; aksi halde kayıt → yükleme sonrası davranış değişir.
  *(Bilinen istisnalar Faz 2.8'de düzeltilecek: `WarCouncil.sessions`, `CombatResolver.startOrg`.)*

**Kurallar:**
- Yeni sim durumu eklediysen `WORLD_VERSION`'ı artır ve `sim/save/migrate.ts`'e geçiş yaz.
- `npm run determinism` her commit'te geçmeli. Geçmiyorsa **hiçbir şeyi commit etme.**
- Sistem çağrı sırası (`SimWorker.daily()` / `step()`) sözleşmedir; sırayı değiştirmek dengeyi
  değiştirir. Sıra değişecekse ADR yaz + benchmark karşılaştırması ekle.

---

## 4. Kod standartları

- TypeScript `strict`, `noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch` — hepsi açık.
- **Sistem dosyası ≤ ~400 satır.** Yeni mekanik = yeni sistem dosyası + `advance.ts` içindeki
  gün/tick sırasına kayıt (tek kayıt noktası, ADR-0004). Mevcut bir sistemi şişirmek yerine ayrı
  dosya aç.
- **Sistem sırası tek yerde**: `engine/sim/advance.ts`. Harness'lerde veya worker'da kendi
  `daily()`/`step()` döngünü yazma — `advanceTick()` / `advanceDays()` kullan.
- **Klavye girdisi** `app/hotkeys.ts` içinde saf fonksiyon olarak çözülür; `Game` yalnızca niyeti
  uygular. Yeni kısayol = çözücüye bir case + `hotkeyprobe`'a bir kontrol.
- **Kayıt şeması değişirse** `WORLD_VERSION`'ı artır ve `shared/save/migrate.ts`'e adım ekle;
  eski kayıt reddedilmez, yükseltilir.
- Fonksiyon ≤ ~80 satır; iç içe 3'ten fazla seviye yok.
- Sihirli sayı yok: denge değeri `engine/content/balance/*`'a, oyun tanımı `data/*`'a.
- İsimlendirme: sistemler fiil grubu (`dailyEconomy`, `tickSieges`), kurallar saf fonksiyon
  (`warScore`, `provinceCap`), tipler `PascalCase`.
- UI metni asla gömülü değil: `t('anahtar')`; **TR ve EN aynı commit'te** güncellenir.
- Yorumlar "ne" değil "neden" anlatır; dosya başında tek satırlık amaç yorumu zorunlu.

---

## 5. Zorunlu doğrulama (her commit sonrası)

```bash
npm run verify        # tek kapı: tsc → build → arch → determinism → benchmarks
```

Tek tek çalıştırmak istersen:

| Komut | Ne yapar | Geçme koşulu |
|---|---|---|
| `npm run typecheck` | `tsc --noEmit` | 0 hata |
| `npm run build` | Vite tek dosya bundle | başarılı; boyut kaydedilir |
| `npm run arch` | katman/import denetimi | ihlal yok |
| `npm run determinism` | aynı seed 2× → aynı hash | **PASS** |
| `npm run simcheck -- 30 123456 normal 5` | 30 yıllık denge koşumu | KPI regresyonu yok |
| `npm run simprobe -- 15` | kuşatma/sahiplik churn (`scripts/siegeprobe.ts`) | referans tabloyla karşılaştır |
| `npm run victoryprobe` | zafer süreleri | referansla karşılaştır |
| `npm run armyprobe` | ordu/garrison matematiği | referansla karşılaştır |
| `npm run migrateprobe` | kayıt migrasyonu (v3 → güncel) | idempotent + eski kayıt yükseltilir |
| `npm run hotkeyprobe` | klavye sözleşmesi (saf çözücü) | 19 kontrol PASS |
| `npm run bootcheck` | DOM'da açılış: WebGL `ok/null/throw/stall` | 4 mod PASS (boş ekran yok) |
| `npm run frameloop` | rAF istisna sarma + kendini durdurma | 11 kontrol PASS |
| `npm run selectionprobe` | tıklama/seçim kuralları (`app/input/selection.ts`) | 23 kontrol PASS |
| `npm run uistateprobe` | UI store sözleşmesi (bildirim/seçici/sızıntı) | 25 kontrol PASS |
| `npm run hudprobe` | HUD güncelleme sayımı (tick → panel rebuild?) | 12 kontrol PASS |
| `npm run siegeholdprobe` | kuşatma canlılığı (donan il, sahipsiz kuşatma, grace) | 7 kontrol PASS |
| `npm run assetprobe` | asset'ler repo dosyası mı (üretim/canvas yok) | 10 kontrol PASS |
| `npm run rivercrossingprobe` | su bariyer mi + geçitler birer yer mi + yürüyüş gaspı | 7 kontrol PASS |
| `npm run scene-smoke` | sahne asset'leri gerçekten çözülüyor mu (kit/atlas/yazı) | 12 kontrol PASS |

> **Kapı asla yalancı yeşil vermez.** Her adım gerçek çıkış kodunu döndürmeli: `bash -c "… | tail"`
> `pipefail`'i kaybeder ve olmayan bir dosyayı bile "✓" gösterir (bir zamanlar `simprobe` böyleydi).
> Yeni adım eklerken `scripts/verify.sh` içindeki `run_ts`'i kullan.

Benchmark tabanı: [`docs/benchmarks/0001-phase0-baseline.md`](docs/benchmarks/0001-phase0-baseline.md).
Her faz sonunda yeni kayıt eklenir; KPI'lar **kötüleşiyorsa gerekçe yazılır**.

---

### 5.1 "Test ettim" ne demek?

`tsc` + `build` + kafasız simülasyon harness'leri **render/DOM yolunu çalıştırmaz**. Bu yüzden
"yeşil" demek "tarayıcıda açılıyor" demek değildir. Bir kullanıcıya "test ettim" demeden önce:

1. `npm run bootcheck` — kabuk gerçekten DOM'da kuruluyor mu, WebGL yokken okunabilir ekran
   veriyor mu?
2. `npm run frameloop` — kare döngüsü hata durumunda kendini durduruyor mu?
3. Davranış değiştiyse 30 yıllık KPI tablosu + determinizm hash'i aynı mı?

Kural: **yakalanmayan istisna = boş ekran = kabul edilemez.** Bir motor/GPU çağrısı fırlatabiliyorsa
ya yakalanır ya da çağıran katman `RenderInitError` gibi tipli bir hata alır.

## 6. Görsel asset ekleme (özet)

Kural (ADR-0006): **çalışma zamanında üretim yok.** Modeller `src/render/assets/kits.ts`'te veri olarak
durur, harita yazısı `assets/font.ts` glif atlasından, bayrak/arma `assets/heraldry.ts` SVG'sinden gelir;
sahne kodu bunları `assets.*` / `kit(key)` üzerinden **import** eder. Sahnede `new THREE.XGeometry`,
`CanvasTexture` veya `toDataURL` yok.

1. Modeli asset olarak ekle (`kits.ts` anahtarı; yeni kültür/tür için `KIT_PALETTES` ve kit seti).
2. `npm run assetprobe` sayımını güncelle; `npm run arch` (`assets-not-generated`, `assets-no-canvas`)
   ve `scripts/smoke/scene.ts` yeşil olmalı.
3. Eksik asset **sessiz yedek üretmez** — çalışma anında `missing asset "…"` hatası verir.

## 7. Veri ekleme akışı (özet)

1. Tanım ekle → `src/data/<alan>.ts` (birim/bina/kültür/edict/doctrine/emblem).
2. Denge değeri ekle → `src/engine/content/balance/<alan>.ts`.
3. `validateDefinitions()` (açılışta) geçtiğini doğrula: eksik id / çift id / bilinmeyen referans
   oyunu başlatmaz.
4. i18n anahtarını **hem `en.ts` hem `tr.ts`**'e ekle. Değerin içine **oyun sayısı yazma** —
   fiyat, süre, çarpan için `{param}` koy (bkz. §7.1).
5. `npm run verify`.

### 7.1 Metin sayı taşımaz

Bir sayı oyunda yaşıyorsa yeri `src/data/` veya `src/engine/content/balance/`'dır. Metin onu
`{cost}` gibi bir parametre olarak alır, değeri `src/ui/i18n-bindings.ts` sağlar:

```ts
// locale
'settlement.buildRoad': 'Build road ({cost})',
// i18n-bindings.ts
'settlement.buildRoad': () => ({ cost: ECONOMY_BALANCE.roadCost }),
// ui
iconButton(viaIcon, bound('settlement.buildRoad'), …)
```

- Değer sabitse → manifest'e (`BINDINGS`) ekle.
- Değer dünya durumundan geliyorsa (kuşatma oranı, kalan gün) → çağrı yerinde `t(key, {...})`
  kullan; manifest sabitler için, küçük kalsın.
- `npm run i18nprobe` ikisini de denetler: sayı taşıyan değer, bağlanmamış anahtar, doldurulmamış
  `{param}`, TR/EN parametre uyuşmazlığı. `npm run verify` içinde çalışır.

Plan ve gerekçe: [`docs/plans/0003-i18n-values-from-engine.md`](docs/plans/0003-i18n-values-from-engine.md).

Detay: [`.agents/skills/data-driven-assets/skill.json`](.agents/skills/data-driven-assets/skill.json) + `npm run i18nprobe`.

### 7.2 Bir kaynak iki yerde iş yapmaz

Vergi, korp ve yol için tekrar eden hata: **işi yapıyormuş gibi görünen ama yapmayan** katman.

- **Para tek kapıdan girer.** `realm.gold`'a yazan tek bir yol vardır; vergi için bu `deliverTax`'tir.
  `collectTax` yalnızca `province.heldTax` doldurur. Yeni bir gelir türü eklerken "anında mı, taşınarak
  mı?" sorusunun cevabı kodda görünmeli, yorumda değil.
- **Bir emir bir kez yazılır.** `corps.order` yazılıp okunmuyorsa ya emri tüket ya alanı kaldır. Korp'ta
  emir **lidere** yazılır; üyeler emri miras almaz, lideri takip eder (miras alınca uzaktaki üye
  kuşatmayı ayakta tutuyordu).
- **Fiyat girdiye bağlıysa formülü de olmalı.** Düz sabit fiyat, oyuncunun seçimini fiyata yansıtmıyor
  demektir. `roadCostFor` uzunluk × arazi ölçer.
- **UI kapıyı kopyalamaz.** Motor bir eylemi kabul ediyorsa UI onu gizlemez; ikisi ayrışırsa buton
  "hiçbir işe yaramıyor" görünür (Divan'ın boş arazide olması buydu).

---

## 8. Commit / PR disiplini

- **Atomic commit:** tek mantıksal değişiklik. `git mv` (taşıma) ve içerik değişikliği **asla**
  aynı commit'te olmaz — `git log --follow` ve `git revert` çalışsın.
- Commit mesajı: `type(scope): fiil ile başlayan özet` (ör. `refactor(shared): move protocol types`).
- Refactor commit'lerinde **davranış değişmez**; davranış değişikliği ayrı `feat`/`fix` commit'i.
- Faz geçişinde `docs/status/current-phase.md` güncellenir.
- Mimari karar → `docs/adr/NNNN-*.md`; karar olmadan yapı değiştirilmez.

---

## 9. Hızlı bağlam (yeni gelen ajan için)

- Oyun akışı: `src/app/Game.ts` → `SimWorker` → `engine/bridge` (delta) → `ClientWorld` → `render`/`ui`.
- Denge işi yapacaksan: [`.agents/skills/balance-and-simulation.md`](.agents/skills/balance-and-simulation.md).
- Yapı/taşıma işi yapacaksan: [`.agents/skills/architecture-boundaries.md`](.agents/skills/architecture-boundaries.md).
- Aktif faz: [`docs/status/current-phase.md`](docs/status/current-phase.md).
- Bilinen açık sorunlar: aynı dosya — "Açık riskler" bölümü.
- Oynanış iyileştirme backlog'u: [`docs/oyun-iyilestirme-analizi.md`](docs/oyun-iyilestirme-analizi.md).
- Refactor planı: [`docs/plans/0001-architecture-orchestration.md`](docs/plans/0001-architecture-orchestration.md).
