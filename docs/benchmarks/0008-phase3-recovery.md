# 0008 — Faz 3.6/3.7: savaş sonrası toparlanma + isyan bastırma dengesi

Tarih: 2026-12-08 · Kapsam: `engine/content/balance/{economy,victory}.ts`,
`engine/sim/EconomySystem.ts`

## Problem

Faz 3.3'te dünya "değişmeye" başladı, ama **kalıcı hasar** birikiyordu:

- `devastation` günde 0.15 azalıyor, kuşatma sırasında günde 0.3 ekleniyordu → savaş alanı
  vilayetler hiç iyileşmiyordu.
- 30 yılda `prosperity 55.2 → 37.3`, `unrest 1.3 → 5.3`, 8 isyancı ordusu kalıcı hale gelmişti.
- İsyancı bastırma emri (3.3) çalışıyordu ama isyanlar yeniden ürüyordu.

## Değişiklik

`ECONOMY_BALANCE` içine barış toparlanması eklendi (savaşta eski değerler geçerli):

| Anahtar | Değer | Etki |
|---|---|---|
| `peaceDevastationDecay` | 0.2 (savaşta 0.15) | yıkım barışta daha hızlı silinir |
| `peaceUnrestDecay` | 0.35/gün | huzursuzluk barışta düşer |
| `peaceProsperityBonus` | 0.15/gün | vilayet refaha döner |
| `peaceManpowerRegen` | 0.004·max/gün | ordular barışta yeniden dolar |
| `peaceRecoveryDays` | 365 | (kullanım: raporlama) |

Ayrıca `sovereigntyChaserShare 0.6 → 0.7` — barışta büyüme hızlandığı için liderlik şartı sıkılaştı.

## Sonuç (30 yıl, seed 123456)

| Metrik | Faz 3.5 | Şimdi |
|---|---|---|
| İsyancı ordusu | 8 | **2** |
| `unrest` | 5.3 | **3.0** |
| En büyük alem | 86 | 79 |
| Aç ordusu | 76 | 64 |
| Gönüllü ordu (idle) | 34/76 | 31/64 |
| Toplam asker | 23.1k | 22.4k |
| Altın (en zengin) | 264k | 354k |

Savaş hâlâ haritayı değiştiriyor (30 yılda 20 el değişimi), ama artık dünya **toparlanabiliyor**:
isyanlar söndürülüyor, refah geri dönüyor, ordular barışta doluyor.

## Zafer süreleri (150 yıl, seed 123456)

| Zafer | Faz 3.5 | Şimdi |
|---|---|---|
| `sovereignty` | y32.7 | y34.3 |
| `throne` | y15.5 | y40.3 (taht daha sık el değiştiriyor) |
| `conquest` | yok | yok (5 alem hayatta) |

## Kapı

`npm run verify` **PASS 8/8** (177 s). Determinizm `45488418418e68c6`.
