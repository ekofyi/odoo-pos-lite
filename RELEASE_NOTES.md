# Odoo POS Lite v0.5.6

Versi ini mengurangi kerja IndexedDB dan hidrasi model yang berulang saat menelusuri, mencari, dan memindai barcode pada katalog lokal.

## Perubahan

- Melewati pembacaan dan penulisan ganda ke cache singkat (`catalogCache`) ketika query sudah dilayani katalog lokal lengkap, sambil tetap menjaga cache singkat untuk fallback server.
- Memperluas lookup indeks `readIds` untuk filter ID yang digabung dengan `active = true`, tanpa jatuh ke scan katalog berurutan.
- Menghindari hidrasi ulang produk yang berulang pada `addLineToOrder` dalam generasi katalog yang sama (termasuk untuk objek reaktif Owl), namun tetap menghidrasi ulang saat generasi berubah, produk dievict, atau data berasal dari server.
- Memperbarui throttle interaksi saat pencarian gabungan halaman pertama dan scan count lokal agar sinkronisasi latar memberi prioritas.
- Melewati cache hitungan lama saat recount halaman kosong yang menghilang pada mode server.
- Menghindari RPC `product.template` kosong saat sinkronisasi batch kosong, mengurangi serialisasi JSON ganda saat tulis IndexedDB, dan memastikan transaksi IndexedDB yang dibatalkan selalu mengembalikan objek `Error`.

## Pemasangan

Unduh [odoo-pos-lite-v0.5.6.zip](https://github.com/ekofyi/odoo-pos-lite/releases/download/v0.5.6/odoo-pos-lite-v0.5.6.zip), ekstrak, lalu pilih folder **extension** menggunakan **Load unpacked** di `chrome://extensions`. Untuk instalasi yang sudah ada, ganti file ekstensi, klik **Reload**, lalu muat ulang POS ketika aman.

## Validasi dan batas dukungan

Uji lokal mencakup IndexedDB nyata, pencarian/filter, barcode sampai hidrasi produk (termasuk proxy reaktif), harga native, pagination, loyalty, fallback storage/server, prioritas RPC transaksi, UI MV3, dan layout responsif. Validasi ini memakai fixture lokal; pembayaran, scanner fisik, dan transaksi end-to-end pada POS live belum diuji.

Adapter menargetkan kontrak Odoo 18 yang dikenali, termasuk metadata loyalty standar. Versi Odoo atau modul kustom lain tidak otomatis didukung. Varian configurable, pajak formula, konfigurasi parent-company, konversi mata uang, operasi offline penuh, dan dataset jutaan produk tetap di luar dukungan tervalidasi.
