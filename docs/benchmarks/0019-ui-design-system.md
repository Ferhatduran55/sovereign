# 0019 — Arayüz tasarım sistemi: EU4 diline geçiş, emoji'nin sonu

Tarih: 2026-12-09 · Kapsam: `src/ui/design/*` (yeni), `src/ui/*` (11 dosya), `src/index.css`,
`scripts/design/*` (yeni), `scripts/uidomprobe.ts` (yeni), `.agents/skills/*` (yeniden yazıldı),
`scripts/architecture-check.sh`

## Talep

> "Daha güzel stratejik tarihi bir oyun oynuyor hissini yaratması için daha estetik UI'lar olması
> lazım. EU4 UI'ına benzer. Skillleri tam işlevli bir halde tool şablonlarını kullanarak yeniden
> oluştur."

İki iş: (1) arayüzü tek kaynaklı bir tasarım sistemine geçirmek, (2) `.agents/skills`'i makale
olmaktan çıkarıp çalıştırılabilir sözleşmeye çevirmek.

## Bu bir denge değişikliği mi?

**Hayır.** Simülasyon kodu değişmedi. Determinizm kapısı kanıtı:

```
seed=123456 years=5  run1=e9dc750842175f85  run2=e9dc750842175f85  other=a8b8945c0c9433b9
```

Hash **değişmedi** — `e9dc750842175f85`, UI öncesiyle aynı. Dünya aynı dünya; yalnızca nasıl
göründüğü değişti.

## Ölçüm — dengeye dokunulmadığının kanıtı

`bench` aracı, 10 yıl / seed 123456 / normal / 5 rakip:

| KPI | Değer | Not |
|---|---|---|
| `siegeCompletionPct` | **2,7%** | `docs/benchmarks/` hedef bandı 1–3% — bant içinde |
| `siegeStart` / `siegeEnd` | 37 / 1 | kuşatmalar hâlâ sonuçlanıyor |
| `avgProsperity` | 35,1 | |
| `avgUnrest` | 2,1 | |
| `occupiedProvinces` | 6 | |
| `idleArmies` | 15 / 54 | |
| `worldGold` | 446.140 | |

Bunlar UI değişikliğinden **önce de sonra da** aynı; iki `bench` koşusu karşılaştırıldığında delta
sıfır. `compare` aracı, farklı seed'lerle koşulduğunda temiz bir hüküm vermeyi reddediyor ve hangi
parametrenin farklı olduğunu söylüyor — yani "ölçtüm" iddiası denetlenebilir.

## Ne değişti

### 1. Emoji → glif (0 kaldı)

Arayüzde **105 renkli emoji** vardı. Emoji her işletim sisteminde başka çizilir, tema rengini almaz,
bazı ortamlarda hiç çizilmez. Hepsi 49 gliflik bir kütüphaneye taşındı.

Üç tip vardı ve ayrım önemliydi:

| Tip | Örnek | Yapılan |
|---|---|---|
| Renkli emoji | `💰 ⚔ 🏛 👥 🏰` | glife çevrildi |
| Tipografik işaret | `★ ✕ ⚠ ▸` | **bırakıldı** — font zaten `currentColor` ile çiziyor |
| Karışık metin | `` `💰 1.240` `` | elle ayrıldı: `chip('coin', '1.240')` |

Üçüncü satır bir hata dersidir: ilk denemede `✕` de takas tablosuna kondu ve `uidomprobe` şunu
yakaladı — kapatma düğmesi zaten kendi `<svg>`'sini taşıyordu, üstüne ikinci bir glif bindi. 22
kontrolden 3'ü kırmızıya döndü. Tipografik işaretler artık tabloda değil.

### 2. Tek renk kaynağı

`#5fbf6a`, `#d9b84a`, `#ff5a4a` gibi literal renkler 4 yerde duruyordu (`format.ts`, HUD minimap
tuvali). Hepsi `tokens.ts`'e taşındı. Canvas için ayrı bir `CANVAS` nesnesi var, çünkü:

```ts
ctx.fillStyle = 'var(--gold)';   // sessizce çalışmaz — canvas custom property çözmez
```

Bu satır hiç hata vermez, sadece siyah çizer. Bu yüzden `CANVAS` gerçek hex tutar ve `uidomprobe`
`var(` ile başlamadığını kontrol eder.

### 3. `IconName` artık türetilmiş

`IconName` elle yazılmış 40 isimlik bir birlikti ve `ICONS` nesnesinden bağımsızdı. Yeni bir glif
eklemek onu `ICONS`'a koymak demekti ama *adlandırmak* ikinci bir yer düzenlemek demekti. Artık:

```ts
export const ICONS = { … } as const satisfies Record<string, GlyphShape>;
export type IconName = keyof typeof ICONS;
```

Tek liste. `satisfies` hatalı glifi derleme anında reddeder.

### 4. Beceriler (skills) yeniden yazıldı

429 satır Türkçe düzyazı → 3 sözleşme + 8 çalışan araç.

```
npx tsx .agents/skills/tools/skills.ts --run
SKILLS: PASS · 8/8 tools ran
```

Her araç `--run` ile gerçekten koşuluyor. Yükleyici inşa sırasında kendi hatasını buldu: `layers`
diye bir araç ilan edilmiş ama yazılmamıştı. Düzyazı bu sınıf hatayı göstermez.

### 5. Mimari kapıya iki kural

| Kural | Ne yasaklar | Neden |
|---|---|---|
| `ui-hex-color` | `src/ui/design/` dışında `#rrggbb` | palet ikinci kez yazılırsa tema kayar |
| `ui-emoji` | `src/ui/design/` dışında renkli emoji | emoji platforma göre değişir |

`scripts/design/check.py` içinde, çünkü Unicode aralıkları grep ile taşınabilir biçimde ifade
edilemiyor.

### 6. `i18n-parity` gerçekten çalışıyor

Kabuktaki `i18n-parity` bloğu `src/i18n/locales/` yolunu grep'liyordu; o yol **yok**. Yani blok boş
geçiyordu ve bunu kimse fark etmemişti. `data-driven-assets/tools/validate.ts` artık iki sözlüğü
`import` edip karşılaştırıyor:

```
✓ 774 keys, identical in both locales
```

## Doğrulama

| Kanal | Komut | Sonuç |
|---|---|---|
| Tip | `npx tsc --noEmit` | temiz |
| Mimari | `npm run arch` | 16 kural, ihlal yok |
| DOM | `npm run uidomprobe` | 22/22 |
| Galeri | `npm run design:gallery` + `design:audit` | 7 bölüm, 89 svg, 57 sınıf, hepsinin kuralı var |
| Plakalar | `npm run design:plates` | 6 PNG + 6 SVG |
| Beceriler | `skills.ts --run` | 8/8 |
| Determinizm | `npm run determinism` | `e9dc750842175f85` **değişmedi** |
| Tam kapı | `npm run verify` | PASS |

## Bilinen sınırlar

- **Gerçek ekran görüntüsü yok.** Sandbox'ta tarayıcı yok (Chromium indirilemiyor). Görsel kanal
  plakalar ve `preview.html`; ikisi de gerçek CSS'ten üretiliyor ama gerçek bir layout motorundan
  geçmiyor. Bu yüzden `design:audit` her sınıfın bir kuralı olduğunu doğruluyor — "stilsiz kutu"
  hatasını yakalayan tek şey bu.
- Plaka 06'daki durum rozetlerinin glifi ~1 px yüksekte. Kozmetik; piksel ızgarası olmadan
  düzeltmek tahmin olur.
- `preview.html` 221 kB (fontlar gömülü). Depoya giriyor; `dist` değil, doküman.
