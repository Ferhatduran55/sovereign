# Skill: Veri Odaklı Tanımlar ve Asset'ler

Birim, bina, kültür, edict, doctrine, olay veya denge değeri ekleyecek herkes için.
**Kural: içerik `data/`, denge `content/balance/`, kod ikisini de okur — asla tersi.**

---

## 1. İki farklı "veri" kavramı

| Dizin | İçerik | Örnek | Değişince ne olur |
|---|---|---|---|
| `src/data/` | **oyun dünyasında var olan şey** | birim tanımı, kültür profili, bina, edict, emblem | içerik genişler, denge dolaylı değişir |
| `src/engine/content/balance/` | **sayısal denge** | kuşatma günleri, AI ordu talebi, vergi oranı | denge doğrudan değişir, içerik değişmez |

Ayrım nedeni: bir oyuncu "yeni bir mızraklı birimi" ile "kuşatmayı 2 kat hızlandırmayı" farklı
işler olarak düşünür ve geri almak ister. İkisi ayrı dosyada olursa `git revert` temiz olur.

---

## 2. Registry deseni

Tüm tanımlar `src/data/registry.ts` üzerinden erişilir. Registry **açılışta** doğrular:

```ts
createRegistry(UNITS, 'units')     // → { get(id), has(id), all(), ids() }
```

- `get('bilinmeyen')` → **hata fırlatır** (sessiz `undefined` yok).
- Çift `id` → açılışta hata.
- `validateDefinitions()` (worker `boot()` içinde) şunları kontrol eder:
  - her `UnitType` için tanım var mı,
  - her `BuildingId` için tanım var mı,
  - her `EdictId` için tanım var mı,
  - kültür roster'ları yalnız tanımlı birimleri mi kullanıyor,
  - i18n anahtarları eksik mi (dev modunda uyarı).

Hata mesajı **ne yapılacağını** söyler: `[units] unknown id: "elephant" — data/units.ts'e ekleyin`.

---

## 3. Örnek: yeni birim ekleme (tam akış)

### 3.1 Tanım — `src/data/units.ts`
```ts
{ id: 'elephant', attack: 22, defense: 9, speed: 0.7, costPer100: 240, upkeepPer100: 6,
  ranged: false, mounted: true, siege: false, defaultLine: 'center', recon: 0.2, icon: '🐘' }
```

### 3.2 Tip — `src/shared/types/entities.ts`
```ts
export type UnitType = 'spear' | … | 'elephant';
export const UNIT_TYPES = [...] as const;   // sıra UI'da göründüğü sıradır
```

### 3.3 Kültür roster'ı — `src/data/cultures.ts` (sadece bu birimi kullanacak kültür)
```ts
desert: { …, roster: { …, elephant: 80 } }
```

### 3.4 i18n — `src/shared/i18n/locales/en.ts` **ve** `tr.ts`
```ts
'unit.elephant': 'War Elephant'   //  tr: 'Savaş Fili'
```
> İkisi aynı commit'te. Eksik çeviri `npm run arch`'ın i18n kontrolünde yakalanır.

### 3.5 Görsel — `src/render/assets/kits.ts` (birim figürü), `heraldry.ts` (banner/arma) — sadece görsel katman.
Model **kodda kurulmaz**: kit anahtarını `kits.ts`'e asset olarak ekle (bkz. §5).

### 3.6 Doğrula
```bash
npm run typecheck && npm run arch && npm run build
npm run simcheck -- 30 123456 normal 5   # denge kaydı
```

---

## 4. Örnek: denge değeri çıkarma (kod içinden → config)

Yanlış (bugün):
```ts
// AISystem.ts
const want = 2 + Math.floor(r.provinceCount / 14) + (enemies.length ? 1 : 0);
```

Doğru:
```ts
// engine/content/balance/ai.ts
export const AI_BALANCE = {
  army: { basePeace: 2, perProvincesPeace: 20, baseWar: 4, perProvincesWar: 10, goldBufferMonthly: 3 },
  // …
} as const;

// AISystem.ts
const w = AI_BALANCE.army;
const want = (enemies.length ? w.baseWar + r.provinceCount / w.perProvincesWar
                              : w.basePeace + r.provinceCount / w.perProvincesPeace) | 0;
```

Kurallar:
- `as const` + `interface` ile tiplenmiş olsun (yanlış alan adı derleme hatası versin).
- Birim yorumda yazılsın (`/** gün */`, `/** altın/ay */`) — 3. turda en çok hata buradan çıkar.
- `content/balance/` içinde import **yalnız** `shared/` ve `data/`'dan; sistem importu yasak
  (config sisteme bağımlı olmaz).

---

## 5. Asset / görsel varlık kuralları

> Kaynak karar: **ADR-0006** — "Asset Factory içerisinden üretim olmayacak". Modeller, yazı ve arma
> repoda **dosya** olarak durur; katmanın kodu onları **import** eder, runtime'da kurmaz.

| Asset türü | Nerede | Nasıl kullanılır |
|---|---|---|
| Yerleşim / birlik / köprü / ağaç / şehir içi / prop | `src/render/assets/kits.ts` (nicemlenmiş veri) | `assets.settlement(...)`, `assets.unit(...)`, `assets.prop(...)` → `kit(key)` |
| Harita yazısı (glif atlası) | `src/render/assets/font.ts` | `buildLabelMesh` glif dörtgenleri kurar |
| Bayrak kumaşı | `src/render/assets/banner.png` | materyal sahip rengini/amblemı uygular |
| Bayrak/arma tasarımı | `src/render/assets/heraldry.ts` (SVG) | `crestDataUrl(...)`, `assets.banner(...)` |
| Arazi/deniz/ yol mesh'i | `TerrainMeshBuilder` (veri → geometri) | harita verisinden türetilir, model değil |

- **Yeni model eklemek:** `kits.ts`'e anahtar + `assetprobe` sayımını güncelle. Eksik anahtar
  `missing asset "…"` hatası verir — sessiz yedek **yok**.
- **Canvas / `toDataURL` / `CanvasTexture` yasak** (arka plan gökyüzü gradyanı ve HUD DOM'u hariç):
  `npm run arch` bunu `assets-no-canvas` olarak yakalar.
- Sahne kodunda `new THREE.XGeometry` yok: tek parça objeler `prop.*` olarak asset.
- Renk paleti tek yerde: `render/assets/kits.ts` → `KIT_PALETTES` (kültür başına).
- Üretici script commit edilmez; kalan bir üretici runtime üretimin başka adıdır.

---

## 6. Olay (event) ekleme

1. `shared/types/events.ts` → `EventKind`'a ekle.
2. `sim/rules/emit` çağrısında `params` sözlüğünü **belgele** (hangi anahtarlar, hangi tip).
3. `ui/format.ts` → `describeEvent` switch'ine bir case ekle (tek doğru yer; HUD/log aynı fonksiyonu kullanır).
4. i18n: `event.<kind>` anahtarı (EN + TR), parametreler `{a}`, `{d}` gibi süslü parantezle.
5. Test: `npm run simprobe` çıktısında olay sayacı görünür (`event kinds:` satırı).

> `describeEvent` **exhaustive** olmalı: yeni `EventKind` eklendiğinde switch'in derleme hatası
> vermesi için `default` yerine tip kontrolü kullan (mevcut kod bunu yapıyor — koru).

---

## 7. Kayıt (save) formatı değişikliği

Sim state'e alan eklediysen:
1. `WORLD_VERSION`'ı artır (`engine/sim/save/version.ts`).
2. `migrate(world, fromVersion)` içine varsayılan dolduran blok ekle.
3. `npm run determinism` + eski bir kayıt dosyasıyla `reloadprobe` çalıştır.
4. Benchmark dosyasına "save v<N> → v<N+1> migrasyonu doğrulandı" notu yaz.

Katı sürüm reddi (`version !== WORLD_VERSION` → hata) yalnız migrasyon yazılmadıysa kabul edilir;
uzun vadede her sürüm için migrasyon hedeflenir (plan P2-5).
