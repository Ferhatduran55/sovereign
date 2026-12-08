# Uygulama Planı: Oyun-Merkezli Mimari, Veri Katmanı ve Ajan Altyapısı

**Durum:** Onay bekliyor (hiçbir dosya taşınmadı)
**Branch:** `arena/d7b76e83-sovereign`
**Ön koşul rapor:** [`docs/oyun-iyilestirme-analizi.md`](../oyun-iyilestirme-analizi.md)

---

## 0. Yönetici özeti

Kod tabanı bu 4 sütun için **sanıldığından daha iyi durumda**: `engine/` katmanı zaten DOM/React'e
dokunmuyor, simülasyon deterministik ve worker'a izole, `tsc` strict + `noUnusedLocals` açık.
Sorun "kirli kod" değil, **sınırların yazılı olmaması** ve **verinin mantığın içine gömülü olması**.

Denetimde öne çıkan 5 gerçek:

| # | Bulgu | Kanıt | Sonuç |
|---|---|---|---|
| 1 | `engine/sim`, `engine/combat`, `engine/map`, `engine/util` **sıfır** DOM/React/window/localStorage referansı içeriyor | grep taraması | Katman disiplini fiilen var → ADR'ye yazıp CI'da kilitlersek korunur |
| 2 | **`src/types` katmanı engine'e bağımlı** (ters bağımlılık) | `types/protocol.ts:7` → `engine/sim/WorldState` | Refactor'ün ilk gerçek işi bu: `WorldState` tipini `shared/`e taşı |
| 3 | `ClientWorld` (1.5k satırlık client mirror) `engine/render/` altında ama **sıfır** three.js/DOM kullanıyor | `ClientWorld.ts` import listesi | Yanlış katmanda: `engine/bridge/`e taşınacak (sim'e ait, render'a değil) |
| 4 | UI **gerçek React değil**: 2.762 satır imperatif DOM, React yalnızca 8 satırlık kabuk (`App.tsx`) | `createRoot` tek kullanım | "Thin React layer" kararı **ADR-001** olarak netleşmeli (aşağıda 3 seçenek) |
| 5 | Delta diffing maliyeti **2.8 ms/sim-saniye** (307 vilayet + 18 ordu, `JSON.stringify`); HUD ise saniyede 4 kez komple yeniden kuruluyor | ölçüm (`scripts/_bench.ts`, geçici) | Perf önceliği **netcode değil UI**: sütun 3'ün "GC/alloc" maddesi burada gerçekten para ediyor |

Bir de denetimde çıkan **bonus hata**: `WarCouncil.sessions` ve `CombatResolver.startOrg` modül
seviyesinde `Map` — kayıt/yükleme sonrası Kurultay oturumları kayboluyor (`chooseDoctrine` null
döner) ve "shattered" yargısı yanlış hesaplanıyor. Faz 2'de state'e taşınacak (bu aynı zamanda
determinizm kuralının ilk somut ihlali).

---

## 1. Mevcut durum denetimi (4 sütun)

### Sütun 1 — Ajan bağlamı / koordinasyon
| VAR | EKSİK |
|---|---|
| `docs/oyun-iyilestirme-analizi.md` (ölçümlü rapor) | `AGENTS.md`, `SKILLS`, ADR yok |
| `scripts/` headless harness (`simcheck/simprobe/victoryprobe/armyprobe`) | Tek komutla "doğrula" kapısı yok (`verify.sh`) |
| `tsc` strict, build 3.4 sn | Determinizm regresyon testi yok (aynı seed → aynı state kanıtı) |
| — | Faz durumu / aktif iş kaydı (context continuity) yok |

### Sütun 2 — Oyun-merkezli mimari
| VAR | EKSİK |
|---|---|
| `engine/{sim,combat,map,util,render,audio}` ayrımı | `render/` motorun içinde, `ui/` ile `game/` karışık |
| Worker + delta netcode çalışıyor | `SimWorker.ts` (507 satır) = mesaj hattı + tick orkestrasyonu + 20 komut handler'ı + kayıt + sandbox |
| Deterministik RNG (`Rng`, `rngState` state'te) | Modül seviyesi gizli state (`sessions`, `startOrg`) |
| — | Sistem kayıt mekanizması yok: yeni mekanik = `SimWorker.daily()`'yi düzenlemek |
| — | `types/protocol.ts` → `engine` ters bağımlılığı |

### Sütun 3 — Veri odaklı tanımlar / bellek
| VAR | EKSİK |
|---|---|
| `types/*` içinde bazı tablolar (`UNIT_STATS`, `CULTURE_PROFILE`, `EDICT_DEFS`, `DOCTRINES_BY_CONTEXT`) | Bunlar **sistem dosyalarının içinde** (`ArmyTemplate.ts`, `types/diplomacy.ts`) |
| Ölçülmüş perf tabanı (aşağıda §4) | Denge sabitleri gömülü: `AISystem.ts:131/152/161`, `CombatResolver.ts:97/471`, `EconomySystem.ts:27-48` |
| | Registry yok (id → definition, init doğrulaması) |
| | Zorluk seviyesi tek çarpan (`DIFF_AI`) |

**Gömülü denge sabitleri (envanter — Faz 1'de çıkarılacak):**

| Dosya:satır | Sabit | Örnek |
|---|---|---|
| `AISystem.ts:131` | savaş ilan şansı | `0.1 + aggression*0.14`, `day > 60` |
| `AISystem.ts:152-153` | ordu talebi | `2 + prov/14 + savaş` , `gold > 260` |
| `AISystem.ts:161` | yatırım sıklığı | `gold > 350`, `chance(0.4)` |
| `AISystem.ts:193` | düşünme aralığı | `int(40,90)` tick |
| `AISystem.ts:108` | barış eşikleri | `ws<-22`, `exhaustion>62`, `age>4800` |
| `CombatResolver.ts:471-472` | kuşatma süresi | `20 + fort*18 + garrison/25`, `clamp(0.4,3)` |
| `CombatResolver.ts:97` | arazi savunma modu | mountain 0.25 / hills 0.15 / forest 0.1 |
| `EconomySystem.ts:27-48` | vergi/heat/rejenerasyon | `f=0.07`, `heat+=6`, `cap = 55 + dev*4 …` |
| `EconomySystem.ts:10` | bina maliyeti | `90 * (lvl+1)^1.4` |
| `WorldState.ts:167` + `:205` | zorluk | `DIFF_AI = {easy:0.8 … brutal:1.5}` |
| `WorldState.ts:366-376` | zafer eşikleri | `%60 score`, `5 yıl`, `150 yıl` |
| `SupplySystem.ts` | ikmal/attrition | `0.0006`, `0.026`, `0.005` |

### Sütun 4 — Oynanış/denge
Rapor hazır, 5 hamle + P1–P3 listeli. Bu planda Faz 3 olarak, artık **config üzerinden** uygulanacak.

---

## 2. Hedef mimari

### 2.1 Dizin ağacı

```
sovereign/
├─ AGENTS.md                       ← YENİ  (ajan sözleşmesi)
├─ .agents/skills/                 ← YENİ  (modüler ajan rehberleri)
│  ├─ balance-and-simulation.md
│  ├─ architecture-boundaries.md
│  └─ data-driven-assets.md
├─ docs/
│  ├─ adr/                         ← YENİ  (0001…, README index, template)
│  ├─ status/current-phase.md      ← YENİ  (yaşayan faz durumu)
│  ├─ benchmarks/                  ← YENİ  (faz öncesi/sonrası KPI kayıtları)
│  ├─ plans/0001-*.md              ← bu doküman
│  └─ oyun-iyilestirme-analizi.md
├─ scripts/                        ← VAR   (+ verify.sh, determinism.ts)
├─ src/
│  ├─ shared/                      ← YENİ  (hiçbir şeye bağımlı olmayan çekirdek)
│  │  ├─ types/{world,entities,config,diplomacy,events,worldState}.ts
│  │  ├─ protocol.ts               (worker ⇄ main sözleşmesi)
│  │  ├─ util/{math,rng,names}.ts
│  │  └─ i18n/{index,locales/{en,tr}}.ts
│  ├─ data/                        ← YENİ  (saf veri, kod yok)
│  │  ├─ units.ts  cultures.ts  buildings.ts  edicts.ts  doctrines.ts
│  │  ├─ emblems.ts  victory.ts  worldGen.ts
│  │  └─ registry.ts               (typed id → def + init doğrulaması)
│  ├─ engine/                      ← deterministik çekirdek (DOM yasak)
│  │  ├─ sim/
│  │  │  ├─ state/{world,context}.ts        (WorldState.ts'den)
│  │  │  ├─ rules/{victory,queries,modifiers}.ts
│  │  │  ├─ systems/                        (mevcut sim/* + combat/*)
│  │  │  │  ├─ economy.ts  supply.ts  diplomacy.ts  dynasty.ts
│  │  │  │  ├─ governance.ts  couriers.ts  settlements.ts  ai.ts  warCouncil.ts
│  │  │  │  └─ combat/{army,battle,siege,units}.ts
│  │  │  ├─ map/{generator,pathfinder,heightfield,borders}.ts
│  │  │  ├─ bridge/{clientWorld,delta,commands,sandbox}.ts
│  │  │  ├─ registry/{systemRegistry,definitionRegistry}.ts
│  │  │  ├─ save/{serialize,migrate,version}.ts
│  │  │  └─ workerEntry.ts                  (eski SimWorker.ts, sadece plumbing)
│  │  └─ content/
│  │     ├─ balance/{balance,economy,combat,siege,ai,difficulty}.ts   ← YENİ
│  │     └─ presets/{armyFormation,camera}.ts
│  ├─ render/                      ← YENİ  (görsel + giriş; DOM serbest)
│  │  ├─ scene/{sceneManager,terrain/*,water,arrows,cityInterior}.ts
│  │  ├─ assets/{assetFactory,crest,palette}.ts
│  │  ├─ camera/controller.ts
│  │  └─ audio/soundEngine.ts
│  ├─ ui/                          ← sunum katmanı
│  │  ├─ runtime/                  (mevcut imperatif widget'lar — taşınır)
│  │  │  ├─ hud/…  panels/…  modals/…
│  │  ├─ state/{store,selectors,subscriptions}.ts   ← YENİ (diff-tabanlı abonelik)
│  │  ├─ format.ts
│  │  └─ GameApi.ts                (konumu ui/ kökünde kalır)
│  ├─ app/                         ← YENİ  (orkestrasyon; React burada)
│  │  ├─ Game.ts                   (eski game/Game.ts, ~250 satıra iner)
│  │  ├─ input/{pointer,keyboard,marquee}.ts
│  │  ├─ persistence/saveManager.ts
│  │  └─ App.tsx  main.ts
│  └─ styles/index.css
├─ tests/                          ← YENİ  (Faz 0'da determinizm + KPI eşik testleri)
└─ index.html  vite.config.ts  package.json
```

### 2.2 Mevcut dosyaların birebir eşlemesi

| Şu an | Hedef | Not |
|---|---|---|
| `src/types/world.ts` `entities.ts` `config.ts` `diplomacy.ts` `events.ts` | `src/shared/types/*` | mekanik taşıma |
| `src/types/protocol.ts` (WorldState hariç) | `src/shared/protocol.ts` | ters bağımlılık kesilir |
| `WorldState` **tipi** (`engine/sim/WorldState.ts` içinden) | `src/shared/types/worldState.ts` | **ADR-002**, döngü kırılır |
| `src/engine/util/math.ts` | `src/shared/util/math.ts` | `Rng`, `hashString`, `clamp` |
| `src/engine/util/NameGenerator.ts` | `src/shared/util/names.ts` | deterministik isim tabloları |
| `src/i18n/*` | `src/shared/i18n/*` | saf veri + format |
| `src/engine/sim/WorldState.ts` | `sim/state/world.ts` + `sim/rules/{victory,queries,modifiers}.ts` | 382 satır → 3 dosya |
| `src/engine/sim/SimWorker.ts` (507) | `sim/workerEntry.ts` + `sim/bridge/{delta,commands,sandbox}.ts` + `sim/registry/systemRegistry.ts` | 4 parça |
| `src/engine/sim/{AISystem,EconomySystem,DiplomacySystem,DynastySystem,VassalGovernance,SupplySystem,CourierSystem,SettlementSystem}.ts` | `sim/systems/*.ts` | isim standardı: `ai.ts`, `economy.ts`, `diplomacy.ts`, `dynasty.ts`, `governance.ts`, `supply.ts`, `couriers.ts`, `settlements.ts` |
| `src/engine/combat/ArmyManager.ts` | `sim/systems/combat/army.ts` | |
| `src/engine/combat/ArmyTemplate.ts` | `sim/systems/combat/units.ts` (**sadece kurallar**) + `data/units.ts` + `data/cultures.ts` | tablolar ayrılır |
| `src/engine/combat/CombatResolver.ts` (521) | `sim/systems/combat/battle.ts` + `siege.ts` | |
| `src/engine/combat/WarCouncil.ts` | `sim/systems/combat/warCouncil.ts` + oturumlar `state/`e | determinizm düzeltmesi |
| `src/engine/map/*` | `sim/map/*` | `generator.ts` Faz 2.6'da 3 parçaya ayrılır (terrain / provinces / settlements) |
| `src/engine/render/ClientWorld.ts` | `sim/bridge/clientWorld.ts` | **render değil**: zero three.js (bulgu #3) |
| `src/engine/render/{SceneManager,TerrainShader,TerrainMeshBuilder,WaterAndWeather,CityInteriorView,CampaignArrows,AssetFactory,RTSCameraController}.ts` | `src/render/scene/*`, `render/assets/*`, `render/camera/*` | |
| `src/engine/audio/SoundEngine.ts` | `src/render/audio/soundEngine.ts` | |
| `src/game/Game.ts` (635) | `src/app/Game.ts` (~250) + `app/input/{pointer,keyboard,marquee}.ts` + `app/persistence/saveManager.ts` | |
| `src/persistence/SaveManager.ts` | `src/app/persistence/saveManager.ts` + `sim/save/*` | depo (IndexedDB) ≠ format |
| `src/ui/*` | `src/ui/runtime/*` (aynı isimler) | davranış aynı, yol değişir |
| `src/ui/format.ts` | `src/ui/format.ts` | yerinde kalır (sunum) |
| `src/App.tsx` `src/main.ts` | `src/app/App.tsx` `src/app/main.ts` | `index.html` tek satır güncellenir |
| `src/index.css` | `src/styles/index.css` | |
| `src/types/*` (boş kalır) | **silinir** (Faz 2 sonu) | shim'ler kaldırılır |

> **`git mv` + tek "import rewrite" commit'i** kuralı: her alt adımda önce `git mv` (diff = rename),
> sonra `import` düzeltmeleri ayrı commit → `git log --follow` çalışmaya devam eder, geri alma tek
> `git revert` ile olur.

### 2.3 Katman sözleşmesi (CI'da kilitlenecek)

```
shared/  ──▶ hiçbir şey (yalnızca tip + saf util)      izin: pür, DOM yok, import yok
data/    ──▶ shared                                    izin: saf veri + registry
engine/  ──▶ shared, data                              YASAK: react, react-dom, ui/, app/, render/
ui/      ──▶ shared, data, engine (yalnız read-only)   YASAK: render/ (sahne), app/
render/  ──▶ shared, data, engine (read-only)          YASAK: ui/ (döngü olmasın), app/
app/     ──▶ her şey (orkestratör)                     — kompozisyon kökü
```

Denetim aracı: `scripts/architecture-check.sh` (grep tabanlı, ~20 satır) → `verify.sh` içinde.
İhlal örneği: `engine/` altında `from 'react'` veya `document.` görülürse **fail**.

---

## 3. Veri katmanı tasarımı

### 3.1 Registry deseni

```ts
// src/data/registry.ts
export interface Def { readonly id: string }

export function createRegistry<D extends Def>(defs: readonly D[], kind: string) {
  const map = new Map<string, D>();
  for (const d of defs) {
    if (map.has(d.id)) throw new Error(`[${kind}] duplicate id: ${d.id}`);
    map.set(d.id, d);
  }
  return {
    get: (id: string): D => { const d = map.get(id); if (!d) throw new Error(`[${kind}] unknown id: ${id}`); return d; },
    has: (id: string): boolean => map.has(id),
    all: (): readonly D[] => defs,
    ids: (): string[] => [...map.keys()],
  };
}
```

Kullanım anı: **uygulama açılışında** (worker `boot()`), `validateDefinitions()` çalışır →
eksik referans (ör. `units.ts`'te olmayan `UnitType`, `edicts`'te olmayan `BuildingId`) oyunu
başlatmaz, konsola net hata verir. Böylece veri hatası runtime'da "sessiz NaN" olmaz.

### 3.2 Örnek: `data/units.ts` (bugün `ArmyTemplate.ts` içinde gömülü)

```ts
// src/data/units.ts  — saf veri, mantık yok
import type { UnitType } from '../shared/types/entities';
export interface UnitDef extends Def {
  readonly id: UnitType;
  readonly attack: number; readonly defense: number; readonly speed: number;
  readonly costPer100: number; readonly upkeepPer100: number;
  readonly ranged: boolean; readonly mounted: boolean; readonly siege: boolean;
  readonly defaultLine: BattleLine; readonly recon: number;
  readonly icon: string;                    // UI ikonu da veriden gelir
}
export const UNITS: readonly UnitDef[] = [
  { id: 'spear', attack: 7, defense: 12, speed: 0.95, costPer100: 35, upkeepPer100: 1.2,
    ranged: false, mounted: false, siege: false, defaultLine: 'center', recon: 0.1, icon: '🔱' },
  … 5 kayıt daha
];
```

### 3.3 Örnek: `content/balance/siege.ts` (bugün `CombatResolver.ts:471` içinde)

```ts
// src/engine/content/balance/siege.ts
export interface SiegeBalance {
  readonly baseDays: number; readonly fortDaysMul: number; readonly garrisonDaysDiv: number;
  readonly powerFloor: number; readonly powerCap: number;
  readonly assaultRateMul: number; readonly abandonEnemyRadius: number;
}
export const SIEGE: SiegeBalance = {
  baseDays: 20, fortDaysMul: 18, garrisonDaysDiv: 25,   // ← Faz 3.2'de burada değişecek
  powerFloor: 0.4, powerCap: 3, assaultRateMul: 1.9, abandonEnemyRadius: 26,
};
```

`CombatResolver` artık `100 / (SIEGE.baseDays + fort * SIEGE.fortDaysMul + garrison / SIEGE.garrisonDaysDiv)`
okur. **Hiçbir sistem dosyası değişmeden** kuşatma süresi tune edilebilir.

### 3.4 Örnek: `content/balance/difficulty.ts` (bulgu: bugün tek çarpan)

```ts
export interface DifficultyProfile {
  readonly aiGoldStart: number; readonly aiIncomeMul: number; readonly aiManpowerMul: number;
  readonly aiAggression: number; readonly aiThinkTicks: readonly [number, number];
  readonly aiPeaceThreshold: number; readonly playerUpkeepMul: number;
  readonly playerGraceDays: number;
}
export const DIFFICULTY: Record<Difficulty, DifficultyProfile> = {
  easy:   { aiGoldStart: 0.8, aiIncomeMul: 0.85, aiManpowerMul: 0.85, aiAggression: 0.75, aiThinkTicks: [70, 120], aiPeaceThreshold: -12, playerUpkeepMul: 0.9,  playerGraceDays: 240 },
  normal: { aiGoldStart: 1.0, aiIncomeMul: 1.0,  aiManpowerMul: 1.0,  aiAggression: 1.0,  aiThinkTicks: [40, 90],  aiPeaceThreshold: -22, playerUpkeepMul: 1.0,  playerGraceDays: 150 },
  hard:   { … }, brutal: { … },
};
```

### 3.5 Ne nereden çıkacak (özet tablo)

| Şu anki konum | Yeni konum | Tür |
|---|---|---|
| `ArmyTemplate.ts` `UNIT_STATS` | `data/units.ts` | tanım |
| `ArmyTemplate.ts` `CULTURE_PROFILE` | `data/cultures.ts` | tanım (atk/def/roster/income) |
| `types/diplomacy.ts` `EDICT_DEFS` | `data/edicts.ts` | tanım + etki tablosu |
| `types/diplomacy.ts` `DOCTRINES_BY_CONTEXT` | `data/doctrines.ts` | tanım |
| `CityInteriorView.ts` `CITY_BUILDINGS` | `data/buildings.ts` (`BUILDINGS` ile birleşik) | tanım |
| `types/config.ts` `EMBLEMS/BANNER_*` | `data/emblems.ts` | görsel tanım |
| `AISystem.ts` sihirli sayılar | `content/balance/ai.ts` | denge |
| `CombatResolver.ts` terrain/siege | `content/balance/combat.ts` + `siege.ts` | denge |
| `EconomySystem.ts` vergi/rejenerasyon/bina | `content/balance/economy.ts` | denge |
| `WorldState.ts` `DIFF_AI`, zafer eşikleri | `content/balance/difficulty.ts` + `data/victory.ts` | denge |
| `TerrainShader.ts` `MAP_MODES` | `render/scene/mapModes.ts` | görsel sabit |
| `RTSCameraController.ts` `TIER_LIMITS` | `content/presets/camera.ts` | ayar |

**Kural:** `data/` = "oyun dünyasında var olan şey" (birim, bina, kültür), `content/balance/` =
"sayısal denge" (süre, çarpan, eşik). İkisi ayrı, çünkü biri içerik biri tuning.

---

## 4. Bellek/performans: ölçüm öncelikleri

Ölçtüklerim (307 vilayet, 18 ordu, seed 123456):

| Yol | Maliyet | Değerlendirme |
|---|---|---|
| Delta diffing (`JSON.stringify` × 307 + 18) | **0.28 ms/tick → 2.8 ms/sim-sn** | 5× hızda ~14 ms/sn. **Kabul edilebilir**, düşük öncelik |
| HUD `clear()` + yeniden DOM (4 Hz, `HudOverlay.update`) | ölçülmedi ama tüm `topLeft` alt ağacı | **Asıl GC/algı maliyeti** → Faz 2.5 / 3.5 |
| `InfoBoxPanel.refresh` (0.5 sn'de bir imza değişimi) | aynı panel yeniden çizimi | Faz 2.5 |
| Sim tick (0.4 ms/gün → 40 yıl 6.2 sn) | 10 TPS × 0.4 ms/gün ≈ ihmal edilebilir | iyi |

Yani sütun 3'ün "per-tick allocation" maddesi **UI'da** uygulanacak: `ui/state/store.ts` +
`selectors` ile yalnız değişen alan güncellenir (`el.textContent !== v` kontrolü), HUD tam
yeniden kurulmaz. Netcode tarafında **mikro-optimizasyon önerilmiyor** (ölçüm göstermiyor);
yalnızca Faz 3'te "dirty-flag" isteğe bağlı iyileştirme olarak not edilir.

---

## 5. Ajan altyapısı (`AGENTS.md`, `.agents/skills/`, ADR)

### 5.1 `AGENTS.md` taslağı (bölüm başlıkları)

1. **Ne bu proje** — tarayıcıda çalışan 3D grand strategy; sim worker'da, render main thread'de.
2. **Zorunlu katman sınırları** — §2.3 tablosu; ihlal örnekleri (kırmızı çizgiler).
3. **Determinizm garantileri** — `Math.random()` yasak (sim'de), `Date.now()` yasak, Map/Set
   iterasyonuna dayalı sıralama yasak, tüm mutable sim state `WorldState` içinde; modül seviyesi
   `let`/`Map` **sim'de yasak**. Kayıt formatı değişince `WORLD_VERSION` + `migrate()` zorunlu.
4. **Kod standartları** — strict TS, `noUnusedLocals`, fonksiyon ≤ ~80 satır, sistem dosyası
   ≤ ~400 satır, yeni mekanik = yeni sistem dosyası + registry kaydı (mevcut dosyayı şişirmek yasak).
5. **Doğrulama kapısı** — her commit sonrası: `npm run verify` (tsc → build → architecture-check →
   determinism → simcheck → simprobe → victoryprobe → armyprobe). KPI regresyonu varsa tablo
   `docs/benchmarks/`'a yazılır.
6. **Veri ekleme akışı** — `data/*` düzenle → `validateDefinitions()` geç → `npm run verify`.
7. **Commit/PR disiplini** — atomic commit, tek mantıksal değişiklik, `git mv` ayrı commit.
8. **Yasaklar listesi** — `engine/`de React/DOM, `ui/`de sahneyi mutasyona uğratmak,
   sim'de `performance.now()` (render'da serbest), doğrudan `localStorage`.

### 5.2 `.agents/skills/`

| Dosya | İçerik |
|---|---|
| `balance-and-simulation.md` | 4 harness komutu + argümanları, KPI hedef tablosu (§6.4), taban çizgisi sayıları, "değişiklik → ölçüm → kayıt" protokolü, determinizm testi |
| `architecture-boundaries.md` | katman şeması, izin matrisi, yasak import'lar, "hangi iş hangi katmana" karar ağacı, `verify.sh` mimari kontrolü |
| `data-driven-assets.md` | yeni birim/bina/olay/denge ekleme adımları (3 örnek diff ile), registry doğrulama, `data` vs `content/balance` ayrımı, i18n anahtarı zorunluluğu (TR+EN birlikte) |

### 5.3 ADR + yaşayan durum

```
docs/adr/README.md                 index + format kuralı (MADR kısaltılmış)
docs/adr/template.md
docs/adr/0001-ui-reactivity-model.md        ← onayına sunulan karar (§7)
docs/adr/0002-shared-types-direction.md     ← types→engine ters bağımlılığının kesilmesi
docs/adr/0003-data-vs-balance-split.md      ← data/ ile content/balance/ ayrımı
docs/adr/0004-system-registry.md            ← yeni mekanik = kayıtlı sistem
docs/adr/0005-determinism-contract.md       ← sim'de yasak API'ler + determinizm testi
docs/status/current-phase.md       ← "Faz X, adım Y, son doğrulama çıktısı, açık riskler"
```

Her faz sonunda `current-phase.md` güncellenir → bir sonraki oturum/ajan sıfırdan bağlam kurmaz.

### 5.4 `scripts/verify.sh` (tek kapı)

```
1. npx tsc --noEmit
2. npm run build              → bundle boyutu (kaydedilir)
3. scripts/architecture-check.sh   → katman ihlali grep'i
4. npx tsx scripts/determinism.ts  → 2× 5 yıl, final state hash eşit mi
5. npx tsx scripts/simcheck.ts 30 …  → KPI'lar tabloya
6. npx tsx scripts/simprobe.ts / victoryprobe / armyprobe
7. → docs/benchmarks/<tarih>-<faz>.md otomatik yaz
```

`determinism.ts` (Faz 0'da eklenecek, ~40 satır): aynı seed ile iki kez 5 yıl koşar,
`JSON.stringify(world)` sha256'sını karşılaştırır. Bu test `Math.random`, Map sıralaması,
modül state'i gibi sızıntıları anında yakalar — refactor sırasında **en değerli güvenlik ağı**.

---

## 6. Faz planı

### Genel kurallar (her faz için)
- Faz sonunda **4 komut + tsc + build** yeşil; KPI tablosu `docs/benchmarks/`a yazılır.
- Her commit atomic ve reverte edilebilir; `git mv` ile içerik değişikliği **asla** aynı commit'te olmaz.
- Faz 1 sonuna kadar **davranış değişmez**: simülasyon çıktısı bit-birebir aynı olmalı
  (`determinism.ts` + `simcheck` KPI'ları aynı). Bu, refactor'ün doğruluk kanıtıdır.

### Faz 0 — Ajan altyapısı (kod davranışı değişmez)
| Adım | Commit | İçerik |
|---|---|---|
| 0.1 | `docs: add AGENTS.md contract` | §5.1 |
| 0.2 | `docs: add agent skills` | 3 skill dosyası |
| 0.3 | `docs: add ADR scaffolding + status` | §5.3, ADR 0001–0005 ilk halleri (0001 onaylı karar) |
| 0.4 | `chore: add verify + determinism harness` | `verify.sh`, `architecture-check.sh`, `determinism.ts`, `package.json` script'leri |
| 0.5 | `docs: record baseline benchmark` | bugünkü KPI'lar (rapor §1 tablosu) |

**Kapı:** `npm run verify` tek komutta geçer; determinizm testi **geçmeli** (bugün geçer mi?
`startOrg`/`sessions` modül state'i yüzünden ilk koşumda evet, ikinci boot'ta farklı olabilir — test
bunu ortaya çıkarırsa Faz 2'de düzeltilecek şekilde "known-issue" olarak işaretlenir).
**Süre:** ~yarım gün. **Risk:** yok (yalnız doküman + script).

### Faz 1 — Veri/denge çıkarımı (davranış aynı, shim'li)
| Adım | Commit | İçerik |
|---|---|---|
| 1.1 | `feat(data): registry + definition validation` | `data/registry.ts`, `validateDefinitions()` (dev-only assert) |
| 1.2 | `refactor(data): extract units + cultures` | `data/units.ts`, `data/cultures.ts`; `ArmyTemplate.ts` bunlardan okur (**eski export'lar shim olarak korunur**) |
| 1.3 | `refactor(data): extract buildings + edicts + doctrines` | `data/buildings.ts`, `edicts.ts`, `doctrines.ts` |
| 1.4 | `refactor(balance): ai constants` | `content/balance/ai.ts`; `AISystem` sabitleri okur |
| 1.5 | `refactor(balance): combat + siege constants` | `content/balance/{combat,siege}.ts` |
| 1.6 | `refactor(balance): economy + supply constants` | `content/balance/{economy,supply}.ts` |
| 1.7 | `refactor(balance): difficulty profile + victory thresholds` | `difficulty.ts`, `data/victory.ts` |

**Kapı:** `determinism.ts` **birebir aynı hash**; `simcheck` KPI'ları ±0.
**Süre:** 1–2 gün. **Risk:** orta-düşük — değerler birebir kopyalanmazsa denge kayar; bu yüzden
her adımda KPI karşılaştırması zorunlu. **Geri alma:** tek dosya revert (shim'ler sayesinde).
**Kazanç:** Faz 3'teki tüm denge işi artık sistem dosyasına dokunmadan yapılabilir.

### Faz 2 — Dizin ve katman refactor'ü (davranış aynı)
| Adım | Commit | İçerik | Risk |
|---|---|---|---|
| 2.1 | `refactor(shared): move types + break cycles` | `types/*` → `shared/`; `WorldState` tipi `shared/types/worldState.ts`; `protocol.ts` temizlenir | **yüksek** (117 import) — alias `@shared` ile tek geçiş |
| 2.2 | `refactor(shared): move util + i18n` | `util/math`, `names`, `i18n/*` | düşük |
| 2.3 | `refactor(engine): move ClientWorld to bridge` | bulgu #3 düzeltmesi | düşük |
| 2.4 | `refactor(render): extract render/ layer` | `engine/render/*` → `render/scene|assets|camera`, `audio` | orta |
| 2.5 | `refactor(ui): split runtime + add state store` | `ui/runtime/*` taşınır; `ui/state/store.ts` + HUD diff-tabanlı güncelleme | orta (**ölçülebilir kazanç**) |
| 2.6 | `refactor(app): split Game orchestrator + input` | `Game.ts` 635 → ~250 + `app/input/*` + persistence | orta |
| 2.7 | `refactor(sim): split worker + system registry` | `workerEntry` + `bridge/*` + `systemRegistry` (çağrı sırası **korunur**) | **yüksek** |
| 2.8 | `fix(sim): move module state into WorldState` | `sessions`, `startOrg` → state; kayıt sonrası Kurultay düzelir | orta |
| 2.9 | `chore: remove shims + enable architecture-check` | `types/` silinir, `verify.sh` mimari kapısı zorunlu | düşük |

**Kapı:** tsc/build/architecture-check yeşil; `determinism.ts` aynı hash; KPI ±0; **HUD FPS ölçümü**
(2.5 sonrası: `requestAnimationFrame` jank sayacı, önce/sonra).
**Süre:** 3–4 gün. **Risk:** en yüksek faz. Azaltma: adım başına tek commit + alias + her adımda
`verify.sh`; 2.1 ve 2.7 tek başına birer oturum.
**Not:** Faz 2.7'de `systemRegistry` çağrı sırası **aynen** korunmazsa denge kayar → ADR-0004'te
sıra tablosu zorunlu, determinizm testi bunu yakalar.

### Faz 3 — Oynanış: 5 hamle + P1 (rapor)
| Adım | Commit | İçerik | Hedef KPI |
|---|---|---|---|
| 3.1 | `feat(ai): dynamic army demand + reinforce` | `balance/ai.ts`: barışte `2+prov/20`, savaşta `4+prov/10`, altın>3×gelir → ekstra; mevcut alayları `recruitUnits` ile doldur | ordu/manpowerMax %20–45 → %60–80 |
| 3.2 | `feat(combat): siege pacing aligned with peace timer` | `balance/siege.ts` yeniden tune; AI'da kuşatma kilidi (`abandonEnemyRadius`); barış eşiği 480→900 gün (config) | tamamlanan kuşatma 0/12 → >%70 |
| 3.3 | `feat(diplomacy): occupation→annexation + war goals` | işgal sayacı, N ay elde tutma → `owner`; barış masasında hedef vilayet; `claim` alanı | el değiştiren vilayet/10 yıl: %1 → %8–15 |
| 3.4 | `fix(worldgen): neutral throne placement` | taht adaylarından `realmStarts` çıkarılır, `owner=-1` + guard garrison | `throne` zaferi 5 yıl → 25–60 yıl |
| 3.5 | `feat(ui): divan recommendations panel` | `ui/state` + kurallı öneri üreteci (P2-1) | ilk 10 dk'da tıklanabilir hedef ≥2 |
| 3.6 | `feat(ai): army roles (front/siege/home/raid)` | P1-2 | boşta ordu 44/47 → <%40 |
| 3.7 | `feat(economy): tax policy cycle + visible heat` | P1-3 | refah/kapasite 55/93 → ≥%75 |
| 3.8 | `feat(governance): rebellion outcomes` | P1-4 | isyancı zaferi → sahiplik değişimi |
| 3.9 | `feat(ui): diff-based HUD + save migration` | P2-3, P2-5 | HUD rebuild 4 Hz → 0 |

**Kapı:** her adım sonunda KPI tablosu hedefe yaklaşmalı; hedefe ulaşmayan adımda sabit
`content/balance/` üzerinden ikinci tur tune edilir (kod değişmez — bu, Faz 1'in getirisi).
**Süre:** 3.1–3.5 ~3–4 gün, 3.6–3.9 ~3 gün. **Risk:** denge; azaltma: her adım tek başına
ölçülür, gerektiğinde `git revert`.

### Toplam
| Faz | Süre | Davranış değişir mi | Ana risk |
|---|---|---|---|
| 0 | 0.5 gün | hayır | — |
| 1 | 1–2 gün | hayır (bit-birebir) | değer kopyalama hatası |
| 2 | 3–4 gün | hayır (bit-birebir) | import/çağrı sırası |
| 3 | 6–7 gün | **evet** (istenen) | denge |

---

## 7. Onayına sunulan kararlar (ADR adayları)

| # | Karar | Seçenekler | Önerim |
|---|---|---|---|
| **A** | UI tepkisellik modeli | (1) React'e tam geçiş (Rönesans), (2) **imperatif controller + `ui/state` diff-tabanlı abonelik** (mevcut kodu korur, 4 Hz sorununu çözer), (3) hibrit: yeni paneller (Divan) React, eski widget'lar imperatif | **(2) + (3)**: React yalnızca yeni/kompleks panellerde; mevcut 2.7k satır bozulmaz. Risk ve efor en düşük, kazanç aynı |
| **B** | Refactor kapsamı | (a) hepsini taşı (§2.2 tam), (b) yalnız `engine/` + `render/` ayır, `ui/` yerinde kalsın | **(a)** ama Faz 2.5 `ui/` taşıması en sona (en düşük risk sırası) |
| **C** | `shared/` vs alias | (a) derin `@shared/...` alias, (b) göreli yollar | **(a)**: alias `vite.config.ts` + `tsconfig.paths`'e eklenir, taşıma diff'i %70 küçülür |
| **D** | Faz 1'de shim tutulsun mu? | (a) evet, Faz 2 sonunda silinir, (b) hayır, doğrudan yeni yollar | **(a)**: geri alma ve kademeli geçiş kolay |
| **E** | Determinizm testi kapısı | (a) uyarı, (b) **fail** | **(b)** — refactor'ün tek gerçek güvencesi |
| **F** | `types/` tamamen silinsin mi? | (a) evet, (b) ince re-export katmanı kalsın | **(a)**, Faz 2.9'da (tek doğru yol; shim'ler geçici) |

Ek olarak **kapsam dışı bırakmayı önerdiğim** şeyler (şimdi): mobil/dokunmatik (P2-4), bundle
bölme, netcode dirty-flag optimizasyonu — ölçüm ve faz sırası bunları Faz 3 sonrasına koyuyor.

---

## 8. Risk yönetimi

| Risk | Etki | Azaltma |
|---|---|---|
| 117 import'u taşırken kaçan yol | build kırılır | alias + tek "import rewrite" commit'i + `tsc` her adımda |
| Refactor sırasında sessiz denge kayması | oyun değişir, fark edilmez | Faz 0 `determinism.ts` + KPI ±0 kapısı |
| `systemRegistry` çağrı sırası değişir | simülasyon farklılaşır | ADR-0004'te sıra tablosu; determinizm testi |
| Büyük diff, kötü review | hata riski | `git mv` ayrı commit, içerik değişikliği ayrı commit |
| Faz 3'te KPI hedefe ulaşmaz | hayal kırıklığı | `content/balance/` üzerinden kod dokunmadan 2. tur tune |
| Eski kayıtlar bozulur | playtest verisi kaybı | Faz 2.8 + 3.9'da `migrate()` + `WORLD_VERSION` artışı |

---

## 9. Onay sonrası ilk adım

**Faz 0.1 → 0.4** (tek oturum): `AGENTS.md`, 3 skill, ADR iskeleti + 0001–0005, `verify.sh` +
`determinism.ts` + `architecture-check.sh`, baseline benchmark kaydı. Kod davranışı değişmez,
`npm run verify` yeşil olur ve bundan sonraki her fazın kapısı hazır olur.

> Onaylarken **A–F kararlarından farklı düşündüğün** varsa söyle; plan o karara göre güncellenir.
> Onay "Faz 0'a başla" demekse, doğrudan 0.1'i uygulamaya geçerim.
