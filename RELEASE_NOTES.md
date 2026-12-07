# Odoo POS Lite v0.5.5

Versi ini mempercepat penggunaan katalog lokal pada POS dengan banyak produk.

## Perubahan

- Produk yang sudah diketahui berdasarkan ID dibaca langsung dari indeks IndexedDB, tanpa scan katalog berurutan.
- Count dan halaman pertama pencarian lokal digabung dalam satu pembacaan.
- Fallback ke server tetap digunakan saat snapshot, field, konteks, atau storage lokal tidak dapat dipakai.
- Alur harga, loyalty, sinkronisasi transaksi, dan penanganan error native Odoo tetap dipertahankan.

## Pemasangan

Unduh [odoo-pos-lite-v0.5.5.zip](https://github.com/ekofyi/odoo-pos-lite/releases/download/v0.5.5/odoo-pos-lite-v0.5.5.zip), ekstrak, lalu pilih folder **extension** menggunakan **Load unpacked** di `chrome://extensions`. Untuk instalasi yang sudah ada, ganti file ekstensi, klik **Reload**, lalu muat ulang POS ketika aman.

## Validasi dan batas dukungan

Uji lokal mencakup IndexedDB nyata, pencarian/filter, barcode sampai hidrasi produk, harga native, pagination, loyalty, fallback storage/server, prioritas RPC transaksi, UI MV3, dan layout responsif. Validasi ini memakai fixture lokal; pembayaran, scanner fisik, dan transaksi end-to-end pada POS live belum diuji.

Adapter menargetkan kontrak Odoo 18 yang dikenali, termasuk metadata loyalty standar. Versi Odoo atau modul kustom lain tidak otomatis didukung. Varian configurable, pajak formula, konfigurasi parent-company, konversi mata uang, operasi offline penuh, dan dataset jutaan produk tetap di luar dukungan tervalidasi.
