# Alur Otomatisasi: ERP (Sales Invoice) → Coretax (e-Faktur Pajak Keluaran)

Dokumen ini adalah spesifikasi alur otomatisasi pembuatan Faktur Pajak (e-Faktur) dari data
Sales Invoice ERP ke form **Pajak Keluaran / Output Invoice** di Coretax DJP.
Disusun dari hasil praktik Pembacaan DOM pada invoice contoh `SI-JBR-18-26-11-00107`
dan `SI-JBR-18-26-11-00102`.

---

## 1. Lingkungan & Asumsi

| Komponen | URL / Keterangan |
|---|---|
| ERP (Frappe/ERPNext) | `https://erpintidaya.jasaweb.co/app/sales-invoice/<NOMOR_INVOICE>` |
| Coretax e-Faktur | `https://coretaxdjp.pajak.go.id/e-invoice-portal/id-ID/edit-output-invoice/<uuid>` (draft Output Invoice) |
| Mode form Coretax | Tab: **Dokumen Transaksi**, **Informasi Pembeli**, **Detail Transaksi** (ketiganya sudah ter-expand) |

**Aturan keamanan (HARUS DIPATUHI):**
- ❌ Di ERP: **tidak boleh mengubah input/data**, tidak menekan tombol Update, tidak menekan tombol Simpan Konsep (Save Draft ERP).
- ✅ Di ERP: **boleh** menekan tombol **Edit** pada baris item untuk melihat modal/inline form item. Keluar dari modal dengan **men klik area opacity di luar modal** (backdrop), atau tekan `ESC`.
- ✅ Di Coretax: **boleh** mengisi form, menekan **Tambah Transaksi**, dan **Simpan** di modal form penambahan item/service.
- ❌ Di Coretax: **jangan** menekan **Save Draft / Simpan Konsep** di form utama sebelum diperintahkan.

---

## 2. Sumber Data dari ERP

ERP adalah Frappe/ERPNext. Data form bisa diambil langsung dari model JS `cur_frm.doc`
(paling andal, tidak perlu membuka modal apapun), atau dari DOM `[data-fieldname=...]`.

### 2.1 Field-level mapping (header)

| Coretax (target) | ERP (sumber) | Field ERP (`cur_frm.doc`) |
|---|---|---|
| Tanggal Faktur | Date (Sales Invoice) | `posting_date` (format `YYYY-MM-DD` → Coretax `dd-mm-yyyy`) |
| Referensi | Additional Note (section **Delivery Note Information**) | `additional_note` |
| Nomor Identitas WP | NPWP (section **Tax Information Details**) | `npwp` — dinormalisasi ke 16 digit tanpa tanda baca (§2.3.A) |
| Nama (pembeli) | Nama Wajib Pajak / Customer Name | `nama_wajib_pajak` / `customer_name` |
| Alamat (pembeli) | Address (section **Address and Contact**, harus di-expand dulu) | field read-only `address_display` |
| Kode Transaksi | Tipe Pajak | `tipe_pajak` → **"04 - DPP Nilai Lain"** (selalu, per instruksi) |

### 2.2 Item / baris transaksi

Array `cur_frm.doc.items`, urut sesuai `idx` dari 1 sampai N. Field per item:

| Field ERP | Keterangan |
|---|---|
| `item_name` | Nama item → Coretax field **Nama** (normalisasi `Ø`→`DIA`, lihat §2.3.B) |
| `qty` | Kuantitas → Coretax **KUANTITAS** |
| `price_list_rate` | Price List Rate (IDR) |
| `discount_percentage` | Discount (%) on Price List Rate with Margin |
| `rate` | Rate (IDR) — sudah neto setelah diskon |
| `amount` | Amount (IDR) = rate × qty |

**Filter:** item dengan `rate == 0` (tidak ada harga) **di-skip**, tidak dimasukkan ke Coretax.

> Catatan: pada contoh `SI-JBR-18-26-11-00102` item ke-5 (`OTOMOTIF - LMJ00####`, Rp 0,00) di-skip.
> Pada `SI-JBR-18-26-11-00107` semua 6 item berharga.

### 2.3 Normalisasi data ERP sebelum dikirim ke Coretax

Dua transformasi wajib sebelum data ditaruh ke input Coretax:

**A. NPWP → 16 digit tanpa tanda baca**

NPWP di ERP sering ditulis dengan pemisah `.` dan `-`, sedangkan Coretax membutuhkan
16 digit angka murni. Aturannya:

1. Buang **semua** tanda `.` dan `-` (serta spasi/karakter non-digit lain).
2. Jika hasilnya kurang dari 16 digit, tambahkan angka **0 di depan** sampai panjangnya 16 digit.

| NPWP di ERP | Input Coretax |
|---|---|
| `01.###.###.#-###.000` | `001##########000` |
| `3512#########002` | `3512#########002` (sudah 16 digit, tidak berubah) |

Berlaku untuk field **Nomor Identitas WP** maupun **Nomor Dokumen** (cabang B).

**B. Karakter `Ø` pada nama item → `DIA`**

Karakter `Ø` (dan huruf kecilnya `ø`) pada `item_name` diganti dengan `DIA` / `dia`.
Tanda `-` dan `.` pada nama item **tetap dipertahankan** (tidak dihapus).

| Nama item ERP | Input Coretax |
|---|---|
| `Kolter per lubang Diesel Ø84mm-108mm` | `Kolter per lubang Diesel DIA84mm-108mm` |
| `Seser Ø 56mm-64mm Diesel` | `Seser DIA 56mm-64mm Diesel` |
| `Slep per tempat diesel metal duduk Ø60mm-78mm\n metal jalan Ø53-65` | `Slep per tempat diesel metal duduk DIA60mm-78mm metal jalan DIA53-65` |

Selain itu, newline (`\n`) pada nama multi-baris diubah menjadi spasi tunggal.

---

## 3. Alur Pengisian Coretax

### 3.1 Tab "Dokumen Transaksi"

1. **Kode Transaksi** (dropdown, wajib) → pilih **`04 - DPP Nilai Lain`**.
   - Field ini adalah combobox dengan popup listbox. Klik trigger → pilih option.
2. **Tanggal Faktur** = `posting_date` ERP (format `dd-mm-yyyy`).
   - Pada praktik, field ini terlihat **readonly** oleh sistem Coretax (sudah terisi otomatis).
3. **Referensi** = `additional_note` ERP, contoh: `Sesuai NO PO.BWS00####`.
4. Field lain (Alamat perusahaan = SIDOSERMO..., IDTKU `000000`, Jenis Faktur `Normal`,
   Masa Pajak, Tahun) sudah terisi sistem — biarkan.

### 3.2 Tab "Informasi Pembeli"

> **Mekanisme validasi Coretax (PENTING):** setelah mengisi input **Nomor Identitas WP**
> maupun **Nomor Dokumen**, kamu harus **klik di luar input / keluar dari field (blur)** agar
> sistem Coretax mengecek apakah nomor tersebut valid. Tanpa blur, validasi tidak dijalankan.

1. Isi **Nomor Identitas WP** dengan NPWP dari ERP yang sudah dinormalisasi ke 16 digit
   (`01.###.###.#-###.000` → `001##########000`, lihat §2.3.A), lalu **klik di luar / blur** field tersebut.
2. **Cabang A — NPWP ditemukan di database Coretax:**
   - Sistem otomatis mengisi **Nama** dan **Alamat** pembeli. Lanjut ke §3.3.
3. **Cabang B — muncul pesan `NPWP Tidak Ditemukan!`:**
   1. Ubah **Kode Transaksi** ke nilai **selain** `04 - DPP Nilai Lain` (mis. pilih nilai lain yang tersedia).
   2. Pilih **lagi** **Kode Transaksi** = `04 - DPP Nilai Lain` (reset state form pembeli).
   3. Pilih radio **NIK** (dari grup ID / NIK / Paspor / Identitas Lain).
   4. Field **Nomor Dokumen** akan di-*enable* oleh sistem → isi dengan NPWP ERP yang sudah
      dinormalisasi ke 16 digit (§2.3.A), lalu blur untuk memicu validasi.
   5. Isi **Nama** = `nama_wajib_pajak` / `customer_name` ERP.
   6. Isi **Alamat** = `address_display` ERP (alamat pembeli dari section Address and Contact).
4. **Cabang C — data NPWP/NIK invalid (tidak valid):**
   - Jika setelah blur pada **Nomor Identitas WP** dan **Nomor Dokumen** data ternyata invalid,
     maka **skip langsung** ke §3.3 (penambahan item/service) — bagian pembeli tidak perlu
     dilanjutkan/dipaksakan.

> Alamat pembeli di ERP **harus di-expand** dulu ( klik accordion "Address and Contact")
> agar field `address_display` ter-render. Isinya mis:
> `###### ##### RT ### RW ### DESA ####### KECAMATAN ######## | SITUBONDO | Indonesia`.

### 3.3 Tab "Detail Transaksi" — per item

Untuk setiap item ERP (urut idx 1..N, skip `rate == 0`):

1. Klik tombol **Tambah Transaksi** → modal form **Penambahan Item/Service** muncul.
2. Isi modal:
   - **Tipe** (radio: Barang / Jasa) → selalu **Jasa**.
   - **Kode** (dropdown) → selalu **`000000 - Jasa`**.
   - **Nama** = `item_name` ERP.
   - **Satuan** (dropdown) → selalu **Kegiatan**.
   - **Harga Satuan**:
     - Jika `discount_percentage` > 0 → ambil **`price_list_rate`**.
     - Jika tidak ada diskon → ambil **`rate`**.
   - **KUANTITAS** = `qty`.
   - **Potongan harga** (hanya jika ada diskon, jika tidak ada diskon → skip / 0):
     `= price_list_rate × qty × discount_percentage`
     contoh diskon 10%: `PLR × Qty × 10%` — **nilai diskonnya**, bukan nominal neto.
   - **Checkbox `DPP Nilai Lain/DPP`** → **di-centang**; field di bawahnya menjadi enabled,isi dengan:
     `= (price_list_rate jika ada diskon, selain itu rate) × qty × (100% − discount%) × 11 / 12`
     contoh diskon 10%: `PLR × Qty × 90% × 11/12`.
   - **PPN** akan dikalkulasi otomatis oleh Coretax (Tarif PPN × DPP Nilai Lain) — tidak perlu diisi.
3. **Aturan desimal: maksimal 2 angka di belakang koma, dan DIKURANG (truncate), bukan dibulatkan.**
   Contoh: hasil kalkulasi `16699,999` → ditulis `16699,99` (bukan `16700,00`).
4. Klik **Simpan** di modal → item tersimpan ke grid Detail Transaksi.
5. Ulangi untuk item berikutnya sampai semua item selesai.

### 3.4 Selesai

Setelah semua item masuk, **BERHENTI**. Jangan tekan Save Draft / Simpan Konsep
di form utama Coretax sampai diperintahkan. Verifikasi jumlah grid = jumlah item ERP
yang berharga, dan bandingkan total DPP/PPN dengan ERP (lihat §5).

---

## 4. Formula & Konstanta

```
HargaSatuan   = (discount_percentage > 0) ? price_list_rate : rate
TotalHarga    = HargaSatuan × qty
PotonganHarga = (discount_percentage > 0) ? price_list_rate × qty × discount_percentage/100 : 0
DPPNilaiLain  = HargaSatuan × qty × (100 − discount_percentage)/100 × 11/12
PPN           = otomatis Coretax (= DPPNilaiLain × tarif PPN)
```

Semua nilai dalam IDR, format Coretax: `###.###.###,##` (titik pemisah ribu, koma desimal).
Truncate ke 2 desimal, **jangan round**.

Korekasi: total DPP Nilai Lain semua item harus ≈ `net_total × 11/12` ERP, dan
total PPN ≈ `total_taxes_and_charges` ERP (selisih kecil ≤ beberapa rupiah akibat truncate 2 desimal dapat terjadi — batasan 2 desimal).

---

## 5. Worked Example — `SI-JBR-18-26-11-00107`

Data header ERP:
- `posting_date` = 2026-11-06 → Tanggal Faktur `06-11-2026`
- `additional_note` = `Sesuai NO PO.BWS00####` → Referensi
- `npwp` = `3512########0002` → Nomor Identitas WP
- `nama_wajib_pajak` = `#### ########`, `address_display` = `###### ##### RT ### RW ### DESA ####### KECAMATAN ######## | SITUBONDO | Indonesia`
- ERP totals: net `3.010.540,54`; DPP `2.759.662,16`; PPN `331.159,46` (≈ net × 11%)

Semua item berdiskon 10% → Harga Satuan memakai `price_list_rate`.

| # | Nama | Qty | PLR | Rate | Total Harga | Potongan (PLR×Qty×10%) | DPP Nilai Lain (neto×11/12) |
|---|---|---|---|---|---|---|---|
| 1 | Senter Pangkon Diesel per tempat | 5 | 171.171,17 | 154.054,05 | 855.855,85 | 85.585,58 | 706.081,07 |
| 2 | Kolter per lubang Diesel DIA84mm-108mm | 4 | 213.963,96 | 192.567,57 | 855.855,84 | 85.585,58 | 706.081,06 |
| 3 | Buka Pasang Pen Bulanan | 6 | 22.522,52 | 20.270,27 | 135.135,12 | 13.513,51 | 111.486,47 |
| 4 | Slep per tempat diesel metal duduk DIA60mm-78mm metal jalan DIA53-65 | 9 | 82.082,08 | 73.873,87 | 738.738,72 | 73.873,87 | 609.459,44 |
| 5 | Seser DIA 56mm-64mm Diesel | 4 | 100.225,23 | 90.202,71 | 400.900,92 | 40.090,09 | 330.743,25 |
| 6 | Buka pasang Bos Pen Lemer | 4 | 89.639,64 | 80.675,68 | 358.558,56 | 35.855,85 | 295.810,81 |

> Nama item pada tabel di atas sudah dalam bentuk **input Coretax** (aturan `Ø`→`DIA`, §2.3.B).
> Contoh NPWP dengan pemisah: ERP `01.####.####.#-###.000` → input Coretax `001############000` (§2.3.A).

Akumulasi: Σ DPP Nilai Lain = `2.759.662,10` vs ERP DPP `2.759.662,16` (selisih 0,06 — akibat truncate 2 desimal per baris).

Detail perhitungan item 1:
```
HargaSatuan   = 171171.17 (PLR, karena diskon 10%)
TotalHarga    = 171171.17 × 5 = 855855.85
Potongan      = 171171.17 × 5 × 10% = 85585.585 → 85585.58 (truncate)
Neto          = TotalHarga − Potongan = 855855.85 − 85585.58 = 770270.27 (≈ ERP amount 770270,25)
DPP NilaiLain = (PLR × Qty × 90%) × 11/12 = 770270.265 × 11/12 = 706081.0762… → 706081.07 (truncate)
PPN (Coretax) = 706081.07 × 12% = 84729.72
```

---

## 6. Catatan Teknis untuk Chrome Extension

- ERP: baca `cur_frm.doc` via `window.cur_frm` (content script di halaman ERP). Model sudah berisi
  semua field yang dibutuhkan tanpa perlu membuka modal item. Fallback: DOM `[data-fieldname]`.
  - `address_display` hanya ter-render setelah accordion "Address and Contact" di-expand;
    karena itu baca nilai address via model address (`frappe.db.get_doc('Address', customer_address)`)
    atau dengan membuka accordion sebelum membaca DOM.
- Coretax: form web modern (Vue/React-style). Dropdown adalah combobox + popup listbox
  (perlu klik trigger → tunggu → klik option), bukan `<select>` natif.
- Urutan:_header (Dokumen Transaksi) → Informasi Pembeli → Detail Transaksi (per item).
  Setelah setiap aksi, tunggu DOM stabil / loading selesai.
- Radio **Tipe** Jasa, dropdown **Kode** = `000000 - Jasa`, **Satuan** = `Kegiatan` — selalu konstan.
- Pesan `NPWP Tidak Ditemukan!` memicu cabang B (§3.2.B) — deteksi dengan mencari teks error
  / toast setelah mengisi Nomor Identitas WP.

### 6.1 Hasil temuan praktik (11 Nov 2026, invoice SI-JBR-18-26-11-00107)

- **Validasi field Nomor Identitas WP (`#TIN`)**: blur dengan `FocusEvent('blur')` + `focusout`,
  lalu baca toast `.p-toast` — muncul **"Error — NPWP tidak ditemukan!"** dan field TIN **dikosongkan**.
- **Cabang B (NPWP tidak ditemukan)** terkonfirmasi bekerja:
  1. Kode Transaksi: `04 - DPP Nilai Lain` → pilih `01 - kepada selain Pemungut PPN` → pilih lagi
     `04 - DPP Nilai Lain`.
  2. Klik radio **NIK** (`#id-document-national`, group `IDDocument`) → field **Nomor Dokumen**
     (`#IDDocumentNumber`) menjadi enabled, dan field TIN di-set ke `0000000000000000` (disabled).
  3. Isi Nomor Dokumen = NPWP ERP (`3512########0002`) → blur → toast **"Success — National ID valid!"**
- **Field Informasi Pembeli**: `#Name` (plain input), `#Address` (plain input — bukan combobox,
  meskipun a11y tree kadang menampilkannya sebagai combobox saat radio ID aktif).
- **Modal "Add Transaction"** (PrimeNG `.p-dialog`):
  - Radio Tipe: `#type-services` (Jasa) / `#type-goods` (Barang); klik via `.p-radiobutton-box`.
  - Kode: dropdown dengan opsi `000000 - Jasa` (pilihan pertama).
  - Satuan: dropdown dengan opsi `Kegiatan`.
  - Harga Satuan: input teks format `###.###,##` (angka: `171.171,17`).
  - KUANTITAS: input angka (`5`) → sistem format jadi `5,00`.
  - **Total Harga auto-computed** (disabled): `855.855,85` = HS 171.171,17 × qty 5 ✓.
  - **Potongan harga**: input `85.585,58` (= PLR×Qty×10% = 85.585,585 → truncate 2 desimal).
  - Checkbox **DPP Nilai Lain/DPP**: ceklis → input DPP di bawahnya enabled, isi `706.081,07`.
  - **PPN auto-computed** dari DPP × tarif 12% (disabled field).
- **Sesi Coretax mudah expire** mid-work (logout spontan). Draft disimpan server-side per field
  header (Kode Transaksi/Tanggal/Referensi bertahan setelah login ulang), tapi modal yang belum
  di-Simpan hilang. Extension harus: deteksi logout, arahkan user login, lalu lanjutkan dari
  state yang tersimpan (re-snapshot form).

## 7. Hal yang Perlu Diverifikasi saat Praktik

1. ~~Semantik field "Potongan harga"~~ — **sudah dikonfirmasi**: `Potongan harga = PLR × Qty × % diskon`
   (nilai diskonnya). Saat checkbox *DPP Nilai Lain/DPP* aktif, PPN dihitung dari DPP Nilai Lain
   (bukan Total − Potongan). Tetap verifikasi saat praktik: PPN hasil grid per item ≈ neto × 11%.
2. Apakah field **Tanggal Faktur** selalu readonly (hari ini selisih tanggal ERP vs default Coretax
   bisa terjadi pada invoice dengan posting_date berbeda).
3. Daftar nilai pilihan **Kode Transaksi** (untuk langkah "pilih lain lalu kembali ke 04").
4. Cara keluar modal ERP ( klik area opacity) — bisa diganti `ESC`.
