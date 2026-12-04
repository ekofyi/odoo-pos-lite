# Odoo POS Lite (preview)

Ekstensi Chrome Manifest V3, preview 0.3.2, dengan register/sesi dinamis untuk kontrak Odoo 18 yang telah diperiksa. Seluruh perubahan ada di browser; tidak memasang modul atau mengubah konfigurasi server.

Aktivasi mengikuti path `/pos/ui` dan `/pos/web` pada domain HTTP/HTTPS apa pun. Adapter baru memodifikasi modul POS bila runtime menyediakan ID sesi Odoo, lalu memeriksa versi dan kontrak bootstrap. Deteksi lintas domain bukan jaminan kompatibilitas semua versi atau modul Odoo.

## Perilaku

- Mengganti loader sebelum inisialisasi POS. Bootstrap hanya meminta model konfigurasi, session, kasir, pajak, satuan, dan referensi dasar.
- Mengambil 60 produk katalog awal dengan API `search_read` yang tersedia di server, ditambah produk tip/down payment dan dependensi order aktif bila diperlukan.
- Membaca perusahaan, pricelist, kategori turunan, serta hak kasir dari register runtime; tidak menyimpan daftar ID register. Base pricelist ditelusuri sesuai aturan yang dimuat.
- Pencarian dan kategori meminta halaman produk berikutnya sesuai kebutuhan, dengan tombol Sebelumnya/Berikutnya. Navigasi maju/mundur menggunakan batas ID (keyset). Lompat langsung ke nomor halaman memakai offset server; halaman terakhir dibaca terbalik dengan jumlah sisa yang tepat.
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

Uji UI Odoo sebelumnya menggunakan injeksi `page.addInitScript`. Versi 0.3 juga diuji sebagai ekstensi MV3 sungguhan pada profil Chrome sementara terpisah, dengan halaman fixture lokal untuk verifikasi popup, registrasi script/CSS dan kontrol pagination. Ini belum memvalidasi UI Odoo langsung versi terbaru.

## Toggle ON/OFF

Klik ikon puzzle Chrome, lalu **Odoo POS Lite**. Popup menyediakan sakelar **Mode ringan**. Kondisi awal **ON**; pilihan disimpan di penyimpanan lokal ekstensi dan berlaku untuk semua register/domain yang cocok. Pilihan OFF tetap tersimpan setelah restart Chrome atau pembaruan ekstensi.

Perubahan berlaku setelah halaman POS dimuat ulang atau register dibuka kembali. Ekstensi tidak melakukan refresh otomatis atau mengganti loader di tengah sesi. Saat OFF, halaman berikutnya menggunakan loader asli Odoo, termasuk pemuatan data besar aslinya. PIN tetap mengikuti aplikasi.

Jika ekstensi sudah dipasang, klik **Reload / Muat ulang** pada kartu ekstensi di `chrome://extensions` setelah file versi ini diperbarui. Kemudian muat ulang halaman POS. Pin ikon ekstensi lewat menu puzzle agar tombol mudah diakses.

Popup minimalis menampilkan judul, sakelar Mode ringan, versi dari manifest, serta kredit pembuat [@eco.xb](https://www.instagram.com/eco.xb/). Pesan singkat hanya tampil sesudah perubahan atau bila ada kegagalan.

Toggle mengatur registrasi content script persisten melalui service worker (`chrome.scripting`), sehingga loader MAIN world tetap berjalan pada `document_start` tanpa menunggu pembacaan pengaturan asinkron di halaman. Izin `storage` menyimpan toggle dan `scripting` mengatur injeksi; akses host mencakup HTTP/HTTPS untuk mendukung domain Odoo yang berbeda, sedangkan registrasi script dibatasi ke path POS. `tools/test-toggle.mjs` memeriksa default, penyimpanan, urutan perubahan, pemulihan kegagalan, dan popup memakai mock Chrome API; uji ekstensi MV3 dan tampilan lokal dijalankan melalui `tools/check-ui.mjs`.

Laporan mekanisme register dan matriks uji: [COMPATIBILITY.md](COMPATIBILITY.md). Pemuatan awal aktual berhasil lewat API baca pada 11 register bersesi aktif. Lima register tanpa sesi (termasuk BJM) belum diuji langsung; cabang tanpa pricelist/HR diuji memakai fixture simulasi. Ini bukan validasi transaksi pada semua register.

## Pagination modern

Toolbar produk menampilkan rentang/jumlah produk, halaman aktif dan total halaman, nomor halaman dengan elipsis, tombol pertama/sebelumnya/berikutnya/terakhir, serta input **Ke halaman**. Input dapat dikirim melalui tombol Pergi atau Enter. Hitungan memakai API baca `search_count` dengan filter pencarian, kategori, perusahaan, dan pengecualian produk tersembunyi/khusus yang sama seperti halaman produk. Jumlah halaman adalah pembulatan ke atas dari jumlah produk dibagi 60; tidak ada jumlah tetap yang diasumsikan.

Hitungan filter yang sama disimpan maksimal 30 detik. Perubahan katalog selama browsing dapat membuat jumlah/posisi sementara berubah; tidak ada snapshot lintas-request. Jika halaman menjadi kosong, adapter menghitung ulang sekali dan membatasi nomor ke halaman valid. Tombol navigasi dinonaktifkan saat memuat; kartu sebelumnya tetap tampil sampai produk dan harga siap. Lompat jauh memakai satu respons halaman terbatas, tetapi offset besar dan search_count tetap dapat lebih lambat pada database jutaan record. Ini membatasi data ke browser, bukan menghilangkan biaya query server.

`tools/test-pagination.mjs` memeriksa batas halaman, keyset, offset, hasil kosong, filter/count cache, dan respons usang. `tools/check-ui.mjs` memeriksa tampilan dan kontrol memakai fixture lokal, tanpa mengakses sesi atau transaksi Odoo asli.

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


## Paket rilis GitHub

ZIP siap ekstrak tersedia sebagai `releases/odoo-pos-lite-preview.zip`. Di GitHub, buka **Releases → Draft a new release**, buat tag sesuai manifest (misalnya `v0.3.2`), lalu lampirkan ZIP tersebut pada Assets dan tandai **pre-release** selama versi ini masih preview. Publikasikan rilis setelah memilih repositori tujuan.

Pengguna mengunduh ZIP dari Assets, mengekstrak, lalu memilih folder `extension` melalui **Load unpacked** di `chrome://extensions`. ZIP source otomatis dari GitHub berisi seluruh repositori; ZIP terlampir memuat ekstensi dan dokumentasi yang diperlukan.

## Aset merek

Logo popup disalin dari `https://www.odoo.com/documentation/20.0/_static/img/logos/odoo_logo.svg`. Ikon ekstensi diturunkan dari favicon `https://odoocdn.com/web/image/website/1/favicon?unique=dd95875` ke PNG ukuran 16/32/48/128. Sumber favicon menyediakan 16/32 px; ukuran lebih besar merupakan hasil pembesaran. Aset disimpan lokal di `extension/assets`, tanpa request gambar eksternal saat popup dibuka. Kredit pembuat ekstensi: [@eco.xb](https://www.instagram.com/eco.xb/).
