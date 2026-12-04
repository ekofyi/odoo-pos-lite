# Odoo POS Lite

Ekstensi Chrome untuk memuat katalog Odoo POS secara bertahap, sehingga browser tidak perlu memproses seluruh produk sekaligus.

## Fitur

- **Pemuatan bertahap:** 60 produk per halaman, dengan cache produk terbatas.
- **Pencarian dan kategori:** mengambil hasil sesuai kebutuhan dari server.
- **Pagination:** nomor halaman, jumlah hasil, navigasi pertama/terakhir, dan lompat ke halaman tertentu.
- **Toggle ON/OFF:** aktif secara default dan menyimpan pilihan setelah Chrome ditutup.
- **Register dinamis:** mengikuti konfigurasi register dan sesi POS yang sedang dibuka.
- **Deteksi halaman POS:** mengenali endpoint `/pos/ui` dan `/pos/web` pada domain HTTP/HTTPS apa pun, termasuk saat dipasang di balik prefix reverse proxy.

## Pemasangan

1. Unduh ZIP ekstensi dari [Releases](https://github.com/ekofyi/odoo-pos-lite/releases), lalu ekstrak.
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

Klik ikon ekstensi untuk mengatur **Mode ringan**. Perubahan ON/OFF berlaku setelah halaman POS dimuat ulang. Saat OFF, Odoo kembali memakai pemuatan data aslinya.

Untuk memperbarui, ganti file ekstensi dengan versi terbaru, klik **Reload** pada kartu ekstensi di `chrome://extensions`, lalu muat ulang halaman POS.

## Kompatibilitas

Versi **0.3.3 masih preview** dan menggunakan adapter Odoo 18, termasuk kontrak `pos_loyalty` yang diperiksa pada produksi Cermart. Deteksi lintas domain tidak menjamin dukungan untuk semua versi Odoo atau modul kustom.

- Produk yang belum dimuat memerlukan koneksi internet; katalog offline penuh belum tersedia.
- Varian produk, pajak formula, perusahaan berinduk, dan konversi mata uang belum didukung.
- Combo, refund, perangkat kasir, dan seluruh kombinasi harga/pajak belum divalidasi menyeluruh.
- Hitungan halaman mengikuti filter dan diperbarui berkala. Lompat ke halaman yang sangat jauh dapat lebih lambat karena query server.
- Data order aktif dan referensi tertentu masih mengikuti loader server. Penggunaan pada jutaan produk belum dibuktikan lewat pengujian skala tersebut.
- Produk hadiah/diskon/trigger loyalty dipertahankan dalam memori; produk tersebut mendapat ruang di luar target cache katalog 200 produk. Kartu loyalty dibaca sesuai kebutuhan, bukan seluruh kartu saat startup.

Uji kesesuaian harga, pajak, dan alur transaksi pada lingkungan pengujian sebelum digunakan untuk operasional.

## Analisis produksi lokal

Jalankan `node tools/production-browser.mjs` untuk membuka Playwright dengan ekstensi lokal dan profil login persisten di `.auth/cermart-production/`. Login dilakukan sendiri di browser. Profil diabaikan Git dan digunakan kembali sampai sesi server kedaluwarsa. Jangan membagikan folder `.auth`.

Perintah JSON melalui stdin: `{"action":"tabs"}`, `{"action":"inspect"}`, `{"action":"goto","path":"/odoo/point-of-sale"}`, `{"action":"reload"}`, dan `{"action":"close"}`. Membuka URL register hanya untuk sesi POS yang sudah aktif; Odoo dapat membuat sesi bila belum ada. Lokasi Playwright/Chromium dapat diatur lewat `PLAYWRIGHT_MODULE` dan `CHROMIUM_EXECUTABLE`.
