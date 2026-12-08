# 0003 — Faz 3.1: AI ordu talebi ve alay takviyesi

Tarih: 2026-12-08 · Kapsam: `engine/content/balance/ai.ts`, `engine/sim/AISystem.ts`,
`engine/combat/ArmyManager.ts`, `engine/map/Pathfinder.ts`

## Problem

`simpcheck` (30 yıl, seed 123456, normal) baseline'ında dünya 47 orduda takılıyordu:
6 alem ~34.000 manpower biriktiriyor, kasaları ~300.000 altın tutuyor ama sahada
toplam ~3.400 asker vardı. Ordu talebi `armyBase 2 + prov/14` idi; savaş +1 ordu
ekliyordu. Yani **altın ve manpower sahaya hiç dönmüyordu** — savaşlar, kuşatmalar ve
fetihler bu yüzden temkinli ve yavaştı.

## Değişiklik

Yeni denge anahtarları (`AI`):

| Anahtar | Değer | Anlamı |
|---|---|---|
| `armyPerProvinces` | 20 (14 idi) | barışta her 20 vilayet 1 saha ordusu |
| `armyWarBase` / `armyPerProvincesWar` | 4 / 10 | savaşta talep: 4 + prov/10 |
| `surplusGoldMonths` | 3 | 3 aylık gelirin üstündeki kasa +1 ordu talebi |
| `reinforceBelowRatio` | 0.7 | saha askeri manpowerMax'ın %70'inin altındaysa takviye |
| `reinforceBatch` | 100 | takviye başına asker |
| `reinforceManpowerReserve` | 0.5 | mana rezervi — alemi kurutma |

`recruitUnits()` artık `hostId` alıyor: takviye **mevcut alayı büyütür**, her parti için
yeni ordu yaratmaz (ilk denemede 74 → 268 orduya patlamıştı; bu yüzden eklendi).

## Sonuç (simcheck 30y 123456 normal 5)

| Metrik | Önce | Sonra |
|---|---|---|
| Saha ordusu | 44–47 | 74 |
| Toplam asker | ~3.400 | ~29.800 (+%780) |
| İsyan (rebels alive) | 6 | 5 |
| prosperity ort. | 55.2 | 53.6 |
| unrest ort. | 1.3 | 1.1 |
| En zengin kasa | 313.401 | 285.026 |
| Determinizm | `7e6ce0bb4e380b16` | `1d6866e10897b318` (beklenen: davranış değişimi) |

## Yan bulgu: yol bulma performansı (ayrı commit)

Ordu sayısı artınca 30 yıllık simülasyon **7 s → 184 s** çıktı. Profil (dosya bazlı
zamanlama): maliyetin %96'sı `Pathfinder.findPath`, 38.811 **başarısız** arama,
ortalama 3.4 ms, en yavaş 18 ms. Ordular ulaşılamaz hedeflere (denizle/dağla kopmuş
vilayetler) yol arıyor, A* tüm kıtayı tarayıp pes ediyordu.

Çözüm: `Pathfinder.components()` — maliyet grid'i başına union-find **bağlı bileşen**
dizisi (versiyonla önbelleklenir). `findPath` A*'dan önce `comp[start] !== comp[goal]`
kontrolü yapıp O(1)'de `null` döner. Sonuç aynı (aynı çağrı/başarısızlık sayısı,
determinizm ve KPI'lar bit-bit aynı), süre **184 s → 8.3 s**.

## Kapı

`npx tsc --noEmit` temiz · `npm run arch` PASS · `npm run build` 3.3 s ·
`npm run determinism` PASS ·
`victoryprobe`: sovereignty y23.9 (b5), throne y5.0 (b5), conquest 150 y'de yok.
