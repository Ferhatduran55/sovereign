# 0015 — Kuşatma kilitlenmesi: "kuşatma yerinde donuyor" hatasının kökü ve ölçümü

Tarih: 2026-12-08 · Kapsam: `src/engine/combat/CombatResolver.ts` (`tickSieges`, `startSieges`,
`cancelSiege`, `claimantRealm`, `reconcileSiege`, `besiegingArmies`),
`src/engine/content/balance/siege.ts`, `src/engine/sim/{debug,WorldState}.ts`,
`src/shared/save/migrate.ts`, `src/shared/types/events.ts`,
`src/shared/i18n/locales/{en,tr}.ts`, `scripts/{siegeholdprobe,siegeprobe,migrateprobe}.ts`,
`scripts/verify.sh`

## Bildirilen belirti

> "Bir kuşatma sürerken karşı taraf ordusu gelip kuşatan ordu yok edilirse ya da kuşatan birlik
> uzaklaşırsa kuşatma olduğu yerde takılı kalıyor."

Ölçüm (30 yıl, seed `123456`, önceki sürüm):

| Ölçüm | Önce |
|---|---|
| Ordusuz "kuşatma altında" kalan il/ticks | **14.417** |
| Tek bir ilin donduğu en uzun süre | **1.131 gün** |
| Sahipsiz kuşatmanın en uzun yaşı | **309 tick (30,9 gün)** |
| Ölü `province.siegeId` (var olmayan kuşatma) | 0 |

## Kök neden — tek bir yanlış varsayım

`tickSieges` kuşatmanın ordularını `a.siege === s.id` üzerinden sayıyordu. `a.siege` bir **önbellek**:
bir kez kurulur, ordu savaşa girince temizlenmez. Sonuç zinciri:

1. Kuşatan ordu duvarın dibinde bir meydan muharebesine girer (`a.battle >= 0`, `a.siege` hâlâ dolu).
2. O ordu "kuşatanlar" listesinden düşer → liste boşalır.
3. `attackerGone` yanlış hesaplanır; "ordu yok" dalı grace süresini **her tick yeniden kurar**.
4. İl `siegeId >= 0` kalır: garnizon iyileşmez, refah yarı hızda, huzursuzluk ve mülteci birikir.
   Kuşatma ilerlemez ama il donar — bildirilen hatanın tam kendisi.

İkinci varyant: il el değiştirdikten sonra kuşatmanın `attacker` alanı eski sahibi gösterir. Duvarın
dibinde duran ordular artık *sahibin* ordularıdır, ama kuşatma "hâlâ sürüyor" görünür
(trace: `siege 733 / prov 51`, `attacker=3`, kuşatan ordular realm 0, ilerleme 200 gün boyunca %60).

Üçüncü hata (`startSieges`): bir ordu farklı bir belligerent'in kuşatmasına *katılıyordu* çünkü
`continue` kontrolü yeni kuşatma dalından **sonra** geliyordu. Bu da `attacker` alanını bayatlatıyordu.

## Düzeltme — tek doğruluk kaynağı "duvarın dibinde kim var"

- `besiegingArmies(ctx, s)`: ordu listesi **her tick yeniden türetilir**; `a.siege` yalnızca ipucu,
  kanıt değil. Muharebede/rout/bağlı ordular kuşatmacı sayılmaz.
- `claimants(ctx, s)`: bölgeyi hâlâ *sahiplenen* ordular (muharebede veya yolda). Bunlar ilerletemez
  ama grace içinde kuşatmayı ayakta tutar — bir takviye ordusuyla dövüşen kuşatmacı ayların
  ilerlemesini kaybetmez.
- `claimantRealm(ctx, s)`: kuşatmayı kimin sürdürmesi gerektiğini söyler; eski `attacker` artık
  geçerli değilse (il el değiştirdi, savaş bitti, realm öldü) kuşatma en güçlü mevcut hak sahibine
  **devredilir**, sahipsizse `-1` → iptal.
- `reconcileSiege`: `a.siege`, `s.armyIds`, `p.siegeId` üçlüsünü her tick yeniden yazar.
- Grace **tek atımlık**: `graceUntil` yalnızca bir kez kurulur (`< 0` ise), süresi dolunca kuşatma
  `expired` ile kaldırılır.
- `cancelSiege(ctx, s, reason)`: orduları serbest bırakır, `p.siegeId = -1` yapar, kuşatmayı siler,
  `siegeLift` olayı yayar (TR/EN metinleriyle). Yakalama yolu artık `cancelSiege` çağırmıyor:
  snapshot üzerinde `w.sieges` filtrelenince aynı kuşatma her tick yeniden "tamamlanıyordu" ve
  `siegeEnd` olayı sel oluyordu (ölçüldü: aynı il için tick başına 1 olay).

Denge sabitleri (`src/engine/content/balance/siege.ts`): `graceTicks: 300` → **`graceDays: 3`**
(birim değişti: 300 tick = 30 günlük pencere kendini sonsuza kadar yeniden kuruyordu) ve yeni
**`siegeHoldRadius: 40`** (kuşatmanın "duvarın dibi" saydığı yarıçap).

## Sonuç

Aynı ölçüm, seed `123456`:

| Ölçüm | Önce | Sonra |
|---|---|---|
| Ordusuz donmuş il-ticks | 14.417 | 3.9 günden uzun dondurma **yok** |
| Tek bir ilin donduğu en uzun süre | **1.131 gün** | **3,9 gün** (= grace süresi) |
| Sahipsiz kuşatmanın en uzun yaşı | 30,9 gün | 3,9 gün |
| 15 yılda tamamlanan kuşatma | 0 (ölçülemiyordu) | **108** |
| 15 yılda kaldırılan kuşatma | — | 239 (çekildi 159 / savaş bitti 44 / dönmedi 36) |
| 15 yılda el değiştiren il | 0 (ölçülemiyordu) | **1.892** |

`siegeprobe` şu an bunu ölçüyor: `started=7567 completed=108 lifted=239`, zirve ilerleme %100,
"ilerlemesiz en uzun kuşatma" 3,9 gün.

## Kalıcı kapılar

- `scripts/siegeholdprobe.ts` (**yeni**, `verify` adımı 9): 12 yıllık koşuda 7 sözleşme —
  il 5 günden uzun donmaz, ölü `province.siegeId` yok, grace son tarihinde **mutlaka** bırakılır,
  `attacker` daima mevcut kuşatmacılardan biri, kuşatmalar gerçekten oluyor, kuşatanlar elle
  silinince 3 gün içinde temizlenir ve il kuşatma altından çıkar.
- `scripts/siegeprobe.ts` **yeniden yazıldı**: eski hâli sayaçlarını hiç çağrılmayan bir `daily()`
  fonksiyonunda tutuyordu, yani ekrana hep `0` basıyordu — bu hata o haliyle yakalanamazdı. Artık
  `advanceTick` üzerinden başlatma/tamamlama/kaldırma, zirve ilerleme, el değiştiren il sayısı ve
  "ilerlemesiz geçen en uzun süre" ölçülüyor; başarısızsa çıkış kodu 1.
- `scripts/migrateprobe.ts`: `v5 → v6` adımı için 3 yeni kontrol.

## Kayıt formatı

`WORLD_VERSION 5 → 6`, `CURRENT_SAVE_VERSION 5 → 6`, yeni `migrateV5toV6`. Eski kayıtta duvarları
artık kuşatana ait olan (yani bu hatanın donmuş hâli) kuşatmalar **düşürülür** ve `province.siegeId`
temizlenir; meşru kuşatmalar korunur. Determinizm hash'i bilinçli olarak değişti
(`a0e7ed3795790603` → `7121701cef64fc50`, 5 yıl / seed 123456) — kuşatma yaşam döngüsü artık farklı.

## Bilinçli kararlar

- Kuşatma ilerlemesinin sıfırlanması yerine **grace + devir**: oyuncu için "kuşatma birkaç gün askıda
  kaldı" anlaşılır, "ilerleme sıfırlandı" değil.
- `siegeLift` olayı `warn/good/info` önem derecesiyle yayınlanır: oyuncunun kuşatması kalkarsa uyarı,
  oyuncunun ili kurtulursa iyi haber.
- Rebel kuşatmalarında (`attacker < 0`) `claimantRealm` -1 döner; bu kol `rebelSiege` üzerinden
  ayrıca ele alınır, aksi hâlde her isyancı kuşatması anında iptal edilirdi.
