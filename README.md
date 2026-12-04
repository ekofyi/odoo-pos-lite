# Cermat POS Lite (preview)

Ekstensi Chrome Manifest V3 untuk `cermat-dev.run-odoo.com`, preview 0.2.0 dengan register/sesi dinamis untuk kontrak Odoo 18 situs yang diperiksa pada 4 Desember 2026. Seluruh perubahan ada di browser; tidak memasang modul atau mengubah konfigurasi server.

## Perilaku

- Mengganti loader sebelum inisialisasi POS. Bootstrap hanya meminta model konfigurasi, session, kasir, pajak, satuan, dan referensi dasar.
- Mengambil 60 produk katalog awal dengan API `search_read` yang tersedia di server, ditambah produk tip/down payment dan dependensi order aktif bila diperlukan.
- Membaca perusahaan, pricelist, kategori turunan, serta hak kasir dari register runtime; tidak menyimpan daftar ID register. Base pricelist ditelusuri sesuai aturan yang dimuat.
- Pencarian dan kategori meminta halaman produk berikutnya sesuai kebutuhan, dengan tombol Sebelumnya/Berikutnya. Pagination menggunakan batas ID (keyset), bukan offset yang semakin besar.
- Pembacaan katalog memakai RPC silent dan status lokal. Daftar sebelumnya tetap tampil sampai halaman produk dan harga siap; ekstensi tidak mengetik kata apa pun ke searchbox.
- Aturan pricelist diambil untuk produk yang dimuat dan aturan umum yang relevan.
- Target cache 200 produk. Produk yang dipakai order atau halaman aktif dilindungi; jumlahnya bisa melebihi target jika data aktif memang lebih besar.
- Tidak mengubah fungsi login Odoo, pilihan kasir, atau validasi PIN. Login dan PIN dimasukkan sendiri oleh pengguna.
- Tidak melakukan prefetch seluruh katalog. Katalog jutaan record tidak disimpan seluruhnya di RAM.

## Memasang untuk pengujian

1. Buka `chrome://extensions` di Chrome.
2. Aktifkan Developer mode, pilih **Load unpacked**.
3. Pilih folder `extension` dalam proyek ini.
4. Buka register melalui dashboard POS seperti biasa. Ekstensi membaca config/session dari register yang dipilih. Membuka register tanpa sesi aktif dapat memulai sesi melalui perilaku asli Odoo.
5. Masuk kasir dengan PIN seperti biasa. Periksa pencarian, kategori, harga, dan barcode pada lingkungan dev sebelum memakai transaksi.

Pengujian otomatis sejauh ini menyuntikkan file ekstensi melalui `page.addInitScript`, yaitu logika yang sama sebelum JavaScript aplikasi berjalan. Pemasangan Manifest V3 secara langsung belum diverifikasi.

Laporan mekanisme register dan matriks uji: [COMPATIBILITY.md](COMPATIBILITY.md). Pemuatan awal aktual berhasil lewat API baca pada 11 register bersesi aktif. Lima register tanpa sesi (termasuk BJM) belum diuji langsung; cabang tanpa pricelist/HR diuji memakai fixture simulasi. Ini bukan validasi transaksi pada semua register.

## Batas preview

Memerlukan koneksi untuk produk yang belum dimuat. Offline seluruh katalog belum dibuat. Kontrak fields/relations di `extension/schema.js` adalah metadata versi situs yang diperiksa; pembaruan Odoo perlu verifikasi ulang. Metadata tersebut tidak berisi record bisnis atau kredensial.

Pemuatan referensi dibatasi 5.000 record per model; ekspansi dependensi per operasi dibatasi 1.500 record. Preview menghentikan operasi yang melewati batas dan tidak kembali ke request monolitik. Ini belum membuktikan dukungan jutaan record: diperlukan dataset dan pengujian lama untuk itu. Order aktif dan beberapa model bootstrap masih mengikuti API loader server, sehingga ukuran model itu tidak dijamin terbatas oleh ekstensi.

Adapter menolak pajak formula, produk beratribut/varian, perusahaan dengan induk, konversi mata uang, serta perubahan kontrak metadata bootstrap. Penolakan varian bersifat konservatif karena pemrosesan kombinasi arsip native belum diadaptasi. Combo, perhitungan pricelist bertingkat, diskon, refund, transaksi offline, dan modul kustom belum divalidasi menyeluruh. Jangan gunakan untuk transaksi produksi sebelum hasil harga/pajak dan alur tersebut diverifikasi. Tidak ada transaksi pembayaran dikirim selama pemeriksaan ini.

## Artefak analisis

Profil `.browser-profile/` mempertahankan login sampai sesi server kedaluwarsa. Profil dan artefak mentah diabaikan Git. Jangan membagikan folder tersebut: artefak mentah bisa berisi data bisnis dan metadata kasir sensitif.

Hasil uji UI versi 0.1 pada config 60: bootstrap sekitar 222 KB (baseline 19,81 MB), 60 produk awal, tujuh halaman katalog maju/mundur berhasil dan cache produk tetap 200 setelah lookup barcode. Satu sampel barcode yang belum di cache menghasilkan harga dasar yang sama dengan server (Rp3.000); perhitungan Rp2.702,70 sebelum pajak / Rp3.000 termasuk pajak. Ini belum memvalidasi semua harga/pricelist.

Setelah perbaikan transisi: selama 100 frame pengamatan, kartu produk tidak kosong (60 sebelum dan sesudah), searchbox tidak berubah, request katalog silent, dan tidak ada error JavaScript pada uji tersebut. Teks SUSU/BUAVITA yang muncul selama analisis adalah input skrip pengujian, bukan perilaku otomatis ekstensi.

Versi 0.2: bootstrap sekitar 224–242 KB; seluruh respons awal sekitar 390–409 KB melalui 21–23 request pada 11 register yang diperiksa. Pengujian ini menjalankan bootstrap ekstensi di Node VM dan meneruskan pembacaan ke API autentikasi yang ada, tanpa memulai PosStore atau sinkronisasi order. Belum ada uji UI penuh versi 0.2 atau pemasangan MV3 langsung.

Odoo memiliki aturan satu tab POS aktif. Membuka POS yang sama di tab lain bisa mengembalikan tab sebelumnya ke dashboard. Login kasir/PIN tetap mengikuti Odoo; jangan membuka tab kedua hanya untuk mempertahankan PIN.

`tools/pos-analyze.mjs` adalah pemantau lokal untuk sesi penelitian ini, dengan lokasi browser/Playwright sesuai host saat ini. `tools/check-pagination.mjs` berisi pemeriksaan UI setelah PIN diisi pengguna.
