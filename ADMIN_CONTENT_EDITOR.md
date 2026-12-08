# Editor Isi Website AGS

Status: implementasi lokal, belum diunggah atau dipasang di produksi.

Panel admin mendapat tab **Isi Website** dengan 127 bagian teks di navigasi, beranda, marketplace, jurnal, mentoring, Library, dialog, Premium, dan footer. Judul tab browser serta placeholder formulir termasuk dalam editor.

Alur penggunaan: login admin → pilih bagian/cari teks → edit → Preview & Tayangkan → periksa Sebelum/Sesudah → Tayangkan perubahan. Admin dapat mengembalikan satu teks ke bawaan atau memulihkan versi publikasi sebelumnya.

Tidak ada perubahan otomatis atas teks awal. Produk, harga, cover, file, link akses, pesanan, statistik, dan status akun tetap dikelola oleh alur aslinya. Teks dinamis dari produk tetap diedit melalui panel produk. Nilai transaksi dan status sistem tidak diganti oleh editor kata-kata.

Keamanan: publikasi memakai RPC khusus yang memeriksa role admin dari database. Creator dan pengguna biasa ditolak. Revisi lama ditolak supaya dua admin tidak saling menimpa. Teks dipasang dengan textContent/atribut placeholder, bukan HTML. Draft tetap di formulir hingga admin memeriksa preview dan menayangkannya. Riwayat menyimpan satu publikasi sebelumnya.

Berkas: index.html/admin.html diberi penanda editor dan pemuat; site-content-manifest.json memetakan bidang dengan ID stabil; site-content.js memuat tampilan dan panel; site_content_schema.sql menyediakan RPC publikasi; site-content.test.js memuat tes.

Validasi: 16 tes perilaku/RLS lokal lulus; script kedua HTML valid; seluruh gambar tertanam sama; membuang penanda editor dari index.html mengembalikan sumber HTML dan semua kata persis ke versi awal. Cloud Browser tidak dapat membuka server pratinjau localhost, sehingga verifikasi visual browser belum selesai.

Sebelum rilis: tinjau diff, izinkan unggahan yang sebelumnya ditolak, terapkan RPC khusus editor, deploy berkas yang cocok, lalu verifikasi publikasi dengan satu perubahan uji yang dikembalikan. Role admin tim saat ini perlu tetap diperhatikan: pemeriksaan admin mengikuti role aktual database, bukan alamat email yang ditulis di frontend.
