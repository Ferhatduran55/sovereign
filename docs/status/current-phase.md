# Aktif Durum

> Bu dosya **yaşayan** kayıttır: her faz/adım sonunda güncellenir. Yeni bir oturum/ajan önce burayı
> okur, sonra `AGENTS.md` ve ilgili skill dosyasına geçer.

**Son güncelleme:** 2026-12-08
**Aktif faz:** Faz 3 — 3.1–3.9 **tamam** · Faz 2 — 2.1–2.6 tamam, 2.7–2.9 (worker ayrımı + shim) sırada
**Branch:** `arena/34ccb604-sovereign`

---

## Faz durumu

| Faz | Kapsam | Durum | Kapı |
|---|---|---|---|
| 0 | AGENTS.md, skills, ADR, verify/determinism/arch, baseline | ✅ **Tamam** | `verify` PASS |
| 1 | Veri & denge çıkarımı (registry, `data/`, `content/balance/`) | ✅ **Tamam** | hash `7e6ce0bb…` aynı |
| 2 | Dizin/katman refactor'ü (shared, render, bridge, shim silme) | 🟡 2.1–2.6 ✅ · 2.7–2.9 sırada | hash/arch PASS |
| 3 | 5 oynanış hamlesi + P1 | ✅ **3.1–3.9 tamam** | `verify` 8/8 + benchmark 0003–0009 |

## Faz 0 çıktıları

| Dosya | Amaç |
|---|---|
| `AGENTS.md` | Bağlayıcı sözleşme: katmanlar, determinizm, standartlar, doğrulama |
| `.agents/skills/balance-and-simulation.md` | Harness kullanımı + KPI tablosu + protokol |
| `.agents/skills/architecture-boundaries.md` | Karar ağacı, veri akışı, taşıma prosedürü, arch kuralları |
| `.agents/skills/data-driven-assets.md` | Birim/bina/olay/denge ekleme akışı, registry, save migrasyonu |
| `docs/adr/0001…0006` + README | UI modeli, shared yönü, data/balance ayrımı, sistem registry, determinizm |
| `docs/benchmarks/0001-phase0-baseline.md` | Referans KPI'lar ve faz kapısı kontrol listesi |
| `docs/plans/0001-architecture-orchestration.md` | Onaylı 4 fazlık plan |
| `scripts/verify.sh` | Tek doğrulama kapısı |
| `scripts/architecture-check.sh` | Katman/determinizm/i18n/boyut denetimi (kendini test eder) |
| `scripts/determinism.ts` | Aynı seed → aynı dünya (fail eden kapı) |
| `scripts/reloadprobe.ts` | Kayıt → ayrı süreç devam eşdeğerliği |

### Doğrulama komutları (yeni)

```bash
npm run verify        # hepsi: tsc → build → arch → determinism → 4 benchmark
npm run verify -- --fast   # hızlı: tsc → build → arch → determinism (~20 sn)
npm run arch          # yalnız katman denetimi
npm run determinism   # yalnız determinizm (varsayılan 5 yıl / 123456)
```

> `simprobe` script adı düzeltildi: `tsx scripts/siegeprobe.ts` (dosya `siegeprobe.ts`, komut `simprobe`).

---

## Açık riskler / bilinen sorunlar

| # | Risk | Durum | Planlanan çözüm |
|---|---|---|---|
| R1 | `WarCouncil.sessions` ve `CombatResolver.startOrg` modül seviyesinde `Map` | **Açık** — reloadprobe bu seed'de yakalamadı; kurultay oturumu açıkken kayıt/yükleme bozuk | Faz 2.8 (state'e taşı + hedefli test) |
| R2 | `types/protocol.ts` → `engine/sim/WorldState` ters bağımlılığı | **Kapandı (2.1)** | — |
| R3 | `ClientWorld` yanlış katmanda (`engine/render/`, sıfır three.js) | **Kapandı (2.3)** | — |
| R4 | HUD 4 Hz tam DOM rebuild | **Kapandı (2.5)** — saat/mod/drawer seçici abonelikte; 60 tick → 0 panel rebuild | `hudprobe` sayıyor |
| R5 | `engine/util/NameGenerator.rollName()` sim içinde `Math.random` kullanıyor | **Kabul edildi** (yalnız UI zar atma; sim çağırmıyor) | ADR-0005 allowlist |
| R6 | `WORLD_VERSION` katı — her state değişikliği eski kayıtları öldürür | Açık | Faz 1/2'de her state değişikliğinde `migrate()` + versiyon artışı |
| R7 | Denge sabitleri hâlâ sistem dosyalarında (12 konum) | **Kapandı (Faz 1)** | — |

## Faz 1 çıktıları

| Dosya | Kapsam |
|---|---|
| `src/data/{registry,units,cultures,buildings,edicts,doctrines}.ts` | tüm oyun tanımları + boot doğrulaması |
| `src/engine/content/balance/{ai,siege,economy,supply,difficulty,victory}.ts` | tüm denge sabitleri |
| `docs/benchmarks/0002-phase1-data-extraction.md` | hash + KPI eşitliği kanıtı |

Detay ve shim listesi: `docs/benchmarks/0002-phase1-data-extraction.md`.

## Sıradaki adım (Faz 2.1)

Alias'ları (`@shared`, `@data`, `@engine`, `@render`, `@ui`) `tsconfig.paths` + `vite.config`'e ekle,
`src/types` → `src/shared/` `git mv` (içerik değişmeden), sonra import düzeltme commit'i.
`WorldState` tipi `shared/types/worldState.ts`'e taşınacak (ADR-0002) — bu, `types → engine` ters
bağımlılığını keser ve `arch` allowlist'i silinebilir.

## Karar günlüğü (özet)

- **A** (UI): imperatif + `ui/state` diff aboneliği, yeni paneller React → ADR-0001
- **B** (kapsam): tam taşıma → plan §2.2
- **C** (alias): `@shared/@data/@engine/@render/@ui` → ADR-0002
- **D** (shim): Faz 1'de korunur, Faz 2.9'da silinir
- **E** (determinizm): **fail** eden kapı → ADR-0005
- **F** (`types/`): Faz 2.9'da tamamen silinir


## Faz 2 ilerlemesi (kısmi)

| Adım | Durum | Not |
|---|---|---|
| 2.1 `shared/` + döngü kırma | ✅ | `types/` → `shared/types/`, `WorldState` tipi `shared/types/worldState.ts`; arch allowlist silindi |
| 2.2 `util` + `i18n` → `shared` | ✅ | `shared/util/{math,names}.ts`, `shared/i18n/`; i18n DOM'suz (document.lang app katmanında) |
| 2.3 `ClientWorld` → `engine/bridge/` | ✅ | yanlış katman düzeltildi |
| 2.4 `render/` katmanı | ✅ | `render/{scene,assets,camera,audio}`; `engine/render` kaldırıldı |
| 2.5 `ui/state` store + HUD diff | ✅ | `ui/state/{store,uiState}.ts`; HUD saati/mod/drawer seçici abonelikte (`hudprobe`) |
| 2.6 `app/` (Game bölme, input) | ✅ | `game/`+`persistence/` → `app/`; seçim kuralları `app/input/selection.ts` |
| 2.7 `SimWorker` → workerEntry + bridge | ⬜ | sırada |
| 2.8 modül state → WorldState | ⬜ | sırada (R1) |
| 2.9 shim temizliği | ⬜ | 2.6–2.8 sonrası |

Her adımda determinizm hash'i `7e6ce0bb4e380b16` sabit kaldı.

## Faz 3 ilerlemesi

| Adım | Durum | KPI |
|---|---|---|
| 3.1 AI ordu talebi + alay takviyesi | ✅ | 47→74 ordu, 3.4k→29.8k asker; ayrıca pathfinder 184s→8.3s |
| 3.2 Savaş döngüsü + fetih | ✅ | 60 yılda ownerChanges 0→46, savaş 0→sürekli; barış eşikleri gevşetildi |
| 3.3 Kuşatma döngüsü | ✅ | 30 yılda ownerChanges 0→58, tamamlanan kuşatma 0→15; isyancı bastırma eklendi |
| 3.4 Zafer koşulları | ✅ | throne y5 bedava → y15.5 (özgür şehir + 15 yıl), sovereignty y19 → y32.7 (liderlik şartı), conquest ölçülebilir |
| 3.5 Divan + HUD diff | ✅ | AI divanı açıyor (vergi/bina/asker), asker arzı manpower'a bağlandı (59.5k→23.1k), HUD 4 Hz tam rebuild → diff patch |
| 3.6/3.7 Barış toparlanması | ✅ | barışta yıkım/huzursuzluk düşer, refah ve manpower döner |
| 3.8/3.9 Tempo | ✅ | ateşkes 1080→360 gün, manpower dolumu %4.5→%7; muharebe 6→115, manpower 4-8%→%60-90 |


---

## Faz 3 özeti (tamamlandı)

| Adım | Ne yapıldı | Ölçülebilir sonuç |
|---|---|---|
| 3.1 | AI ordu talebi savaşa/kasaya bağlandı, takviye mevcut alaya | 44 → 74 ordu, 3.4k → 29.8k asker |
| — | `Pathfinder` bileşen indeksi (yan bulgu) | 30 yıllık sim **184 s → 8.3 s** |
| 3.2 | Agresifliğe bağlı savaş kapısı, barış eşikleri | 60 yılda el değişimi 0 → 46, savaş sürekli |
| 3.3 | Kuşatma döngüsü: emir tamamlama, yarıçap, grace, isyancı bastırma, yerel tehdit | 30 yılda el değişimi 0 → 58, tamamlanan kuşatma 0 → 15 |
| 3.4 | Taht = bağımsız özgür şehir, sovereignty liderlik şartı | throne y5 (bedava) → y59.7 · sovereignty y19 → y40.7 |
| 3.5 | Divan otomasyonu + asker arzı manpower'a bağlandı + HUD diff | asker 59.5k → 23.1k, HUD 4 Hz tam rebuild → patch |
| 3.6/3.7 | Barış toparlanması (yıkım/huzursuzluk/refah/manpower) | isyancı 8 → 2, unrest 18.3 → 4.8 |
| 3.8/3.9 | Ateşkes 1080 → 360 gün, manpower dolumu %4.5 → %7 | muharebe 6 → 115, manpower %4-8 → %60-90 |
| 2.9 | Faz-1 shim'leri silindi, `shared/types` → `data/` yasağı | determinizm bit-bit aynı (`696f872e…`) |
| 2.8 | Kurultay oturumları `world.councils`'e taşındı, `WORLD_VERSION 3 → 4` + `migrateSave()` | eski kayıtlar reddedilmiyor, yükseltiliyor; `verify` 9 adım |
| 2.7 | Tek kanonik adım `engine/sim/advance.ts`; worker + 6 harness aynı kodu kullanıyor | sistem sırası 6 yerden 1 yere indi, `run1 == run2` |
| 2.6 | `app/hotkeys.ts`: klavye çözücüsü saf fonksiyon, `Game` yalnız niyeti uygular | `hotkeyprobe` 19 kontrol, `verify` 10 adım |
| 2.6b | `game/` → `app/`, `persistence/` → `app/`, seçim kuralları `app/input/selection.ts` | 2 gerçek seçim bug'ı düzeldi; `selectionprobe` 23 kontrol |
| 2.5 | `ui/state/{store,uiState}.ts`; HUD saati/mod/drawer seçici abonelikte | 60 tick → 0 panel yeniden kurulumu (`hudprobe`) |
| 2.10b | Zorluk çarpanları gerçekten uygulanıyor; `peaceRecoveryDays` + `lastWarTick` (save v4→v5) | unrest 4.8 → 2.3, isyancı 7 → 3, `verify` 15 adım |
| 2.10 | Açılış dayanıklılığı: tipli `RenderInitError`, `FatalScreen` (TR/EN), `FrameLoop`, yıkımda `attempt()` | WebGL yoksa boş ekran yerine okunabilir ekran; `verify` 12 adım (4 boot modu + 11 `FrameLoop` kontrolü) |
| 2.11 | Kuşatma kilitlenmesi: kuşatmacı varlığı tek doğruluk kaynağı, tek atımlık `graceDays`, `claimantRealm` devri, `siegeLift`; `process.env` motor dışı (save v5→v6) | donan il **1.131 gün → 3,9 gün**; 15 yılda tamamlanan kuşatma **0 → 108**; `verify` 16 adım · benchmark 0015 |
| 2.12 | Asset Factory'de üretim bitti (ADR-0006): modeller `assets/kits.ts`, yazı `assets/font.ts`, arma `heraldry.ts` SVG, tek `banner.png` | `dist` **3.20 → 2.76 MB**; runtime canvas **0**; `assetprobe` 10 + `scene smoke` 12 kontrol; `verify` 18 adım · benchmark 0016 |
| 2.13 | Nehir geçişi: su bariyer, geçitler yer (`crossing`), kuşatma gaspı bitti, `MARCH_MAX_*` tek kaynak, save v6→v7 | ulaşılabilir vilayet çifti **%84,99 → %100,00**; geçitsiz derin nehirden geçen rota **5 → 0**; gasp **3/22 → 0/22**; `rivercrossingprobe` 7 kontrol; `verify` 19 adım · benchmark 0017 |
| R-0018 | Kıyı hattı: deniz gerçek su çizgisinde bitiyor, kumsal mesafe tabanlı; `Coastline.ts` tek kaynak | kıyı hatası **9,58 → 2,19 m**; kara üstünde su **0**; kapsama **4.782/4.782**, taşma **0**; nehir şeridi taşması **%85,6 → %8,3**; `scene smoke` 5 kıyı kontrolü; `verify` 20 adım · benchmark 0018 |

### 2.13 notu

- **Nehir artık bariyer, geçiş bir yer.** Derin + köprüsüz + geçitsiz nehir ordu için bloklu; geçit (8),
  köprü (2), gerekiyorsa feribot (18) var. Geçitler önce doğal dar noktalara konur, sonra
  `repairCrossings()` kapalı kalan her bölgeyi **en az yeni geçitle** ana karaya bağlar — ulaşılabilirlik
  bir kural, sezgisel değil.
- **Yürüyüş artık kuşatma tarafından gasp edilmiyor.** Yolu olan ordu, hedefi olmayan bir düşman
  oturağının yakınından geçerken kuşatmaya çevrilmiyor (`isPassingThrough`). "Ordu nehirde duruyor"
  şikâyetinin asıl nedeni buydu (kaleler ~30 birim aralıkla, gasp yarıçapı 16'ydı).
- **Oturaklar ordunun yürüyebildiği yerde.** 6 vilayet oturağı 70 m üstü zirvelerdeydi (biri dolu şehir);
  `MARCH_MAX_SLOPE`/`MARCH_MAX_HEIGHT` artık tek kaynak ve `chooseSeat` bunlara uyuyor.
- Çağrı yerleri: `Pathfinder.findPath` (yol olmayan sorgularda tembel onarım), `WorldGenerator`
  (yol/köprü fazından sonra bir kez). Detay: benchmark 0017.

### 2.11–2.12 notları

- **Kuşatma:** artık "kuşatma altında" durumunun tek sahibi duvarın dibindeki ordulardır. `a.siege`
  yalnızca ipucu; `claimantRealm` kuşatmayı hak eden alemi seçer, hak eden yoksa `siegeLift` olayıyla
  kaldırılır. Bir il en fazla `graceDays` (3 gün) ordusuz kalır — 30 yıllık simde ölçülen tavan bu.
- **Asset:** render katmanı mesh kurmuyor, doku boyamıyor. `scripts/assetprobe.ts` ve
  `scripts/smoke/scene.ts` bunu kalıcı olarak doğruluyor; `architecture-check.sh` iki yeni kuralla
  (`assets-not-generated`, `assets-no-canvas`) aynı sözleşmeyi koruyor. Detay: ADR-0006, benchmark 0016.

### Bilinen açık noktalar

- `conquest` 150 yılda tamamlanmıyor (en büyük alem ~%53). İstenirse `peaceMaxBorderClaims`
  veya barış eşikleri agresifleştirilerek kısaltılır — şu an bilinçli denge kararı.
- Faz 2.7–2.8 kaldı: `SimWorker` bölünmesi (`workerEntry` + `bridge/*` + `systemRegistry`) ve
  `WarCouncil.sessions` / `CombatResolver.startOrg` modül state'inin `WorldState`'e taşınması.
  İkisi de çağrı sırası/determinizm açısından en riskli adımlar; sırayla ve tek commit'te yapılmalı.
- `InfoBoxPanel.refresh()` hâlâ 0.5 sn'de bir imza karşılaştırıyor (Faz 2.5b devamı).
- `playerGraceDays` ve `aiWarArmyBonus` tanımlı ama kullanılmıyor — AI ordu talebi işine ait.
- `bootcheck` gerçek GPU çalıştırmıyor: shader derleme yolu sahte GL'de atlanıyor. Donanımda
  derleme hatası olursa artık boş ekran değil "3B görünüm yanıt vermiyor" uyarısı görünür.
- Eski kapı `bash -c "… | tail"` kullandığı için `pipefail` kaybediyordu; **var olmayan**
  `scripts/simprobe.ts` uzun süre "✓" göründü. Artık `run_ts` gerçek çıkış kodunu döndürüyor
  (doğru dosya: `scripts/siegeprobe.ts`).
