# 0017 — Nehir geçişi: su artık bariyer, geçitler birer yer

Tarih: 2026-12-08 · Kapsam: `src/engine/map/{Pathfinder,WorldGenerator}.ts`,
`src/engine/combat/{CombatResolver,ArmyManager}.ts`, `src/engine/content/balance/siege.ts`,
`src/shared/{types/world,save/migrate}.ts`, `src/engine/sim/WorldState.ts`,
`scripts/rivercrossingprobe.ts`

## Şikâyet

> "Nehirlerden geçmeye çalışırken ordu sürekli işlemi iptal ediyor… karşı tarafa tıklayınca ordu
> nehire ulaşınca bir anda duruyor, hareket iptal oluyor."

Kullanıcı haklıydı, ama nehir **yol bulma** sorunu değildi. Rastgele kıyı tıklamalarıyla yapılan üç
ayrı ölçüm (`_riverprobe`, `_rivermove`, `_riverorder`) aynı şeyi gösterdi: `findPath` nehri sorunsuz
geçiyordu. Emir başka bir yerde çöpe atılıyordu.

## Kök neden 1 — kuşatma, yürüyüşü gasp ediyordu

`startSieges()` (`CombatResolver.ts`), hedef dışı bir düşman oturağına `SIEGE_BALANCE.siegeProximity`
(16 birim) mesafede olan **her** orduyu kuşatmaya çeviriyor ve `a.path = []` yapıyordu. Kaleler
birbirine ~30 birim aralıkla dizildiği için, karşı kıyıya giden bir yürüyüş yolda bir düşman kalesinin
16 birim yakınından geçtiği anda iptal ediliyordu. Oyuncunun gördüğü şey "ordu nehirde durdu" idi.

| Ölçüm | Önce | Sonra |
|---|---|---|
| Rastgele emir → kuşatmaya gasp | 3 / 15 | **0 / 15** |
| Nehir kıyısına tıklama → `stance=siege` ile erken durma | 8 / 20 | **0 / 20** |
| `rivercrossingprobe` gasp kontrolü | 3 / 22 ✗ | **0 / 22 ✓** |

Düzeltme: `isPassingThrough(a, provinceId)` — yolu olan (`a.path.length > 0`) ya da **başka** bir
vilayet için `none`/`besiege` dışında emri olan ordu, kuşatma listesine alınmıyor. Aynı kural
`besiegingArmies`'te de geçerli: yürüyüp giden ordu artık kuşatmayı kâğıt üstünde tutmuyor. Ayrıca
`siegeProximity` 16 → **11** (oturaklar arası mesafenin altında; gerekçe dosyada yorumda).

## Kök neden 2 — nehir bariyer değildi, ordu içine yüzüyordu

`costs()` derin (dar olmayan) ve köprüsüz nehir için 22 maliyet veriyordu. Optimum yol nehrin
**içinden** geçiyor, ordu suda ~1 birim/gün hızına düşüyordu: "nehre ulaşınca duruyor" görüntüsünün
ikinci yarısı buydu.

Artık su bir bariyer ve geçişler birer **yer**:

- `crossing` ızgarası: 0 yok, 1 geçit (ford), 2 köprü, 3 feribot.
- `buildCrossings()`: nehir yatağının dar olduğu (en az bir eksende su hemen bitiyor) ve iki yakanın
  yürünebilir olduğu noktalar geçit olur.
- `costs()`: derin + köprüsüz + geçitsiz nehir ordu için `BLOCK`; geçitte 8, köprüde 2. Yol inşası
  (`buildRoad`) her yeri 140 ile geçmeye devam eder — köprü yerleşimi bozulmadı.

## Kök neden 3 — bariyer haritayı ikiye bölüyordu (ve onarım yanlış yerden kaçıyordu)

Nehir ilk kez bariyer olunca **42.778 vilayet çiftinin 6.415'i (%15) ulaşılamaz** oldu. Naif çözüm
(her yere geçit) nehri süslemeye çevirirdi. Bunun yerine `Pathfinder.repairCrossings()` eklendi: her
kapalı bölge için, ana karaya **en az sayıda yeni geçitle** ulaşan yol hesaplanır ve o geçitler açılır.
Bu bir kural, sezgisel değil — hiçbir vilayet ordunun gidemediği bir yerde kalamaz.

Onarım ilk yazıldığında üç kez yanlış "bağlandı" ve üçü de ayrı bir ders bıraktı (hepsi probe ile
yakalandı):

1. **Hatalı maliyetli BFS.** 0-1 BFS'te "yeni geçit" adımı 1, "mevcut kara" adımı 0'dı ama kara
   adımı `passable`, arama maskesi `open` üzerinden değerlendiriliyordu — iki farklı ızgara. Onarım
   kâğıt üzerinde bağladı, `findPath` reddetti. Artık tek Dijkstra, tek maske.
2. **Köşe kesme.** `components()`/`findPath` çapraz adımda iki dik komşunun da açık olmasını şart
   koşuyor. Onarım bu kuralı atlayınca nehir kıyısındaki köşelerden "geçti". Aynı kural, harfi harfine.
3. **Zirvedeki oturaklar.** Asıl sürpriz buradaydı: bazı vilayet oturakları **70 m üstünde**, yani
   ordunun hiç yürüyemediği zirvelerde. Bunlar onarılamaz çünkü oturağın kendisi yürünemez.
   `MARCH_MAX_SLOPE` / `MARCH_MAX_HEIGHT` tek kaynağa (`shared/types/world.ts`) taşındı; `chooseSeat`
   ve yer değiştirme araması artık oturağı bu sınırların altına koyuyor. Aynı haritada 6 oturak
   (hepsi `mountain`, biri dolu bir şehir) düzeldi.

| Ölçüm (seed 123456) | Önce | Ara | Sonra |
|---|---|---|---|
| Ulaşılabilir vilayet çifti | %84,99 | %99,35 | **%100,00** |
| Geçit düğümü | 0 | 25 → 39 | **39** |
| Köprü düğümü | 68 | 68 | **68** |
| Feribot düğümü (gerçek ada) | 0 | 0 | **11** |
| Geçitsiz derin nehirden geçen optimum yol | 5 (örneklemde) | 0 | **0** |
| Dünya üretimi | ~1,0 s | — | ~1,4 s |

Ada notu: tek bir "dağınık kara parçası"nda şehir vardı ve anakaraya yalnızca **1 nav hücresi** su
geçidi vardı. Bu, haritayı yeniden döşemekle değil, bir feribot bağlantısıyla çözüldü: su en pahalı
adım (3 puan, geçit 1) olduğu için onarım feribotu ancak hiç geçit yokken kullanıyor.

## Kalıcı kapı: `scripts/rivercrossingprobe.ts` (verify adımı)

7 kontrol; hepsi kullanıcının gördüğü sonuç üzerinden yazıldı, iç detay üzerinden değil:

1. derin + köprüsüz nehir yaz ızgarasını bloklar (açık kalan < %8);
2. geçitler **bir yer**, her yer değil (39 geçit + 68 köprü düğümü > 0);
3. 1.375 örnek rotanın hiçbiri geçitsiz derin nehirden geçmez;
4. 307 vilayet oturağının tamamı tek yürünebilir bileşende;
5. 22 yürüyüşün hiçbiri emredilmediği bir kuşatmaya çevrilmez;
6. nehir kıyısı emirlerinin tamamı rota üretir (164/164);
7. bu rotaların tamamı **karşı kıyıda** biter (164/164, 0 yakın kıyıda).

Probe'un gerçekten yakaladığı kanıtlandı: `isPassingThrough` koruması kaldırılınca kontrol 5 →
`3 / 22 ✗`; su maliyeti 22'ye döndürülünce kontroller 1, 3 ve 7 kırmızı oldu (o eski dünyada nehir
hâlâ bariyer değildi).

## Denge etkisi (30 yıl, seed 123456)

Nehir bariyer olunca ordular artık düz çizgi yerine geçitlerden gidiyor; savaş sayıları düştü, fetih
yavaşladı. KPI'lar kötüleşmiyor ama kayda geçmesi gerekiyor:

| Ölçüm | 0016 sonrası | Bu commit |
|---|---|---|
| El değiştiren vilayet (15 yıl) | 108 tamamlanan kuşatma (0015) | 1078 denetim değişimi, 67 tamamlanan kuşatma |
| Kuşatma (15 yıl) | başlayan 108 tamamlanan (0015) | başlayan 1770, tamamlanan 67, kalkan 101 |
| En uzun ordusuz donan il | 3,9 gün | **3,9 gün** (değişmedi) |
| Muharebe (30 yıl) | 115 (0015) | 80 |
| Boşta duran ordu | — | 11/54 |
| Determinizm | `7121701cef64fc50` (v6) | **`e9dc750842175f85`** (v7) |

Muharebe 115 → 80: ordular nehir geçidinde düğümleniyor, daha az temas oluyor. Bu bilinçli bir sonuç —
"her yerde yüzebilen" ordu kaldırıldı. Dengesizlik hissedilirse `crossing` maliyeti (8) veya onarımın
eklediği geçit sayısı (39) ayarlanır; ikisi de tek yerde.

## Format değişikliği

`WORLD_VERSION` 6 → **7**, `CURRENT_SAVE_VERSION` 7. `migrateV6toV7`: su kuralı değiştiği için v6
kayıtlarındaki **tüm ordu rotaları silinir** ve `stance='march'` olan ordular `idle`'a alınır — eski
kuralla çizilmiş bir rota, artık olmayan bir geçitten geçiyor olabilir. `migrateprobe` iki yeni
kontrolle bunu sabitliyor (rota boş, orduda `march` kalmıyor) ve v3 → v7 zincirini doğruluyor.

## Bilinçli sınırlar

- **Feribot bir asset değil, bir geçit türü.** Görsel tekne modeli Faz 4'e (deniz katmanı) bırakıldı;
  bugün feribot yalnızca yol bulma izni. Su üstünde yürüyen ordu *görüntüsü* yok çünkü ordu su
  hücresine girmeden kıyıda bekliyor ve geçitten geçiyor.
- **Mevsimsel su ağı yok.** `Pathfinder.crossing` yorumu `WaterNetwork.ts`'i işaret ediyor; ilkbahar
  taşkını / kış buzunu o modül kuracak. Şimdilik yaz ağı tek.
- **Nehir ağzı/deniz kavşağı render artefaktları bu commit'te değil** (kullanıcı listesinin 2.
  maddesi): `TerrainMeshBuilder` üst üste binen katman kenarları ayrı bir iş.
