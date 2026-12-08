# 0010 — Faz 2.8: modül-düzeyi state → WorldState + kayıt migrasyonu

Tarih: 2026-12-08 · Kapsam: `shared/types/worldState.ts`, `shared/save/migrate.ts`,
`engine/combat/WarCouncil.ts`, `engine/sim/{WorldState,SimWorker}.ts`, `scripts/{migrateprobe,reloadprobe}.ts`

## Sorun

`WarCouncil.ts` açık Kurultay oturumlarını **modül kapsamlı** bir `Map`'te tutuyordu:

```ts
const sessions = new Map<number, CouncilSession>();
```

Sonuçları:
1. **Determinizm riski (R1)**: aynı seed, aynı süreçte önceki oturumlardan kalan state'e bağlıydı.
2. **Kayıt/yükleme kaybı**: açık bir Kurultay kaydedilip yüklendiğinde kayboluyordu (oyuncu
   seçimini kaybediyordu).
3. Sızıntı: AI oturumları `sessions`'tan silinmiyordu (20 sınırı vardı ama yine de birikim).

`CombatResolver.startOrg` (muharebe başlangıç düzeni, yalnız muharebe içi geçici değer) bilinçli
olarak modül kapsamında bırakıldı: dövülen düşman girdileri `delete` ile temizleniyor ve değer
muharebe başında yeniden yazılıyor → süreçler arası fark yaratamaz.

## Değişiklik

| Ne | Önce | Sonra |
|---|---|---|
| Kurultay oturumları | modül `Map` | `world.councils: Record<number, CouncilSession>` |
| `WORLD_VERSION` | 3 | **4** |
| Eski kayıtlar | `version` uyuşmazsa **reddediliyordu** | `migrateSave()` ile **yükseltiliyor** |
| Migrasyon | yok | `shared/save/migrate.ts` — saf, DOM'suz, adım adım (`v3 → v4`) |
| Doğrulama | — | `scripts/migrateprobe.ts` (kapının 9. adımı) |

`migrateprobe` şunları kanıtlar: v3 → v4 uygulanır, `councils` oluşur, **idempotent** (ikinci
geçişte adım yok), güncel kayıt dokunulmadan geçer, gelecekten gelen kayıt reddedilir, çok eski
kayıt reddedilir.

`reloadprobe` da v4 öncesi dökümleri (kayıtta `councils` yoksa) aynı yoldan geçiriyor.

## Sonuç

- `npm run verify` artık **9 adım**: tsc → build → arch → determinism → simcheck → simprobe →
  victoryprobe → armyprobe → **migrateprobe**. Hepsi PASS (227 s).
- Determinizm: `8934e1aaf4b34e4b` (Kurultay state'i artık dünyanın parçası olduğu için önceki
  hash'ten farklı — beklenen davranış değişimi, `run1 == run2` korunuyor).
- `reloadprobe`: `--write` sonrası iki ayrı süreçte devam hash'i aynı (`032bc74f524001a6`).
