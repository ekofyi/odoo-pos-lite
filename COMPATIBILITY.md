# Kompatibilitas Odoo POS Lite 0.5.8

Ekstensi menggunakan adapter untuk Odoo 18 dengan kontrak model yang dikenali, termasuk modul standar `pos_loyalty`. Hostname dan ID register tidak di-hardcode. Dukungan lintas domain tidak menjamin dukungan semua versi Odoo atau modul kustom.

## Pemilihan lingkungan

- Ekstensi hanya mengaktifkan adapter pada endpoint `/pos/ui` dan `/pos/web`, termasuk endpoint di balik prefix reverse proxy.
- Sesi, register, perusahaan, domain katalog, dan konteks diperoleh dari runtime Odoo serta bootstrap server. URL register dan sesi harus sesuai.
- Metadata field/relasi dan fitur bisnis diperiksa sebelum pemuatan parsial digunakan. Kontrak yang tidak didukung menghasilkan error; tidak ada fallback memuat seluruh katalog tanpa batas.

## Perilaku katalog dan harga

- Pemuatan awal memakai 60 produk, dengan dependensi order dan produk khusus sesuai kebutuhan. Target cache katalog biasa 200 produk; dependensi terlindungi dapat menambah jumlah model di memori. Transaksi selesai (`paid`) yang sudah tersinkron dan melewati batas 5 transaksi terbaru dibersihkan secara lokal dari RAM (tanpa mengubah data server) agar produk dan aturan harga dari transaksi lama dapat ikut dilepas; transaksi lama tetap dapat dimuat ulang dari server lewat Ticket Screen saat diperlukan.
- Katalog lengkap disimpan bertahap di IndexedDB, maksimal 200 record per batch. Snapshot baru dipublikasikan setelah sinkronisasi selesai.
- Sinkronisasi berlangsung sekali per pembukaan/reload halaman POS. Snapshot dapat dipakai kembali bila identitas dan konteks cocok. Reload POS untuk menerima perubahan server atau mencoba ulang sinkronisasi yang gagal.
- Pagination, pencarian, barcode, serta query harga/dependensi yang didukung memakai snapshot lokal. Lookup ID, barcode (produk dan packaging dalam satu transaksi), aturan pricelist (`product_id`, `product_tmpl_id`, dan aturan global/kategori), serta navigasi keyset (`id >` / `id <`) memakai indeks langsung IndexedDB; pencarian/count yang memerlukan filter memeriksa record di disk. Snapshot lama sebelum upgrade indeks otomatis fallback ke pemindaian biasa sampai sinkronisasi berikutnya selesai. Query khusus, field yang tidak tersimpan, dan data yang tidak tersedia dapat memakai server.
- Aturan pricelist mengikuti produk/template, prioritas, kuantitas, masa berlaku (`date_start`/`date_end`), dan base pricelist. Saat katalog lokal siap, aturan tidak dipindai ulang dari disk tiap 30 detik, tetapi perubahan masa berlaku promo tetap memicu rebuild di RAM saat melewati batas waktunya. Cache aturan harga native dibangun ulang secara inkremental untuk produk terdampak (dan menyeluruh bila aturan global/kategori berubah) agar aturan yang dihapus tidak dipertahankan.
- Penyimpanan dibatasi 150 MiB payload per generasi. Snapshot yang masih dipakai tab lain dipertahankan sampai tidak diperlukan.

## Validasi lokal

Fixture lokal telah memeriksa pagination, pembatasan pembacaan, stale request, bootstrap adapter, relasi loyalty, harga native, persistensi IndexedDB, publikasi snapshot, dan penjadwalan sinkronisasi.

UI pagination diperiksa pada panel 320–1.200 px, termasuk perpindahan halaman satu, dua, dan tiga digit: tombol sebelumnya/berikutnya tetap satu baris, tinggi toolbar stabil pada setiap lebar, dan tidak ada overflow horizontal. Panel sempit memakai indikator halaman ringkas dan form lompat halaman.

Hasil fixture bukan validasi end-to-end untuk seluruh instalasi Odoo. Perubahan barcode, indeks pricelist, dan retensi memori 0.5.8 diverifikasi dengan fixture IndexedDB (termasuk upgrade skema v1 ke v2), engine model/harga native, dan Chromium lokal; tidak ada klaim pengujian ulang scanner fisik atau transaksi operasional live seharian.

## Batas dukungan

- Adapter tidak mendukung configurable variants, pajak formula, konfigurasi parent-company, atau konversi mata uang.
- Combo, refund, perangkat kasir, scanner fisik, pembayaran, loyalty end-to-end, dan seluruh kombinasi harga/pajak belum divalidasi menyeluruh.
- Snapshot katalog bukan snapshot transaksi server yang atomik dan bukan harga real-time. Perubahan server dapat terjadi selama unduhan.
- Gambar, pelanggan, kartu loyalty, order, dan transaksi masih dapat memakai jaringan. Ekstensi belum menyediakan seluruh POS offline.
- Penggunaan pada jutaan produk belum dibuktikan. Uji konfigurasi dan alur bisnis pada lingkungan pengujian sebelum penggunaan operasional.
