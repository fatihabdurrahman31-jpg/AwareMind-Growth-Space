# Email akses AGS via Google Apps Script

`access-email.gs` dijalankan dari Gmail milik AGS. Siapkan project di script.google.com, tempel kode ke Code.gs, dan simpan kunci acak minimal 32 karakter sebagai Script Property `AGS_MAIL_SECRET`. Deploy Web app dengan Execute as: Me dan Who has access: Anyone, lalu otorisasi MailApp.

Di project Vercel AGS saja, isi `AGS_MAIL_PROVIDER=apps_script`, `AGS_APPS_SCRIPT_URL` (URL /exec), dan `AGS_APPS_SCRIPT_SECRET` (kunci yang sama). Simpan kunci hanya di Script Properties dan Vercel, bukan GitHub atau halaman web. Uji satu pesanan lunas dengan akun uji, periksa Library, isi bundling, dan status email sebelum dipakai pembeli lain.

API Vercel mewajibkan admin dan mengambil penerima serta produk dari database pesanan lunas. Script menyimpan penanda order untuk mencegah pengiriman ulang; kehilangan respons tepat setelah MailApp menerima email tetapi sebelum penanda tersimpan masih dapat menyebabkan pengiriman ganda. Status sukses berarti layanan menerima email, bukan bukti pesan sampai inbox. Kuota Gmail pribadi Apps Script sekitar 100 penerima per hari dan bisa berubah.
