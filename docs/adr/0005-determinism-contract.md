# 0005 — Determinizm sözleşmesi ve zorunlu doğrulama kapısı

- **Durum:** Kabul
- **Tarih:** 2025-12-08
- **Bağlam:** Simülasyon worker'da çalışır, kayıt/yükleme yapılır, benchmark'lar aynı seed ile
  tekrar koşulur. Bu üç şeyin hepsi **aynı seed → aynı dünya** varsayımına dayanır. Bugün bu
  varsayım ölçüldü ve geçti (5 yıl, 2 koşum, aynı sha256; ayrı süreçte kayıt→devam da aynı).
  Ancak koruyan hiçbir otomatik test yok; refactor sırasında sessizce bozulabilir.
- **Seçenekler:**
  1. Hiç test yok (mevcut durum).
  2. Determinizm testi var ama uyarı verir (CI geçer).
  3. **Determinizm testi zorunlu kapı:** farklıysa `npm run verify` fail eder.
- **Karar:** **3.** `scripts/determinism.ts`:
  - Aynı seed ile simülasyonu iki kez tam pipeline olarak koşar (5 yıl), `WorldState`'in
    `JSON.stringify` sha256'sını karşılaştırır.
  - Farklı seed ile üçüncü koşum **farklı** olmalı (karşılaştırmanın bozuk olmadığını doğrular).
  - Hata durumunda ilk farklılaşan üst düzey anahtarı yazar (`MISMATCH first differing key: "armies"`).
  - `scripts/reloadprobe.ts`: kayıt → **ayrı süreçte** devam → hash. Modül seviyesi state
    sızıntısını (Kurultay oturumları gibi) yakalamak için kullanılır.
- **Kural listesi (engine/ altında yasak):** `Math.random`, `Date.now`, `new Date`,
  `performance.now`, `crypto.*`, `localStorage`, `fetch`; Map/Set iterasyon sırasına dayanan oyun
  kararı; modül seviyesinde mutable state.
- **İstisnalar (gerekçeli, allowlist'te):**
  - `engine/sim/SimWorker.ts` → `savedAt: Date.now()` (yalnız kayıt metadata'sı, simülasyon
    sonucunu etkilemez).
  - `engine/util/NameGenerator.ts` → `rollName()` (UI zar atma butonu, sim dışı; çağrı yeri
    `MainMenu`).
- **Sonuçlar:**
  - Olumlu: refactor'ün tek gerçek güvencesi; save uyumluluğu ve benchmark karşılaştırması anlamlı
    kalır; sessiz denge kayması erken yakalanır.
  - Olumsuz: `verify` süresi ~15 sn artar (3 koşum). Kabul edildi; yerel geliştirmede
    `--years 2` ile hızlı mod var.
  - Geri alma: düşük — biz testi gevşetmek istemedikçe sorun çıkmaz; gevşetme ADR değişikliği gerektirir.
