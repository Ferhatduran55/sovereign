# 0020 — Vergi kervanla gelir, korp bir formasyondur, yolu oyuncu çizer

Tarih: 2026-12-09 · Kapsam: `src/engine/sim/TaxSystem.ts` (yeni), `EconomySystem.ts`,
`CourierSystem.ts`, `advance.ts`, `src/engine/combat/ArmyManager.ts`, `CombatResolver.ts`,
`SettlementSystem.ts`, `VassalGovernance.ts`, `src/shared/types/*`, `src/shared/save/migrate.ts`,
`src/ui/HudOverlay.ts`, `InfoBoxPanel.ts`, `scripts/treasuryprobe.ts` (yeni),
`scripts/corpsprobe.ts` (yeni), `scripts/siegeholdprobe.ts`, `scripts/migrateprobe.ts`,
`scripts/verify.sh`

## Talep

> "Para vergi ve herhangi bir şey ulak gittikten sonra anında oluyor; vergilerin vade kervanlar ile
> başkente belirli aralıklarla ... ya da istendiğinde başkente, eğer başkent mümkün değilse krala
> gitmeli."
>
> "Korpu ve yol yapma mantığı düz hesap ve kendi istediğimiz yerlerden yol ve köprü yaptiramiyoruz.
> Kendi yol ve köprümüzü eyaletteki istediğimiz yere yapabilmeliyiz."
>
> "Her bölgeye Divan kur diye birşey var ancak hiçbir işe yaramıyor. Boş olan bir araziye ... bir köy,
> kale, şehir yerleşimi yoksa bir anlamı olmuyor."

Üç şikâyet, tek teşhis: motorda **işi yapıyormuş gibi görünen ama yapmayan** bir katman vardı.

## Bu bir denge değişikliği mi?

**Evet, bilerek.** Ekonomiye gecikme girdi: vergi artık assessment anında hazineye girmiyor.

```
seed=123456 years=5  run1=8e048d81fa2dd252  run2=8e048d81fa2dd252  other=2b126e405c8b867b
```

Hash `e9dc750842175f85` → `8e048d81fa2dd252` **değişti**. Bu bir regresyon değil, değişikliğin
kendisi: eski hash "vergi anında gelir" dünyasına aitti. `PASS: deterministic across runs, and
seed-sensitive` — iki koşu aynı, farklı seed farklı.

## Ölçüm

`bench` aracı, 30 yıl / seed 123456 / normal / 5 rakip:

| KPI | Değer | Not |
|---|---|---|
| `siegeStart` | 474 | kuşatmalar başlıyor; sonuç KPI'ları simcheck metninden okunamadı (bilinen sınır) |
| `worldGold` | 558.148 | para artık boru hattından geçiyor, anında değil |
| `occupiedProvinces` | 30 | |
| `besiegedProvinces` | 0 | son tick'te kuşatma yok — `siegeholdprobe` senaryosunun neden kırılgan olduğunu bu sayı açıklıyor |
| `avgProsperity` | 38,6 | |
| `avgUnrest` | 21,2 | |
| `idleArmies` | 82 / 99 | |

5 KPI `—`: bench, simcheck çıktısını ayrıştırıyor ve o metin değişmiş. Bu işin kapsamı değil ama
kaydedildi — "ölçtüm" iddiası denetlenebilir olsun diye.

## Teşhis — üçü de aynı hataydı

| Şikâyet | Kodda ne vardı | Neden işe yaramıyordu |
|---|---|---|
| Vergi anında | `EconomySystem.ts:51` `realm.gold += gold` | Haritadaki kervan dekorasyondu; para yola çıkmadan harcanmıştı |
| Korp düz hesap | `ArmyManager.assignCorps` `order: emptyOrder()` | `corps.order` **hiç okunmuyordu**; gruplamak defter tutmaktı |
| Yol düz hesap | `constructRoad(fromId, toId)` | Sadece eyalet merkezleri arası, sabit 60 altın |
| Divan işe yaramaz | `establishDivan` `return false` | `city\|castle` yoksa **sessizce** false; UI da butonu gizliyordu |

## 1. Vergi kervanla gelir

Akış: **assessment** (`province.heldTax`) → **yükleme** (`courier.gold`) → **varış**
(`arriveTax` → `deliverTax` → `realm.gold`).

- `collectTax` artık yalnızca `heldTax`'e yazar. Hazinenin büyüdüğü **tek** yer `deliverTax`.
- Rota kuralı, kullanıcının söylediği sırayla: **başkent** → **hükümdarın eyaleti** →
  **en yakın kontrollü eyalet** → **hiçbiri** (vergi bekler). Kuşatma altındaki başkent atlanır —
  kervan kuşatma hattına sürülmez.
- Otomatik kervan `taxCaravanIntervalDays` (90) aralığında. Oyuncu **şimdi gönder** diyebilir:
  ekspres sefer hız kazandırır, **teslimat kazandırmaz**; ücreti hazineden alınır.
- Kaybedilen kervan zaten ganimeti yağmacıya veriyordu — artık bu gerçek para.
- `realm.income` **kazanç oranı** oldu, hazine deltası değil: kervan yoldayken delta iyi bir ayda
  bile negatif okurdu ve HUD'da anlamsız görünürdü.

**Probe (`treasuryprobe`, 24 kontrol):** assessment hazineyi büyütmüyor · eyalet tam olarak
assessment kadar tutuyor · gönderimde hazine değişmiyor · varışta hazine tam kargo kadar artıyor ·
yok edilen kervan hazineye hiçbir şey eklemiyor · kuşatma altındaki başkent atlanıyor · eşiğin
altındaki yük kaybolmuyor · hiçbir eyalet negatif vergi tutmuyor.

## 2. Korp bir formasyondur

Lider formasyon emrini uygular; üyeler **lidere** gider (`maxLag` içinde tutulur, `dropLag` geçilirse
kopar). Kopma şart: bir yorgun birlik korpu sonsuza kadar kilitleyemez.

**Denenmiş ve vazgeçilmiş yol:** emri *her üyeye* yaymak. Bu, liderden uzaktaki bir üyeye de
`besiege` emri veriyordu ve `besiegingArmies` bu emri "kuşatmada" saydığı için, kuşatmacılar ölüyken
bile kuşatma açık kalıyordu. `siegeholdprobe` yakaladı (2 kontrol kırmızı). Doğru tasarım: emir
liderin, üyeler lideri takip eder.

**Probe (`corpsprobe`):** emir korp kaydına yazılıyor · üye emri **miras almıyor** · lider emri
taşıyor · geride kalan üye boşluğu kapatmak için yol planlıyor · `dropLag` ötesindeki üye koparılıyor
ama korp yaşıyor.

## 3. Yol ve köprü oyuncunun çizdiği yerden

`constructRoad` iki biçim kabul ediyor:

- `(fromId, toId)` — mevcut kısayol, eyalet merkezleri arası (UI buna bağlı, korundu)
- `(from: Vec2, to: Vec2)` — oyuncunun seçtiği iki nokta, `buildRoadAt` komutuyla

Fiyat düz 60 değil: **uzunluk × altındaki arazi**. Kısa bir dağ yolu, uzun bir ova yolundan pahalı
olabilir. Köprü zaten nokta kabul ediyordu ve nehir gücünü o noktada ölçüyordu.

**Probe:** fiyat pozitif · uzun yol kısa yoldan pahalı · yol oyuncunun verdiği noktada başlıyor ve
bitiyor · eyalet merkezinde başlamıyor (eski düz davranış değil) · hazine tam hesaplanan fiyatı
ödüyor · eyalet-çifti kısayolu hâlâ çalışıyor.

## 4. Boş arazide Divan

`establishDivan` artık `none|village` arazide de çalışıyor ve **yerleşim hazırlıyor**: nüfus ve
refah birikir, dolduğunda eyalet **köy** olur. Aynı arazi şartı (kuru, verimli, sığ su yok) ve aynı
`settlementChanges` yolu kullanılıyor, yani renderer olayı görüyor. Süre ~12 ay — bölgeyi savunmayı
gerektiren bir plan, bir merak değil.

UI'deki asıl hata da buydu: buton `city|castle` bloğunun içindeydi, yani en çok işe yarayacağı yerde
**gizliydi**. Artık her sahiplenilmiş eyalette var; boş arazide metni "Divan Kur: Köy Kur", ve
kurulum yüzdesi motordan geliyor (`divan.founding`).

**Probe:** boş arazide Divan kuruluyor · ilerleme sıfırdan başlıyor · köy gerçekten kuruluyor ·
kurulum tamamlanınca ilerleme temizleniyor · renderer olayı düşüyor · köyün adı ve nüfusu var ·
makul sürede (≤ 24 ay).

## Yan düzeltmeler

- **Save v8.** v7 kaydında `heldTax` yok; ilk assessment'te `undefined` okunup vergi kaybolurdu.
  Migration eksik alanı sıfırlıyor, **var olan havuzu koruyor** (oyuncunun parası) — probe ikisini de kanıtlıyor.
- **HUD.** Altın kolonunda "yolda X" görünüyor. Bu olmadan oyuncu sağlıklı bir oran ile donmuş bir
  hazineyi yan yana görüp sebebini öğrenemiyordu.
- **`siegeholdprobe` senaryosu.** Senaryo `world.sieges[0]`'ı koşu sonunda alıyordu; dünya son tick'te
  barıştaysa test **konu yokluğundan** iki kırmızı veriyordu. Artık kuşatma koşu sırasında yakalanıyor
  ve gerekirse sahne yeniden kuruluyor — yani test gerçekten bir şey ölçüyor.

## Kapılar

| Kanal | Komut | Sonuç |
|---|---|---|
| Tip | `npx tsc --noEmit` | temiz |
| Mimari | `npm run arch` | PASS |
| Vergi | `scripts/treasuryprobe.ts` | 24/24 |
| Korp/yol/Divan | `scripts/corpsprobe.ts` | 29/29 |
| Kuşatma canlılığı | `scripts/siegeholdprobe.ts` | 8/8 |
| Göç | `scripts/migrateprobe.ts` | 15/15 |
| Determinizm | `npm run determinism` | `8e048d81fa2dd252` (bilerek değişti) |
| Tam kapı | `npm run verify` | PASS |

## Bilinen sınırlar

- **Ekspres kervan ücreti sabit oran (%5).** `taxCaravanExpediteMul` hızı ölçekliyor ama ücret
  ayrı bir sabit değil; istenirse `ECONOMY_BALANCE`'a taşınmalı.
- **Korp kopan üye geri katılmıyor.** `dropLag` ötesindeki üye ayrılıyor ve kendiliğinden dönmüyor;
  oyuncu yeniden gruplayabilir. Otomatik katılma, kilitleme riskini geri getirirdi.
- **Yol fiyatı örneklemedir**, integral değil: 16 birimde bir örnekleniyor. Çok kıvrımlı bir vadide
  fiyat birkaç altın sapabilir.
- **Divan kurulumu tek köy** üretiyor; kasaba/kale büyümesi bu işin kapsamı dışında.
