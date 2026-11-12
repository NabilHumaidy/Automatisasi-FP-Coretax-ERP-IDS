# Diagram Alur Sistem — ERP → Coretax Faktur Pajak Automation

Dokumen ini berisi:
1. **Diagram alur sistem** (Mermaid + ASCII) — alur kerja Chrome Extension dari ERP ke Coretax
2. **Diagram sequence** — interaksi antar komponen (Popup → Background → Content Script)
3. **Prompt untuk AI Image Generator** — siap copy-paste untuk membuat visual diagram yang menarik

---

## 1. Diagram Alur Utama (Flowchart)

### 1.1 Mermaid

```mermaid
flowchart TD
    Start([👤 User membuka tab ERP &amp; tab Coretax]) --> ClickIcon[Klik icon Extension di Chrome]
    ClickIcon --> DomainCheck{Tab aktif = domain Coretax?}
    DomainCheck -- TIDAK --> Warning[⚠️ Popup nonaktif<br/>tampilkan peringatan domain]
    Warning --> End0([Selesai — user harus buka tab Coretax])
    DomainCheck -- YA --> ListTabs[Popup mencari tab ERP<br/>URL = /app/sales-invoice]
    ListTabs --> Choose[User memilih tab ERP<br/>+ mencentang bagian otomatisasi]
    Choose --> Run[Klik 'Mulai Otomatisasi']
    Run --> MsgBg[Popup kirim pesan<br/>RUN_AUTOMATION ke Background]
    MsgBg --> FindCt[Background cari tab Coretax<br/>edit-output-invoice]
    FindCt --> ReadErp[Background inject script ke tab ERP<br/>membaca cur_frm.doc]
    ReadErp --> NpwpCheck{NPWP di ERP ada?}
    NpwpCheck -- TIDAK --> ErrNpwp[❌ Error: NPWP kosong]
    ErrNpwp --> EndErr([Selesai dengan error])
    NpwpCheck -- YA --> SendCt[Kirim FILL_CORETAX<br/>ke content script Coretax]
    SendCt --> OptHdr{Opsi 'Header'<br/>dipilih?}
    OptHdr -- YA --> fillHeader[Isi Dokumen Transaksi<br/>+ Informasi Pembeli]
    OptHdr -- TIDAK --> SkipHdr[Lewati header]
    fillHeader --> BranchNPWP
    SkipHdr --> OptItem
    BranchNPWP{Hasil validasi NPWP<br/>di Coretax}
    BranchNPWP -- A: Ditemukan --> AutoFill[Nama &amp; Alamat terisi otomatis]
    BranchNPWP -- B: Tidak ditemukan --> NIKFlow[Kode Transaksi lain → kembali ke 04<br/>→ pilih radio NIK → isi Nomor Dokumen<br/>→ Nama &amp; Alamat dari ERP]
    BranchNPWP -- C: Invalid --> SkipBuyer[Lewati bagian pembeli]
    AutoFill --> OptItem
    NIKFlow --> OptItem
    SkipBuyer --> OptItem
    OptItem{Opsi 'Detail Transaksi'<br/>dipilih?}
    OptItem -- YA --> ItemLoop[Loop tiap item ERP<br/>rate > 0]
    OptItem -- TIDAK --> SkipItem[Lewati item]
    ItemLoop --> Modal[Buka modal 'Tambah Transaksi']
    Modal --> FillModal[Isi: Jasa, Kode 000000, Nama,<br/>Kegiatan, Harga, Qty, Diskon, DPP 11/12]
    FillModal --> SaveModal[Klik Simpan di modal]
    SaveModal --> MoreItems{Masih ada item?}
    MoreItems -- YA --> Modal
    MoreItems -- TIDAK --> DoneAll[Semua item selesai]
    SkipItem --> DoneAll
    DoneAll --> Response[Content script kirim hasil<br/>→ Background → Popup]
    Response --> ShowLog[Tampilkan progress &amp; hasil di popup]
    ShowLog --> EndOK([✅ Selesai — user periksa &amp; simpan manual])
```

### 1.2 ASCII (untuk viewer tanpa dukungan Mermaid)

```
┌──────────────────────────────────────────────────────────────────────────┐
│  👤 USER                                                                 │
│  1. Buka tab ERP  (Sales Invoice)                                        │
│  2. Buka tab Coretax (Edit Output Invoice)                               │
│  3. Klik icon Extension                                                  │
└───────────────────────────────────┬──────────────────────────────────────┘
                                    ▼
                        ┌───────────────────────┐
                        │  Tab aktif = Coretax? │
                        └───────┬───────────┬───┘
                          TIDAK │           │ YA
                                ▼           ▼
                    ┌───────────────┐  ┌────────────────────────┐
                    │ ⚠️ Popup      │  │  Daftar tab ERP        │
                    │ nonaktif     │  │  (filter URL SI-)      │
                    └───────────────┘  └───────────┬────────────┘
                                                 ▼
                                    ┌─────────────────────────┐
                                    │ Pilih tab ERP + opsi    │
                                    │ ☑ Header  ☑ Item        │
                                    │ [Mulai Otomatisasi]     │
                                    └─────────────┬───────────┘
                                                  ▼
                    ┌─────────────────────────────────────────────┐
                    │  BACKGROUND (service worker)               │
                    │  • Cari tab Coretax                        │
                    │  • Inject script ke ERP → cur_frm.doc      │
                    │  • Cek NPWP tidak kosong                   │
                    └─────────────────────┬───────────────────────┘
                                          ▼
                    ┌─────────────────────────────────────────────┐
                    │  CONTENT SCRIPT CORETAX                     │
                    │                                            │
                    │  A. HEADER (jika dipilih)                  │
                    │     • Kode Transaksi → 04 DPP Nilai Lain   │
                    │     • Tanggal Faktur (kalender)            │
                    │     • Referensi ← additional_note          │
                    │     • NPWP → blur → baca toast             │
                    │       ├─ A: ditemukan → auto Nama/Alamat   │
                    │       ├─ B: tidak ditemukan → alur NIK     │
                    │       └─ C: invalid → skip pembeli         │
                    │                                            │
                    │  B. ITEM LOOP (jika dipilih)               │
                    │     for each item (rate > 0):              │
                    │       • Buka modal Tambah Transaksi        │
                    │       • Jasa / 000000 / Kegiatan           │
                    │       • Harga, Qty, Potongan, DPP × 11/12  │
                    │       • Simpan → item berikutnya           │
                    └─────────────────────┬───────────────────────┘
                                          ▼
                    ┌─────────────────────────────────────────────┐
                    │  HASIL → Background → Popup                │
                    │  ✅ Progress & log ditampilkan             │
                    │  👤 User periksa form, simpan manual       │
                    └─────────────────────────────────────────────┘
```

---

## 2. Diagram Sequence (interaksi antar komponen)

```mermaid
sequenceDiagram
    actor U as User
    participant P as Popup (popup.js)
    participant B as Background (background.js)
    participant E as Tab ERP (Frappe)
    participant C as Content Script (coretax.js)

    U->>P: Klik icon extension
    P->>P: Cek tab aktif = coretaxdjp.pajak.go.id
    alt Bukan Coretax
        P-->>U: Tampilkan peringatan domain
    else Coretax
        P->>P: chrome.tabs.query → filter tab ERP
        P-->>U: Tampilkan dropdown tab ERP
        U->>P: Pilih tab + centang opsi, klik "Mulai Otomatisasi"
        P->>B: RUN_AUTOMATION { erpTabId, doHeader, doItems }
        B->>B: Cari tab Coretax (edit-output-invoice)
        B->>E: chrome.scripting.executeScript (world: MAIN)
        E-->>B: { invoice, npwp, items, address, ... }
        alt NPWP kosong
            B-->>P: Error "NPWP kosong di ERP"
        else Data valid
            B->>C: FILL_CORETAX { erpData, doHeader, doItems }
            opt doHeader
                C->>C: Kode Transaksi 04 + Tanggal + Referensi
                C->>C: Isi TIN → blur → baca toast
                alt NPWP ditemukan (Cabang A)
                    C->>C: Nama & Alamat otomatis dari Coretax
                else "NPWP Tidak Ditemukan!" (Cabang B)
                    C->>C: Kode lain → balik 04 → radio NIK → Nomor Dokumen
                    C->>C: Isi Nama & Alamat dari ERP
                else Invalid (Cabang C)
                    C->>C: Skip bagian pembeli
                end
            end
            opt doItems
                loop Setiap item (rate > 0)
                    C->>C: Buka modal → Jasa/000000/Kegiatan
                    C->>C: Harga Satuan, Qty, Potongan, DPP × 11/12
                    C->>C: Klik Simpan, tunggu modal tutup
                end
            end
            C-->>B: { ok, message, log }
        end
        B-->>P: Hasil + log gabungan
        P-->>U: Tampilkan hasil & progress log
        U->>U: Periksa form → Simpan manual di Coretax
    end
```

---

## 3. Komponen & Transformasi Data (ringkas)

```mermaid
flowchart LR
    subgraph ERP [ERP JasaERP - Frappe]
        D[cur_frm.doc<br/>Sales Invoice]
    end
    subgraph EXT [Chrome Extension]
        BG[Background<br/>extractErpData]
        CT[coretax.js<br/>fillHeader + fillItems]
    end
    subgraph CTX [Coretax DJP]
        F[Form Output Invoice<br/>PrimeNG / Angular]
    end
    D -->|posting_date, npwp,<br/>additional_note,<br/>nama_wajib_pajak,<br/>address_display,<br/>items| BG
    BG -->|normalisasi NPWP 16 digit<br/>Ø → DIA<br/>format angka ###.###,##| CT
    CT -->| klik + event asli<br/>selectDropdown, clickRadio,<br/>setInput, checkCheckbox | F
```

**Transformasi data utama:**

| Data ERP | Transformasi | Input Coretax |
|---|---|---|
| `npwp` `01.###.###.#-###.000` | buang tanda baca + padStart 0 → 16 digit | `001##########000` |
| `item_name` `Diesel Ø84mm` | `Ø`→`DIA`, newline→spasi | `Diesel DIA84mm` |
| `posting_date` `2026-11-06` | ISO → dd-mm-yyyy | `06-11-2026` |
| angka `855855.585` | truncate 2 desimal + format | `855.855,58` |
| item `rate == 0` | di-skip | (tidak masuk grid) |

---

## 4. Prompt untuk AI Image Generator

> **Catatan:** AI Image Generator (DALL-E, Midjourney, Ideogram, dll) lemah dalam menulis banyak teks.
> Prompt di bawah dirancang agar **node/label pendek**; nominal atau teks panjang sebaiknya ditambah
> manual setelahnya (di Canva/Figma). Prompt disusun dalam **Bahasa Inggris** karena generator
> umumnya lebih akurat dengan instruksi Inggris, namun label diagram tetap dalam Bahasa Indonesia.

### 4.1 Prompt utama (copy-paste)

```text
A clean, modern, professional flowchart infographic of a Chrome browser extension automation
workflow, horizontal layout, left to right, on a light neutral background (#F8FAFC).

STYLE: Flat vector infographic, corporate dashboard aesthetic, soft drop shadows, rounded
corners, generous whitespace, high contrast legible sans-serif labels (Inter or Segoe UI style),
subtle connecting arrows with directional chevrons. Color palette: chrome blue (#1A73E8) for
ERP side, deep crimson red (#9F2121) for the Coretax / automation side, slate gray text
(#334155), light card backgrounds white with thin gray borders (#E2E8F0).

STRUCTURE — three main columns connected by large arrows:

COLUMN 1 — "ERP JasaERP (Sumber Data)" : A browser window mockup in chrome blue. Inside it a
document card titled "Sales Invoice" with small rows representing invoice fields (tanggal,
NPWP, nama pembeli, alamat, daftar item). A small magnifier/gear icon indicating data being
read. A badge that reads "READ ONLY".

COLUMN 2 — "Chrome Extension" : a central puzzle-piece icon (Chrome extension symbol) in red
and blue, below it two stacked process cards:
  Card A titled "1. Popup" with a small dropdown list icon and two checkboxes.
  Card B titled "2. Background Service Worker" with a gear/engine icon and a short data-json
  glyph, showing a transformation mini-panel: "NPWP → 16 digit", "Ø → DIA",
  "###.###,## (2 desimal)".

COLUMN 3 — "Coretax DJP (Form e-Faktur)" : A browser window mockup in crimson red. Inside it a
form card titled "Edit Output Invoice" with three stacked sections:
  Section "Dokumen Transaksi" (kode transaksi 04, tanggal, referensi),
  Section "Informasi Pembeli" (NPWP/NIK, nama, alamat) with a small decision diamond labeled
  "NPWP? → A ditemukan / B NIK / C skip",
  Section "Detail Transaksi" with a table grid of item rows and a small modal dialog box
  "Tambah Transaksi" overlapping the corner.

CONNECTING FLOW: big chevron arrows from Column 1 into Column 2 labeled "baca data", and from
Column 2 into Column 3 labeled "isi otomatis". A final small arrow looping from Column 3 to a
user avatar icon with label "periksa & simpan manual".

DETAILS: floating small badges/clippings around the flow: "rate = 0 dilewati",
"DPP × 11/12", "PPN 12% otomatis", "truncate 2 desimal", "blur → validasi NPWP".
A warning ribbon at bottom-left: "Tidak menekan Save Draft — pengisian form saja".

Overall mood: reliable, automated, accounting/legal-tech, precision. No photorealistic
elements, no 3D renders, no human photos. Crisp edges, aligned grid, professional
presentation-slide quality, 16:9 aspect ratio, 4k resolution.
```

### 4.2 Prompt alternatif (versi lebih Sederhana / Minimalis)

```text
Minimalist flat flowchart infographic, 16:9, white background, three rounded rectangle cards
connected by arrows, left to right.

Left card (blue #1A73E8 header): "ERP — Sales Invoice", icon of an invoice document with
line items, small tag "read only".

Middle card (split blue/red gradient header): "Chrome Extension", icon of a puzzle piece,
two sub-steps numbered 1 "Baca Data ERP" and 2 "Kirim ke Coretax", small chips listing
"NPWP 16 digit", "Ø → DIA", "format RP".

Right card (red #9F2121 header): "Coretax — e-Faktur", icon of a tax form with a checkmark,
three rows: "Dokumen Transaksi", "Informasi Pembeli", "Detail Transaksi".

Below the three cards a horizontal timeline strip with 4 small numbered dots:
1 Buka ERP + Coretab, 2 Klik extension, 3 Mulai otomatisasi, 4 Periksa & simpan manual.

Style: clean vector, soft shadows, generous spacing, Inter typography, only three accent
colors (blue, red, slate gray), presentation slide quality, no extra text clutter.
```

### 4.3 Prompt untuk Diagram Sequence (jika dibutuhkan)

```text
A modern UML-style sequence diagram infographic on a light background. Four vertical
lifelines as rounded header cards, left to right: "User" (person icon), "Popup"
(puzzle icon, blue #1A73E8), "Background" (gear icon, indigo), "Coretax Page" (document
icon, red #9F2121). Horizontal solid arrows between lifelines labeled with short actions:
"klik extension", "RUN_AUTOMATION", "baca cur_frm.doc", "FILL_CORETAX",
"isi header + item", "hasil + log". Dashed return arrows pointing back. Small decision
branch near the Coretax lifeline splitting into three: "A: NPWP ditemukan",
"B: alur NIK", "C: lewati pembeli" rendered as a small fork with three colored chips.
Flat vector style, soft shadows, clean sans-serif labels, generous whitespace,
professional developer-documentation aesthetic, 16:9, 4k.
```

### 4.4 Tips Penggunaan

| Generator | Saran |
|---|---|
| **Ideogram / Midjourney v6+** | Bagus untuk teks pendek — gunakan prompt utama, label node jaga tetap pendek |
| **DALL-E 3 (ChatGPT)** | Gunakan prompt utama; jika teks rusak, minta "regenerate with cleaner typography" |
| **Canva / Figma pasca-edit** | Generate versi minimalis (4.2), lalu tambahkan label/nominal detail manual |
| **Excalidraw / Mermaid** | Untuk dokumentasi internal, pakai kode Mermaid di bagian 1–3 (bisa di-paste langsung ke GitHub/Notion/Obsidian) |

### 4.5 Dipikirkan: hal yang sering gagal di Image Generator

- Teks panjang/nominal angka (`855.855,58`) → generator sering salah tulis. Solusi: pakai
  label generik ("Harga Satuan", "DPP 11/12") di gambar, tambah angka detail Manual.
- Logo Chrome/Chrome Extension (puzzle piece) → kadang berubah bentuk; tambahi kalimat
  "chrome extension puzzle piece icon" di prompt.
- Diagram dengan 3 cabang decision (A/B/C) → sederhanakan jadi chips berwarna, bukan garis
  penuh, supaya routing-nya tidak kacau.
