# Odoo POS Lite

Ekstensi Chrome untuk memuat katalog Odoo POS secara bertahap, sehingga browser tidak perlu memproses seluruh produk sekaligus.

## Fitur

- **Pemuatan bertahap:** 60 produk per halaman, dengan cache produk terbatas.
- **Pencarian, kategori, dan barcode:** memakai katalog lokal setelah sinkronisasi lengkap, dengan lookup ID/barcode terindeks dan fallback server.
- **Pagination responsif:** tombol Berikutnya yang jelas, tinggi navigasi stabil hingga halaman tiga digit, nomor halaman pada panel lebar, dan indikator ringkas pada panel sempit. Lompat halaman tetap tersedia.
- **Toggle ON/OFF:** aktif secara default dan menyimpan pilihan setelah Chrome ditutup.
- **Katalog lokal:** seluruh produk register dan aturan harga disimpan bertahap di IndexedDB. Pagination, pencarian, dan scan memakai disk setelah status **Katalog lokal siap**; produk di memori tetap dibatasi.
- **Register dinamis:** mengikuti konfigurasi register dan sesi POS yang sedang dibuka.
- **Deteksi halaman POS:** mengenali endpoint `/pos/ui` dan `/pos/web` pada domain HTTP/HTTPS apa pun, termasuk saat dipasang di balik prefix reverse proxy.

## Pemasangan

1. Unduh **[odoo-pos-lite-v0.5.8.zip](https://github.com/ekofyi/odoo-pos-lite/releases/download/v0.5.8/odoo-pos-lite-v0.5.8.zip)** dari GitHub Release, lalu ekstrak.
2. Buka `chrome://extensions` di Chrome.
3. Aktifkan **Developer mode / Mode pengembang**.
4. Klik **Load unpacked / Muat yang belum dipaketkan**.
5. Pilih folder **extension** dari hasil ekstrak.

Jika mengunduh source repositori, pilih folder **extension** di dalamnya dengan langkah yang sama.

## Penggunaan

1. Buka register dari dashboard Odoo POS.
2. Masuk ke akun dan kasir/PIN seperti biasa.
3. Gunakan pencarian, kategori, atau tombol pagination untuk menemukan produk.
4. Untuk lompat langsung, isi **Ke halaman**, lalu tekan **Enter** atau klik **Pergi**.

Saat POS dibuka, 60 produk awal tampil melalui server. Katalog diunduh di latar belakang dalam batch 200 produk, tanpa menaruh seluruh katalog ke model Odoo di RAM. Selama status sinkronisasi belum selesai, pencarian dan scan tetap memakai server/cache singkat. Setelah **Katalog lokal siap**, produk di luar halaman yang tampil juga dapat ditemukan dari disk. Keterangan siap hilang setelah 5 detik. Navigasi hasil menggunakan pagination; tombol native **Search more** disembunyikan ketika pagination aktif.

Katalog disimpan menurut origin, database, pengguna, perusahaan, register, konteks, dan kontrak/pengaturan adapter. **Sinkronisasi berjalan sekali setiap halaman POS dibuka atau di-reload.** Katalog lengkap dari pembukaan sebelumnya dapat digunakan sambil pembaruan awal berlangsung. Produk yang tidak berubah disalin antarversi lokal; perubahan produk/template, keanggotaan katalog, penghapusan produk, packaging, dan aturan harga diperbarui melalui server.

Setelah sinkronisasi selesai, katalog dipakai selama halaman terbuka tanpa sinkronisasi berkala atau kedaluwarsa berdasarkan waktu. Untuk mengambil perubahan produk dan harga dari server, **reload halaman POS**. Jika sinkronisasi gagal, reload untuk mencoba kembali; generasi lengkap sebelumnya tetap tersedia bila identitasnya cocok. Barcode yang tidak ditemukan lokal, query yang belum didukung, gambar produk, pelanggan, kartu loyalty, serta proses transaksi masih dapat membutuhkan jaringan.

Klik ikon ekstensi untuk mengatur **Mode ringan**. Perubahan ON/OFF berlaku setelah halaman POS dimuat ulang. Saat OFF, Odoo kembali memakai pemuatan data aslinya.

Untuk memperbarui, ganti file ekstensi dengan versi terbaru, klik **Reload** pada kartu ekstensi di `chrome://extensions`, lalu muat ulang halaman POS.

## Performa katalog

Versi 0.5.8 mempercepat scan barcode (produk maupun packaging) dan pemuatan aturan harga melalui indeks `product.pricelist.item` di IndexedDB (`product_id`, `product_tmpl_id`, dan aturan global/kategori), jalur cepat RAM untuk scan ulang produk pada generasi katalog yang sama, evaluasi ulang in-RAM untuk promo bertanggal (`date_start`/`date_end`) tanpa scan ulang disk tiap 30 detik, hysteresis pemangkasan cache produk di jalur barcode, cache domain reward loyalty, serta jeda tulis sinkronisasi saat kasir sedang berinteraksi. Selain itu tetap mempertahankan optimasi navigasi halaman keyset (`IDBKeyRange`), pembersihan transaksi selesai lama di RAM, dan rebuild cache pricelist inkremental. Jika snapshot, field, konteks, atau storage lokal tidak sesuai, adapter kembali ke server.

Pencarian dan count lokal tetap memeriksa record yang cocok di disk untuk filter yang didukung. Waktu aktual bergantung pada ukuran katalog, perangkat, dan browser.

## Kompatibilitas

Versi **0.5.8 masih preview** dan menggunakan adapter Odoo 18, termasuk kontrak modul standar `pos_loyalty` yang dikenali adapter. Deteksi lintas domain tidak menjamin dukungan untuk semua versi Odoo atau modul kustom.

- Katalog lokal lengkap tersedia setelah sinkronisasi berhasil; ini belum menyediakan seluruh alur POS offline.
- Varian produk, pajak formula, perusahaan berinduk, dan konversi mata uang belum didukung.
- Combo, refund, perangkat kasir, dan seluruh kombinasi harga/pajak belum divalidasi menyeluruh.
- Hitungan halaman mengikuti filter dan snapshot katalog yang tersedia. Pencarian/count lokal tetap memindai record di disk; pada dataset besar dapat lebih lambat.
- Data order aktif dan referensi tertentu masih mengikuti loader server. Penyimpanan dibatasi 150 MiB per generasi, maksimal tiga scope lengkap terbaru per origin, ditambah snapshot yang masih dipakai tab terbuka. Penggunaan pada jutaan produk belum dibuktikan.
- Produk hadiah/diskon/trigger loyalty dipertahankan dalam memori; produk tersebut mendapat ruang di luar target cache katalog 200 produk. Kartu loyalty dibaca sesuai kebutuhan, bukan seluruh kartu saat startup.

Uji kesesuaian harga, pajak, dan alur transaksi pada lingkungan pengujian sebelum digunakan untuk operasional.
