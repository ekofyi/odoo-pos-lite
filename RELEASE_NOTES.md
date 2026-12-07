# Odoo POS Lite v0.5.8

Versi ini memaksimalkan kecepatan scan barcode (baik produk baru maupun scan berulang serta barcode packaging) dan mempercepat pemuatan aturan pricelist lokal tanpa mengubah akurasi harga, loyalty, atau batas memori.

## Perubahan

- Menambahkan indeks `price_target` (`product_id`, `product_tmpl_id`, dan aturan global/kategori) pada skema IndexedDB v2 di `catalog.js` beserta query terindeks `pricelistItems()`, sehingga muat aturan pricelist pada scan barcode, klik produk, dan pagination tidak lagi memindai seluruh tabel `product.pricelist.item` di disk. Manifest lama sebelum upgrade otomatis fallback ke `scan()` hingga sinkronisasi baru selesai.
- Menggabungkan lookup `barcode()` (termasuk `product.packaging` dan produk targetnya) menjadi satu transaksi `readonly` di IndexedDB.
- Menambahkan jalur cepat RAM di `_getProductByBarcode` untuk scan ulang produk maupun packaging yang sudah terhidrasi pada generasi katalog yang sama (`hydratedGen` & `hydratedPackGen`), melewatkan `processProductAttributes()` untuk produk non-varian, dan menekan rebuild cache pricelist ganda saat `callRelated` berlangsung.
- Melewati `catalogCache` dan scan ulang disk `PRICE_TTL` 30 detik di `_loadMissingPricelistItems` saat katalog lokal siap, sambil melacak batas waktu `date_start`/`date_end` agar promo bertanggal tetap di-rebuild otomatis di RAM saat mulai aktif atau berakhir (mode server tetap memakai TTL 30 detik).
- Menambahkan hysteresis pemangkasan cache (`PRUNE_HYSTERESIS = 40`) di jalur barcode agar tidak memicu eviction 1 produk pada tiap scan saat cache penuh, menghapus `priceFresh` tanpa `JSON.parse()` berulang, dan menjaga hingga 16 ID barcode terakhir.
- Meng-cache hasil kompilasi `Domain` pada `compute_discount_product_ids` serta melewati `reward.update()` ketika tidak ada produk yang cocok (domain tidak valid tetap mengikuti penanganan error native).
- Menambahkan pemeriksaan `waitForIdle()` sebelum `catalog.put()` di `catalog-sync.js` agar proses tulis sinkronisasi latar belakang tidak bersaing dengan scan barcode.

## Pemasangan

Unduh [odoo-pos-lite-v0.5.8.zip](https://github.com/ekofyi/odoo-pos-lite/releases/download/v0.5.8/odoo-pos-lite-v0.5.8.zip), ekstrak, lalu pilih folder **extension** menggunakan **Load unpacked** di `chrome://extensions`. Untuk instalasi yang sudah ada, ganti file ekstensi, klik **Reload**, lalu muat ulang POS ketika aman.

## Validasi dan batas dukungan

Uji lokal mencakup IndexedDB nyata di Chromium (termasuk upgrade skema v1 ke v2, lookup pricelist terindeks vs fallback manifest lama, lookup barcode/packaging tunggal, dan benchmark A/B sintetis 23.000 produk + 14.800 aturan pricelist), engine `related_models` & harga native Odoo 18 (termasuk promo bertanggal `date_start`/`date_end`), retensi transaksi seharian, pagination, loyalty, fallback storage/server, prioritas RPC/write sinkronisasi, UI MV3, dan layout responsif. Validasi ini memakai fixture lokal; pembayaran, cetak struk ulang/refund Ticket Screen, scanner fisik, dan transaksi live seharian pada POS produksi belum diuji.

Adapter menargetkan kontrak Odoo 18 yang dikenali, termasuk metadata loyalty standar. Versi Odoo atau modul kustom lain tidak otomatis didukung. Varian configurable, pajak formula, konfigurasi parent-company, konversi mata uang, operasi offline penuh, dan dataset jutaan produk tetap di luar dukungan tervalidasi.
