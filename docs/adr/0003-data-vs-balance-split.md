# 0003 — `data/` (tanım) ile `engine/content/balance/` (denge) ayrımı

- **Durum:** Kabul
- **Tarih:** 2025-12-08
- **Bağlam:** Oyun tanımları ve denge sabitleri şu an sistem dosyalarının içinde:
  `UNIT_STATS`/`CULTURE_PROFILE` → `engine/combat/ArmyTemplate.ts`; `EDICT_DEFS`/`DOCTRINES_BY_CONTEXT`
  → `types/diplomacy.ts`; kuşatma süresi → `CombatResolver.ts:471`; AI ordu talebi →
  `AISystem.ts:152`; vergi/rejenerasyon → `EconomySystem.ts:27-48`; zorluk → `WorldState.ts:167`.
  Sonuç: denge tuning'i sistem mantığına dokunmayı gerektiriyor; geri alma `git revert` ile
  mantıkla karışıyor.
- **Seçenekler:**
  1. Tek `data/` dizini (tanım + denge birlikte).
  2. **İki ayrı yer:** `data/` = dünyada var olan şey; `engine/content/balance/` = sayısal denge.
  3. JSON dosyaları (runtime yükleme).
- **Karar:** **2.**
  - `src/data/*.ts`: `units`, `cultures`, `buildings`, `edicts`, `doctrines`, `emblems`, `victory`,
    `worldGen` + `registry.ts` (typed `get/has/all`, açılışta `validateDefinitions()`).
  - `src/engine/content/balance/*.ts`: `balance` (kök), `ai`, `economy`, `combat`, `siege`,
    `difficulty`, `supply` — `as const` + tiplenmiş, birim yorumlu.
  - `src/engine/content/presets/*.ts`: `armyFormation`, `camera` (davranış değil başlangıç değerleri).
- **Neden JSON değil (seçenek 3):** JSON `as const`/tip güvenliği ve yorum sağlamaz; Vite import
  maliyeti ihmal edilebilir; tip hatası derleme zamanında yakalanır (JSON'da runtime'a kayar).
  Mod desteği gerekirse JSON'a geçiş kapısı açık (registry zaten `readonly` veri bekliyor).
- **Neden tek dizin değil (seçenek 1):** içerik eklemek (birim) ile denge değiştirmek (kuşatma
  süresi) farklı sıklıkta ve farklı onay gerektiren işler. Ayrı dosya = temiz `git revert` ve
  benchmark karşılaştırması.
- **Sonuçlar:**
  - Olumlu: denge tuning'i sistem dosyasına dokunmaz; `data/` büyüdükçe registry doğrulaması
    hataları erken yakalar; mod desteğine zemin.
  - Olumsuz: iki dizin arasında küçük bir kavramsal sınır var — "bu sayı tanım mı denge mi?"
    sorusu kod incelemesinde sorulmalı. Kural: *"oyuncu bu sayıyı bir şeyin özelliği olarak mı
    görür (tanım), yoksa oyunun zorluk/hız ayarı mı (denge)?"*
  - Geri alma: yüksek maliyetli değil — Faz 1 shim'li, dosya bazlı revert mümkün.
