# Skill: Denge ve Simülasyon

Bu rehber, oyunun dengesine dokunan herkes (insan veya ajan) için. **Kural: ölçmeden değiştirme.**

---

## 1. Neden headless koşuyoruz

Oyunun tamamı tarayıcıda çalışır; bir denge değişikliğini oynayarak doğrulamak saatler alır ve
subjektiftir. `scripts/` altındaki harness'lar **aynı simülasyon kodunu** (`src/engine/**`)
renderer ve worker olmadan çalıştırır → 30 oyun yılı ~6 saniyede ölçülür.

Harness'lar `src/`'den import eder; hiçbir kopya kod yoktur. Bir sistemin sırası değişirse
`scripts/simcheck.ts` içindeki `daily()` fonksiyonu da güncellenmeli (yorumda belirtilmiştir).

---

## 2. Araçlar

```bash
npm run simcheck    -- 30 123456 normal 5    # <yıl> <seed> <zorluk> <rakip>
npm run simprobe    -- 15                    # kuşatma & sahiplik churn
npm run victoryprobe                         # zafer türü başına süre
npm run armyprobe                            # başlangıç orduları, garrison, kuşatma günleri
npm run determinism -- 5 123456              # determinizm kapısı
npm run siegeholdprobe -- 12                 # kuşatma canlılığı (donan il / sahipsiz kuşatma)
```

`simcheck` sonunda üç blok yazar: zaman serisi (her 12 ayda bir), krallık tablosu, ve
**province/army audit** (refah, taxHeat, unrest, bina seviyeleri, ordu dağılımı).

---

## 3. KPI tablosu (referans)

| KPI | Nasıl okunur | Faz 0 tabanı | Hedef (Faz 3 sonu) |
|---|---|---|---|
| El değiştiren vilayet / 10 yıl | `simprobe` → `ownerChanges(monthly)` | 4 / 20 yıl | %8–15 (≈25–45 / 20 yıl) |
| Tamamlanan kuşatma | `simprobe`/`siegeprobe` → `siegeEnd` vs `siegeStart` | 0–1 / 12–18 (eski, ölçüm bozuktu) | %1–3 (yeni taban: 108/7.567 · 15 yıl) |
| Ordusuz donmuş vilayet (gün) | `siegeholdprobe` → "longest province freeze" | 1.131 gün | **≤ 5 gün** (grace 3 gün) |
| Hayatta kalan krallık (100 yıl) | `simcheck` `realms=` | 6/6 | 2–4 |
| Ordu / `manpowerMax` | `simcheck` army audit | %20–45 | %60–80 |
| Kasa / aylık gelir | `simcheck` krallık tablosu | ~300× | 5–15× |
| Refah / kapasite | `simcheck` province audit | 55 / 93 | ≥ %75 |
| Boşta ordu | `simcheck` `idle armies` | 44/47 | < %40 |
| `throne` zaferi | `victoryprobe` | 5.0 yıl (bedava) | 25–60 yıl |
| `conquest` zaferi | `victoryprobe` | 150 yılda yok | ≤ 120 yıl |
| Determinizm | `determinism` | PASS | PASS (asla bozulmaz) |

Taban kaydı: `docs/benchmarks/0001-phase0-baseline.md`.

---

## 4. Protokol (değişiklik → ölçüm → kayıt)

1. **Önce ölç.** Değiştireceğin KPI'nın güncel değerini `simcheck`/`simprobe` ile al ve not et.
2. **Değeri `content/balance/` üzerinden değiştir.** Sistem dosyasına dokunmak zorunda kaldıysan
   bu bir *mimari* değişikliktir: ADR + ayrı commit.
3. **Aynı seed ile yeniden ölç.** 3 farklı seed'de tekrarla (en az `123456`, `777`, `424242`) —
   tek seed yanıltıcıdır.
4. **Yan etkileri kontrol et.** Denge değişiklikleri zincirleme etki yapar; ör. ordu talebi artınca
   kasa erir, bu da bina yatırımını düşürür. En az 4 KPI'ya bak.
5. **`npm run determinism`** geçmeli (denge değişikliği determinizmi bozmamalı).
6. **`docs/benchmarks/NNNN-<faz>-<konu>.md`** dosyasına önce/sonra tablosu yaz.
7. KPI kötüleştiyse **gerekçesini** yaz (bazen kasıtlıdır, ör. kuşatmayı hızlandırınca isyan artar).

---

## 5. Sık yapılan hatalar

| Hata | Sonuç | Doğrusu |
|---|---|---|
| Tek seed'de ölçmek | yanlış genelleme | 3 seed |
| `AISystem.ts` içindeki sayıyı doğrudan değiştirmek | denge mantığa gömülür, geri alınamaz | `content/balance/ai.ts` |
| Simülasyona `console.log` bırakmak | 10 TPS × 30 yıl = milyonlarca satır | geçici ölçümü harness'a ekle |
| `simcheck`'i 100 yıl koşmak | 20 sn, gereksiz | 30 yıl çoğu KPI için yeterli; uzun ufuk için 100 yıl **tek** koşum |
| Kuşatma süresini kısaltıp barış eşiğini unutmak | savaşlar yine bitmez | 3.2'de ikisi birlikte |
| `victory: 'endless'` unutmak | zafer 5. yılda simülasyonu durdurur, ölçüm bozulur | Harness'lar varsayılan `endless` kullanır |

---

## 6. Yeni bir KPI eklemek

`scripts/simcheck.ts` sonuna ekle; çıktı **tek satır, parse edilebilir** olmalı
(`anahtar=değer`). Faz benchmark dosyasına da aynı satırı yaz ki karşılaştırma otomatikleşsin.
