# Project Sovereign — İyileştirme Analizi

> Kodu satır satır inceledim ve **tahmin etmek yerine ölçtüm**: simülasyonun aynısını (renderer ve
> worker olmadan) çalıştıran bir headless test koşum seti ekledim, 20–150 oyun yılı boyunca
> seed'ler hâlinde çalıştırdım. Aşağıdaki her iddianın yanında ölçüm ya da dosya/satır referansı var.

---

## 0. Kısa hüküm

Oyun **teknik olarak etkileyici** (17k satır, sıfır dış asset, deterministik worker simülasyonu,
delta-netcode, 8 kültür, savaş/kuşatma/sefer/divan sistemleri, TR/EN tam çeviri). Sorun motor değil,
**kapalı devre**: pek çok sistem birbirini beslemiyor. Somut olarak:

- 40 oyun yılı sonunda **hiçbir vilayet el değiştirmiyor** (6 krallık, başlangıç sınırları aynen).
- 12 kuşatma başlıyor, **0 tanesi tamamlanıyor**.
- Krallıkların kasası 30 yılda 300–470 bin altına çıkıyor, orduları **büyümüyor** (44/47 ordu boşta).
- `throne` zaferi **oyuncu hiçbir şey yapmadan 5. yılda** tetikleniyor (4/4 seed'de başlangıç sahibi kazanıyor).
- `conquest` zaferi **150 yılda bile** ulaşılamıyor.

Yani: **içerik var, kapanış yok.** Öncelik "yeni sistem eklemek" değil, mevcut halkaları birbirine
bağlamak. Aşağıda P0 (kırık) → P3 (yapı) sırasıyla, her madde için kanıt + somut düzeltme + efor.

---

## 1. Ölçüm altyapısı (repoya eklendi)

```bash
npm run simcheck    -- 40 123456 normal 5   # yıl seed zorluk rakip
npm run simprobe    -- 20                   # kuşatma / sahiplik değişimi
npm run victoryprobe                        # zafer türü başına süre
npm run armyprobe                           # ordu/garrison/kuşatma matematiği
```

`tsx` ile doğrudan `src/` çalışır, bundle'a girmez. **Her denge değişikliğinden sonra bu üç sayıya
bakmak yeterli:** (a) 10 yılda el değiştiren vilayet oranı, (b) tamamlanan/tamamlanmayan kuşatma,
(c) 100 yıl sonunda hayatta kalan krallık sayısı.

Mevcut taban çizgisi (`40y / seed 123456 / normal / 5 rakip`):

| Metrik | Şu an | Hedef (makul) |
|---|---|---|
| El değiştiren vilayet / 10 yıl | ~%1 | %8–15 |
| Tamamlanan kuşatma | 0/12 | >%70 |
| 100 yıl sonra krallık sayısı | 6/6 | 2–4 |
| Ordu gücü / manpowerMax | %20–45 | %60–80 |
| Kasa / aylık gelir | 300× | 5–15× |
| `throne` zaferi | 5.0 yıl (bedava) | 25–60 yıl, çekişmeli |

---

## 2. P0 — Kırık halkalar (bunlar olmadan oyun "oynanmıyor")

### P0-1. Fetih imkânsız: kuşatma sadece *işgal*, sahiplik asla devrolmuyor
- **Kanıt:** `CombatResolver.ts:487` kuşatma bitince yalnızca `p.controller` yazıyor. `p.owner`
  yalnızca `DiplomacySystem.ts:68` (`endWar` barış şartları) içinde değişiyor. Barış şartları ise
  yalnızca *fiilen işgal edilmiş* vilayetleri isteyebiliyor (`AISystem.ts:110`), ve bütçesi
  `ws * 0.9`; şehir 20, kale 12 puan. → Ölçüm: 20 yılda 4 sahiplik değişimi (dördü de aynı ay),
  12 kuşatma başladı, 0 tamamlandı.
- **Neden kritik:** Grand strategy'nin ana geri bildirim döngüsü (savaş → toprak → güç) hiç kapanmıyor.
- **Öneri:**
  1. Kuşatma tamamlanınca vilayet `controller` olarak işaretlensin **ve** "işgal süresi" sayacı
     başlasın; savaş bitmeden X ay (ör. 6–12 ay) kesintisiz elde tutulan vilayet `owner`'a geçsin
     (EU4 "occupied → annexed at peace" mantığının basitleştirilmişi).
  2. Barış masasında **savaş hedefi (war goal)** kavramı: savaş ilanında 1–3 hedef vilayet seçilir,
     `ws` o hedeflere göre hesaplanır, barış talebi hedeflerle sınırlı olur.
  3. "Core / claim" alanı: sahiplik değişince `claim` yazılır; claim'siz vilayet daha yüksek unrest
     üretir (mevcut `loyalty/unrest` alanları hazır).
- **Efor:** M (1–2 gün). Etki: **en yüksek.**

### P0-2. Kuşatma matematiği savaş süresiyle uyumsuz
- **Kanıt:** `armyprobe` çıktısı — başkent kuşatması: 200 güçle **259 gün**, 400 güçle 203 gün,
  1000 güçle 81 gün (`baseDays = 20 + fort*18 + garrison/25`, `CombatResolver.ts:471`).
  AI ise `war age > 4800 tick (=480 gün)` olunca otomatik barış istiyor (`AISystem.ts:108`) **ve**
  kuşatma sürerken orduları başka yere yolluyor (`summonArmies`, `AISystem.ts:170`), bu da
  `startSieges`'in `attackerGone` ile kuşatmayı silmesine yol açıyor.
- **Ölçüm:** Kuşatma ilerlemesi bir kez %100'e ulaştı ama yakalama olmadı (o an bitti).
- **Öneri:** `baseDays`'i ordu/garrison oranına daha duyarlı yap (ör. 10 + fort*10 + garrison/60,
  ve `rate` alt sınırı 0.4 → 1.0), AI'ya "kuşatmayı bırakma" kilidi ekle (sadece düşman ordusu
  26 birim içeri girerse kaldır), otomatik barış eşiğini 480 → 900 güne çıkar.
- **Efor:** S (birkaç saat).

### P0-3. `throne` zaferi bedava
- **Kanıt:** `WorldGenerator.ts:1163-1172` — taht = merkeze en yakın **şehir**, ama
  `realmStarts.includes(c) ? 120 : 0` cezası dünya ölçeğinde (1600 birim, 307 vilayet) çok küçük.
  Sonuç: 4/4 seed'de taht bir krallık başkenti. `checkVictory` 5 yıl kesintisiz elde tutmayı zafer
  sayıyor (`WorldState.ts:368`) → oyun başlar başlamaz AI kazanıyor. `victoryprobe`: **throne = 5.0 yıl**.
- **Öneri:** Taht adaylarından `realmStarts`'ı tamamen çıkar; tahtı **tarafsız/sahipsiz** bir şehir
  yap (başlangıçta `owner = -1` veya küçük bir "throne guard" garrison'ı). Böylece hem gerçek bir
  hedef olur hem de 5 yıllık sayaç ancak fetihle başlar.
- **Efor:** S.

### P0-4. `sovereignty` zaferi de neredeyse bedava (en büyük krallık kazanıyor)
- **Kanıt:** `victoryprobe`: **24.2 yıl**, kazanan seed'de en büyük başlayan krallık (81 vilayet).
  Skorun ana bileşeni vilayet sayısı ve kimse savaşmadığı için sıralama başlangıçta belirleniyor.
- **Öneri:** P0-1/P0-2 düzeltilince kendiliğinden anlamlı olur; ek olarak eşiği sabit `total*0.6`
  yerine "ikinci en iyi krallığın 1.5 katı" gibi **göreli** yap, ve 150 yıl sonu kararını skor
  eşitliğinde değil "en yüksek skor + en az 2 savaş kazanmış olma" şartına bağla.
- **Efor:** S (P0-1 sonrası).

### P0-5. `conquest` zaferi tanım gereği imkânsız
- **Kanıt:** `alive.length === 1` şartı; P0-1 yüzünden vilayet el değiştiremediği için 150 yılda
  bile 6 krallık ayakta. Ayrıca `checkRealmDeath` yalnızca vilayet sayısı 0 olunca ölüyor.
- **Öneri:** Ya P0-1 ile fetih mümkün kılınsın, ya da "hegemonya" tanımı: tüm başkentler ele
  geçirilmiş **veya** kalan krallıklar vassal. Vassal sistemi zaten var (`vassalOf`, `VassalGovernance`),
  sadece zafer koşuluna bağlanmamış.
- **Efor:** S–M.

### P0-6. AI zorluk seviyesi sadece "başlangıç kasası + saldırganlık"
- **Kanıt:** `WorldState.ts:205` `const mul = DIFF_AI[cfg.difficulty]`; kullanıldığı tek yerler
  başlangıç `gold` (`~241`) ve `ai.aggression`. Normal'de 305k altın, brutal'de 98k altın ama
  **vilayet sayıları birebir aynı** → zorluk, oyuncuya değil sadece AI'nın ilk kasasına dokunuyor.
- **Öneri:** `DifficultyConfig` tablosu: AI geliri, manpower dolum hızı, barış kabul eşiği, düşünme
  sıklığı, oyuncu için upkeep vergisi. Ölçülebilir olması için harness'a `--difficulty` zaten var.
- **Efor:** S–M.

---

## 3. P1 — Denge: "her şey var ama kimse kullanmıyor"

### P1-1. Para birikiyor, ordu büyümüyor (en büyük "his" sorunu)
- **Ölçüm (30 yıl):** her krallıkta 275k–315k altın, aylık gelir +850…+1230, bina seviyeleri
  ~2.1/3 (yani harcanabilir), buna karşın ordu 1393–3960 asker, `manpowerMax` 3553–9049.
  Yani **potansiyel ordunun %20–45'i** var.
- **Kök neden:** `AISystem.ts:152` `want = 2 + provinceCount/14 + (savaşta ? 1 : 0)` → 76 vilayetli
  krallık **7 ordu** ile sınırlı; `raiseArmy` da gelirin %1'ini harcıyor. Altın için başka musluk yok.
- **Öneri:**
  1. `want`'ı savaş durumuna göre dinamik yap: barışta `2 + prov/20`, savaşta `4 + prov/10`, ve
     **altın > 3× aylık gelir** ise ek ordu. (tek satır, en yüksek getirili değişiklik)
  2. `recruitUnits` ile mevcut orduları doldur (şu an sadece `raiseArmy` var).
  3. Altın musluğu: maaş (`upkeepOf`) mevcut ama barışta ordu yok → **inşaat maliyetlerini
     gelirle orantılı** hale getir (`buildingCost` × gelir/300), ya da bina seviyesi 3 → 5.
  4. Fazla altına "prestij/onur" dönüşümü (festival, saray, hediye) — hem harcama hem diplomasi.
- **Efor:** S–M.

### P1-2. Ordu kullanımı pasif
- **Ölçüm:** 47 ordunun **44'ü boşta** (`path=[]`, savaş/kuşatma yok). AI düşünme aralığı 40–90 tick
  (`AISystem.ts:193`) ama `manageArmies` sadece tek "lead" orduya emir veriyor; diğerleri
  `defend/patrol` ile kendi vilayetinde bekliyor.
- **Öneri:** Ordu rollerini ayır: **front army** (hedef vilayet), **siege corps** (kuşatma),
  **home guard** (sadece sınır vilayetlerinde devriye), **raider** (yağma). Mevcut
  `ORDER_KINDS` (`patrol/defend/hunt/raid/besiege/escort`) altyapısı hazır — sadece atama mantığı yok.
- **Efor:** M.

### P1-3. Vergi/refah döngüsü tek yönlü
- **Ölçüm:** refah ortalaması **55**, kapasite ortalaması **93** → havuz sürekli %40 eksik.
  `collectTax` her ay havuzun %7'sini alıyor, günlük rejenerasyon `dailyEconomy` içinde ~0.4 civarı.
- **Öneri:** Rejenerasyonu "savaş yok + yol/pazar" koşuluna daha güçlü bağla, `taxHeat` cezasını
  görünür yap (info panelde "bu vilayet 3 aydır ağır vergiliyor" gibi), ve oyuncuya **otomatik
  vergi politikası** (düşük/normal/ağır) sun. Şu an oyuncu manuel toplama ile kendini cezalandırıyor
  gibi hissettiriyor (35 heat!).
- **Efor:** S–M.

### P1-4. İsyanlar var ama sonuçları yok
- **Ölçüm:** 20 yılda 96–131 rebel olayı, ama vilayet sahipliği değişmiyor.
- **Öneri:** İsyan başarılı olursa (`rebelSiege` tamamlanınca `controller = -1`) vilayet birkaç ay
  sonra **komşu kültür krallığına** veya bağımsız hale gelsin; oyuncu için de aynı kural.
  Ayrıca isyancı lideri `Character` olarak üret (mevcut `makeCharacter`) → ileride "eski kralın
  oğlu döndü" tipi anlatı.
- **Efor:** M.

### P1-5. Kuşatma / savaş için geri bildirim yok
- `Siege`'da `mode` var (`starve/assault`) ama AI hiç `assault` kullanmıyor; oyuncu da kullanmak
  için sebep görmüyor. Savaş ekranında "ne kadar kaldı, neden yavaş" bilgisi yok.
- **Öneri:** Kuşatma kartına "tahmini kalan gün + hangi faktör (fort/garrison/hava) yüzünden"
  satırı; `siegeMode` değiştirmek için HUD butonu (komut zaten var: `SimWorker.ts:494`).
- **Efor:** S.

---

## 4. P2 — Oyuncu hissi / öğrenilebilirlik (yeni oyuncuyu kaybediyoruz)

### P2-1. İlk 10 dakikada "ne yapmalıyım?" cevabı yok
- Menüde 7 satırlık rehber var (`MainMenu.ts` `renderGuide`), ama oyun içinde **hiç hedef yok**.
  Oyuncu başkentte 3 orduyla başlıyor, vergi otomatik, savaş 150 gün yasak (`AISystem.ts:135`
  oyuncuya 150 gün dokunmuyor) → ilk 5 dakika boş.
- **Öneri (en yüksek getirili UX işi): "Divan önerileri" paneli.** Ayda 2–3 somut, tıklanabilir
  öneri üret: "Vilayet #12 refahı düşük → pazar inşa et (240 altın)", "Manpower 5000, ordu 1200 →
  yeni alay kur", "Komşu X ile ilişki -18, hediye gönder". Veriler zaten hazır; sadece kural seti.
  Bu panel hem tutorial hem "ne yapmalıyım" hem de P1-1'in çözümü olur.
- **Efor:** M. **Etki: en yüksek ikinci.**

### P2-2. Karakter sistemi var, drama yok
- `Character` (yaş, 10 trait, loyalty/authority/martial/stewardship/diplomacy) tamamen modellenmiş;
  kullanımı: hükümdar ölümü + vassal isyanı. Trait'lerin çoğu hiç okunmuyor.
- **Öneri:** Ucuz içerik: (a) veliaht eğitimi (odak seç → stat gelişimi), (b) 3–4 saray olayı
  (ziyafet, düello, komplo — `just/cruel/schemer` trait'lerini kullan), (c) evlilik ittifakı
  (mevcut `alliance` treaty'sine bağla). Her biri 1 dosya, aynı event altyapısı (`emit`).
- **Efor:** M. Etki: "hikâye" hissi, tekrar oynanabilirlik.

### P2-3. Bilgi okunabilirliği
- HUD `update()` her 250 ms'de komple yeniden kuruluyor (`clear(this.topLeft)` + yeniden DOM).
  4 Hz DOM yeniden inşası GC ve FPS dalgalanması demek; ayrıca değerler "zıplıyor".
- **Öneri:** anahtar bazlı güncelleme (`bu.textContent = ...`), sayı geçişlerinde kısa animasyon.
  Bilgi panelinde de `Math.floor(tick/5)` imzası yüzünden panel her 0.5 sn yeniden çiziliyor.
- **Efor:** S–M. Etki: algılanan kalite (FPS'ten çok "premium his").

### P2-4. Mobil / dokunmatik yok
- Sağ tık = emir, `edgePan` fare tabanlı, HUD panelleri sabit genişlikte (560px / 370px), hiç
  `@media (pointer: coarse)` yok.
- **Öneri:** (a) seç → haritaya dokun = emir (sağ tık alternatifi), (b) iki parmak pinch zoom,
  (c) küçük ekranda info paneli alt sheet, (d) `edgePan` dokunmatikte kapalı varsayılan.
- **Efor:** M–L. Etki: pazar erişimi (Web oyunlarının %30–40'ı mobil).

### P2-5. Kayıt sürümü katı
- `WORLD_VERSION = 3`, farklıysa kayıt reddediliyor (`SimWorker.ts:346`). Her denge yaması eski
  kayıtları öldürür ve playtest geri bildirimi kaybolur.
- **Öneri:** `migrate(world, fromVersion)` fonksiyonu; bilinmeyen alanlar için default doldur
  (`dynamicRoads` gibi alanlar zaten bu şekilde eklenmiş — aynı desen tüm şemaya uygulanabilir).
- **Efor:** S.

---

## 5. P3 — Yapı ve teknik borç (ilerisi için)

| Konu | Bulgu | Öneri | Efor |
|---|---|---|---|
| Dosya boyutları | `SceneManager.ts` 1419, `WorldGenerator.ts` 1395, `en.ts` 766 satır | `SceneManager` → `WorldView`/`EntityView`/`MapModeView`; i18n JSON'a | M |
| Ölü kod | `collectAll`, `wartimeRisk`, `computeScore` (aynen `monthlyEconomy` içinde tekrar), `lastCollect` alanı hiç kullanılmıyor | Sil veya kullan; skoru tek yerde hesapla | S |
| Delta diffing | Her tick tüm entity'ler için `JSON.stringify` (`SimWorker.ts:44` `Track`) | Alan-bazlı dirty flag; 307 vilayet × 10 Hz'de ciddi tasarruf | M |
| Test yok | `tsc` temiz, build 3.1 MB (~886 KB gzip), ama tek test yok | `simcheck`'i CI'a bağla: "10 yılda en az N vilayet el değiştirmeli" altın kural testi | S |
| Bundle | Tek dosya 886 KB gzip | `three` tree-shake / lazy `CityInteriorView`; ilk yükleme + menü haritası ayrı chunk | M |
| Zorluk/ayar verisi | Ayarlar `SettingsConfig` içinde dağınık, denge sabitleri `AISystem`/`EconomySystem` içine gömülü | `balance.ts` tek dosya: tüm sabitler + zorluk tablosu (mod desteğine de zemin) | S |
| Seed/replay | Deterministik RNG var, ama `Math.random()` iki yerde (`SoundEngine` gürültüsü — zararsız) | Sim içinde `Math.random` kullanılmadığını CI'da doğrula | S |

---

## 6. "Bugün başlanacak 5 hamle" (yüksek getiri / düşük risk)

1. **AI ordu talebi + doldurma** (P1-1) — `AISystem.ts:152`: dinamik `want`, `recruitUnits` ile
   kadro tamamlama. → Kasa erimeye, ordular büyümeye başlar.
2. **Kuşatma hızı + terk etmeme** (P0-2) — `baseDays` ve `rate` alt sınırı; `summonArmies`'e
   kuşatma kilidi. → Kuşatmalar bitmeye başlar.
3. **İşgal → ilhak** (P0-1) — kuşatmadan sonra N ay elde tutulan vilayet sahiplik değiştirir;
   barış masasında hedef vilayet. → Harita değişmeye başlar. *(en büyük etki)*
4. **Tahtı tarafsızlaştır** (P0-3) — `WorldGenerator.ts:1167`. → Bedava zafer biter.
5. **Divan önerileri paneli** (P2-1) — ayda 2–3 tıklanabilir öneri. → Yeni oyuncu oyunda kalır.

Her birinden sonra `npm run simprobe` ve `npm run victoryprobe` ile "hedef tablo"ya (bölüm 1)
yaklaşıp yaklaşmadığını kontrol et. Değişiklikler birbirinden bağımsız uygulanabilir; 1+2 birlikte
en hızlı farkı yaratır.

---

## 7. Zaten iyi olanlar (bozmamak lazım)

- **Mimari:** sim (worker, 10 TPS, deterministik RNG) / render (three.js, LOD tier) / UI ayrımı
  temiz; delta paketleri ve `structuredClone` tabanlı kayıt akışı sağlam.
- **Prosedürel üretim:** tek `seed`'den kıta/dağ/nehir/yol/köprü/vilayet/army banner — sıfır asset.
- **Savaş derinliği:** lane/shield-wall/flank, shattered retreat + immunity, overrun ile sonsuz
  kaç-kovala engellenmiş; Kurultay doktrinleri risk ölçümüyle. Bu kısım gerçekten iyi.
- **Lojistik:** kurye rotası (hızlı/güvenli), ikmal, mevsimsel attrition — kavramsal olarak güçlü.
- **i18n:** TR/EN satır satır eşit (766/766), `t()`/`tt()` ayrımı ve tipli anahtarlar düzgün.
- **Ayarlar:** kalite presetleri gerçekten render'a bağlı (`terrainDetail`, `clouds`, `weatherDensity`).

---

*Rapor, `npm run simcheck/simprobe/victoryprobe/armyprobe` çıktılarına dayanır; sayılar
seed 123456 (aksini belirtmedikçe), normal zorluk, 5 rakip, 30–40 oyun yılı koşumlarından.*
