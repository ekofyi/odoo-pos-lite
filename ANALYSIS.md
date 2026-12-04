# Hasil analisis POS config 60

Tanggal: 4 Desember 2026. Target: satu instalasi dev Odoo 18, halaman `/pos/ui?config_id=60&from_backend=True`.

## Batasan pengguna

Frontend/ekstensi saja. Tidak ada perubahan backend server. Target: menghindari pemuatan monolitik dan pemakaian RAM yang sebanding dengan seluruh katalog. Offline seluruh katalog belum diimplementasikan.

## Baseline terukur

- `pos.session/load_data`, args `[6998, []]`.
- Respons JSON 19.814.354 byte setelah dekompresi; sekitar 2,01 MB gzip.
- Waktu sampai header sekitar 35–42 detik. Resource Timing menunjukkan transfer selesai sekitar 35,2–41,8 detik; event requestfinished teramati sekitar 38,8–46,6 detik. Selisih event tersebut bukan pengukuran JSON.parse tersendiri.
- `product.product`: 20.000 record; representasi JSON ringkas sekitar 13,9 MB.
- `product.pricelist.item`: 9.014 record; representasi ringkas sekitar 3,87 MB.
- Sampel JS heap tertinggi yang tercatat sekitar 216 MB, bukan jaminan puncak absolut. Chrome menampilkan tab sekitar 305 MB pada satu observasi.
- Browser analisis berhasil memuat; crash yang dilaporkan pengguna belum direproduksi.

## Mekanisme

Bundle `/web/assets/8bf0400/point_of_sale.assets_prod.min.js` menggunakan `XMLHttpRequest`, lalu `JSON.parse(request.response)` di `@web/core/network/rpc`. `PosData.initData` membuat skema model dan langsung memanggil `models.loadData` untuk seluruh dataset; proses ini membentuk objek, relasi, dan indeks.

`load_data` menerima daftar model, tetapi dependensi antarmodel tetap berlaku. Meminta produk tanpa `pos.order.line`, atau category tanpa produk, menghasilkan KeyError. Bootstrap daftar 25 model terbatas berhasil sekitar 222 KB. API `product.product/search_read` limit 2 berhasil sekitar 83 ms. Perbandingan satu record produk dan satu aturan pricelist dengan konteks bin_size/display_default_code sesuai menemukan nilai yang sama dengan loader penuh. Itu bukan validasi seluruh domain bisnis.

## Prototipe frontend

Folder `extension` berisi Manifest V3 dan hook module loader pada document_start. Mengganti loadInitialData, menahan ekspansi relasi balik, memakai search_read limit 60, dan membuang produk cache lama dengan delete silent lokal. Tidak memanggil unlink server untuk cache.

Uji injeksi Playwright:

- Halaman Unlock Register tampil sekitar 1,9–2,0 detik pada koneksi/cache pengujian ini.
- Bootstrap 221.664 byte (gzip sekitar 45,7 KB), respons header sekitar 253–337 ms pada beberapa uji.
- 60 produk awal dan 45 aturan harga; sampel heap sekitar 22 MB sebelum masuk kasir.
- Uji enam batch produk sebelum revisi pagination: jumlah produk berhenti 200, sampel heap sekitar 22–33 MB.
- Pencarian SUSU berhasil menampilkan hasil; tidak ada transaksi dikirim.
- Setelah pengguna memasukkan PIN: pagination maju sampai halaman 7, kembali ke halaman 6, pencarian SUSU, serta kategori 13-DRINK berhasil. Cache tetap 200 setelah lookup barcode pada versi yang diperbaiki.
- Pagination sekarang berdasarkan batas ID (keyset). Tidak membuat array penanda seluruh katalog.
- Lookup barcode produk yang belum dimuat berhasil; harga dasar sama dengan server Rp3.000, hasil kalkulasi pajak Rp2.702,70 / Rp3.000. Jumlah baris order tetap 0. Tidak ada pembayaran dikirim.
- Sampel heap bervariasi sekitar 22–79 MB pada rangkaian uji dengan beberapa tab/GC; observasi idle sempat sekitar 25 MB. Ini bukan benchmark terisolasi atau bukti tidak ada kebocoran.
- Pengguna melaporkan kedipan serta teks pencarian berubah. Teks pencarian berasal dari skrip uji; ekstensi tidak memiliki perintah untuk mengetik searchbox. Pada observasi idle 8 detik tidak ada request dataset baru.
- Katalog kini dibaca tanpa toggle network.loading dan memakai orm.silent. Koreksi diagnosis: network.loading yang diperiksa mengubah indikator navbar, bukan terbukti mengganti seluruh layar. Saat transisi diuji 100 frame, tidak ada frame dengan kartu kosong, 60 kartu sebelum/sesudah, searchbox tetap kosong, RPC silent, tanpa error JS pada uji itu.
- Terdapat HTTP 500 untuk resource lain pada situs. Tidak ada error RPC bootstrap, tetapi sumber resource tersebut belum dipastikan.
- Metadata `_product_default_values` tidak ada pada bootstrap parsial. Preview menambahkan map kosong sesuai nilai baseline config 60. Konfigurasi pajak lain perlu pemeriksaan ulang.

## Status saat meninggalkan tab

Pengguna sudah mengisi PIN sendiri dan uji layar produk selesai. Terakhir, dua tab kembali ke dashboard Point of Sale; pembukaan tab POS terpisah memicu mekanisme Odoo satu tab aktif. Jangan membaca atau menyimpan PIN. Profil persisten tetap dipertahankan. Tidak perlu login Odoo ulang selama sesi server berlaku; PIN kasir tetap mengikuti aturan Odoo.

## Pekerjaan tersisa

Verifikasi harga/pajak lebih luas, varian/combo, pricelist bertingkat, proteksi seluruh dependensi cache, dan pemasangan ekstensi MV3 secara langsung. Pagination, kategori, dan satu lookup barcode telah diuji pada config 60. Skala jutaan record belum diuji. Preview belum siap produksi.

## Pemeriksaan register lain

Pemeriksaan baca pada 16 konfigurasi dan bootstrap API PKY 01, 02, 14 sudah dilakukan. Struktur metadata bootstrap sama; ada perbedaan daftar kasir, pricelist, fitur tip, dan alur BJM. Lihat `COMPATIBILITY.md`. Bagian ini merupakan pemeriksaan awal sebelum versi 0.2. Versi 0.2 sekarang memakai config/session dinamis dan lulus bootstrap API pada 11 register dengan sesi aktif. Lihat pembaruan di bawah. Tidak ada sesi baru dibuat atau halaman POS register lain dibuka pada pemeriksaan ini.


## Pembaruan 0.2 — register dinamis

Register adalah konfigurasi `pos.config`, sedangkan sesi kerja adalah `pos.session`. Parameter runtime berasal dari server, bukan nomor register yang ditulis di ekstensi. Sistem sudah dapat membuat konfigurasi register melalui backend sesuai hak akses; itu tidak menjadikan nilai pricelist, tip, kasir, perusahaan, atau perangkat sama untuk semua register. Tidak dibuat register baru selama analisis.

Ekstensi menghapus pembatas config 60, memeriksa kecocokan URL/config/session dan metadata bootstrap, mempertahankan loader native HR/rounding/fiscal position, serta memuat produk khusus dan produk order arsip. Domain kategori mencakup turunan, aturan harga memakai filter template DAN produk dan mengikuti urutan prioritas native. Base pricelist ditelusuri. Konteks perusahaan mengikuti config; pajak formula, perusahaan induk/konversi mata uang dan produk varian ditolak sampai tersedia adapter yang memadai.

API baca langsung pada 11 sesi berhasil menjalankan bootstrap ekstensi: 224.176–241.978 byte bootstrap dan 389.828–409.428 byte total awal, 60 produk katalog ditambah 0–1 produk dependensi. Produk pada order PKY 01 dan tip PKY 04 tersedia tanpa mutasi data. Lima register tanpa sesi belum diuji bootstrap langsung. Fixture terpisah menguji cabang tanpa HR/pricelist, kategori turunan, base pricelist, produk arsip/tip, dan guard. Uji ini bukan validasi UI/transaksi/performansi jutaan record. Rincian, sumber referensi, dan batasnya ada di `COMPATIBILITY.md`.
