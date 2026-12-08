# 0002 — Faz 1: veri/denge çıkarımı (davranış değişmedi)

- **Tarih:** 2025-12-08
- **Amaç:** Faz 1'in **bit-birebir** davranış koruduğunu kanıtlamak ve yeni veri katmanını belgelemek.

## 1. Determinizm (ana kanıt)

| Koşum | Hash |
|---|---|
| Faz 0 tabanı (5 yıl / 123456) | `7e6ce0bb4e380b16` |
| Faz 1.2 (units + cultures) | `7e6ce0bb4e380b16` ✅ |
| Faz 1.3 (buildings + edicts + doctrines) | `7e6ce0bb4e380b16` ✅ |
| Faz 1.4 (AI + siege sabitleri) | `7e6ce0bb4e380b16` ✅ |
| Faz 1.6 (ekonomi katsayıları) | `7e6ce0bb4e380b16` ✅ |
| Faz 1.7 (zorluk + zafer + ikmal) | `7e6ce0bb4e380b16` ✅ |

**Sonuç:** veri çıkarımı simülasyon sonucunu tek bit değiştirmedi.

## 2. Denge KPI'ları — `simcheck 30y`, `simprobe 15y`, `victoryprobe`, `armyprobe`

Faz 0 tabanıyla **satır satır aynı**:

| KPI | Faz 0 | Faz 1 |
|---|---|---|
| realm 0 (Aldermark) altın / asker | 311.228 / 1.393 | 311.228 / 1.393 |
| Refah / kapasite / taxHeat | 55.2 / 93.3 / 5.9 | 55.2 / 93.3 / 5.9 |
| Boşta ordu | 44/47 | 44/47 |
| Olay sayacı | invest 352, rebel 96, siegeStart 18, war 3, peace 2 | aynı |
| Sahiplik değişimi / tamamlanan kuşatma | 4 / 0 | 4 / 0 |
| `throne` / `sovereignty` / `conquest` | 5.0y / 24.2y / yok | 5.0y / 24.2y / yok |
| Kuşatma matematiği (200/400/1000 güç) | 259 / 203 / 81 gün | aynı |

## 3. Yeni yapı

### `src/data/` (tanımlar)
| Dosya | İçerik | Eski yeri |
|---|---|---|
| `registry.ts` | `createRegistry`, `validateDefinitions`, `register` | yeni |
| `units.ts` | 6 birim tanımı (`UNIT_DEFS`, `UNIT_BY_ID`) | `ArmyTemplate.ts` |
| `cultures.ts` | 8 kültür profili (`CULTURE_DEFS`, `CULTURE_BY_ID`) | `ArmyTemplate.ts` |
| `buildings.ts` | 5 bina (`BUILDING_DEFS`, `BUILDING_IDS`) | `types/world.ts` |
| `edicts.ts` | 8 ferman + `aggregateEdicts` | `types/diplomacy.ts` |
| `doctrines.ts` | 10 doktrin + `DOCTRINES_BY_CONTEXT` | `types/diplomacy.ts` |

### `src/engine/content/balance/` (denge)
| Dosya | Kapsam |
|---|---|
| `ai.ts` | 26 AI sabiti (savaş ilanı, barış eşikleri, ordu talebi, düşünme aralığı, yatırım) |
| `siege.ts` | 14 kuşatma sabiti (süre formülü, power bounds, assault, lift radius) |
| `economy.ts` | 70 ekonomi katsayısı (vergi, refah, nüfus, bina maliyeti, skor, iflas) |
| `supply.ts` | 30 ikmal/attrition katsayısı |
| `difficulty.ts` | 4 zorluk profili (şu an yalnız `aiGoldStart` aktif — Faz 3'te genişleyecek) |
| `victory.ts` | zafer eşikleri (taht süresi, sovereignty payı, yıl limiti) |

### Shim'ler (Faz 2.9'da silinecek)
`ArmyTemplate.ts` → `UNIT_STATS`, `CULTURE_PROFILE`, `UnitStats`, `CultureProfile`
`types/diplomacy.ts` → `EDICT_DEFS`, `EDICT_PILLARS`, `ZERO_EFFECTS`, `aggregateEdicts`, `DOCTRINES_BY_CONTEXT`
`types/world.ts` → `BUILDINGS`

## 4. Kazanç

- Denge tuning'i artık sistem dosyasına dokunmuyor: ör. kuşatma süresi = `content/balance/siege.ts`.
- `validateDefinitions()` worker boot'unda çalışıyor: çift/eksik id oyunu başlatmıyor (dev'de throw).
- `ArmyTemplate.ts` 196 → 160 satır; `types/diplomacy.ts` 169 → 105; `types/world.ts` veri tablosundan arındı.
- `npm run arch` yeni `data/` katmanını da denetliyor (DOM/engine importu yasak).

## 5. Bilinen borç

- Zafer eşikleri ve ekonomi skor ağırlıkları **iki yerde** tekrar ediyor (`economy.ts` skor ağırlıkları
  ve `victory.ts` bölge puanları). Faz 3.3'te tek kaynağa indirilecek (`victory.ts` tek doğru).
- `difficulty.ts` profilinin 5 alanı henüz kullanılmıyor (Faz 3.1'de AI ekonomisine bağlanacak).
- `data/doctrines.ts` sıralaması `WarCouncil` davranışını belirliyor; sıra değişikliği = denge değişikliği.
