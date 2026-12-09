# 0004 — Hazine kervanla gelir, kolordu tek emirle yürür, yol/köprüyü sen çizersin

Tarih: 2026-12-09 · Durum: plan · Kapsam: `src/engine/sim/{EconomySystem,CourierSystem,
VassalGovernance}.ts`, `src/engine/combat/ArmyManager.ts`, `src/engine/map/Pathfinder.ts`,
`src/shared/types/world.ts`, `src/ui/*`, `docs/benchmarks/0020`

## Üç şikâyet

> "Para vergi ve herhangi bir şey ulak gittikten sonra anında oluyor, vergilerin vade kervanlar ile
> başkente belirli aralıklarla başkente yada istendiğinde başkente, eğer başkent mümkün değilse
> krala gitmeli."
>
> "Korpu ve yol yapma mantığı düz hesap ve kendi istediğimiz yerlerden yol ve köprü yaptiramiyoruz.
> Kendi yok ve köprümüzü eyaletteki istediğimiz yere yapabilmeliyiz."
>
> "Her bölgeye Divan kur diye birşey var ancak hiçbir işe yaramıyor. Boş olan bir araziye bu
> işlevlerin bir köy,kale, şehir yerleşimi yoksa bir anlamı olmuyor."

Üçü de doğru teşhis. Aşağıda her birinin koddaki kanıtı ve düzeltmesi var.

---

## 1. Vergi: para kervanla gelmeli, anında değil

### Bugün

`EconomySystem.collectTax` parayı **çağrıldığı anda** hazineye yazıyor:

```ts
realm.gold += gold;   // satır 51 — ulak nerede olursa olsun, anında
```

Bu üç yerden çağrılıyor ve üçü de farklı davranıyor:

| Çağıran | Ne zaman | Para nereye |
|---|---|---|
| `monthlyEconomy` | her ay, `taxFractionAuto` | doğrudan `realm.gold` |
| `CourierSystem` `collectTax` görevi | ulak varınca | doğrudan `realm.gold` |
| `AISystem` | AI kararı | doğrudan `realm.gold` |

Yani ulak **görsel bir gecikme**, ekonomik bir gecikme değil: kervan yoldayken vergi zaten harcanmış
oluyor. Oyuncunun gördüğü şey ile motorun yaptığı şey ayrı.

### Doğrusu

Vergi bir **alacak**tır: eyalette tahakkuk eder, kervanla taşınır, hazineye varınca girer.

```
tahakkuk (mülk)  →  kervan (yolda)  →  hazine (harcanabilir)
   province.heldTax     courier.cargo      realm.gold
```

- `province.heldTax` — eyaletin kasasında bekleyen vergi. Tahsil edilebilir ama harcanamaz.
- Kervan yola çıkınca `heldTax` düşer, `cargo` yükselir. Yolda soyulursa kaybolur.
- Kervan varınca `realm.gold += cargo`.

### Nereye varır: başkent, yoksa kral

Kullanıcının istediği kural:

1. **Başkent** varsa ve oyuncuya aitse → oraya.
2. Başkent düşmüşse / kuşatma altındaysa / oyuncuya ait değilse → **kralın bulunduğu eyalet**.
3. İkisi de yoksa (kral savaşta, eyalet işgal altında) → kervan en yakın **kontrollü** eyalete gider
   ve orada bekler.

Bu bir fonksiyon: `taxDestination(ctx, realmId) → provinceId | -1`.

### Sıklık

- **Otomatik**: her ay tahakkuk, kervan `ECONOMY_BALANCE.taxCaravanInterval` (varsayılan 90 gün) ile
  yola çıkar. Böylece her ay küçük kervanlar değil, üç ayda bir dolu kervan olur.
- **İstek üzerine**: oyuncu "Şimdi gönder" derse kervan hemen çıkar — ama yine **yolda** vakit geçirir.
  Aciliyetin bedeli: `taxExpediteFee`.

### Determinizm

`ctx.rng` kullanılır, `Date.now()` yok. Kervan varışı tick tabanlı olduğu için hash değişir — bu
**beklenen** ve commit gövdesinde yeni hash yazılır.

---

## 2. Kolordu: tek emir, tek yol

### Bugün

`Corps` tipinde bir `order` alanı var ve **hiçbir yerde okunmuyor**:

```ts
// ArmyManager.assignCorps
const corps = { id, owner, name, key, armyIds: valid, order: emptyOrder() };
```

`emptyOrder()` her zaman boş. Kolordu oluşturmak yalnızca `a.corps = id` yazıyor; ordular hâlâ
**tek tek** hareket ediyor. "Kolordu" bir etiket, bir birlik değil.

### Doğrusu

Kolordu bir **oluşum**tur: emri bir kez alır, üyeleri onu izler.

- `corps.order` gerçekten kullanılır: `moveTo` verildiğinde **lider ordu** yol alır (pathfinding bir
  kez, lider için).
- Diğer üyeler lidere `follow` eder: `ECONOMY_BALANCE.corpsCohesion` yarıçapı içinde kalırlar,
  lidere yetişemeyen yavaşlar değil — lider bekler (`corpsMaxLag`).
- Kolordu emri `moveTo`, `stance`, `halt` olabilir. `halt` hepsini durdurur.

Böylece "kolordu" 12 orduya 12 ayrı tıklama değil, **bir** tıklama olur.

### Neden düz hesap

Kullanıcı "düz hesap" diyor — haklı: şu an kolordu kurunca hiçbir şey değişmiyor, sadece
`a.corps` alanı doluyor. Düzeltme, alanı **okumaya** başlamak.

---

## 3. Yol ve köprü: istediğin yere

### Bugün

`constructRoad(ctx, realmId, fromId, toId)` — **iki eyalet merkezi** arasında yol çizer. Araziye
serbest bir çizgi çizmek mümkün değil. Köprü ise yolun **yan etkisi**: `flush()` fonksiyonu nehir
geçişinde otomatik köprü yerleştiriyor, oyuncunun seçimi yok.

Yani ekranda "yol yap" düğmesi var ama oyuncu **nereye** yapacağını seçemiyor.

### Doğrusu

İki ayrı araç:

1. **Yol**: oyuncu iki nokta seçer (`x,z`), motor `findPath(..., {buildRoad:true})` ile araziyi
   izleyen bir çizgi üretir. Maliyet **uzunluğa** bağlı, düz hesap değil:
   `cost = ECONOMY_BALANCE.roadCostPerUnit × uzunluk × arazi zorluğu`.
2. **Köprü**: oyuncu nehir üzerinde bir nokta seçer. Motor orada su genişliğini ölçer
   (`flowAngleAt` + `riverStrength`), köprü açısını ve uzunluğunu **oradan** hesaplar.
   Maliyet uzunlukla artar; geniş nehir pahalı.

Böylece "kendi yolunu çiz" gerçekten mümkün olur. Eski eyalet-merkezli yol düğmesi kalır (hızlı
seçenek), ama artık bir *kısayol*, tek yol değil.

### Veri

`world.dynamicRoads` zaten var. Yeni: yol bir **çizgi** olarak saklanır (`RoadPath`), önceden
hesaplanmış düğüm listesiyle. Böylece kaydetme/yükleme aynı yolu yeniden üretir.

---

## 4. Divan: yerleşim yoksa anlamı yok

### Bugün

`establishDivan` yalnızca `city` veya `castle` yerleşimi olan eyalette çalışıyor:

```ts
if (g.settlement !== 'city' && g.settlement !== 'castle') return false;
```

Ama UI **her** eyalet kartında "Divan kur" düğmesini gösteriyor. Oyuncu boş araziye basıyor, hiçbir
şey olmuyor, hiçbir açıklama da yok. Kullanıcının gördüğü tam olarak bu.

### Doğrusu — iki seçenek

**(a) Düğmeyi gizle.** Boş arazide "Divan kur" hiç görünmesin.

**(b) Divan boş arazide de işe yarasın.** Divan bir *yönetim* kurumudur, bir bina değil. Boş arazide
de kurulabilir ve şunu yapar: eyaleti **yerleşime hazırlar** — nüfus toplar, refahı artırır ve
belirli bir eşikte otomatik olarak köy kurar.

Kullanıcı "bir anlamı olmuyor" diyor, yani **(b)** istiyor: boş araziye Divan kurmak anlamlı olsun.

Karar: **(b)**, çünkü (a) özelliği silmek olur, kullanıcı ise özelliğin çalışmasını istiyor. Ama
yanlış beklenti yaratmamak için metin de değişmeli: boş arazide "Divan kur (yerleşim hazırlar)"
denir ve kurulum **ne yapacağını** söyler.

---

## Uygulama sırası (7 commit)

1. `feat(economy): hold tax in the province until a caravan carries it` — `province.heldTax`,
   `collectTax` hazineye yazmaz; tip + migration.
2. `feat(economy): send tax caravans to the capital or to the king` — `taxDestination`,
   `taxCaravanInterval`, kervan yükü; UI'da "Şimdi gönder".
3. `feat(army): make a corps follow its order` — `corps.order` okunur, lider yürür, üyeler izler.
4. `feat(map): draw a road between two points the player picks` — serbest çizgi, uzunluğa bağlı
   maliyet; mevcut eyalet-merkezli yol kısayol olarak kalır.
5. `feat(map): place a bridge where the player picks` — nehir genişliği ölçümü, uzunluğa bağlı
   maliyet.
6. `feat(governance): let the Divan prepare unsettled land` — boş arazide Divan, yerleşim hazırlığı.
7. `test(sim): probe the three loops` — `scripts/treasuryprobe.ts`, `scripts/corpsprobe.ts`,
   `scripts/placementprobe.ts`, benchmark 0020.

## Kabul kriterleri

- **Vergi**: eyalet vergisi tahakkuk ettiği anda hazinede **değil**; kervan varınca girer. Kervan
  yolda soyulursa para kaybolur. Kervan rotası: başkent → kral → en yakın kontrollü eyalet.
- **Kolordu**: kurulduktan sonra tek emirle **birlikte** hareket eder; lider yolu hesaplar, üyeler
  izler; kopan üye lidere yetişir veya düşer (savaşta yenilmiş sayılır).
- **Yol/köprü**: oyuncu iki nokta seçip yol çizebilir; nehir üzerinde köprü yerleştirebilir. Maliyet
  uzunluğa bağlıdır, sabit değil.
- **Divan**: boş arazide kurulabilir ve yerleşim hazırlar; metin ne yaptığını söyler.
- `npm run verify` PASS, `npm run arch` PASS, yeni probe'lar PASS.
- Determinizm: hash **değişir** (ekonomi davranışı değişiyor). Yeni hash commit gövdesinde ve
  benchmark 0020'de yazılır. Bu bir *simülasyon* değişikliğidir, UI değişikliği değil.

## Riskler

- **Ekonomi patlaması.** Vergi gecikirse hazine geçici olarak düşer; AI iflas edebilir. Önlem:
  `heldTax` AI için de var ama AI kervansız tahsil eder (basitleştirme, belgelenir).
- **Kervan fırtınası.** Her ay bir kervan çıkarsa harita kervan dolar. Önlem: aralık (90 gün) +
  eyalet başına tek kervan sınırı.
- **Kolordu takılması.** Üyeler nehir/dağ geçişinde kopabilir. Önlem: `corpsMaxLag` ve lider bekleme
  eşiği; kopan üye `corps` alanını kaybeder ve tek başına devam eder (kilitlenme yok).
- **Save uyumu.** `heldTax`, `corps.order`, serbest yol verisi eski kayıtlarda yok. Varsayılan 0 /
  boş; migration'da türetilir.

---

## Uygulama notu — ne oldu, plandan nerede ayrıldı

Plan 7 commit'lik bir sıra öngörüyordu; dördü tek mantıksal bütün olarak **tek commit** hâlinde
(`50504d2`) indi. Gerekçe: `collectTax`'in imzası ve `heldTax` alanı vergi, korp ve yol işlerinin
hepsinde aynı anda tsc kırdığı için ayrık commit'ler derlenmeyen ara durumlar bırakacaktı. Kalan
plan maddeleri ayrı bir "docs" commit'inde (bu dosya + benchmark 0020 + AGENTS §7.2).

**Plandan sapan üç karar:**

1. **Korp emri üyelere yayılmıyor.** Plan "tek emirle birlikte hareket" diyordu; ilk uygulama emri
   her üyeye yazdı. Bu, liderden uzaktaki bir üyeye de `besiege` emri verdi ve `besiegingArmies` o
   emri kuşatma saydığı için **kuşatmacılar ölüyken kuşatma açık kaldı** — `siegeholdprobe` iki
   kontrolle yakaladı. Doğru model: emir **liderde**, üyeler lidere gider. İkinci deneme bu.
2. **`realm.income` yeniden tanımlandı.** Plan bunu öngörmemişti ama kervan yoldayken hazine deltası
   iyi bir ayda bile negatif okunuyordu. `income` artık **kazanç oranı** (assessment − upkeep), hazine
   deltası değil.
3. **AI de gecikmeyi yaşıyor.** Plandaki "AI kervansız tahsil eder" basitleştirmesi **uygulanmadı**:
   aynı `deliverTax` kapısından geçiyor. Ayrı bir yol, AI'yı oyuncudan farklı kurallarla oynatır ve
   bakımı ikiye katlardı. `bench` 30 yılı temiz geçti (558k altın, 30 işgal, %38,6 refah).

**Planda olmayan iki bulgu** (kapsam dışı değil, aynı hatanın devamı):

- **`siegeholdprobe` senaryosu ölçmüyordu.** Koşu sonunda `world.sieges[0]` alıyordu; dünya son
  tick'te barıştaysa (bu tohumda öyle: `besiegedProvinces 0`) test *konu yokluğundan* kırmızı
  veriyordu. Kuşatma artık koşu sırasında yakalanıyor, gerekirse sahne yeniden kuruluyor.
- **UI kapısı motoru kopyalıyordu.** `establishDivan` boş arazide `false` dönüyordu **ve** buton
  `city|castle` bloğunda gizliydi. İkisi ayrı ayrı "hiçbir işe yaramıyor" hissini üretiyordu. Kural
  AGENTS §7.2'ye yazıldı: kabul edilen eylemi UI gizlemez.
