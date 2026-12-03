# Dashboard Latihan — Project 4 (Vercel + Intervals.icu)

Halaman ini punya tombol **Perbarui**. Saat diklik, halaman memanggil `/api/data`
(fungsi server di Vercel) yang mengambil data terbaru dari Intervals.icu, lalu
semua grafik, Training Status, dan Readiness dihitung ulang.
Tidak perlu upload ulang file.

## Isi folder
- `index.html`  : halaman dashboard (tidak berisi data apa pun)
- `api/data.js` : fungsi server, memeriksa password lalu mengambil data Intervals.icu
- `package.json`

## Langkah pasang (sekali saja)

### 1. Ambil API key Intervals.icu
Intervals.icu > Settings > Developer Settings > **Generate API Key**. Salin kuncinya.
(Athlete ID tidak wajib. Kalau mau dipakai, itu kode `i123456` di alamat intervals.icu.)

### 2. Deploy folder ini ke Vercel
Pilih salah satu:
- **GitHub**: taruh isi folder ini di repo, lalu di vercel.com > Add New > Project > pilih repo itu. Tidak ada setting build yang perlu diubah.
- **Vercel CLI**: buka terminal di folder ini, jalankan `npx vercel --prod`.

### 3. Isi Environment Variables
Vercel > Project > Settings > Environment Variables, tambahkan:

| Nama | Isi |
|---|---|
| `INTERVALS_API_KEY` | API key dari langkah 1 |
| `DASH_PASSWORD` | password yang kamu buat sendiri untuk membuka dashboard |
| `INTERVALS_ATHLETE_ID` | (opsional) mis. `i123456`. Kalau kosong dipakai `0` (pemilik API key) |

Setelah menyimpan, **Redeploy** (Deployments > titik tiga > Redeploy) supaya nilainya terbaca.

### 4. Buka dan pakai
Buka alamat Vercel-mu, masukkan password, lalu tekan **Perbarui**.
Password diingat di browser itu, jadi berikutnya langsung terbuka.

## Keamanan
- API key hanya ada di Vercel (Environment Variables), tidak pernah dikirim ke browser.
- `/api/data` menolak permintaan tanpa password yang benar.
- `index.html` sendiri tidak berisi data. Data baru muncul setelah password benar.
- Data terakhir disimpan di browser perangkatmu agar halaman cepat terbuka.

## Kalau ada masalah
| Pesan di halaman | Artinya |
|---|---|
| Password salah | `DASH_PASSWORD` tidak cocok. Pastikan sudah Redeploy setelah mengisinya |
| Environment Variables ... belum diisi | Langkah 3 belum dilakukan atau belum di-redeploy |
| API key Intervals.icu ditolak | `INTERVALS_API_KEY` salah atau sudah dibuat ulang |
| Belum ada aktivitas | Intervals.icu belum menarik data dari Garmin |

## Catatan perhitungan
- Beban (TRIMP), HRV, tidur, dan VO2max diambil dari Intervals.icu.
- Data **stres** tidak ada di Intervals.icu, jadi Readiness dihitung dari 5 faktor (bukan 6).
- Status HRV dihitung sendiri dari rata-rata 7 hari dibanding kisaran 6 minggu terakhir.
- Angka bisa sedikit berbeda dari versi sebelumnya yang memakai data Garmin langsung.
