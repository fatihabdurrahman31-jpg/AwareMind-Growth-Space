# AGS — optimasi dan akses bundling

Dasar: ZIP main commit `100985699175dc8623aeb557e3f473b4538cf31f`.

- HTML utama 1.187.051 → sekitar 126 KB; aset Base64 dipisah, dideduplikasi, dikonversi ke WebP lossless bila lebih kecil. Gambar yang sudah WebP dipertahankan. Cache satu tahun hanya untuk aset bernama hash. Aset tidak boleh diganti isinya tanpa mengganti nama hash.
- Lazy loading untuk gambar katalog dan bundling, decoding async. Tidak mengganti desain dan tidak mengubah database.
- Keranjang disimpan di browser maksimal tujuh hari, tanpa email, bukti pembayaran, atau tautan premium. Total transaksi tetap dihitung ulang oleh RPC server. Keranjang dihapus setelah checkout berhasil dan logout. Login melalui tautan email dapat melanjutkan checkout.
- Riwayat bundling paid menampilkan tombol buka masing-masing produk yang memang ada di Library milik akun. Paket yang telah dimiliki membuka Library, bukan menambah pesanan lagi. Money Wise memakai rute aplikasi yang benar dan tetap tunduk pada RPC lisensi per akun.
- Jangan mengganti akses produk Google/Canva menjadi publik tanpa meninjau izin dan lisensi. Link yang terisi tidak otomatis berarti dapat dibuka pembeli. Periksa dengan akun pembeli uji; jika akses eksternal ditolak, perbaiki sharing dari pemilik file. Bucket product-files saat ini publik: perubahan ke private + signed URL perlu migrasi tersendiri dan pengujian email/Library, tidak dilakukan dalam patch ini.

## Verifikasi
`node --test cart-store.test.js apps-script-email.test.js commerce-email.test.js` (24 tes). Semua file JS dan script inline dicek dengan `node --check`.

`npm ci` gagal karena akses registry npm tidak tersedia, sehingga tes PGlite dan kompilasi Tailwind belum dapat dijalankan. Tailwind CDN sengaja dipertahankan agar kelas dinamis tidak hilang. Tidak ada pengukuran Lighthouse atau uji pembeli browser interaktif; tidak ada deployment production atau perubahan Supabase dilakukan.

## Rilis
1. Buat branch dari main terbaru; periksa perubahan yang mungkin muncul setelah commit dasar.
2. Salin file perubahan beserta folder `assets/optimized/`, bukan hanya index.html. Jangan menimpa perubahan baru di main.
3. Jalankan `npm ci` dan `npm test` di lingkungan yang dapat mengakses npm. Deploy preview Vercel, uji katalog, refresh keranjang, autentikasi, checkout uji, Library dari pesanan bundling paid dan Money Wise (akun pemilik vs bukan pemilik).
4. Promosikan ke production hanya setelah pengujian berhasil. Tidak perlu menjalankan ulang SQL schema dari ZIP ini.
