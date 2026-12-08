# Architecture Decision Records (ADR)

Bu dizin, geri alınması pahalı veya tekrar tartışılmaması gereken mimari kararları tutar.
Kod "ne" yaptığını anlatır; ADR "neden böyle" olduğunu anlatır.

## Format

MADR'ın kısaltılmış hali. Dosya adı: `NNNN-kisa-baslik.md` (sıfır dolgulu, 4 hane).

```markdown
# NNNN — Başlık

- **Durum:** Kabul | Öneri | Reddedildi | Yerine geçti (NNNN)
- **Tarih:** YYYY-AA-GG
- **Bağlam:** kararın verildiği ortam
- **Karar:** ne yapıldı
- **Sonuçlar:** olumlu/olumsuz, geri alma maliyeti
```

## Kurallar

- Bir karar **değiştiğinde** eski ADR silinmez: `Durum: Yerine geçti (NNNN)` yapılır ve yeni ADR yazılır.
- ADR yazmadan yapısal değişiklik yapılmaz (dosya taşıma, katman sınırı, çağrı sırası, save formatı).
- `docs/status/current-phase.md` her ADR'ye bağlantı verir.

## İndeks

| # | Karar | Durum |
|---|---|---|
| [0001](0001-ui-reactivity-model.md) | UI tepkisellik modeli: imperatif controller + `ui/state` diff aboneliği, yeni paneller için React | Kabul |
| [0002](0002-shared-types-direction.md) | `shared/` katmanı ve `types → engine` ters bağımlılığının kesilmesi | Kabul |
| [0003](0003-data-vs-balance-split.md) | `data/` (tanım) ile `engine/content/balance/` (denge) ayrımı | Kabul |
| [0004](0004-system-registry.md) | Sistem kayıt mekanizması ve sabit çağrı sırası | Kabul |
| [0005](0005-determinism-contract.md) | Determinizm sözleşmesi ve zorunlu doğrulama kapısı | Kabul |
| 0006 | Occupation → annexation döngüsü (Faz 3.3) | Öneri |
