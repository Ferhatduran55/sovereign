# 0009 — Faz 3.8/3.9: oynanış temposu (ateşkes, savaş sıklığı, manpower)

Tarih: 2026-12-08 · Kapsam: `engine/content/balance/{ai,economy}.ts`,
`engine/sim/DiplomacySystem.ts`

## Problem

Dünya "hareket ediyordu" ama temposu düşüktü ve savaşlar kendini yeniden üretemiyordu:

| Belirti | Ölçüm |
|---|---|
| Kazanılmış muharebe | 30 yılda **6** |
| Savaş | 30 yılda 3–4, yıllar boyu 0 |
| Ateşkes | **1080 gün (3 yıl)** — savaş bitince dünya donuyordu |
| Manpower | 30 yıl sonunda 4 alimin 400–900 (max'ın %4–8'i) |
| `unrest` | 18.3 (kuşatma yükü) |

## Değişiklik

| Anahtar | Önce | Sonra | Gerekçe |
|---|---|---|---|
| `truceDays` | 1080 (sabit) | **360** | kazanılan savaşın ardından takip gelebilsin |
| `warGraceDays` | 60 | 45 | dünya daha erken hareket etsin |
| `warChanceBase` | 0.10 | 0.14 | savaş ilanı sıklığı |
| `manpowerReplenishRate` | 4.5%/ay | **7%/ay** | iki savaşı üst üste yapan alem 5 yıl boyunca ordusuz kalıyordu; 0'dan dolum ~14 ay |

## Sonuç (30 yıl, seed 123456)

| Metrik | Faz 3.7 | Şimdi |
|---|---|---|
| `battle` olayı | 6–111 | **115** |
| `overrun` | 1 | **52** |
| `siegeEnd` | 0 | **12** |
| Manpower (max'ları 4.8k–12.5k olan alemler) | 264–4.883 | **149–10.881** |
| `unrest` | 18.3 | **4.8** |
| Savaş (y30) | 4 | 4 |
| En büyük / en küçük alem | 74 / 21 | **94 / 18** |

## Zafer süreleri (150 yıl)

| Zafer | Faz 3.7 | Şimdi |
|---|---|---|
| `sovereignty` | y34.3 | **y40.7** (b0) |
| `throne` | y40.3 | **y59.7** (b4 — taht el değiştiriyor) |
| `conquest` | yok | yok |

Üç zafer de artık "oynanabilir uzunluk"ta (40 / 60 / >150 yıl) ve hiçbiri bedava değil.

## Kapı

`npm run verify` **PASS 8/8** (222 s). Determinizm `696f872ed4aca4a8`.
