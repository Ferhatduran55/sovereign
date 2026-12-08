# 0006 — Faz 3.4: zafer koşullarını anlamlı hale getir

Tarih: 2026-12-08 · Kapsam: `engine/map/WorldGenerator.ts`, `engine/sim/WorldState.ts`,
`engine/sim/AISystem.ts`, `engine/combat/CombatResolver.ts`,
`engine/content/balance/{victory,ai}.ts`, `scripts/victoryprobe.ts`

## Baseline (Faz 3.3 sonu)

| Zafer | Sonuç | Sorun |
|---|---|---|
| `throne` | **y5.0**, b5 | taht şehri sahipsiz değil, doğrudan b5'in başkentinde doğuyor → 5 yıl bedava zafer, hiç savaşmadan |
| `sovereignty` | y19.0 (bazen b1) | barışta gelişen alem %60 skor eşiğine yıl 20'de ulaşıyor → savaşmadan zafer |
| `conquest` | 150 y'de yok | dünya kazananı belirleyemiyor |

## Kök nedenler

1. **Taht sahipliydi.** `WorldGenerator` tahtı "en merkezî şehir" seçiyordu; sahiplik `startOwners`
   üzerinden geliyor ve taht her zaman bir başkentti → `throneHolder` 0. günden itibaren o alem.
2. **Sovereignty eşiği mutlak.** `total * 0.6` — rakip skoruna bakmıyor. Barışta büyüyen her alem
   bunu er ya da geç geçiyordu.
3. **Conquest yapısal olarak imkânsız.** Barışta kazanan en fazla sınır vilayeti alıyordu; 150 yılda
   hiçbir alem haritanın %60'ını geçemiyordu.

## Değişiklik

| Ne | Önce | Sonra |
|---|---|---|
| Taht şehri | bir başkent | **bağımsız özgür şehir** (`owner = -1, controller = -1`), başkentlerden en merkezî olanı |
| Özgür şehir kuralları | — | herkes kuşatabilir (`hostile` kuralı), alınınca **ilhak** edilir, AI hedef listesinde `-60` cazibe bonusu |
| `throneHoldYears` | 5 | **15** (fetih + tutma gerçek bir savaş gerektiriyor) |
| `throneRivalryBonus` | — | 0.55 — taht sahibi herkesin rakibi olur, üstüne yatılamaz |
| `sovereigntyChaserShare` | — | 0.6 — hedef `total*0.6 + runnerUp*0.6`, yani **liderlik** gerekir |
| `peaceMaxBorderClaims` | 2 (yalnız işgal yoksa) | **3** (kesin zaferde her zaman) |

`victoryprobe` artık her zafer için harita liderliğini de basıyor (`provinces leading=…`), böylece
conquest'in ne kadar yakın olduğu ölçülebiliyor.

## Sonuç (150 yıl, seed 123456)

| Zafer | Baseline | Şimdi | Yorum |
|---|---|---|---|
| `sovereignty` | y19–23, savaşmadan | **y52.9**, b0 | yarı ömür; 2. sırayı geçmek gerekiyor |
| `throne` | y5.0 bedava | **y22.7**, b5 | önce özgür şehri al, sonra 15 yıl koru |
| `conquest` | imkânsız | yok (150 y'de en büyük alem **%53**, 5 alem hayatta) | artık *ölçülebilir*: 1 alem fethetmeyi başaramıyor, dünya çok kutuplu |

Conquest'in 150 yılda tamamlanmaması bilinçli bir denge kararı: tek süper gücün haritayı yutması
için `peaceMaxBorderClaims` veya barış eşikleri daha da agresifleştirilebilir. Şu an "fetihle
kazanma" hâlâ en zor ve en uzun yol.

## Kapı

`npm run verify` **PASS 8/8** (143 s). Determinizm `5cd96f6db6f1edd8`.
