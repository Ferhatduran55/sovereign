# Sovereign tasarım sistemi / Design system

EU4'ün *historiated grand-strategy* dilini hedefleyen, tek kaynaklı bir arayüz katmanı. Her renk
`tokens.ts`'te, her glif `icons.ts`'te. Başka yerde yazılan bir hex ya da bir emoji mimari kapıdan
geçmez.

A single-source interface layer aimed at EU4's historiated grand-strategy language. Every colour lives
in `tokens.ts`, every glyph in `icons.ts`. A hex or an emoji written anywhere else fails the gate.

---

## Ne var burada / What is here

| Yol | Ne | Nasıl üretilir |
|---|---|---|
| `plates/01-hud.png` | Oyun sırasındaki HUD: hanedan barı, 5 istatistik, uyarı bayrakları, tarih/hız/harita modları, minimap, defter çekmecesi, vilayet kartı, ordu sayacı, parşömen bildirim | `npm run design:plates` |
| `plates/02-province.png` | Vilayet + ordu kartları, parşömen tooltip, olay günlüğü, ulak paneli | ″ |
| `plates/03-dialog.png` | Diplomasi diyalogu — çerçeve, başlık rayı, altlık | ″ |
| `plates/04-menu.png` | Ana menü + dünya kurma sihirbazı + kültür kartları | ″ |
| `plates/05-tokens.png` | Palet, tipografi ölçeği, 49 glif, semantik tonlar | ″ |
| `plates/06-states.png` | Bileşen durumları: buton, durum rozeti, değer+trend, ölçer, yüzey kademeleri, erişilebilirlik | ″ |
| `preview.html` | **Canlı galeri** — gerçek `skinCss()` + `tokensCss()` + base64 fontlarla, tek dosya, ağ yok | `npm run design:gallery` |

`plates/*.svg` her PNG'nin yanında durur: plaka bir *vektör* sahnedir, PNG sadece taşıyıcıdır.

---

## Nasıl doğrulanır / How it is verified

Bu sandbox'ta tarayıcı yok (Chromium indirilemiyor), yani "oyunu aç ve bak" mümkün değil. Onun yerine
üç kanal var — hiçbiri diğerinin yerine geçmez:

```bash
npm run design           # galeri + 6 plaka + denetim
npm run uidomprobe       # 22 kontrol: jsdom'da gerçek HUD ve paneller
npm run arch             # ui-hex-color + ui-emoji kapıları
```

| Kanal | Neyi kanıtlar | Neyi kanıtlamaz |
|---|---|---|
| `uidomprobe` | Glifler SVG, emoji yok, `aria-label` var, tabular sayı, takas idempotent | Nasıl *göründüğünü* |
| `design:plates` | Görsel dilin kendisi — plakalar elle okunur | Çalışan DOM'u |
| `design:audit` | Galeri ayrışır, her sınıfın kuralı var, 5 font gömülü | Tarayıcı düzeni |

`preview.html`'i **kendi tarayıcınızda** açın: gerçek oyunla aynı CSS'i, aynı fontları ve aynı
glifleri gösterir; ağ erişimi yoktur.

---

## Katmanlar / The three tiers

Bir ekranda en fazla **bir diyalog** ve en fazla **üç krom yüzeyi** olur. Bu bir estetik tercih değil,
okunabilirlik kuralı: EU4'te bile aynı anda üçten fazla çerçeve varsa oyuncu nereye bakacağını
bilemez.

| Kademe | Sınıf | Kullanım | Gölge |
|---|---|---|---|
| Chrome | `surface-chrome` | HUD barları, minimap çerçevesi, çekmece | düşük |
| Card | `surface-card` | Satırlar, birim kartları, doktrin karoları | orta, hover'da parlar |
| Dialog | `surface-dialog` | Modaller — tekil | derin, fileto köşeli |

---

## Tipografi

| Rol | Font | Kullanım |
|---|---|---|
| Display | **Cinzel 600** | Başlık, diyalog adı, tarih |
| Label | **Cinzel 400**, 9–11 px, `.14em`–`.22em` tracking | Bölüm etiketi, istatistik adı |
| Body | **EB Garamond 400**, 13–15 px | Panel metni, açıklama |
| Numeric | **EB Garamond 600**, `font-variant-numeric: tabular-nums` | Her sayı |

Sayılar her zaman tabular. Bir sütunda `1.240` ile `98.400` hizalanmazsa oyuncu iki satırı
karşılaştıramaz — bu, strateji oyununda bir okunabilirlik hatasıdır.

Fontlar `ui/design/fonts.ts` içinde base64 woff2 olarak gömülüdür (~140 kB). Ağ yok, çalışma anında
varlık üretimi yok (ADR-0006). `scripts/design/fonts.ts` bunları üretir; elle düzenlemeyin.

---

## Glifler

49 glif, 24×24 ızgara, 1.5 px kontur, `currentColor`. Emoji'nin yerini aldılar: emoji her işletim
sisteminde başka türlü çizilir ve bazılarında hiç çizilmez.

```ts
import { icon, iconButton, chip, warnLine } from './design/…';
icon('coin', { size: 14 });              // bir glif
iconButton('coin', 'Collect tax', fn)    // glif + etiket
chip('stability', '+1')                  // glif + değer
```

**Tipografik işaretler emoji değildir.** `★ ✕ ⚠ ▸` font tarafından `currentColor` ile çizilir; tema
değişince onlar da değişir. Bu yüzden takas tablosunda yer almazlar — alsalardı, zaten kendi glifini
çizen bir kapatma düğmesine ikinci bir glif eklenirdi. `uidomprobe` bu hatayı yakaladı.

---

## Erişilebilirlik

- **Renk asla tek başına.** Her durum rengi ayrıca bir glif ve bir kelime taşır (`warnLine`,
  `.status[data-sev]`). Döteranopi ve tek renkli ekran ikisinde de okunur.
- **Odak halkası** görünür ve `outline-offset` negatif değil.
- **`prefers-reduced-motion`** her geçişi 0.001 ms'ye indirir; sahne sarsıntısı kapanır.
- **`prefers-contrast: more`** deri dokusunu kaldırır, çizgileri tam opaklığa çeker.
- **`forced-colors`** `Canvas` / `CanvasText` sistem renklerine düşer.
- İkon-only düğmeler `aria-label` taşır; `uidomprobe` bunu kontrol eder.

---

## Yeni bir renk veya glif eklemek

1. Rengi `ui/design/tokens.ts` → `palette` içine ekleyin. Başka hiçbir yerde hex yazmayın.
   Canvas çizen kod `CANVAS` kullanır: `ctx.fillStyle = 'var(--gold)'` **sessizce çalışmaz**.
2. Glifi `ui/design/icons.ts` → `ICONS` içine ekleyin. `IconName` bu nesneden türetilir, ayrıca liste
   tutulmaz: iki liste tutmak, yeni glifin çizilip *adlandırılamaması* demekti.
3. `npm run design && npm run uidomprobe && npm run arch`.
4. Plakayı yeniden üretin — plaka 05 glif ızgarasını `ICONS`'tan okur, elle tutmaz.

Bir rengi değiştirdiğinizde plakalar ve galeri **aynı commit'te** yeniden üretilir; yoksa doküman
yanlış şeyi anlatır.
