# 0011 — Faz 2.7: tek kanonik simülasyon adımı (`engine/sim/advance.ts`)

Tarih: 2026-12-08 · Kapsam: `engine/sim/advance.ts` (yeni), `engine/sim/SimWorker.ts`,
`scripts/{determinism,simcheck,siegeprobe,victoryprobe,armyprobe,reloadprobe}.ts`

## Sorun

Sistem sırası **altı yerde kopyalanmıştı**: `SimWorker.daily()/step()` + 5 harness. Her biri
kendi `updateWeather → seasonTransition → dailyEconomy → … → monthly*` dizisini yazıyordu ve
zaten ayrışmışlardı:

| Fark | SimWorker | determinism.ts | simcheck.ts |
|---|---|---|---|
| `w.paused` victory'de set edilir | ✅ | ❌ | ❌ |
| çeyreklik `snapshots` | ✅ | ❌ | ❌ |
| aylık sayaç | `day % 30` | `day % 30` | `day % 30` (ama ekstra raporlama) |

Yani "aynı dünyayı oynatıyor muyuz?" sorusunun cevabı koda bakarak verilemiyordu. Yeni bir sistem
eklemek 6 dosyayı düzenlemek demekti (report R1).

## Değişiklik

Yeni `src/engine/sim/advance.ts` — worker'dan bağımsız, deterministik, tek sıra tanımı:

```ts
export function advanceTick(c: SimContext): void   // tick: armies → combat → couriers → gün sınırı
export function advanceDay(c: SimContext): void    // gün: hava/mevsim/ekonomi/…/AI/victory + aylık + çeyreklik snapshot
export function advanceDays(c, days)
export function advanceYears(c, years): number
```

`SimWorker.loop()` artık `advanceTick(ctx)` çağırıyor; 6 harness de aynı fonksiyonu kullanıyor.
Kopya `daily()` fonksiyonları silindi.

## Sonuç

- Determinizm: `87fd613211206e70` — **`run1 == run2`**, süreçler arası fark yok.
  (Önceki `8934e1aa…` değerinden farklı; beklenen: harness artık worker'ın `w.paused`/snapshot
  yan etkilerini de çalıştırıyor, yani oyunla birebir aynı kodu.)
- `reloadprobe`: `--write` sonrası iki ayrı süreç aynı hash (`b0a50f78daec5497`).
- `npm run verify` **9/9 PASS** (230 s).
- Yeni bir mekanik artık **tek yerde** kaydediliyor (`advance.ts`), ADR-0004 ile uyumlu.
