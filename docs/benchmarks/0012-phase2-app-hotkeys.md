# 0012 — Faz 2.6: `app/` katmanı — klavye sözleşmesi saf fonksiyon

Tarih: 2026-12-08 · Kapsam: `app/hotkeys.ts` (yeni), `game/Game.ts`,
`scripts/hotkeyprobe.ts` (yeni), `scripts/verify.sh`

## Sorun

`Game.onKey` 60 satırlık tek bir `switch`'ti ve üç işi karıştırıyordu:

1. **Karar**: kullanıcı ne istiyor (hız mı, kolordu mu, panel mi)?
2. **UI mutasyonu**: `disambig.classList.add('hidden')`, `settingsPanel.close()`, `hud.setMode(...)`
3. **Worker komutu**: `send({ type: 'setSpeed' … })`

Bu yüzden klavye davranışı **test edilemiyordu** — oyunu tarayıcıda açmadan "Escape önce hangi
paneli kapatır?" sorusunun cevabı yoktu. Escape önceliği (dialog → ayarlar → modal → duraklat)
tek bir `if/else` zincirinde, yorumlanmadan gömülüydü.

## Değişiklik

`src/app/hotkeys.ts` — DOM'suz, yan etkisiz çözücü:

```ts
resolveHotkey(e: KeyLike, ctx: HotkeyContext): { action: HotkeyAction; preventDefault: boolean } | null
```

- `Game.onKey` artık yalnızca niyeti **uygular** (`switch (a.kind)`) ve `preventDefault` kararını
  çözücüden alır.
- Çözücü `Input`/`Textarea` filtresini uygulamaz (bu DOM bilgisi `Game`'de kalır), ama menü
  önceliği, modifier davranışı ve seçim mantığı tamamen saftır.
- Yeni kısayol: `Ctrl/Cmd+A` tüm saha ordularını seçer (önceden yoktu).

## Doğrulama

`scripts/hotkeyprobe.ts` (kapının 10. adımı) 19 kontrol yapıyor:

| Kontrol | Sonuç |
|---|---|
| Space / 1–5 hız / 7 yok sayılır | ✓ |
| Ctrl+2 kolordu atar, Shift+2 seçer, olmayan kolordu → `null` | ✓ |
| Tab yalnızca **kendi** ordularını döndürür (düşmanı asla) | ✓ |
| Escape önceliği: dialog → ayarlar → modal → duraklat | ✓ |
| Duraklat menüsü açıkken diğer tuşlar yutulur | ✓ |
| Ctrl+A tüm orduları seçer, tanımsız tuş → `null` | ✓ |

## Kapı

`npm run verify` **10/10 PASS** (229 s). Determinizm `87fd613211206e70` (UI değişikliği simülasyonu
etkilemez — hash sabit).
