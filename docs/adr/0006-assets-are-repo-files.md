# 0006 — Asset'ler repo dosyasıdır, çalışma zamanında üretilmez

- **Durum:** Kabul
- **Tarih:** 2026-12-08
- **Bağlam:** `src/render/assets/AssetFactory.ts` dünyayı *çizmiyordu, kuruyordu*: her yerleşim,
  birlik, köprü ve ağaç `GeoBuilder` + `mergeGeometries` ile three.js primitiflerinden runtime'da
  birleştiriliyor, bayrak ve arma `document.createElement('canvas')` üzerine piksel piksel boyanıp
  `toDataURL()`/`CanvasTexture` ile dokuya çevriliyordu. Harita yazıları da tarayıcının kendi fontuyla
  geçici bir canvas'a çiziliyordu. Sonuç: hiçbir model kod yazılmadan değiştirilemiyor, hiçbir asset
  incelenemiyor, her makine farklı harf şekli üretiyor ve her oturum aynı geometriyi yeniden kuruyor.
  Kullanıcı direktifi: **"Asset Factory içerisinden üretim olmayacak"** — tüm modeller/grafikler/dosyalar
  repoda asset olarak duracak ve ilgili katmanın kodu **import** ile kullanacak.
- **Karar:**
  1. Modeller repoda **veri** olarak durur: `src/render/assets/kits.ts` — kültür × tür başına nicemlenmiş
     geometri (int16 pozisyon, int8 normal, palet indeksi, LEB128 vertex akışı). `AssetFactory` bunları
     yalnızca **çözer** ve GPU tamponu olarak önbelleğe alır; eksik anahtar sessiz bir yedek üretmez,
     "şu dosyaya ekle" diyen bir hata fırlatır.
  2. Tek parçalı objeler (seçim küresi, ateş, sal, savaş halkası, bayrak direği/kumaşı) de aynı dosyada
     `prop.*` olarak durur; sahne kodu primitif kurmaz.
  3. Harita yazısı repodaki glif atlasından gelir: `src/render/assets/font.ts` (DejaVu Serif Bold, ASCII
     32–126, tek sefer rasterize edilmiş, LEB128 paketli). `buildLabelMesh` sadece glif dörtgenlerini
     şerit boyunca yerleştirir; font ölçmez, canvas kullanmaz.
  4. Bayrak/arma **markup**tır: `heraldry.ts`, simülasyonun zaten sahip olduğu `BannerDesign` verisinden
     (kapalı `pattern`/`emblem`/`border` kümeleri) SVG üretir. Bayrak kumaşı repodaki tek bir görseldir
     (`banner.png`); sahip rengi ve amblem materyal/shader tarafından uygulanır. Canvas, `toDataURL`,
     `CanvasTexture` yok.
  5. Üretici script (`_genkits.ts`) tek seferliktir ve commit edilmez: kalan bir üretici, runtime üretimin
     başka adıdır.
- **Sonuçlar:**
  - ✅ Model değiştirmek kod değil asset değiştirmektir; her şey diff'te görünür ve incelenebilir.
  - ✅ Deterministik görünüm: harf şekilleri ve geometri makineye göre değişmez.
  - ✅ Daha küçük paket ve daha az açılış işi: `dist` 3.20 MB → 2.76 MB (−%14), sıcak yolda mesh kurma yok.
  - ⚠️ `kits.ts` ~1,4 MB kaynak (nicemlenmiş, sıkıştırılabilir); yeni model eklemek dosyayı büyütür.
  - ⚠️ Yeni kültür/tür eklemek iki yerde iş ister: kit anahtarı + `assetprobe` kontrolü.
  - Geri alma maliyeti yüksek (artık tek doğruluk kaynağı asset dosyası), bu yüzden kural kapıya bağlandı:
    `scripts/architecture-check.sh` (`assets-not-generated`, `assets-no-canvas`) ve
    `scripts/assetprobe.ts` + `scripts/smoke/scene.ts`.
- **İlgili:** `docs/benchmarks/0016-repo-assets.md`, `.agents/skills/data-driven-assets.md` §6.
