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

## Cache katalog 0.4.0

Cache IndexedDB menyimpan snapshot JSON hasil pencarian produk, lookup barcode, hitungan hasil, dan aturan harga yang baru diakses selama 30 detik. Lookup baru/hasil kedaluwarsa kembali ke server; tidak ada fallback menggunakan snapshot kedaluwarsa ketika jaringan gagal. Produk barcode di memori juga diperiksa ulang setelah batas waktu ini. Hasil harga awal bootstrap dan pemanggilan harga berulang dipakai kembali selama segar, dengan pemeriksaan keberadaan rule; refresh menghapus rule relevan yang tidak lagi dikembalikan server.

Identitas cache mencakup origin (isolasi IndexedDB browser), database, pengguna, perusahaan, register, sesi POS, konfigurasi, skema adapter, metadata pajak/loyalty saat bootstrap, dan konteks RPC. Nama scope berupa hash SHA-256; snapshot tidak menyimpan order, pelanggan, kartu loyalty, PIN, atau kredensial. Database dibatasi 128 snapshot / 8 MiB total, maksimal 1 MiB per snapshot; cache memori maksimal 16 snapshot / 8 MiB. Bila database atau secure storage tidak tersedia, cache turun ke memori terbatas dan pembacaan server. Bila nama database Odoo tidak tersedia, cache snapshot tidak diaktifkan.

`tools/test-catalog-flow.mjs` menguji penggunaan ulang scan/search/harga, batas waktu, perubahan konteks, pemulihan produk yang dievikt dari snapshot, dan penghapusan rule harga. `tools/check-catalog-cache.mjs` menguji IndexedDB Chrome nyata: persistensi setelah koneksi dibuka ulang, pemisahan scope, TTL, raw proxy Odoo, batas jumlah/byte, penolakan snapshot besar, dan fallback saat penyimpanan diblokir.

Harness baca produksi menjalankan source adapter 0.4.0 dengan ORM login saat ini dan `createRelatedModels` native, tanpa menginisialisasi PosStore kasir atau membuat/mengirim order. Pada satu rangkaian: pencarian baru 89 ms, pencarian sama 1 ms; aturan harga awal 72 ms, pengulangan <1 ms; lookup barcode server 147 ms, pemulihan produk setelah dilepas dari memori 1 ms. Resource Timing menunjukkan nol RPC pada cache hit. Ini adalah pengukuran jalur data, bukan total waktu scanner fisik, render UI, penambahan line, reward, dan pembayaran. Versi terpasang pada layar kasir belum dimuat ulang ke 0.4.0 selama uji ini.

Cache ini bukan indeks seluruh katalog/offline penuh. Perubahan pajak, konfigurasi, dan program loyalty tetap mengikuti bootstrap dan memerlukan reload POS. Kesegaran harga/produk memakai jendela 30 detik; server bisa berubah di dalam jendela tersebut. Tidak ada klaim sinkronisasi real-time, transaksi offline penuh, atau dukungan otomatis modul kustom baru.

## Katalog lengkap 0.5.0

Versi ini membuka POS dengan 60 produk awal, lalu membangun generasi katalog lengkap di IndexedDB dengan batch maksimal 200. Generasi parsial tidak dapat dipakai; kegagalan unduhan mempertahankan generasi lengkap sebelumnya. Saat lengkap dan belum berumur lima menit, pagination, pencarian, barcode, serta pembacaan dependensi/harga yang didukung memakai disk. Produk tetap dimuat ke model Odoo sesuai kebutuhan. Katalog di luar konteks/identitas tidak digunakan. Batas satu generasi 150 MiB, maksimum tiga scope lengkap yang dipakai dalam 24 jam; selama refresh, generasi lama dan generasi yang sedang dibangun dapat hidup bersamaan. Batas ini menghitung payload JSON, bukan seluruh overhead indeks browser.

Refresh dijadwalkan 60 detik setelah putaran sebelumnya selesai. Setiap putaran memeriksa keanggotaan dan timestamp produk/template melalui server, menyalin payload produk tidak berubah dari disk, mengambil ulang perubahan, dan merekonsiliasi penghapusan. Reference, packaging, dan aturan pricelist dibaca ulang dalam batch. Pemeriksaan fingerprint pengaturan/tax/uom/kategori/loyalty mengharuskan reload jika berubah; bukan sinkronisasi konfigurasi penuh atau deteksi semua modul kustom. Snapshot pertama memakai metadata bootstrap saat POS dibuka. Harga tidak dijamin real-time; perubahan selama suatu putaran baru terdeteksi pada pemeriksaan berikutnya. Koneksi lambat dapat memperpanjang interval efektif.

Pengujian Playwright pada produksi config 60 menunjukkan versi terpasang mencapai layar **Unlock Register**, tahap adapter `ready`, dengan sinkronisasi di latar belakang. Katalog sale berisi **22.807 produk**; penyimpanan juga menampung dependensi khusus sehingga total **23.185 product.product**, **14.803 aturan pricelist**, dan payload generasi sekitar **23.974.130 byte**. Model produk awal tetap **751 record**, bukan seluruh katalog. Putaran berikutnya melaporkan **0 payload produk diunduh ulang** pada data yang tidak berubah; request ringkasan dan aturan harga tetap dilakukan.

Harness baca menggunakan source adapter, ORM login, Domain, dan `createRelatedModels` Odoo native tanpa memulai PosStore kasir. Halaman ke-301: **267 ms** untuk 60 produk dan **158 ms** untuk hidrasi aturan harga; barcode produk yang dilepas dari memori: **4 ms**; pencarian: **256 ms**. Resource Timing tidak mencatat RPC pada operasi tersebut. Pengukuran tambahan dengan pencatat pemanggilan ORM langsung: halaman ke-318 **332 ms**, barcode **1 ms**, keduanya tanpa pemanggilan ORM; field produk yang tidak disimpan (`list_price`) benar-benar kembali ke server (**73 ms**, satu search_read). Penghitungan 22.807 produk dari disk sekitar **353 ms** pada satu pengukuran. Angka adalah waktu jalur data, bukan scanner fisik, render, penghitungan reward, atau pembayaran. Harness memiliki **0 order**; tidak mengirim transaksi. UI native dapat membuat order kosong lokal pada startup.

`tools/check-full-catalog.mjs` memakai IndexedDB Chromium nyata dan 1.001 produk fixture. Uji mencakup halaman jauh/terbalik, count/search, barcode/packaging, publikasi atomik/abort, persistensi, identitas, batas ukuran, produk/template berubah, produk/rule dihapus, dan invalidasi konfigurasi. Uji adapter, toggle, pagination, performa loyalty, cache singkat, serta MV3 fixture juga lulus. Validasi transaksi pembayaran/loyalty dan seluruh kombinasi harga belum dilakukan. Barcode tidak ditemukan, query/field/domain tidak didukung, data kedaluwarsa, dan dependensi yang belum tersimpan dapat memakai server; ini bukan seluruh POS offline.


## Penyesuaian 0.5.1 — pembaruan saat reload

Sesuai pilihan pengguna, jadwal berkala 60 detik dan kedaluwarsa katalog penuh lima menit pada 0.5.0 dihapus. Sinkronisasi sekarang dijalankan sekali setiap halaman POS dibuka/reload, termasuk ketika snapshot sebelumnya baru selesai diperbarui. Setelah selesai, snapshot lokal tetap dipakai selama halaman terbuka; perubahan di server diambil dengan reload POS. Kegagalan tidak dijadwalkan ulang otomatis: reload untuk mencoba kembali, sementara generasi lengkap sebelumnya tetap tersedia untuk identitas yang cocok. Web Locks menunggu giliran tab lain, lalu menjalankan satu pembaruan awal. Format/identitas katalog 0.5.0 dipertahankan agar payload produk yang tidak berubah dapat digunakan ulang.

Uji bootstrap adapter memeriksa satu pembaruan awal, tidak adanya timer berulang, query lokal setelah simulasi delapan jam, dan pembaruan pada pembukaan berikutnya. Pengujian IndexedDB nyata juga memeriksa snapshot tetap tersedia setelah delapan jam. Angka benchmark produksi di bagian 0.5.0 tetap merupakan pengukuran versi tersebut; penyesuaian jadwal ini diuji melalui fixture. Fallback barcode/query/dependensi yang tidak tersedia tetap dapat menggunakan server. Cache respons singkat 30 detik tetap berlaku saat jalur katalog penuh tidak tersedia.


## Audit 0.5.2 — konsistensi snapshot, harga, dan UI

Audit source menemukan dan memperbaiki beberapa celah: scan disk sebelumnya dapat mengadopsi generasi tab lain otomatis; cleanup dapat menghapus generasi yang masih dipakai; konteks query khusus belum membatasi lookup lokal; cache native `cachedPricelistRules` dapat mempertahankan rule yang sudah dihapus atau urutan rule lama. Setiap tab sekarang memegang Web Lock bersama atas generasinya, lookup/count/barcode tetap mengikuti generasi tersebut, dan cleanup melewati generasi yang masih dipakai. Retensi tiga scope tetap berlaku untuk manifest terbaru; snapshot aktif dapat menambah pemakaian disk sampai tab ditutup dan cleanup berikutnya berjalan. Sinkronisasi dibatalkan jika halaman/konteks berubah. Tidak ada sinkronisasi berkala yang ditambahkan.

Perhitungan harga native dibangun ulang setelah perubahan agar rule yang dihapus/kedaluwarsa dan prioritas baru digunakan. Setelah sinkronisasi awal selesai, halaman produk yang sedang tampil dimuat ulang dari snapshot baru. Klik produk menghidrasi raw produk dari generasi lokal saat ini sebelum harga line baru dihitung. Query dengan konteks bisnis tambahan, operator/field tidak didukung, atau semantik filter yang tidak dapat dicocokkan dengan lokal kembali ke server. Filter `active_test` tetap diperhatikan. Respons field terbatas dilengkapi field native yang diperlukan sebelum dimasukkan ke model Odoo.

Toolbar ditempatkan pada container stabil sehingga hasil kosong tidak menghilangkan pagination. Tombol Search more native disembunyikan hanya ketika pagination aktif. Keterangan **Katalog lokal siap** hilang setelah lima detik; progres dan error tetap terlihat. Uji UI dengan clock simulasi memeriksa peralihan ini, dan fixture Chromium memeriksa aturan visibilitas Search more.

`tools/test-pricing.mjs` memuat model relasi, ProductProduct, dan fungsi compute harga dari asset Odoo produksi yang diperiksa (artefak lokal diabaikan Git), lalu menjalankan patch adapter. Uji lulus untuk rule dihapus, prioritas kuantitas, perubahan urutan penyisipan, percentage, formula, base pricelist, serta rule kedaluwarsa. Tidak membuat order/transaksi. Uji tambahan adapter memeriksa harga raw terbaru saat klik dan fallback konteks khusus; IndexedDB nyata memeriksa isolasi antar-tab, kelanjutan barcode dari generasi yang sama, reload eksplisit, serta pembatalan sinkronisasi. Seluruh uji adapter, toggle, pagination, loyalty, cache singkat, katalog penuh, harga native, dan UI MV3 lokal lulus. Koneksi Playwright produksi terputus saat audit akhir; benchmark produksi terdahulu tidak dianggap pengukuran ulang versi ini. Pembayaran, perangkat scanner fisik, dan transaksi loyalty end-to-end tetap belum divalidasi.
