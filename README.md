# V1.0.1
- Memperbaiki bug pemilihan tanggal pada Kalender Coretax

# ERP → Coretax Faktur Pajak Automation (Chrome Extension)

Extension untuk mengotomatisasi pembuatan Faktur Pajak (e-Faktur Pajak Keluaran) di
Coretax DJP menggunakan data **Sales Invoice** dari ERP JasaERP
(`erpintidaya.jasaweb.co`).

## UI/UX
![Image](UIUXFakturAutomation.png)

## Fitur

- 📋 **Pilih tab ERP** — daftar hanya tab dengan URL
  `https://erpintidaya.jasaweb.co/app/sales-invoice` (tab lain tidak ditampilkan)
- 🗂️ **Pilih otomatisasi**:
  - ✅ **Dokumen Transaksi & Informasi Pembeli** — Kode Transaksi (04 - DPP Nilai Lain),
    Tanggal Faktur, Referensi, NPWP/NIK + Nama & Alamat pembeli
  - ✅ **Detail Transaksi** — tambahkan setiap item/jasa ERP ke tabel transaksi Coretax
  - Bisa pilih salah satu atau keduanya
- 🚀 **Tombol Mulai Otomatisasi** menjalankan seluruh alur

## Instalasi (Development Mode)

1. Buka `chrome://extensions` di Chrome
2. Aktifkan **Developer mode** (kanan atas)
3. Klik **Load unpacked**
4. Pilih folder `E:\ExtensionChrome-ERPCoretax`
5. Extension muncul di toolbar

## Cara Pakai

1. Buka **tab ERP** halaman Sales Invoice yang ingin diproses (mis.
   `…/app/sales-invoice/SI-JBR-18-26-11-00107`)
2. Buka **tab Coretax** di halaman **Edit Output Invoice** (Pajak Keluaran)
3. Klik icon extension (aktif hanya di domain Coretax)
4. Pilih tab ERP dari dropdown
5. Centang bagian otomatisasi yang diinginkan
6. Klik **Mulai Otomatisasi**
7. Ikuti progress di popup; setelah selesai **periksa kembali form sebelum menyimpan**

## Aturan Otomatisasi

- Hanya membaca data dari ERP (tidak mengubah apapun di ERP)
- Tidak menekan **Save Draft / Simpan Konsep** di form utama Coretax — itu tetap manual
- Item dengan `rate == 0` (tidak ada harga) di-skip
- Semua angka diformat: pemisah ribu `.`, desimal `,`, maksimal **2 desimal** (di-truncate)
- NPWP dinormalisasi: `.` dan `-` dibuang, ditambah angka 0 di depan sampai **16 digit**
  (contoh `01.###.###.#-###.000` → `001##########000`)
- Nama item: karakter `Ø` diganti dengan `DIA` (contoh `Diesel Ø84mm` → `Diesel DIA84mm`)
- Form penambahan item di modal: Tipe **Jasa**, Kode **000000 - Jasa**, Satuan **Kegiatan**
- Cabang NPWP:
  - Jika NPWP ditemukan di database Coretax → Nama & Alamat otomatis terisi
  - Jika **"NPWP Tidak Ditemukan!"** → pilih Kode Transaksi lain lalu kembali ke 04,
    pilih radio **NIK**, isi Nomor Dokumen dengan NPWP, lalu Nama & Alamat dari ERP
  - Jika NPWP/NIK **invalid** → bagian pembeli dilewati, lanjung ke item

## Struktur Project

```
ExtensionChrome-ERPCoretax/
├── manifest.json              # Manifest V3
├── popup/
│   ├── popup.html             # UI popup (dropdown tab + checkbox otomatisasi)
│   ├── popup.css              # Style
│   └── popup.js               # Logika popup
├── background/
│   └── background.js          # Service worker (koordinator ERP → Coretax)
├── content/
│   └── coretax.js             # Content script (otomasi di halaman Coretax)
├── icons/                     # Icon 16/48/128px
├── tools/
│   └── make_icons.py          # Generator icon
├── screenshots/               # Screenshot dokumentasi
├── snapshots/                 # Snapshot DOM untuk referensi
├── alur-otomatisasi-faktur-pajak.md   # Dokumentasi alur lengkap
└── README.md                  # File ini
```

## Flow Teknis

```
Popup ──RUN_AUTOMATION──▶ Background (service worker)
                              │
                              ├── executeScript(erpTab)   → baca cur_frm.doc (Frappe)
                              │      → invoice data + items + address
                              │
                              └── tabs.sendMessage(coretaxTab, FILL_CORETAX)
                                     │
                                     └── Content script coretax.js
                                            ├── fillHeader()   ( Dokumen Transaksi + Pembeli )
                                            └── fillItems()    ( Detail Transaksi )
                                     ▼
                              Response { ok, message, log } ──▶ Popup
```

## Catatan

- Extension aktif **hanya** jika tab aktif berada di domain `coretaxdjp.pajak.go.id`
- Sesi Coretax sering expire — login ulang jika tiba-tiba gagal
- Draft Output Invoice harus dibuat manual dulu di Coretax (Pajak Keluaran),
  extension mengisinya
