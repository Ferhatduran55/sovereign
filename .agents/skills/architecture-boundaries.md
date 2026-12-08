# Skill: Mimari Sınırlar ve Katmanlar

Yapısal değişiklik (dosya taşıma, katman ayırma, yeni modül) yapacak herkes için.
**Kural: bir dosya nereye aittir? → §2 karar ağacı. Sınır ihlali → `npm run arch` fail.**

---

## 1. Hedef yapı (Faz 2 sonunda)

```
src/
├─ shared/    tipler, protocol, RNG/math, i18n          → hiçbir şeye bağımlı değil
├─ data/      birim/bina/kültür/edict/doctrine tanımları → sadece shared
├─ engine/
│  ├─ content/   denge sabitleri (balance/*)            → shared + data
│  ├─ sim/       state, rules, systems, map, bridge, save
│  └─ (workerEntry.ts)
├─ render/    sahne, terrain, kamera, ses, asset        → shared/data/engine (read)
├─ ui/        sunum: HUD, paneller, modaller, GameApi   → shared/data/engine (read)
└─ app/       Game orkestrasyonu, input, persistence, React kabuğu
```

Bugünkü (Faz 0) yapı eski yerleşimde (`src/types`, `src/engine/render`, `src/ui`, `src/game`).
Taşıma sırası `docs/plans/0001-architecture-orchestration.md` §6 Faz 2'de tanımlı.

---

## 2. Karar ağacı: "bu kod nereye gider?"

```
Kod tarayıcı API'si kullanıyor mu? (document, window, canvas, AudioContext, THREE)
├─ EVET → Görsel mi (sahne/çizim/ses)?            → src/render/
│          Kullanıcı arayüzü mü (panel/buton)?     → src/ui/
│          Uygulama kabuğu mu (input, kayıt, React)→ src/app/
└─ HAYIR
   ├─ Oyun dünyasında "var olan bir şey"i tanımlıyor mu? (birim, bina, kültür)
   │     → src/data/
   ├─ Sayısal denge/ayar mı? (süre, çarpan, eşik)   → src/engine/content/balance/
   ├─ Simülasyon davranışı mı? (tick, savaş, ekonomi)→ src/engine/sim/systems/
   ├─ Simülasyon durumu mu? (world state)            → src/engine/sim/state/
   ├─ Sim ⇄ main sözleşmesi mi? (delta, command)      → src/engine/sim/bridge/ + shared/protocol.ts
   └─ Herkesin kullandığı saf yardımcı mı?           → src/shared/util/
```

İki katmana da "olur" gibi görünüyorsa **daha alt katmanı** seç. `shared` > `data` > `engine` >
`render`/`ui` > `app`.

---

## 3. Unidirectional veri akışı

```
  UI / input ──Command──▶ SimWorker ──▶ WorldState (tek doğru kaynak)
                              │
                        DeltaPacket
                              ▼
                       ClientWorld (mirror, türetilmiş)
                              │
                    ┌─────────┴──────────┐
                    ▼                    ▼
                 render                ui
```

Kurallar:
- **UI asla `WorldState`'i mutasyona uğratmaz.** Sadece `api.send(command)`.
- **Render, `ClientWorld`'ü okur**, mutasyona uğratmaz (istisna: kamera/seçim gibi görsel state).
- `ClientWorld` sim'in bir yansımasıdır; **sim katmanına aittir** (`engine/sim/bridge/`), render'a değil.
- Yeni bir komut = `types/protocol.ts` (Command) + `bridge/commands.ts` handler + `GameApi.send` çağrısı.

---

## 4. Worker sınırı (en kritik)

| Worker tarafı (`engine/`) | Main thread tarafı |
|---|---|
| `WorldState`, tüm sistemler, RNG | `ClientWorld`, render, UI |
| Yalnız `postMessage` ile konuşur | Yalnız `postMessage` ile konuşur |
| DOM/React/THREE **yok** | Sim mantığı **yok** (kural kopyalamak yasak) |

Kural kopyalamak cazip görünür (ör. "kuşatma süresini HUD'da göstermek için formülü tekrar yazmak").
**Yapma.** Formül `engine/content/`'den veya sim'den gelen veriden okunmalı; yoksa iki taraf
zamanla ayrışır (bu projede `buildingCost` HUD'da ayrıca import edilerek çözülmüş — aynı desen).

---

## 5. Taşıma (refactor) prosedürü

Her taşıma adımı **3 commit** olabilir, ama en az 2:

1. `chore(move): git mv <dosya> <hedef>` — **içerik değişmez** (diff %100 rename olmalı).
2. `refactor(imports): rewrite paths` — yalnız import/export yolları.
3. (gerekirse) `refactor(<scope>): extract <parça>` — gerçek kod değişikliği.

Kurallar:
- Her adımda `npm run verify` (en az `typecheck` + `determinism`).
- Alias kullan: `@shared/*`, `@data/*`, `@engine/*`, `@render/*`, `@ui/*` → göreli yol cehennemi biter.
- **Shim kuralı:** Faz 1'de eski export'lar korunur (`export * from '../data/units'`), Faz 2.9'da silinir.
- Bir dosya 400 satırı geçiyorsa taşırken **böl** (ör. `SimWorker` → `workerEntry` + `bridge/*`).
- Sistem çağrı sırasını taşıma sırasında **değiştirme**; sıra değişikliği denge değişikliğidir.

---

## 6. `npm run arch` neyi denetler

`scripts/architecture-check.sh` şu ihlalleri **fail** eder:

| Kural | Örnek ihlal |
|---|---|
| `engine/` içinde React | `import { useState } from 'react'` |
| `engine/` içinde DOM | `document.createElement(...)`, `window.innerWidth` |
| `engine/` içinde `ui/`/`app/`/`render/` importu | `from '../../ui/format'` |
| `shared/` içinde `engine/` importu | `from '../engine/sim/WorldState'` (bugün `types/protocol.ts`'te var — Faz 2.1'de kalkacak, geçici allowlist) |
| `data/` içinde hesaplama importu | `from '../engine/sim/...'` |
| `ui/`/`render/` içinde `app/` importu | döngü |

Yeni kural eklemek: script'e bir `check` satırı ekle + bu tabloya yaz. Kural, istisnadan **önce**
yazılır; istisna gerekiyorsa `ALLOW` listesine gerekçeli eklenir ve ADR'de anılır.

---

## 7. Yeni mekanik ekleme (sistem kaydı)

Faz 2.7 sonrası: yeni bir sistem = yeni dosya + `sim/registry/systemRegistry.ts`'e kayıt.

```ts
// engine/sim/systems/example.ts
export const exampleSystem: SystemDef = {
  id: 'example',
  daily: (ctx) => { /* ... */ },     // her oyun günü
  monthly: (ctx) => { /* ... */ },   // her oyun ayı (opsiyonel)
};
```

`systemRegistry` çağrı sırasını **açıkça** tutar (ADR-0004). `SimWorker.daily()` bu listeden
iterasyon yapar; böylece "yeni mekanik eklemek = mevcut dosyayı düzenlemek" döngüsü kırılır.


---

## Faz 2 sonrası güncel katman haritası (2026-12-08)

```
src/
  shared/        saf: tipler, PRNG (util/math), isimler, i18n, save/migrate
  data/          statik tanımlar + registry (units, cultures, buildings, edicts, doctrines)
  engine/
    content/balance/   yalnız denge sabitleri (ai, siege, economy, supply, difficulty, victory)
    sim/               sistemler + advance.ts (TEK kanonik adım) + WorldState + SimWorker
    combat/            ordu/muharebe/kuşatma/kurultay
    map/               dünya üretimi, pathfinding, arazi
    bridge/            ClientWorld (worker paketlerinin istemci kopyası)
  render/        scene, assets, camera, audio (Three.js, DOM'a yazmaz)
  ui/            sunum: HUD (diff patch), modaller, paneller
  app/           hotkeys (saf çözücü) — Game'in DOM/worker kablolaması
  game/          Game orkestratörü (React dışı, App.tsx sadece mount eder)
```

Zorunlu kurallar (arch check uygular):

| Kural | Neden |
|---|---|
| `shared/` → `engine/`, `ui/`, `render/` import edemez | tip katmanı alttadır |
| `shared/` içinde `document`/`window`/`react` yok | i18n dahil saf kalmalı (DOM yazımı `app/`'te) |
| `shared/types/` → `data/` import edemez | tipler şekli, `data` tanımı sahiplenir (2.9'da shim'ler silindi) |
| `engine/` → `ui/`, `render/`, `game/`, `app/` import edemez | motor DOM'suz ve React'siz |
| `engine/**` içinde `Math.random` yok | determinizm |
| Sistem sırası yalnız `engine/sim/advance.ts` | 6 kopya döngü 2.7'de tek yere indi |

Yeni mekanik eklerken: sistem dosyası aç → `advance.ts`'e kaydet → denge değerini
`content/balance/*`'a koy → `verify` çalıştır.

---

## 7. Hata sınırları: render katmanı fırlatabilir

`engine/` deterministiktir ve fırlatmaz; **`render/` fırlatabilir** — çünkü GPU, sürücü ve
tarayıcı sizin kontrolünüzde değil. Kural:

| Durum | Doğru davranış |
|---|---|
| WebGL bağlamı kurulamıyor | `RenderInitError` fırlat → `startGame()` `FatalScreen` basar |
| Kare içinde hata | `FrameLoop` yakalar, ilk hatayı raporlar, 3 ardışıktan sonra durur |
| Bağlam ölmüşken `dispose()` | `attempt()` ile her adım ayrı yutulur, yıkım tamamlanır |
| React StrictMode çift mount | `App` effect'i `useRef` ile korunur, `dispose()` idempotent |

**Yasak:** `try { } catch { }` ile sessizce yutmak (oyuncu donmuş ekran görür), ya da yakalamadan
bırakmak (React ağacı çöker, boş ekran). Her iki uç da bu projede gerçekten yaşandı — bkz.
`docs/benchmarks/0013-boot-failure-graceful.md`.

Yeni bir render bağımlılığı eklerken: `Game` ctor'unda kurulan her şeyin `dispose()`'da karşılığı
olmalı, ve yıkım sırası **bağımlılık sırasının tersi** olmalı (önce döngü, sonra sahne, en son
renderer).
