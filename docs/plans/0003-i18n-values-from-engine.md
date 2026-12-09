# 0003 — Metin ile sayı ayrılsın: i18n'de gömülü değer kalmayacak

Tarih: 2026-12-09 · Durum: **uygulandı** · Kapsam: `src/shared/i18n/*`, `src/data/*`, `src/engine/**`,
`src/ui/*`, `scripts/architecture-check.sh`

## Şikâyet

> "İ18n içinde ön tanımlı fiyatlar vs olmamalı, bunlara konfige ve motora bağlı olmalı. Dinamik
> olarak değişen fiyatlar olabilmeli bununla bağlantılı olarak i18n içindeki değerlerin param kabul
> etmesi gerek. Yani ön tanımlı bir sayı vs olmamalı."

Doğru teşhis. Bugün i18n dosyalarında **26 anahtarın değerinde sayı** var. Bunların bir kısmı zararsız
metin ("1-5 hız"), bir kısmı ise oyunun gerçek sayılarının **ikinci bir kopyası**:

```
'settlement.buildRoad': 'Build road (60💰)'      ← motor: ROAD_COST = 60
'info.appoint':         'Appoint bailiff (50)'   ← motor: r.gold < 50
'edict.drill.pro':      '+12% army morale bonus' ← veri: moraleBonus: 0.12
'doctrine.forcedMarch.pro': '+40% speed for six days' ← motor: days(6) ve ×1.4
```

Bu dört satırın hepsi **sayının ikinci kopyası**. İlk üçü doğru ama bağsız; dördüncüsü de doğru
çıktı (`days(6)`, `×1.4`) — ama bunu doğrulamak için motorda üç ayrı `days()` çağrısını okumak
gerekti. Bağ olmadığı sürece doğru olmaları şanstır.

## Kök neden

`t(key, params)` altyapısı zaten var ve 57 anahtar `{name}` gibi parametre kullanıyor. Sorun altyapı
değil, **kullanım**: fiyat metne gömülmüş, motor değeri ayrı yerde duruyor, ikisini bağlayan bir şey
yok. Bir sayı değiştiğinde diğerini güncelleyecek hiçbir mekanizma (ve hiçbir kapı) yok.

## Karar

Üç kural:

1. **Bir oyun sayısı i18n'de yaşamaz.** Fiyat, süre, çarpan, eşik — hepsi `src/data/` (varlık tanımı)
   veya `src/engine/content/balance/` (denge sabiti) içinde tanımlanır.
2. **Metin parametre alır.** `'settlement.buildRoad': 'Build road ({cost})'` + `t('…', { cost: ROAD_COST })`.
3. **Bağlama tek yerde yapılır.** UI, `t()` çağrısında değeri kendisi geçirmez; `src/ui/i18n-bindings.ts`
   içindeki **manifest** hangi anahtarın hangi kaynaktan beslendiğini söyler. Tek çağrı:
   `bound('settlement.buildRoad')`.

   Gerekçe: UI'ın 11 dosyasında dağınık `{ cost: X }` çağrıları, bir sonraki sayı değişikliğinde yine
   yarısı unutulmuş bir tablo olur. Manifest, "hangi metin hangi sayıya bağlı" sorusunun
   **tek cevabı**dır ve lint'lenebilir.

## Sınıflandırma (26 anahtar)

| Sınıf | Anahtar | Yapılan |
|---|---|---|
| **A — oyun değeri** | `settlement.{buildRoad,buildBridge,migrateBtn}`, `info.appoint`, `task.governor`, `court.noBailiffs`, `action.gift`, `edict.{levy,drill,granary,tariffs,minting,amnesty}.{pro,con}`, `doctrine.{shieldWall,forcedMarch}.{pro,con}` | parametreye çevrilir, değer manifest'ten gelir |
| **B — motorla uyuşmuyor (hata)** | `reason.outnumbered` ("3:1") | **düzeltilir**: oran hesaptan gelir |
| **C — zararsız metin** | `render.stalled`, `menu.credits`, `guide.4`, `hk.*`, `ledger.corpsHint`, `edict.*.desc` | dokunulmaz; cümle parçası, oyun değeri değil |
| **D — tanıtım metni** | `culture.maritime.desc` ("+15% income") | parametreye çevrilir, değer `CULTURE_DEFS`'ten |

## Eksik olan kaynaklar

Bazı sayıların motor tarafında **hâlâ adı yok**, yani bağlanacak bir kaynak yok:

| Değer | Bugün | Yapılacak |
|---|---|---|
| bailiff atama | `VassalGovernance.ts` içinde `50` iki kez | `BALIFF_COST` sabiti |
| hediye | `DiplomacyGovernanceModal.ts` içinde `>= 100` | `GIFT_COST` balance sabiti |
| kuşatma oranı 3:1 | `reason.outnumbered` metninde | `SIEGE_OVERWHELM` sabiti |
| doctrine süresi | `days(12)` / `days(40)` / `days(6)` gömülü | `DOCTRINE_BALANCE` sabitleri |
| forcedMarch hızı | `1.4` gömülü | `DOCTRINE_BALANCE.marchSpeedMul` |

`ROAD_COST` / `BRIDGE_COST` / `MIGRATE_COST` zaten var — sadece metne bağlanmamış.

## Tip güvenliği: parametre sözleşmesi

İki kural tip düzeyinde dayatılır, çünkü ikisi de sessizce kırılır:

```ts
// 1. {x} tutan anahtar parametresiz çağrılamaz, parametresiz anahtar parametre alamaz
export function t<K extends TKey>(key: K, ...args: ParamsFor<K> extends never ? [] : [ParamsFor<K>]): string;

// 2. manifest'teki her bağlama gerçekten {x} tutan bir anahtara işaret eder  (tip testi)
```

## Kapılar

| Kapı | Nerede | Ne zaman |
|---|---|---|
| `i18n-parity` **onarılır** | `architecture-check.sh` | Şu an `src/i18n/locales/` yolunu grep'liyor — o yol yok, blok boş geçiyor. Doğru yol `src/shared/i18n/locales/`. |
| `i18n-param-coverage` | `architecture-check.sh` | Manifest dışındaki bir anahtarın değerinde sayı varsa uyarır; manifest'teki her girişin gerçek bir `{param}`'ı olduğunu doğrular |
| `I18N: PASS` | `scripts/i18nprobe.ts` | Her parametreli anahtar doldurulduğunda `{...}` kalmıyor mu; tüm bağlamaların kaynağı çözülüyor mu; iki dilde aynı parametre kümesi mi |

## Uygulama sırası (6 commit)

1. `fix(arch): point i18n-parity at the real locale path` — ölü kapı. Önce bu, yoksa sonraki adımlar
   kendi kendini doğrulayamaz.
2. `feat(data): name the costs the text was copying` — `BALIFF_COST`, `GIFT_COST`,
   `DOCTRINE_DAYS`, `SIEGE_OVERWHELM`; motor ve UI bu sabitleri kullanır (davranış değişmez).
3. `feat(i18n): make t() enforce its parameters` — `ParamsFor<K>` tipi.
4. `feat(i18n): bind text to engine values through a manifest` — `src/ui/i18n-bindings.ts` +
   `bound()`, 20 anahtar parametreye çevrilir, TR+EN aynı commit'te.
5. `fix(i18n): derive the siege ratio instead of writing it` — `reason.outnumbered` hesaptan gelir.
6. `test(i18n): probe that no value is hardcoded` — `scripts/i18nprobe.ts`, `npm run i18nprobe`,
   benchmark notu.

## Kabul kriterleri

- i18n dosyalarında **hiçbir oyun sayısı** yok (C sınıfı metin hariç, gerekçesiyle).
- TR ve EN aynı parametre kümesini kullanır (aynı `{x}`'ler), `i18nprobe` kanıtlar.
- Motor bir fiyatı değiştirdiğinde metin **otomatik** değişir; tek bir yer güncellenir.
- `npm run arch` → yeni kapılar dâhil PASS.
- Determinizm: **`e9dc750842175f85` değişmez** (bu bir metin/bağlama işi, simülasyon değil).
  `WarCouncil` sabit çıkarma işi sayısal olarak aynı değeri kullanır; hash kanıtlar.
- TR/EN aynı commit'te.

## Sonuç

Uygulandı. Ölçülen sonuç:

| Ölçüm | Önce | Sonra |
|---|---|---|
| i18n değerinde oyun sayısı | 20 | **0** (6 denetlenmiş istisna: tuş bağlama, sürüm, "3D") |
| Fiyatı taşıyan yer sayısı | 3 (motor, UI, i18n) | **1** (motor) |
| Metinden doğrulanan süre | elle | `DOCTRINE_BALANCE` |
| Determinizm | `e9dc750842175f85` | **`e9dc750842175f85`** (değişmedi) |
| Ölü anahtar | `couriers.tasksCount` | silindi |
| `i18n-parity` kapısı | ölü (yanlış yol) | çalışıyor |

Kanıt: `roadCost` çalışma anında 999 yapıldığında metin **"Build road (999)"** okunuyor.

## Riskler

- **Fazla parametreleştirme.** "Appoint bailiff" gibi bir cümlenin içine üç ayrı sayı koymak
  çevrilebilirliği bozar. Kural: bir cümlede en fazla iki parametre; fazlası gerekiyorsa metin
  yeniden yazılır.
- **Manifest şişmesi.** Manifest yalnızca *oyun değeri* taşıyan anahtarları içerir, tüm anahtarları
  değil.
- **Dil bilgisi.** Türkçe'de sayıdan sonra çoğul eki yok ama İngilizce'de "1 day / 2 days" var.
  `{d}` gibi sayılar için çözüm: metin nötr yazılır ("in {d} days"), çoğul gerekiyorsa anahtar ikiye
  ayrılır. Bu plan kapsamında çoğul eki altyapısı **eklenmez** (YAGNI), ama `{d} days` yerine
  "süre: {d} gün" gibi nötr kalıplar tercih edilir.
