# Odoo POS Lite v0.5.7

Versi ini mempercepat navigasi halaman **Sebelumnya**/**Berikutnya** pada katalog lokal dan mencegah beban memori/CPU menumpuk saat kasir digunakan seharian dengan banyak transaksi.

## Perubahan

- Meneruskan batas `id` konjungtif (`>`, `>=`, `<`, `<=`, `=`, `in`) dari domain langsung ke `IDBKeyRange` di `catalog.js` (aman terhadap operator `|` dan `!`) serta memakai satu kursor mundur `openCursor(..., 'prev')` sehingga navigasi **Sebelumnya** dan **Berikutnya** langsung melompat ke `firstId`/`lastId` tanpa memindai puluhan ribu baris.
- Menambahkan pembersihan lokal transaksi selesai (`paid`) lama di RAM (`pruneFinalizedOrders`) sambil mempertahankan 5 transaksi selesai terbaru serta melindungi penuh transaksi aktif/draft, belum tersinkron, layar `ReceiptScreen`/`TipScreen`, `selectedOrderUuid`, `pendingOrder`, `syncingOrders`, `lineToRefund`/referensi refund, pembayaran yang belum selesai, dan saat layar `TicketScreen` aktif. Offset `TicketScreen` di-reset agar transaksi lama tetap dapat dimuat ulang dari server saat dibutuhkan.
- Memicu `prune()` saat berpindah ke transaksi baru (`add_new_order` / `selectNextOrder`) dan melewati kerja eviction bila tidak ada produk yang dibuang, sehingga produk dan aturan pricelist dari transaksi lama tidak terus menumpuk di memori sepanjang hari.
- Membangun ulang `computeProductPricelistCache` secara inkremental hanya untuk produk terdampak pada event `product.product` dan pemuatan aturan khusus produk/template, sambil tetap membangun ulang seluruh produk di RAM saat aturan global/kategori ditambah, diubah, atau dihapus, serta menekan pemanggilan ganda saat `models.loadData` berlangsung.

## Pemasangan

Unduh [odoo-pos-lite-v0.5.7.zip](https://github.com/ekofyi/odoo-pos-lite/releases/download/v0.5.7/odoo-pos-lite-v0.5.7.zip), ekstrak, lalu pilih folder **extension** menggunakan **Load unpacked** di `chrome://extensions`. Untuk instalasi yang sudah ada, ganti file ekstensi, klik **Reload**, lalu muat ulang POS ketika aman.

## Validasi dan batas dukungan

Uji lokal mencakup IndexedDB nyata (termasuk keyset `id <`/`id >`, `OR`/`NOT`, batas batch 200, dan benchmark sintetis 24.000 produk), engine `related_models` & harga native Odoo 18 (termasuk rebuild inkremental vs perubahan aturan global dan penghapusan lokal silent tanpa perintah unlink server), retensi transaksi seharian, pagination, loyalty, fallback storage/server, prioritas RPC transaksi, UI MV3, dan layout responsif. Validasi ini memakai fixture lokal; pembayaran, cetak struk ulang/refund Ticket Screen, scanner fisik, dan transaksi live seharian pada POS produksi belum diuji.

Adapter menargetkan kontrak Odoo 18 yang dikenali, termasuk metadata loyalty standar. Versi Odoo atau modul kustom lain tidak otomatis didukung. Varian configurable, pajak formula, konfigurasi parent-company, konversi mata uang, operasi offline penuh, dan dataset jutaan produk tetap di luar dukungan tervalidasi.
