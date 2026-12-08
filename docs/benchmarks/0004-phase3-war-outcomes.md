# 0004 — Faz 3.2: savaşlar sonuç üretsin (fetih + savaş döngüsü)

Tarih: 2026-12-08 · Kapsam: `engine/content/balance/ai.ts`, `engine/sim/AISystem.ts`,
`scripts/armyprobe.ts`

## Problem (baseline, 30 ve 60 yıllık ölçüm)

1. **Hiç fetih yok**: 30 yılda `ownerChanges = 0`. Kuşatmalar %99.7'ye gelip iptal ediliyordu;
   365 kuşatma kaldırıldı, hepsi "besiegers=0" (ordu savaş alanına çekilmiş ya da kaçmış).
2. **Savaş döngüsü ölüyor**: yıl 11'den sonra `wars = 0` kalıcı hale geliyordu. 6 alem,
   ~10 savaş ilan şansı/yıl, sıfır savaş.
3. Barış çok erken: `warscore < -22` veya 480 gün → savaşlar birkaç kuşatma bile bitmeden kapanıyordu.

## Kök neden (ölçümle bulundu)

Faz 3.1'deki sürekli takviye tüm alemleri **denk güce** getiriyordu (güç oranları 0.5–1.4).
Savaş ilan kapısı `ratio < 1.0` (savunmacı 0.6) olduğu için kimse saldıramıyordu; üstelik
2 alem `merchant` kişiliğinde ve o kişilik hiç savaş ilan etmiyordu. Sonuç: kalıcı barış.

## Değişiklik

| Anahtar | Önce | Sonra | Gerekçe |
|---|---|---|---|
| `attackRatioDefault` + `aggressionRatioBonus` | 1.0 (sabit) | 1.0 + agg×0.75 | agresif hükümdar daha kötü orana razı olur (1.0–1.75) |
| `merchantAttackRatio` | (savaş yok) | 0.6 | tüccar alem yalnız zayıf hedefe saldırır |
| `peaceWarscoreLow` | -22 | -35 | yenilgi kabullenmesi geç |
| `peaceExhaustion` | 62 | 72 | |
| `peaceMaxWarTicks` | 480 gün | 720 gün | bir kuşatma+yürüyüş döngüsüne yer |
| `peaceWarscoreHigh` | 35 | 45 | kazanan taraf daha fazla toprak ister |

`armyprobe` artık barış eşiklerini sabit metin değil `AI_BALANCE`'tan okuyor (tuning sonrası
yanlış rapor vermesin).

## Sonuç

| Metrik (60 yıl) | Baseline | Şimdi |
|---|---|---|
| `ownerChanges` (vilayet el değişimi) | 0 | 46 |
| `controllerChanges` (işgal) | ~193 (12 yılda) | 919 |
| Savaşsız geçen yıl | 11–60 (hiç savaş yok) | 0 (her yıl 1–4 savaş) |
| Savaş ilanı | 1 | 5 (60 yılda) + sürekli |
| `battle` olayı | 4 | 93 |
| `overrun` | 1 | 49 |
| `siegeEnd` | 0 | 2 |

30 yıllık simcheck: prestij 55–324 → 62–485 (savaş kazanılıyor), mana 5.1k–9.8k → 0.7k–5.5k
(birlikler gerçekten besleniyor), isyan 5–6 → 25 (fetih + savaş yorgunluğu; 3.3/3.6 hedefi).

`victoryprobe`: sovereignty y26.0 (oyuncu kazanıyor — 3.4'te zorlaştırılacak),
throne y5.0 (3.4), conquest 150 y'de yok (3.4).

## Kapı

`npm run verify` **PASS 8/8** (95 s). Determinizm: `88e013e9d21dded8` (davranış değişimi beklenen).
