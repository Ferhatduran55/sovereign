# 0007 — Faz 3.5: divan ekonomisi + diff-tabanlı HUD

Tarih: 2026-12-08 · Kapsam: `engine/sim/AISystem.ts`, `engine/sim/VassalGovernance.ts`,
`engine/content/balance/{ai,economy}.ts`, `ui/HudOverlay.ts`

## A. Divan (meclis) hiç çalışmıyordu

`monthlyDivan()` vergi/bina/asker otomasyonu ve odak (focus) auraları içeriyor, ama **AI hiçbir
zaman `autoTax/autoBuild/autoRecruit` açmıyordu** → oynanışın yarısı ölü koddu.

| Eklenen | Değer |
|---|---|
| `divanAutoTax / divanAutoBuild / divanAutoRecruit` | true |
| `divanBudgetReserve` | 220 |
| `divanFocus{Expansionist,Defensive,Merchant}` | military / defense / economy |
| `manualTaxShare` | 0.5 (kalan vergi elle toplanır) |

Bunun yanında **AI artık vergi de topluyor** (`collectTax`), önceden sadece Divan toplardı.

## B. Asker arzı manpower'tan kopmuştu (kritik hata)

Divan her ay `recruitUnits(..., 100)` çağırıyordu; bu **her ay yeni bir 100 kişilik ordu**
yaratıyor ve `manpower` tükendiğinde bile devam ediyordu. Yıl 20'de bir alem:

```
realm 2: troops=39.016   manpower=3.554   manpowerMax=3.555
```

Yani 11 kat fazla asker. Üç düzeltme:

1. `recruitUnits(..., hostId)` — Divan takviyesi **Divan koltuğundaki mevcut orduyu** büyütür.
2. `divanRecruitMinIncome = 40` — geliri negatife dönmüş alem asker basmaz.
3. `divanRecruitMaxTroopShare = 0.85` — saha askeri manpowerMax'ın %85'ini geçtiyse dur.

| Metrik (30 yıl) | Önce | Sonra |
|---|---|---|
| Toplam asker | 59.513 | 23.132 |
| En kötü sapma | 39.016 asker / 3.554 manpower | 5.662 / 4.899 |
| Altın (realm 0) | 388.041 | 264.356 |
| En büyük alem | 113 vilayet (nüfus patlaması) | 86 |
| Zafer (sovereignty) | y52.9 | **y32.7** |
| Zafer (throne) | y22.7 | **y15.5** |

## C. HUD: 4 Hz tam yeniden kurulum → diff

`Game.onFrame` 4 Hz'de `hud.update()` çağırıyor ve `update()` **tüm sol-üst paneli sıfırdan**
kuruyordu: ~40 düğüm, her seferinde. İki sonucu vardı: (1) imlecin altındaki düğme tıklama
sırasında yok olabiliyordu, (2) sürekli GC baskısı.

Yeni model: ağaç bir kez kurulur (`nodes` alanında tutulur), 4 Hz'de `patch()` yalnızca
**değişen metni** yazar (`textContent` karşılaştırmalı). Bayrak (flag) sayıları değişince sadece
sayı güncellenir; bir bayrak sıfırdan farklı hale gelirse (imza değişimi) o satır yeniden kurulur.
Harita modu düğmeleri ve hız düğmeleri sınıf karşılaştırmasıyla güncellenir.

Tam yeniden kurulum artık yalnızca: dil değişimi, panel açma/kapama, harita modu, oyuncu değişimi.

## Kapı

`npm run verify` **PASS 8/8** (171 s). Determinizm `4a15e9426f6794a5`.
`victoryprobe`: sovereignty y32.7 (b0), throne y15.5 (b0), conquest yok.
