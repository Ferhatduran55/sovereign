# Aktif Durum

> Bu dosya **yaşayan** kayıttır: her faz/adım sonunda güncellenir. Yeni bir oturum/ajan önce burayı
> okur, sonra `AGENTS.md` ve ilgili skill dosyasına geçer.

**Son güncelleme:** 2025-12-08
**Aktif faz:** Faz 1 — veri/denge çıkarımı (tamamlandı) → **Faz 2'ye hazır**
**Branch:** `arena/d7b76e83-sovereign`

---

## Faz durumu

| Faz | Kapsam | Durum | Kapı |
|---|---|---|---|
| 0 | AGENTS.md, skills, ADR, verify/determinism/arch, baseline | ✅ **Tamam** | `verify` PASS |
| 1 | Veri & denge çıkarımı (registry, `data/`, `content/balance/`) | ✅ **Tamam** | hash `7e6ce0bb…` aynı |
| 2 | Dizin/katman refactor'ü (shared, render, ui, app, sim) | ⏭ Sıradaki | hash aynı + arch PASS |
| 3 | 5 oynanış hamlesi + P1 | ⬜ Bekliyor | KPI hedefleri |

## Faz 0 çıktıları

| Dosya | Amaç |
|---|---|
| `AGENTS.md` | Bağlayıcı sözleşme: katmanlar, determinizm, standartlar, doğrulama |
| `.agents/skills/balance-and-simulation.md` | Harness kullanımı + KPI tablosu + protokol |
| `.agents/skills/architecture-boundaries.md` | Karar ağacı, veri akışı, taşıma prosedürü, arch kuralları |
| `.agents/skills/data-driven-assets.md` | Birim/bina/olay/denge ekleme akışı, registry, save migrasyonu |
| `docs/adr/0001…0005` + README | UI modeli, shared yönü, data/balance ayrımı, sistem registry, determinizm |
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
| R2 | `types/protocol.ts` → `engine/sim/WorldState` ters bağımlılığı | **Açık** — arch'ta allowlist'li, ADR-0002 | Faz 2.1 |
| R3 | `ClientWorld` yanlış katmanda (`engine/render/`, sıfır three.js) | Açık | Faz 2.3 |
| R4 | HUD 4 Hz tam DOM rebuild | Açık (ölçülmedi, algısal) | Faz 2.5 + 3.9 (ADR-0001) |
| R5 | `engine/util/NameGenerator.rollName()` sim içinde `Math.random` kullanıyor | **Kabul edildi** (yalnız UI zar atma; sim çağırmıyor) | ADR-0005 allowlist |
| R6 | `WORLD_VERSION` katı — her state değişikliği eski kayıtları öldürür | Açık | Faz 1/2'de her state değişikliğinde `migrate()` + versiyon artışı |
| R7 | Denge sabitleri hâlâ sistem dosyalarında (12 konum) | Açık | Faz 1 |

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
