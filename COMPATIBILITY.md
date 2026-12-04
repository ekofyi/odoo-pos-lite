# Pemeriksaan kompatibilitas register — preview 0.2.0

Tanggal 4 Desember 2026, satu instalasi dev Odoo 18. Pemeriksaan memakai API baca dengan sesi login persisten yang sudah diberikan pengguna. Tidak membuka UI register lain, membuat/menutup sesi, mengubah konfigurasi, atau mengirim transaksi selama pemeriksaan antarregister ini.

## Mekanisme register

Register adalah record `pos.config`, bukan aplikasi terpisah. Konfigurasi menghubungkan perusahaan, mata uang, metode pembayaran, pricelist, kategori, printer, tip, serta hak kasir. API `fields_get` pada situs mengembalikan 108 field konfigurasi. Nilai konfigurasi tidak harus sama ketika register dibuat atau diduplikasi.

Alur standar Odoo 18:

1. Pengguna membuka register dari dashboard.
2. `pos.config.open_ui` memvalidasi pengaturan. Jika belum ada sesi, `_action_to_open_ui` membuat `pos.session`, kemudian mengarahkan ke `/pos/ui?config_id=...`.
3. Controller memilih sesi `opening_control`/`opened` untuk konfigurasi tersebut dan menyisipkan `odoo.pos_session_id` ke halaman. Membuka URL POS dapat membuat sesi jika belum tersedia; karena itu pengujian ini tidak mengunjungi URL register tanpa sesi.
4. Frontend memanggil `pos.session.load_data(session_id, models)`, lalu membentuk model, relasi, indeks, dan memulihkan order.
5. Modul HR menentukan pilihan kasir dan PIN. Itu berbeda dari login akun Odoo. Pembayaran/cash control tetap mengikuti konfigurasi dan kode aplikasi.

Urutan lifecycle di atas dipetakan dari referensi kode upstream Odoo 18. Source Python server privat tidak tersedia. Referensi upstream memiliki perbedaan versi dari situs, sehingga bukan bukti bahwa seluruh implementasi server identik. Perilaku API dan metadata bootstrap diperiksa langsung pada situs.

## Perubahan adapter

- Pembatas config 60 dihapus. Session berasal dari runtime Odoo; config berasal dari bootstrap server dan dicocokkan dengan URL/session. Tidak ada daftar ID register di ekstensi.
- Konteks perusahaan mengikuti config. Perusahaan induk dan konversi mata uang lintas perusahaan belum didukung dan ditolak eksplisit.
- Data HR, metode pembayaran, rounding, fiscal position/tax map tetap lewat loader server sesuai register.
- Produk tip/down payment/special dimuat eksplisit. Dependensi order aktif dimuat termasuk produk arsip, dengan batas per request 100.
- Domain katalog menyertakan active, available_in_pos, sale_ok, perusahaan, dan turunan kategori yang diizinkan.
- Pricelist mengikuti default dan daftar tersedia; aturan mengikuti kombinasi filter template DAN produk seperti loader native. Base pricelist dimuat rekursif sesuai kebutuhan. Urutan prioritas rule mengikuti `applied_on, min_quantity desc, categ_id desc, id desc`.
- Properti pricelist pelanggan tidak otomatis memperluas daftar pricelist register; aplikasi tetap memilih dari pricelist yang dimuat/tersedia.
- Fields/relations model bootstrap dibandingkan dengan snapshot adapter. Versi mayor selain 18, kontrak berbeda, pajak formula, dan produk beratribut/varian ditolak dengan error. Penolakan varian bersifat konservatif karena search_read tidak menyediakan pemrosesan kombinasi arsip native. Tidak ada fallback memuat seluruh katalog.

Register baru dengan kontrak dan fitur yang didukung dapat memakai adapter yang sama tanpa menambahkan ID di kode. Ini bukan dukungan tanpa batas untuk semua fitur, versi Odoo, domain, atau modul kustom.

## Hasil live pemuatan awal

Harness menjalankan fungsi bootstrap aktual dari ekstensi di Node VM. Setiap pembacaan diteruskan ke API situs dengan sesi login yang sama; PosStore tidak diinisialisasi sehingga harness tidak melakukan sinkronisasi order/transaksi. Ini menguji persiapan data, bukan UI atau transaksi penuh.

| Register | Config | Bootstrap byte | Total byte seluruh request awal | Produk katalog + dependensi | Catatan |
|---|---:|---:|---:|---:|---|
| PKY 01 | 46 | 241.978 | 409.428 | 61 | 1 order/1 line, produk line tersedia |
| PKY 02 | 47 | 240.548 | 406.200 | 60 | 25 kasir |
| PKY 04 | 49 | 239.930 | 406.249 | 61 | Produk tip tersedia |
| PKY 05 | 50 | 239.223 | 404.875 | 60 | Lulus |
| PKY 06 | 51 | 239.823 | 405.475 | 60 | Lulus |
| PKY 07 | 52 | 238.975 | 404.627 | 60 | Lulus |
| PKY 09 | 54 | 239.383 | 405.097 | 60 | Pricelist 1, 9, 10; 26 kasir |
| PKY 11 | 56 | 239.667 | 405.319 | 60 | Lulus |
| PKY 12 | 57 | 240.322 | 405.974 | 60 | 26 kasir |
| PKY 14 | 59 | 238.309 | 404.023 | 60 | Default pricelist 10 |
| PKY 15 | 60 | 224.176 | 389.828 | 60 | 2 kasir |

Seluruh 11 sesi lulus pemeriksaan bootstrap/metadata, keberadaan produk order dan produk khusus. Katalog awal 60 produk, halaman baca maksimal 100 record; 21–23 request awal. Jumlah byte adalah JSON setelah dekompresi, bukan trafik gzip. Ukuran dan isi dapat berubah mengikuti server. Produk katalog/rules dibatasi; model bootstrap seperti order aktif masih mengikuti loader server dan tidak dijamin terbatas.

PKY 03/08/10/13 dan BJM (config 48/53/55/58/62) belum memiliki sesi aktif saat pemeriksaan. Konfigurasinya dibaca, tetapi bootstrap langsung tidak diuji. BJM menonaktifkan pricelist dan HR/PIN. Cabang tanpa pricelist/HR diuji dengan fixture simulasi, bukan sesi BJM asli.

## Verifikasi dan batas

`tools/check-universal.mjs`: pemeriksaan live 11 sesi, read-only. `tools/test-adapter.mjs`: fixture dari snapshot lokal untuk ID register baru, tanpa HR/pricelist, kategori turunan, produk arsip/tip di luar halaman, base pricelist, dan penolakan mismatch/metadata/pajak formula/varian. Fixture memerlukan artefak mentah lokal yang sengaja tidak dibagikan.

Uji UI sebelumnya (pagination, pencarian, kategori, satu barcode/harga) dilakukan pada config 60 versi 0.1 dengan injeksi awal Playwright. Versi 0.2 belum diuji UI menyeluruh, pemasangan MV3 langsung, atau transaksi kasir. Pemulihan penuh state order, pajak/harga seluruh pricelist, refund, combo, hardware, offline, kompatibilitas update Odoo, serta skala jutaan record masih perlu pengujian. Metadata model yang tidak diminta saat bootstrap masih snapshot statis. Pemeriksaan kontrak parsial bukan jaminan deteksi seluruh perubahan server.

Session login dipertahankan di `.browser-profile/` sampai server kedaluwarsa. PIN tetap mengikuti aturan aplikasi, tidak dibaca atau diekspor.


## UI versi 0.3

Popup minimalis dengan toggle persisten, versi dinamis, dan kredit @eco.xb. Pagination menampilkan total hasil/halaman dan input lompat. `search_count` memakai domain yang sama dengan katalog, cache 30 detik; maju/mundur tetap keyset, lompat nomor menggunakan offset server, halaman terakhir memakai pembacaan terbalik. Jumlah produk/halaman aktual bergantung filter dan perubahan server; belum diukur ulang pada UI Odoo langsung. Search_count dan offset besar bisa mahal di server pada skala jutaan record.

Uji Chrome MV3 dengan profil sementara memeriksa popup aktual, default ON/OFF/ON, registrasi MAIN document_start + CSS, serta toolbar pada halaman fixture yang seluruh responsnya lokal. Tidak membuka POS atau memakai profil login pengguna untuk uji ini.


## Aktivasi lintas domain versi 0.3.2

Registrasi script berjalan pada halaman HTTP/HTTPS lalu menyaring berdasarkan endpoint `/pos/ui` atau `/pos/web`, tanpa daftar domain tertentu. Ini juga mencakup endpoint di balik prefix reverse proxy; path lain langsung diabaikan. Patch modul memerlukan ID sesi positif dari runtime Odoo. RPC tetap relatif ke origin halaman aktif, mengikuti sesi dan izin pengguna. Pemeriksaan kontrak/bootstrap tetap diperlukan, sehingga domain lain belum otomatis terbukti kompatibel. Uji ekstensi memakai dua hostname `.test` dan path HTTP `/pos/web` dengan respons lokal. Tidak ada klaim validasi server Odoo lain.

## Produksi Cermart — perbaikan 0.3.3

4 Desember 2026, `https://cermart.run-odoo.com/`, Odoo 18.0+e. Login manual melalui Playwright; profil tersimpan lokal di `.auth/cermart-production/` dan berhasil digunakan kembali setelah browser dibuka ulang. Ekstensi MV3 0.3.2 terpasang/aktif, tetapi berhenti dengan `Model contract changed: pos.order.line`. Produksi menambahkan lima field `pos_loyalty`: `is_reward_line`, `reward_id`, `reward_identifier_code`, `points_cost`, `coupon_id`.

Adapter 0.3.3 mengenali kontrak loyalty yang diperiksa, mempertahankan loader server untuk program/rule/reward, dan menambahkan metadata kartu tanpa meminta seluruh kartu pada startup. Produk trigger/hadiah/diskon serta dependensi order tetap tersedia; `valid_product_ids` dipakai sebagai daftar keanggotaan mentah dan tidak memuat seluruh produk terkait. Produk dependensi loyalty dilindungi dari eviksi, sehingga total produk dapat melampaui target cache 200. Pemeriksaan metadata lain tetap berlaku.

Pemeriksaan baca pada sesi aktif config 60 berhasil: 373 program, 374 rule, 377 reward, 60 produk katalog awal, 751 produk termasuk dependensi, 445 aturan harga, dan 0 kartu loyalty awal. Seluruh rangkaian API awal sekitar 1.815.056 byte JSON setelah dekompresi pada satu pengukuran, termasuk query identifikasi config dan dua bootstrap. Probe native terpisah menunjukkan loader kartu mengembalikan 47.180 record; jalur ini tidak digunakan adapter. Angka mengikuti data saat diuji.

Ekstensi aktual berhasil mencapai layar **Unlock Register**, status `ready`, tanpa error JavaScript teramati. Screenshot Playwright memverifikasi layar tersebut. Setelah pengguna membuka kasir, layar produk dan pagination produksi juga diperiksa. Penggunaan reward/kartu dalam transaksi dan pembayaran belum divalidasi. Tidak ada pembayaran atau transaksi penjualan dikirim oleh pengujian ini. UI Odoo membuat objek order kosong lokal saat startup.

Uji fixture adapter mencakup produk reward di luar katalog, daftar keanggotaan rule yang tidak memperluas katalog, kartu yang dibutuhkan order aktif, dan penolakan perubahan kontrak loyalty. Uji toggle/pagination dan Chrome MV3 dengan fixture lokal lulus. Dukungan ini masih preview dan bukan validasi semua kombinasi loyalty/transaksi.

Pagination produksi terukur sekitar 3,5 detik per perpindahan, sementara Resource Timing mencatat API sekitar 0,33–0,36 detik. Profil CPU menunjukkan biaya pengaitan produk ke reward dan pelepasan berulang relasi cache. Optimasi memakai satu serialisasi produk per batch reward, pelepasan keanggotaan reward per kelompok, dan ruang cache katalog 200 di luar produk loyalty yang dilindungi. Batas efektif yang teramati 894 produk (694 dependensi loyalty + 200 katalog); produk order/khusus tetap dapat menambah kebutuhan memori.

Optimasi diuji pada tab produksi aktif melalui patch diagnostik yang memakai fungsi dari source agar tidak perlu memasukkan PIN kembali. Lima perpindahan halaman selesai 870, 983, 955, 981, dan 1.014 ms; cache mencapai lalu bertahan di 894 produk pada pengukuran terakhir. Ini bukan benchmark terisolasi atau validasi transaksi. Versi lengkap setelah instalasi ulang belum diuji pada layar produk. Fixture `tools/test-loyalty-performance.mjs` memeriksa keanggotaan reward yang setara, penggunaan ulang serialisasi, fallback domain invalid, dan konsistensi relasi setelah eviksi. Cache disk/indeks barcode offline belum diimplementasikan.
