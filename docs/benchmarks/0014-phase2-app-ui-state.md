# 0014 — Faz 2.6 + 2.5 + 2.10: `app/` katmanı, UI store ve biten askı maddeleri

Tarih: 2026-12-08 · Kapsam: `src/app/*` (Game, SaveManager, input/selection),
`src/ui/state/{store,uiState}.ts`, `src/shared/types/save.ts`,
`src/engine/content/balance/difficulty.ts`, `src/engine/sim/{EconomySystem,DiplomacySystem}.ts`,
`src/shared/save/migrate.ts`, `scripts/{selectionprobe,hudprobe,uistateprobe}.ts`, `verify.sh`

## Kapsam

Plan sıradaki iki adımı istiyordu: **2.6 (app/ ayrımı)** ve **2.5 (ui/state store)**. İkisi birlikte
yapıldı çünkü ikisi de aynı soruyu soruyor: *"hangi katman hangi bilgiyi sahiplenir?"* Ayrıca
raporda **açık kalan üç madde** kapandı: `sense` yoktu — `peaceRecoveryDays` ve zorluk çarpanları.

| Adım | İş | Sonuç |
|---|---|---|
| 2.6a | `git mv src/game/Game.ts → src/app/Game.ts` | ayrı commit, diff %100 rename |
| 2.6b | seçim kuralları `app/input/selection.ts`'e | 23 kontrol, 2 gerçek bug düzeltildi |
| 2.6c | `git mv src/persistence/SaveManager.ts → src/app/SaveManager.ts` | ayrı commit |
| 2.6d | `ui/` → `app/` bağımlılığı kesildi | `shared/types/save.ts` `SaveStore` sözleşmesi |
| 2.5a | `ui/state/store.ts` + `ui/state/uiState.ts` | seçici abonelik kanalı |
| 2.5b | HUD saati/mod/drawer store'a bağlandı | ölçülü: 60 tick → 60 küme yazımı, 0 panel yeniden kurulumu |
| 2.10 | zorluk çarpanları + savaş sonrası toparlanma | `save v4 → v5` |

## Bulunan gerçek hatalar

### 1. Seçim: düşman ordusuna tıklamak seçimi siliyordu

`Game.selectArmies` şunu yapıyordu:

```ts
const mine = valid.filter((i) => this.cw.armies.get(i)!.owner === this.cw.playerRealm);
this.mutateSel('armies', mine.length ? mine : [valid[0]!], -1, -1);
```

Yorum "kendi ordun yoksa ilkini seç" diyordu, kod ise **her zaman** `valid[0]`'ı seçiyordu — yani
düşman ordusuna tıklayınca `owner` kontrolü olmadan düşman ordusu seçiliyor, sonra `sfx('click')`
çalıyor ve `InfoBoxPanel` düşman verisini gösteriyordu. Ama shift-tıklamada ölü bir id seçime
girdiğinde `valid.length === 0` oluyor ve **tüm seçim temizleniyordu**. İkisi de renderer olmadan
görülemezdi. Kural artık saf fonksiyon: `resolveArmySelection(world, current, ids, additive)`.

### 2. `peaceRecoveryDays` hiç okunmuyordu

`ECONOMY_BALANCE`'ta Faz 1'den beri tanımlı, hiçbir yerde kullanılmıyordu — çünkü dünyada
"savaşın ne zaman bittiği" bilgisi yoktu. Sonuç niyetin **tersiydi**: savaş sonrası bonus
(hızlı yıkım/huzursuzluk azalması, refah bonusu) barıştaki **her** vilayete **sonsuza kadar**
uygulanıyordu. Yıl 3'te savaşmış bir düklük yıl 60'ta hâlâ savaş sonrası hızda iyileşiyordu.

- `Realm.lastWarTick` (son savaşın tick'i, -1 = hiç) → `endWar()` iki tarafa da yazar.
- Bonus yalnızca barışta **ve** savaş `peaceRecoveryDays` içinde bittiyse verilir; hiç savaşmamış
  alem bonus almaz (-1 bir toparlanma dönemi değildir).
- Kayıt şekli değişti → `WORLD_VERSION 4 → 5` + v4→v5 migrasyonu (`lastWarTick = -1`).

### 3. Zorluk profili gerçekten fark yaratmıyordu

`DIFFICULTY_PROFILES` yedi alan tanımlıyor, sadece `aiGoldStart` okunuyordu. `aiIncomeMul`,
`aiManpowerMul`, `playerUpkeepMul` artık değerin **üretildiği yerde** uygulanıyor (gelir projeksiyonu,
manpower tavanı, upkeep). `playerGraceDays` ve `aiWarArmyBonus` bilinçli olarak hâlâ kullanılmıyor —
AI ordu talebi işine ait, burada kredi vermek hayal satmak olurdu.

| Zorluk | Samat manpower | Cordoion manpower |
|---|---|---|
| easy | 225 | 4.491 |
| normal | 649 | 4.875 |
| brutal | 3.488 | 6.716 |

*(12 yıl, seed 123456; `normal` kimlik satırı olduğu için varsayılan hash değişmedi.)*

## UI store: önce ölçüm, sonra iddia

HUD'un 4 Hz tam yeniden kurulumu raporun **R4** maddesiydi ve "ölçülmedi, algısal" diye işaretliydi.
Bu sandbox'ta gerçek GPU olmadığı için **zamanlama** numarası üretmek hayal olurdu; onun yerine
**bildirim sayısı** ölçüldü (`scripts/hudprobe.ts`):

| Senaryo | Küme yazımı | Drawer | Map-mode | Hazine |
|---|---|---|---|---|
| 60 gün tick'i | 60 | 0 | 0 | 0 |
| 40 aynı gün push'u | 0 | 0 | 0 | 0 |
| drawer aç | 0 | 1 | 0 | 0 |
| mod değiştir | 0 | 0 | 1 | 0 |

Yani bir tick yalnızca altını değiştirdiğinde saat **hiç** dokunulmuyor; saat değiştiğinde panel
yeniden kurulmuyor. Store bunu iki kuralla sağlıyor: (1) değişmeyen alan snapshot'ı korur,
(2) `select(pick, cb)` yalnızca kendi dilimi değişince çağırır.

## Kapı

10 → **15 adım** (yeni: `selectionprobe` 23, `uistateprobe` 25, `hudprobe` 12 kontrol).

`VERIFY: PASS` · süre ~305 s · determinizm **`0a379a8000a12473`** (davranış değiştiği için yeni hash,
`run1 == run2` korunuyor).

## Simülasyon KPI'ları (30 yıl, seed 123456)

| Metrik | Önce | Sonra | Not |
|---|---|---|---|
| `unrest` ort. | 4.8 | **2.3** | savaş sonrası toparlanma artık sınırlı |
| `unrest>50` vilayet | 18 | **10** | |
| isyancı | 7 | **3** | |
| işgal altındaki vilayet | 11 | **3** | |
| `battle` | 115 | 104 | |
| refah ort. | 39.4 | 38.1 | toparlanma bonusu artık bedava değil |
| boşta ordu | 45/70 | 33/72 | |
| zafer (150 yıl) | sover. y40.7 / throne y59.7 | sover. y39.6 / throne y30.5 | |

## Kalan iş (sıradaki adımlar)

- **2.7** `SimWorker` bölünmesi (`workerEntry` + `bridge/*` + `systemRegistry`) — en yüksek riskli
  adım, çağrı sırası korunmalı.
- **2.5b (devam)** `InfoBoxPanel.refresh()` hâlâ 0.5 sn'de bir imza karşılaştırıyor; seçim dilimine
  bağlanabilir.
- **3.x** kalan oynanış hamleleri; `playerGraceDays` / `aiWarArmyBonus` AI ordu talebi işiyle birlikte.
