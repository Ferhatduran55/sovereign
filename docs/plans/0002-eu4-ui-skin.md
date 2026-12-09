# Uygulama Planı 0002 — EU4 Sınıfı Arayüz: Deri, Çerçeve ve Görsel Doğrulama

**Durum:** Uygulanıyor
**Branch:** `arena/2805d049-sovereign`
**Kapsam:** `src/ui/**`, `src/index.css`, `src/shared/i18n`, `src/render/assets` (yalnız okuma),
`docs/design/**`, `.agents/skills/**`
**Ön koşul:** ADR-0001 (UI reaktivite modeli), ADR-0006 (asset'ler repo dosyası)

---

## 0. Yönetici özeti

Oyuncu şikâyeti tek cümle: **"daha güzel stratejik tarihi bir oyun oynuyor hissi yok"**.
Kod tarafında HUD zaten EU4/AoH3 mantığında (üst-sol hanedan barı, üst-sağ zaman+minimap,
sağ çekmece, alt-sol bağlam kartı); eksik olan **mantık değil, görsel dil**. Bugünkü arayüz
"koyu kutu + altın çerçeve" seviyesinde: her panel aynı `rgba(24,19,14,0.9)` kutusu, aynı düz
çizgi, aynı `system-ui` fontu. Bir grand strategy oyununda bu üç şey oyunun **dokunsal**
hissini taşır:

| Katman | Bugün | Hedef |
|---|---|---|
| **Yazı** | `Segoe UI` / `Georgia` sistem fontu | Gravür karakterli serif (EB Garamond) gövde + küçük kapitaller başlıklar (Cinzel) — **bundle içinde**, ağ yok |
| **Yüzey** | düz gradyan | Deri zemin + iç gölge + çift çizgi altın çerçeve + köşe süsü (filigree) + perçin |
| **Hiyerarşi** | her panel eşit | 3 seviye: *chrome* (HUD), *card* (kart/modül), *dialog* (modal — portre çerçevesi, başlık şeridi) |
| **İkonografi** | emoji (💰👥🌾⚖⭐) | Repo'da SVG glyph seti: madeni para, nüfus, erzak, terazi, yıldız, kılıç, gemi, kuşatma |
| **Renk** | tek altın | Anlam taşıyan palet: altın = chrome, pirinç = ikincil, bordo = savaş, lacivert = diplomasi, yeşil = refah; her biri TR/EN metinden bağımsız |
| **Hareket** | yok | 120–180 ms `ease-out` açılış, panel açılırken perde + hafif ölçek, hover'da mum ışığı parlaması |

**Kural:** bu iş **sunum** işidir. `engine/`, `data/`, `shared/types` **değişmez**; determinizm
hash'i `e9dc750842175f85` kalır. Simülasyona tek satır dokunulmaz.

---

## 1. Neden "daha estetik" bir plan gerekiyor

Estetik, grand strategy'de üç somut işlevi yerine getirir ve üçü de ölçülebilir:

1. **Tarama hızı.** Oyuncu 3B haritada 300 vilayet, 20 ordu ve 6 panel arasında saniyede birkaç kez
   göz gezdirir. Aynı gri kutular birbirine karışır; oyuncu "hangi panel açıktı" diye arar.
   Çözüm: panel başına **tek ayırt edici renk şeridi + ikon**, gövde metni aynı kalır.
2. **Durum okunabilirliği.** "Altınım bitiyor mu, ordum mu aç" sorusu bugün sayı okumayı gerektiriyor.
   Çözüm: değer + **trend oku** (▲▼, renk körlüğü için şekil) + eşik altında kenar uyarısı.
3. **Ağırlık hissi.** Tarihî strateji oyunu "ciddi" hissettirmeli; oyuncu 200 yıllık bir kampanya
   yönettiğini unutmamalı. Çözüm: gravür fontu, deri doku, mühür/arma çerçevesi, tarih şeridi.

Bu üçü **dekorasyon değil**; oyunun okunabilirliğini artıran bilgi mimarisidir. Plan bunu
"güzel olsun" demek yerine ölçülebilir kabul kriterlerine bağlıyor (§6).

---

## 2. Tasarım ilkeleri (uygulanacak sıra)

### 2.1 Tek kaynak: tasarım jetonları

Renk, tipografi, boşluk, gölge, süre ve z-sırası **tek bir TypeScript modülünde** yaşar:
`src/ui/design/tokens.ts`. CSS değişkenleri bu modülden üretilir (`tokensToCss()`), böylece
`index.css` ile panel kodu asla ayrışmaz. Yeni bir renk eklemek = `tokens.ts`'e bir satır; hex
kodu panel dosyalarına **girmez** (`arch` kuralı, §7.4).

### 2.2 Üç yüzey seviyesi

| Sınıf | Kullanım | Görsel |
|---|---|---|
| `.surface-chrome` | HUD barları, minimap çerçevesi, çekmece | ince deri, 1 px pirinç çizgi, düşük gölge |
| `.surface-card` | vilayet kartı, ordu kartı, liste satırı | orta deri, çift çizgi, iç vurgu |
| `.surface-dialog` | modal | kalın deri, köşe filigranı, başlık şeridi, perde arkası |

Bugün hepsi `.panel` sınıfı; `panel` korunur (geriye dönük uyum) ama üç seviyeye **alias** olur:
`.panel { @apply surface-chrome }` yerine CSS'te ortak çekirdek + seviye değişkenleri.

### 2.3 Çerçeve anatomisi (EU4'ün asıl "hissi")

Her çerçeve dört katmandan oluşur ve bunlar **SVG değil CSS** ile yapılır (tek dosya bundle,
runtime üretim yok — ADR-0006 ile uyumlu, çünkü CSS statik metindir):

```
┌─────────────────────────────┐  1. dış çizgi   : 1px pirinç, %55 opak
│ ╔═════════════════════════╗ │  2. iç çizgi    : 1px altın, %28 opak, 3px içeride
│ ║  ┌── köşe süsü ──┐      ║ │  3. köşe süsü   : 10×10 radial-gradient nokta (4 köşe)
│ ║  │ içerik        │      ║ │  4. zemin       : deri dokusu (tekrar eden 2 katman gradient)
│ ║  └───────────────┘      ║ │
│ ╚═════════════════════════╝ │
└─────────────────────────────┘
```

Deri dokusu: `repeating-linear-gradient` + `radial-gradient` karışımı, **tek bir CSS sınıfı**
(`.leather`), tüm yüzeylerde ortak; panel başına renk `--tint` ile verilir. Doku **statik** ve
`prefers-reduced-transparency` durumunda düz renge düşer (aşağıda §8).

### 2.4 Tipografi ölçeği

| Jeton | Font | Boyut / ağırlık | Kullanım |
|---|---|---|---|
| `--font-display` | Cinzel 600 | 28 / 22 / 17 px | oyun adı, modal başlığı, bölüm başlığı |
| `--font-body` | EB Garamond 400/600 | 15 / 13.5 / 12 px | panel gövdesi, açıklama, ipucu |
| `--font-num` | EB Garamond 600 + `font-variant-numeric: tabular-nums` | 14 px | **tüm sayılar** — sütunlar hizalansın |
| `--font-label` | Cinzel 400 | 10.5 px, `letter-spacing: .14em`, `uppercase` | alan etiketleri, sekme başlıkları |

Kural: **sayı asla orantılı rakamla yazılmaz.** Bugün altın `12.340` ile `980` alt alta
durduğunda basamaklar kayıyor; tabular-nums bunu bitirir ve HUD'da gerçek bir okunabilirlik
kazancıdır (ölçüm §6.4).

### 2.5 İkonografi

Emoji, işletim sistemine göre farklı çizilir (Windows'ta renkli, Linux'ta tek renk, bazı
sürümlerde hiç çizilmez) — bu bir grand strategy arayüzünde kabul edilemez. Yerine
`src/ui/design/icons.ts`: 24×24 viewBox, `currentColor`, 1.5 px çizgi, **30 glyph**:
`coin, manpower, supply, stability, prestige, sword, shield, crown, scroll, ship, siege, trade,
diplomacy, army, city, fort, march, river, mountain, forest, desert, farm, mine, port, temple,
university, unrest, plague, truce, peace, alert, star, clock, speed, pause, play`.

Glyph'ler **path verisi** olarak durur (emoji gibi platforma bağlı değil). `icon(name, size)` →
`SVGElement`. Eski emoji çağrıları tek tek değiştirilir; bir `grep -P "[\x{1F300}-\x{1FAFF}]"`
kontrolü `arch`'e eklenir ki emoji geri sızmasın.

### 2.6 Renk semantiği

```
--ink / --ink-dim      gövde metni
--gold                 chrome, başlık, birincil eylem
--brass                ikincil çerçeve, ayırıcı
--blood  (#8f3a2f)     savaş, kuşatma, tehlike
--navy   (#2f4f73)     diplomasi, ittifak
--moss   (#5d7a46)     refah, büyüme
--parch  (#e6d8b8)     parşömen yüzeyi (tooltip, mektup, olay)
--night  (#120f0b)     perde, gölge
```

Her renk **hem** jeton (`tokens.ts`) **hem** CSS değişkeni olarak var; `data-sev="bad|good|warn"`
özniteliğiyle panel içi durum rengi verilir. Renk körlüğü: her renkli durum ayrıca **ikon ve
şekil** taşır (§6.3).

### 2.7 Hareket

- Panel/modal açılışı: `160ms cubic-bezier(.2,.7,.3,1)` — `opacity 0→1`, `translateY(-6px)→0`.
- Perde (`.overlay`): `140ms` `opacity`.
- Buton basımı: 40ms `translateY(1px)` (bugün var, korunur).
- **Kural:** hiçbir animasyon 200 ms'yi geçmez ve `prefers-reduced-motion` altında kapanır.
  Grand strategy'de uzun animasyon "yavaş arayüz" demektir.

---

## 3. Uygulama sırası (commit'ler)

Her adım tek başına `verify -- --fast` geçer ve tek başına geri alınabilir.

| # | Commit | İçerik | Neden bu sırada |
|---|---|---|---|
| 1 | `feat(ui): add the design token layer` | `src/ui/design/{tokens,icons}.ts`, `tokensToCss()`, `index.css` jeton bloğu, `arch` renk/emoji kuralı + probe | Diğer her şey bunun üstüne kurulur; tek başına görünür değişiklik yok, risksiz |
| 2 | `feat(ui): bundle the engraved typefaces` | `@fontsource` bağımlılığı, 4 woff2 `src/ui/design/fonts.css` içinde base64 (single-file), `--font-*` jetonları | Yazı değişmeden çerçeve çirkin durur; font en görünür tek kazanç |
| 3 | `feat(ui): skin panels with the three surface tiers` | `.surface-{chrome,card,dialog}`, `.leather`, köşe süsü, ayırıcı, sekme/çip/bar yenilemesi | Çerçeve + doku; tüm paneller aynı anda iyileşir (CSS-only) |
| 4 | `feat(ui): replace emoji with engraved glyphs` | `HudOverlay`, `InfoBoxPanel`, `MapCounters`, `MainMenu` içindeki emoji → `icon()`; `format.ts` ikon haritaları | İkonografi, font+çerçeve oturduktan sonra |
| 5 | `feat(ui): rework the HUD chrome` | üst-sol hanedan barı (portre çerçevesi), üst-sağ küme (saat + hız + harita modu), minimap çerçevesi, uyarı bayrakları, çekmece başlığı | Tek tek paneller yerine "iskelet" |
| 6 | `feat(ui): rebuild the modal frame` | modal başlık şeridi + kapat düğmesi + ayak şeridi; `MainMenu`, `ArmyFormationModal`, `DiplomacyGovernanceModal`, `WarCouncilModal`, `PauseAndSettings`, `TimelapsePlayer` bu çerçeveye taşınır | Modal çerçevesi 6 dosyada tekrar eden kodu **tek yere** indirir |
| 7 | `feat(ui): add the value trend and threshold cues` | `dom.ts`'e `statValue()` (değer + ▲▼ + eşik), HUD/kart entegrasyonu | Bilgi mimarisi; §6.3 kabulü |
| 8 | `docs(design): add the illustrated design system` | `docs/design/README.md`, `preview.html`, `plates/*.png`, benchmark | Görsel doğrulama ve devir teslim |

---

## 4. Dosya düzeni

```
src/ui/design/
├─ tokens.ts        renk/tipografi/boşluk/süre jetonları + tokensToCss()   (~180 satır)
├─ icons.ts         30 SVG glyph, icon(name, size)                          (~200 satır)
├─ fonts.css        @font-face (base64 woff2, 4 yüz)                        (~20 satır)
└─ chrome.ts        panelSection(title, tone), dialogShell(...)             (~120 satır)

docs/design/
├─ README.md        ilkeler + jeton tablosu + "nasıl yeni panel eklenir"
├─ preview.html     tek dosya, CDN'siz, tüm bileşen galerisi (tarayıcıda aç)
└─ plates/
   ├─ 01-hud.png            1600×900  canlı oyun HUD'u
   ├─ 02-province.png       1600×900  vilayet kartı + ordu kartı
   ├─ 03-dialog.png         1600×900  diplomasi modalı
   ├─ 04-menu.png           1600×900  ana menü + yeni oyun sihirbazı
   ├─ 05-tokens.png         1600×1200 renk + tipografi + ikon levhası
   └─ 06-states.png         1600×900  hover/disabled/uyarı/trend durumları
```

**Neden `docs/design/plates`?** Bu sandbox'ta gerçek tarayıcı yok (Chromium indirmesi ağ
politikasıyla bloklu, `playwright-core` doğrulandı). Bu yüzden "ekran görüntüsü" **çalışan
uygulamadan alınmış** olamaz; ama **uydurma da olamaz**. Çözüm: levhalar (plates) aynı
`tokens.ts` jetonlarından, aynı `icons.ts` path'lerinden ve **uygulamanın gerçek HTML/CSS
sınıflarından** üretilir — yani levha ile oyun aynı kaynaktan çizilir. Levha üreteci
`scripts/design/plate.ts`, uygulamanın CSS'ini ve panel kurucularını import eder; ayrı bir
"mock UI" yazmaz.

---

## 5. Görsel doğrulama — üç kanal

| Kanal | Ne kanıtlar | Nasıl |
|---|---|---|
| **1. Uygulama** | Gerçek DOM'da panel açılıyor, sınıflar uygulanıyor | `npm run uidomprobe` (yeni): jsdom + gerçek `HudOverlay`/`InfoBoxPanel`/`MainMenu` kurulumu; her panelde beklenen sınıf/ikon/TR-EN metin doğrulanır (≥30 kontrol) |
| **2. Levha** | Görsel dil tutarlı, jetonlar doğru uygulanmış | `npm run design:plates` → `docs/design/plates/*.png` (6 levha, `@resvg/resvg-js` ile raster) |
| **3. Tarayıcı (varsa)** | Gerçek WebGL + font + layout | `npm run design:shot` — `playwright-core` varsa `dist/index.html`'i açar ve 6 ekran görüntüsü alır; **yoksa atlar ve uyarır** (sessiz geçmez) |

Üçüncü kanal bu sandbox'ta "atlandı" diyecek; kullanıcı kendi makinesinde tek komutla gerçek
ekran görüntüsünü alabilir. Bu, "test ettim" yalanını önler (AGENTS.md §5.1).

---

## 6. Kabul kriterleri (ölçülebilir)

1. **Emoji sıfır.** `grep -P "[\x{1F300}-\x{1FAFF}\x{2600}-\x{27BF}]" src/ui` → 0 satır
   (arch kuralı; bazı glifler bilinçli istisna ise allowlist'te tek tek yazılır).
2. **Hex sıfır.** `src/ui/*.ts` (design/ hariç) içinde `#[0-9a-fA-F]{6}` → 0; renk yalnız
   `tokens.ts`'ten veya CSS sınıfından gelir.
3. **Renk körlüğü:** her `bad/warn/good` durumu renk + **ikon** + **metin** taşır
   (`uidomprobe` üçünü de arar). Protanopia'da ayırt edilemeyen kırmızı/yeşil çifti tek başına
   kalmaz.
4. **Tabular sayı:** `font-variant-numeric: tabular-nums` HUD'daki 5 istatistik ve tüm tablo
   sayılarında; probe computed style'da arar.
5. **Hiyerarşi:** aynı ekranda en fazla 1 `.surface-dialog`, en fazla 3 `.surface-chrome`;
   probe DOM'da sayar (katmanlaşma taşması yok).
6. **Performans:** `hudprobe` sayıları **değişmez** (60 tick → 60 cluster write). Yeni sınıflar
   diff'i bozmamalı; `uidomprobe` panel kurulumunu 20 ms altında tutar (jsdom'da).
7. **i18n:** yeni görünen metin yok (yalnız mevcut anahtarlar) — varsa `en.ts` + `tr.ts` aynı
   commit'te. `arch` i18n-parity zaten yeşil olmalı.
8. **Erişilebilirlik:** tüm ikon-only düğmelerde `aria-label`/`title`; odak halkası
   `outline: 2px var(--gold)` ve `:focus-visible`; kontrast gövde metni ≥ 4.5:1, büyük başlık
   ≥ 3:1 (`preview.html` içinde hesaplanmış tablo).
9. **Sağlamlık:** `prefers-reduced-motion` → animasyon 0; `prefers-contrast: more` → çerçeve
   opaklığı 1, metin saf beyaz; dar ekran (≤ 900 px) → HUD tek sütuna iner, taşma yok.
10. **Determinizm:** `e9dc750842175f85` **değişmez** (bu iş engine'e dokunmaz).

---

## 7. Teknik kararlar

### 7.1 Neden CSS değişkeni *ve* TS jetonu?

CSS panel kodunu boyar; TS ise levha üretecini ve `uidomprobe`'u besler. İki kaynak olsaydı
levha ile oyun ayrışırdı — bu projede tam olarak bu hata bir kez yaşandı (harita yazısı iki
yerde tanımlıydı, ADR-0006). Bu yüzden `tokens.ts` tek kaynak, CSS ondan **üretilir**:
`tokensToCss()` çıktısı `index.css`'in başına build sırasında enjekte edilir (Vite `define`
değil, doğrudan bir `<style>` enjeksiyonu değil — `index.css` içinde `@import` edilen bir
`.ts` mümkün olmadığı için `main.ts` açılışta `document.head.append(tokensStyle())` yapar;
ilk boyamadan önce çalışır çünkü `App` mount'undan önce).

### 7.2 Fontlar neden base64?

Tek dosya bundle kuralı (ADR-0006). `@fontsource` woff2 dosyaları `vite-plugin-singlefile`
tarafından zaten inline edilir (limit yok, `assetsInlineLimit` varsayılanı aşılır); her yüz
~15–25 KB, toplam ~64 KB → bundle **+~86 KB base64**. Kabul: 2.766 kB → ~2.85 MB. Alternatif
(sistem serif) oyunun kimliğini taşımaz; kazanç boyuttan büyük.

### 7.3 Neden `docs/design/preview.html`?

Sandbox'ta tarayıcı yok ama **kullanıcının tarayıcısı var**. Tek dosya, CDN'siz bir galeri
sayfası: kullanıcı açar, tüm bileşenleri gerçek font ve gerçek CSS ile görür. Levhalar bunun
raster hâlidir; ikisi aynı kaynaktan üretilir.

### 7.4 `arch` kuralları

```
✗ ui-hex-color   src/ui/*.ts (design/ hariç) içinde #rrggbb
✗ ui-emoji       src/ui içinde emoji aralığı
✓ (izinli)       src/ui/design/*
```

Bu iki kural emoji ve dağınık rengin geri sızmasını engeller — projede daha önce tam bu tip
"yavaş yavaş geri dönme" (i18n anahtarı, asset üretimi) iki kez yaşandı.

---

## 8. Erişilebilirlik ve dayanıklılık

| Durum | Davranış |
|---|---|
| `prefers-reduced-motion: reduce` | `--dur-*` 0 ms; `animation: none` |
| `prefers-contrast: more` | deri dokusu kapanır, çerçeve opaklığı 1.0, metin `#fff` |
| `forced-colors: active` | `background: Canvas`, çerçeve `CanvasText`, ikon `currentColor` |
| Yazı yüklenmedi (base64 zaten inline) | yedek yığın: `Georgia, 'Times New Roman', serif` |
| Küçük ekran ≤ 900 px | HUD barı 2 satıra iner, minimap 180 px, çekmece tam genişlik |
| Uzun TR kelimeler ("İmparatorluk") | buton `min-width` + `flex-wrap`; taşma yok (`uidomprobe` ölçer) |

---

## 9. Riskler

| Risk | Olasılık | Etki | Azaltma |
|---|---|---|---|
| Bundle şişer (font + ikon) | Yüksek | +90 KB | Ölçülür; > %5 artışta yalnız 3 font yüzü + 24 ikon |
| `HudOverlay` 614 satır; dokunurken bozulur | Orta | HUD hiç açılmaz | `uidomprobe` + `hudprobe` her commit'te; panel başına diff testi |
| CSS jetonları iki yerde tanımlanır | Orta | Uyumsuz levha/oyun | `tokensToCss()` tek yön; `index.css`'te literal renk yasağı |
| Gerçek ekran görüntüsü alınamaz | **Kesin** (sandbox) | "Kanıt yok" | 3 kanal (§5); üçüncü kanal atlanınca **uyarır** ve komutu basar |
| Kullanıcı EU4'e *çok* benzer istemez (hukuki/estetik) | Düşük | Yeniden çizim | "EU4 sınıfı", kopya değil: kendi arma/renk/filigran dili; EU4 asset'i, yazısı, ikonu kullanılmaz |

---

## 10. Devir teslim

Bu plan bitince:
- `docs/design/README.md` yeni panele nasıl jeton/ikon ekleneceğini anlatır (tek sayfa).
- `.agents/skills/ui-design-system.md` skill'i (repo şablonuyla) yazılır: karar ağacı, yasaklar,
  probe komutları.
- `docs/status/current-phase.md` "Faz 3.10 UI derisi" satırı eklenir.
- Benchmark `docs/benchmarks/0019-ui-skin.md`: bundle boyutu, probe sayıları, screenshot kanalı.

---

## 11. Yapılmayacaklar (kapsam dışı)

- Simülasyon/denge değişikliği, yeni mekanik, `WORLD_VERSION` bump — **yok**.
- React'e geçiş — **yok** (ADR-0001 korunur; bu iş imperatif DOM üstünde).
- 3B sahne derisi (terrain shader, bina kitleri) — ayrı iş; bu plan yalnız **2B arayüz**.
- Yeni görsel asset üretmek (portre resmi, arka plan illüstrasyonu) — **yok**; her şey vektör/CSS.
- Mobil dokunma jestleri — mevcut `touch-action` korunur, yeni jest eklenmez.
