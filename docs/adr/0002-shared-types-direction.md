# 0002 — `shared/` katmanı ve ters bağımlılığın kesilmesi

- **Durum:** Kabul
- **Tarih:** 2025-12-08
- **Bağlam:** `src/types` katmanı engine'e bağımlı: `src/types/protocol.ts:7`
  `import type { WorldState } from '../engine/sim/WorldState'`. Bu, "types" katmanını kalınlaştırır
  ve döngü riskini doğurur (bugün kırılmamış olsa da: `WorldState` alanları `types/*`'ı import ediyor).
  `tsc` döngüyü tolere ettiği için hata sessizce derinleşir. Ayrıca i18n, RNG, math gibi saf
  yardımcılar `engine/` altında oldukları için UI katmanı "engine"e bağımlı görünüyor — halbuki
  bağımlılık yönü yanlış değil, dosya yanlış yerde.
- **Seçenekler:**
  1. `types/` yerinde kalır, yalnız `WorldState` tipini ayır (minimal düzeltme).
  2. **Tam `shared/` katmanı:** `types/*`, `protocol.ts`, `util/{math,rng,names}`, `i18n/*` buraya
     taşınır; hiçbir şeye bağımlı olmaz.
  3. `WorldState` tipini `types/`'a kopyalamak (döngüyü "gizler") — reddedildi.
- **Karar:** **2.** `src/shared/` tek yönlü en alt katmandır:

```
shared/types/{world,entities,config,diplomacy,events,worldState}.ts
shared/protocol.ts        (worker ⇄ main)
shared/util/{math,rng,names}.ts
shared/i18n/{index,locales/*}
```

- `WorldState` **tipi** `shared/types/worldState.ts`'e taşınır; `engine/sim/state/world.ts` yalnız
  yaratma/mutasyon fonksiyonlarını tutar ve bu tipi import eder.
- Alias: `@shared/*`, `@data/*`, `@engine/*`, `@render/*`, `@ui/*` (`tsconfig.paths` + `vite.config`).
- Geçiş kuralı: taşıma commit'i `git mv` (diff %100 rename), import düzeltmesi ayrı commit.
- **Sonuçlar:**
  - Olumlu: döngü kökten biter; UI'ın `i18n`/`math` importu artık "engine'e bağımlı" sayılmaz;
    alias'lar refactor diff'ini ~%70 küçültür. 117 import tek geçişte düzeltilebilir.
  - Olumsuz: bir kerelik büyük diff (Faz 2.1, en riskli adım); shim'siz geçiş yapılamaz.
  - Geri alma: orta — Faz 2.1 tek commit revert edilebilir, alias'lar kalır.
