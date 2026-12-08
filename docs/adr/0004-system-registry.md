# 0004 — Sistem kayıt mekanizması ve sabit çağrı sırası

- **Durum:** Kabul
- **Tarih:** 2025-12-08
- **Bağlam:** `SimWorker.ts` (507 satır) aynı anda mesaj hattı, delta diffing, tick orkestrasyonu,
  ~20 komut handler'ı, kayıt/yükleme ve sandbox kancalarını barındırıyor. Yeni bir mekanik eklemek
  `daily()` fonksiyonunu düzenlemeyi gerektiriyor → her özellik aynı dosyada çakışıyor ve
  çağrı sırası (dengeyi belirleyen şey) kodun içinde görünmez.
- **Seçenekler:**
  1. Mevcut `daily()` fonksiyonunu koru, sadece dosyayı böl (orkestrasyon `workerEntry.ts`'te kalır).
  2. **Kayıtlı sistemler:** her sistem `SystemDef { id, daily?, monthly?, order }` bildirir;
     registry sıralı bir liste tutar; `workerEntry` listeden iterasyon yapar.
  3. Event-bus / pub-sub (sistemler birbirini çağırır) — reddedildi (determinizm ve sıra
     anlaşılmaz hale gelir).
- **Karar:** **2.** Registry sırası **açık ve sabittir**:

```ts
// engine/sim/registry/systemRegistry.ts
export const DAILY_SYSTEMS: readonly SystemDef[] = [
  weather, season, economyDaily, supplyDaily, governanceDaily,
  diplomacyDaily, armiesDaily, ai, victory,
];
export const MONTHLY_SYSTEMS: readonly SystemDef[] = [
  economyMonthly, governorInvestments, supplyMonthly, governanceMonthly,
  divanMonthly, dynastyMonthly, diplomacyMonthly, armiesMonthly, recalc, realmDeath,
];
```

- Sıra, bugünkü `SimWorker.daily()` çağrı sırasının **birebir** karşılığıdır. Sıra değişikliği =
  denge değişikliği → ayrı `feat`/`fix` commit'i + benchmark karşılaştırması + bu ADR'ye not.
- `workerEntry.ts` rolleri: `tick` döngüsü, registry iterasyonu, delta flush, `postMessage`,
  komut yönlendirme (`bridge/commands.ts`), kayıt (`bridge/save.ts`), sandbox (`bridge/sandbox.ts`).
- Komut handler'ları `bridge/commands.ts` içinde `Record<Command['type'], Handler>` olarak;
  `workerEntry` yalnız `handlers[cmd.type]?.(ctx, cmd)` çağırır. Bilinmeyen komut → dev'de uyarı.
- **Sonuçlar:**
  - Olumlu: yeni mekanik = yeni dosya + registry satırı; çakışma yüzeyi küçülür; çağrı sırası
    tek yerde okunabilir (denge denetimi kolaylaşır); `verify`+`determinism` sıra hatasını yakalar.
  - Olumsuz: dolaylılık bir seviye artar (registry → sistem); performans etkisi ihmal edilebilir
    (30 yıllık koşum 6.2 sn'de kalmalı — ölçülür).
  - Geri alma: orta — registry tek dosyada, eski `daily()` geri getirilebilir.
