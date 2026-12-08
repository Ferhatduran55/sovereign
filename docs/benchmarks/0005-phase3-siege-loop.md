# 0005 — Faz 3.3: kuşatma/savaş döngüsünü tamir et

Tarih: 2026-12-08 · Kapsam: `engine/combat/ArmyManager.ts`, `engine/combat/CombatResolver.ts`,
`engine/sim/AISystem.ts`, `engine/content/balance/{ai,siege}.ts`, `shared/types/entities.ts`

## Baseline sorunu

60 yılda `ownerChanges = 0`, 665 kuşatma başlamış **6 tanesi** tamamlanmış. Yani fetih yok.
Üç ayrı hata üst üste biniyordu:

### 1. Kuşatma emri hiç tamamlanmıyordu (`ArmyManager.runOrder · besiege`)

Emir "hedefe yürü" idi; hedef alındığında (özellikle `settlement: 'none'` sahipsiz vahşi
vilayetlerde kontrol anında eline geçiyordu) emir temizlenmiyordu. Ordu ölümcül bir döngüde
kare üstünde bekliyordu: **kuşatma emri verilen orduların %89'u hedefin 15 biriminde, kuşatma
yok.** 30 yıl boyunca 172 bin örnek bu durumu gösterdi.

### 2. Kuşatma başlatma yarıçapı ordunun durabildiği yerle uyuşmuyordu

`startSieges` 16 birim istiyor, ordu ise hedefin 15 biriminde duruyor (tam sınırda kalıyordu).
Ayrıca "26 birimde düşman ordusu varsa kuşatma başlamaz" kuralı, komşu vilayetten **geçen**
her düşman ordusuyla kuşatmayı bloke ediyordu (muharebe ~8 birimde başlıyor).

### 3. Kuşatma ilerlemesi sıfırlanıyordu

Kuşatma ordusu bir an ayrıldığında (muharebe, ricat) kayıt siliniyor; tekrar başlayınca
`progress` 0'dan başlıyordu. %99'da kaybedilen kuşatmalar bu yüzdendi. Ayrıca isyancı
kuşatmaları `attacker = -1` olduğu için `attackerGone` sayılıyor, isyanlar hiç bastırılamıyordu.

## Değişiklik

| Ne | Önce | Sonra |
|---|---|---|
| `besiege` emri tamamlanma | yok | hedef bizimse / vahşiyi işgal ettiysek / müttefik tutuyorsa emir `none`'a döner (isyancı vilayeti asla bırakılmaz) |
| `siegeProximity` | 16 | 16 (yeni ad) |
| `orderedSiegeRadius` | — | 30 — açıkça kuşatma emri alan ordu daha uzaktan başlayabilir |
| `enemyLiftRadius` | 26 | **12** |
| `graceTicks` | — | 300 (30 gün) — ordu ayrılsa da ilerleme korunur, devralan ordu devam eder |
| isyancı kuşatması | `attacker=-1` → iptal | `s.attacker < 0` isyancı sayılır |
| `s.armyIds` | sadece ekleme | her tick senkron (bayat kayıt kuşatmayı "terk edilmiş" gösteriyordu) |
| tehdit değerlendirmesi | dünya çapında düşman gücü | `threatRadius 140` içindeki düşman gücü + `offensiveShare 0.34` (denk güçte bile taarruz sürer) |
| isyancı bastırma | yok | `rebelPerArmy 4` — isyancı elindeki vilayetlere en yakın ordular gönderilir |
| barış | ws/yaş eşiği | `peaceMinWarTicks 1800` (180 gün) — kuşatma ortasında barış olmaz; kesin üstünlükte (`ws ≥ 45`) sınır vilayeti talep edilir (`peaceCostBorderCity 26 / Village 16`) |

## Sonuç (30 yıl, seed 123456)

| Metrik | Baseline | Faz 3.2 sonu | **Faz 3.3 sonu** |
|---|---|---|---|
| `ownerChanges` | 0 | 23 | **58** |
| Tamamlanan kuşatma | 0–6 | 9 | **15** |
| Aktif kuşatma (y30) | 4 (takılı) | 9 | 14 |
| `battle` olayı | 4–72 | 72 | 88 |
| `overrun` | 1–35 | 35 | 44 |
| En büyük alem | 81 | 74 | **92** |
| En küçük alem | 22 | 24 | **14** |
| prosperity ort. | 55.2 | 47.3 | 40.7 |
| unrest ort. | 1.3 | 7.0 | 23.9 |

Yani dünya artık gerçekten değişiyor: 30 yılda bir alem ikiye katlanıp bir diğeri yarıya iniyor.
Bedeli: savaş yorgunluğu + fetih → `unrest 23.9` ve 62 isyancı ordusu. Bu **bilinçli** bir sonraki
adım (3.6 vali/divan ve 3.7 isyan bastırma) — isyancılar artık bastırılabiliyor.

## Kapı

`npm run verify` **PASS 8/8** (115 s). Determinizm `0bf842be65ff99fa`.
`victoryprobe`: sovereignty y19.0 (artık **oyuncu olmayan** bir alem kazanıyor, b1),
throne y5.0 (3.4), conquest yok (3.4).
