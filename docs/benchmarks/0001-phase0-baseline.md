# 0001 — Faz 0 taban çizgisi (baseline)

- **Tarih:** 2025-12-08
- **Commit:** Faz 0 kapanışı (`docs: record baseline benchmark`)
- **Amaç:** Faz 1 ve 2'nin **davranış değiştirmediğini** kanıtlamak için referans sayılar.
  Her refactor commit'inden sonra bu tabloyla karşılaştır; fark varsa regresyon vardır.
- **Ortam:** Node 22.22.3, `tsx` 4.23.15, tek makine. Süreler yaklaşık.

---

## 1. Determinizm

| Test | Komut | Sonuç |
|---|---|---|
| Aynı süreç, aynı seed | `npm run determinism -- 5 123456` | **PASS** — run1 = run2 = `7e6ce0bb4e380b16`; farklı seed `ca45b73e051c6c6e` |
| Süreler | — | run1 2272 ms, run2 1773 ms, diğer 1889 ms (ilk koşum JIT ısınması) |
| Kayıt → **ayrı süreç** devam | `npm run reloadprobe -- --write 2 …` + `--continue 2 …` ×2 | **PASS** — iki bağımsız devam aynı hash `f3e1c36211e8b0d7` (tick 14400) |

> Not: reload testi bu seed'de geçti. Modül seviyesi state (`WarCouncil.sessions`,
> `CombatResolver.startOrg`) hâlâ risklidir — Kurultay oturumu açıkken kayıt/yükleme senaryosu
> Faz 2.8'de hedefli olarak test edilecek.

## 2. Denge KPI'ları — `npm run simcheck -- 30 123456 normal 5`

| KPI | Değer |
|---|---|
| Hayatta kalan krallık | 6 / 6 |
| Açık savaş (30. yıl) | 1 |
| Ordu sayısı / boşta | 47 / **44** |
| Kasa (krallık başına) | 274k – 313k altın |
| Aylık gelir | +851 … +1229 |
| Asker (krallık başına) | 1.393 – 3.960 |
| `manpowerMax` | 3.553 – 9.049 |
| **Ordu / manpowerMax** | **%20 – %45** (en kötü: realm 0 → 1393/6252 = %22) |
| Refah ort. / kapasite ort. | **55.2 / 93.3** (%59) |
| taxHeat ort. | 5.9 |
| Unrest ort. / >50 olan | 1.3 / 7 vilayet |
| İşgal edilmiş vilayet | 6 / 307 |
| Bina seviye toplamı | irrigation 703, roads 677, walls 671, watchtower 640, market 609 |
| Olay sayacı (son 500) | invest 352, rebel 96, siegeStart 18, war 3, peace 2 |
| Sim süresi | 30 yıl ≈ 6.2 sn (0.6 ms/gün) |

## 3. Kuşatma / fetih — `npm run simprobe -- 15`

| KPI | Değer |
|---|---|
| Sahiplik değişimi (aylık kontrol) | **4 / 15 yıl** |
| Maks. kuşatma ilerlemesi | %100'e ulaştı (1 kez) |
| **Tamamlanan kuşatma** | **0** |
| `siegeStart` / `siegeEnd` olayı | 16 / 1 |
| `battle` / `rout` / `overrun` | 8 / 0 / 4 |

## 4. Zafer süreleri — `npm run victoryprobe`

| Zafer türü | Sonuç | Yorum |
|---|---|---|
| `sovereignty` | **24.2 yıl**, kazanan realm 5 (başlangıçta en büyük: 81 vilayet) | savaş olmadığı için sıralama başlangıçta belli |
| `throne` | **5.0 yıl**, kazanan realm 5 | taht bir başlangıç başkentinde → bedava |
| `conquest` | **150 yılda yok** | `owner` hiç el değiştirmiyor |

## 5. Ordu / kuşatma matematiği — `npm run armyprobe`

| Ölçüm | Değer |
|---|---|
| Başlangıç orduları (krallık) | 3 ordu, 1909 – 2058 asker |
| Garrison ort. / maks | 289 / 400 |
| Başkent kuşatması, 200 güç | 259 gün (%0.39/gün) |
| Başkent kuşatması, 400 güç | 203 gün (%0.49/gün) |
| Başkent kuşatması, 1000 güç | 81 gün (%1.23/gün) |
| Başkent kuşatması, 4000 güç | 35 gün |
| AI otomatik barış | ws < −22 \| exhaustion > 62 \| savaş yaşı > 480 gün \| ws > 35 |

## 6. Mimari / yapı

| Ölçüm | Değer |
|---|---|
| `tsc --noEmit` | 0 hata |
| `vite build` | 3.102 kB tek dosya (gzip 886 kB), ~3.5 sn |
| `npm run arch` | **PASS** (0 ihlal) |
| Katman satırları | shared/types 945, engine 7.461, ui 2.762, app/game 635, i18n 1.612 |
| En büyük dosyalar | `SceneManager.ts` 1.419, `WorldGenerator.ts` 1.395, `en.ts`/`tr.ts` 766 |
| Delta diffing maliyeti | 0.28 ms/tick ≈ 2.8 ms/sim-sn (307 vilayet + 18 ordu) |

---

## Faz kapısı kontrol listesi (Faz 1 ve 2'de her commit sonrası)

- [ ] `npm run typecheck` → 0
- [ ] `npm run build` → başarılı, boyut kayda geçti
- [ ] `npm run arch` → PASS
- [ ] `npm run determinism` → PASS, **hash aynı** (`7e6ce0bb…` — 5 yıl/123456 için)
- [ ] `simcheck` KPI'ları §2 ile aynı (±0)
- [ ] `simprobe` §3, `victoryprobe` §4, `armyprobe` §5 ile aynı
- [ ] Fark varsa: gerekçe + yeni benchmark dosyası
