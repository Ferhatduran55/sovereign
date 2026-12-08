# 0001 — UI tepkisellik modeli

- **Durum:** Kabul
- **Tarih:** 2025-12-08
- **Bağlam:** UI 2.762 satır imperatif DOM'dan oluşuyor; React yalnızca `App.tsx`'te 8 satırlık
  kabuk olarak var (tek `createRoot`). Ana sorun: `HudOverlay.update()` her 250 ms'de `topLeft`
  ağacını `clear()` + yeniden kuruyor (4 Hz tam DOM rebuild), `InfoBoxPanel.refresh()` de 0.5 s'de
  bir imza değişiminde paneli yeniden çiziyor. Delta netcode maliyeti ölçüldü: 0.28 ms/tick
  (≈2.8 ms/sim-sn) — yani asıl algı ve GC maliyeti sim'de değil UI'da.
- **Seçenekler:**
  1. **Tam React'e geçiş:** 2.7k satır yeniden yazım; risk yüksek, kazanç belirsiz (aynı React
     hatası tekrarlanabilir), mevcut widget'lar (marquee, pin yerleşimi, minimap) React'e uygun değil.
  2. **Imperatif controller + `ui/state` diff aboneliği:** mevcut kod korunur; `store` yalnız
     değişen alanları abonelere bildirir; widget'lar `if (el.textContent !== next) el.textContent = next`
     deseniyle kendi alanını günceller.
  3. **Hibrit:** mevcutlar imperatif kalır, yeni/kompleks paneller (Divan önerileri, savaş sonucu)
     React function component olarak yazılır ve aynı `store`'a abone olur.
- **Karar:** **2 + 3.** Çekirdek mekanizma `src/ui/state/{store,selectors}.ts` olur:
  - `store` her delta sonrası **seçilmiş dilimleri** (realm, insan gücü, seçim, uyarılar) hesaplar,
    öncekiyle **alan alan** karşılaştırır, yalnız değişen alanlar için `subscribe(path, fn)` tetikler.
  - HUD sayısal alanlar artık `textContent` diff'i ile güncellenir; `clear()` döngüsü kaldırılır.
  - Yeni Divan paneli (Faz 3.5) React olarak yazılır; `store`'a abone olduğu için kendi yeniden
    çizimini React'in reconciler'ı ile yapar.
- **Sonuçlar:**
  - Olumlu: 4 Hz rebuild biter; risk düşük (mevcut kod bozulmaz); iki model aynı veri kaynağından
    beslenir; kademeli geçiş mümkün.
  - Olumsuz: iki farklı UI yazım biçimi bir süre birlikte yaşar (kabul edildi, geçiş sonrası
    ilkeller aynı `store`'u kullanır); `store` şeması disiplin gerektirir (selektör eklemek kod
    incelemesi ister).
  - Geri alma: düşük — `store` opsiyonel, widget'lar doğrudan `api` okumaya devam edebilir.
