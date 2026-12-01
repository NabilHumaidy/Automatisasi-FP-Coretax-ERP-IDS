/**
 * Content script Coretax — ERP → Coretax Faktur Pajak Automation
 *
 * Berjalan di domain coretaxdjp.pajak.go.id.
 * Menerima pesan FILL_CORETAX dari background worker lalu menjalankan:
 *   A. Dokumen Transaksi & Informasi Pembeli (header + buyer)
 *   B. Detail Transaksi (loop tambah item)
 *
 * Semua interaksi dibuat meniru input user (click + event) karena Coretax
 * adalah aplikasi Angular/PrimeNG — menyetel value saja tidak akan
 * terbaca oleh form control.
 */

'use strict';

// Penanda versi content script (dibaca untuk verifikasi bahwa script yang
// berjalan di tab ini sudah yang terbaru, setelah Reload ekstensi + F5 tab).
document.documentElement.setAttribute('data-ct-script-ver', '1.1');

/* =================================================================
 * Konstanta
 * ================================================================= */
const KODE_TRANSAKSI_LAIN = '01 - kepada selain Pemungut PPN'; // kode "lain" untuk reset state form pembeli (cabang NIK)
const KODE_ITEM = { Barang: '000000 - Barang', Jasa: '000000 - Jasa' };

/** Parameter default — bisa diganti dari popup "Pengaturan Lainnya" */
const DEFAULT_SETTINGS = {
  kodeTransaksi: '04 - DPP Nilai Lain',
  tipeItem: 'Jasa',
  satuan: 'Kegiatan',
  ratioDPP: '11/12'
};

/** Parse ratio DPP dari teks: "11/12", "0,9167", "1" → number; fallback 11/12 bila invalid */
function parseRatioDPP(raw) {
  const t = String(raw ?? '').trim().replace(/\s+/g, '');
  if (!t) return 11 / 12;
  const frac = t.match(/^(\d+(?:[.,]\d+)?)\/(\d+(?:[.,]\d+)?)$/);
  if (frac) {
    const a = parseFloat(frac[1].replace(',', '.'));
    const b = parseFloat(frac[2].replace(',', '.'));
    return b > 0 ? a / b : 11 / 12; // pembagi 0 / tidak valid → default
  }
  const v = parseFloat(t.replace(',', '.'));
  return Number.isFinite(v) && v > 0 ? v : 11 / 12;
}

/** Gabungkan parameter yang dikirim popup dengan default */
function resolveSettings(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const tipe = s.tipeItem === 'Barang' ? 'Barang' : 'Jasa';
  return {
    kodeTransaksi:
      typeof s.kodeTransaksi === 'string' && s.kodeTransaksi.trim()
        ? s.kodeTransaksi.trim()
        : DEFAULT_SETTINGS.kodeTransaksi,
    tipeItem: tipe,
    satuan:
      typeof s.satuan === 'string' && s.satuan.trim()
        ? s.satuan.trim()
        : (tipe === 'Barang' ? 'Piece' : 'Kegiatan'),
    ratioDPP: parseRatioDPP(s.ratioDPP)
  };
}

/* =================================================================
 * Util dasar
 * ================================================================= */
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** Polling sampai fn mengembalikan nilai truthy */
async function waitFor(fn, { timeout = 8000, interval = 250 } = {}) {
  const deadline = Date.now() + timeout;
  let lastErr;
  while (Date.now() < deadline) {
    try {
      const v = fn();
      if (v) return v;
    } catch (e) { lastErr = e; }
    await sleep(interval);
  }
  throw new Error(lastErr ? lastErr.message : 'Timeout menunggu elemen.');
}

const isVisible = el => !!(el && el.offsetParent !== null);

/** Cari elemen `.field`/`.form-group` berdasarkan label-nya, dalam root tertentu */
function findField(root, labelPrefix) {
  const fields = root.querySelectorAll('.field, .form-group, .formgrid > div');
  for (const f of fields) {
    const lbl = f.querySelector('label');
    if (lbl && lbl.textContent.trim().startsWith(labelPrefix)) return f;
  }
  return null;
}

/** Set nilai input Angular + trigger event agar terbaca form control */
async function setInput(el, value, { blur = true } = {}) {
  el.focus();
  el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  if (blur) {
    el.dispatchEvent(new FocusEvent('blur', { bubbles: true }));
    el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  }
  await sleep(150);
}

/** Baca toast notifikasi yang sedang tampil */
function readToasts() {
  const out = [];
  document.querySelectorAll('.p-toast, .p-toast-message, [role="alert"]').forEach(t => {
    const txt = (t.innerText || '').trim();
    if (txt && isVisible(t) && !out.includes(txt)) out.push(txt);
  });
  return out;
}

/** Tunggu hingga toast yang cocok muncul (max ~6 detik) */
async function waitForToast(matcher, timeout = 6000) {
  try {
    return await waitFor(
      () => {
        const toasts = readToasts();
        return toasts.find(t => matcher(t)) || null;
      },
      { timeout, interval: 300 }
    );
  } catch { return null; }
}

/* =================================================================
 * Format angka (Coretax: titik = ribu, koma = desimal)
 * ================================================================= */
function fmtNumber(value) {
  const truncated = Math.trunc(value * 100) / 100; // maks 2 desimal, TRUNCATE
  const [intPart, decPart] = truncated.toFixed(2).split('.');
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return decPart ? `${grouped},${decPart}` : grouped;
}

/* =================================================================
 * Normalisasi data dari ERP
 * ================================================================= */

/**
 * Normalisasi NPWP untuk input Coretax:
 * 1. Buang semua tanda baca ("." dan "-")
 * 2. Tambahkan angka 0 di depan sampai panjangnya 16 digit
 *
 * Contoh: "01.###.###.#-###.000" → "001##########000"
 */
function normalizeNpwp(raw) {
  if (!raw) return '';
  const digits = String(raw).replace(/[^0-9]/g, ''); // buang "." "-" spasi dll
  return digits.padStart(16, '0'); // tambah 0 di depan sampai 16 digit
}

/**
 * Normalisasi nama item dari ERP:
 * - Ganti karakter "Ø" (dan "ø") dengan "DIA"
 *
 * Contoh: "Kolter per lubang Diesel Ø84mm-108mm"
 *      → "Kolter per lubang Diesel DIA84mm-108mm"
 */
function normalizeItemName(name) {
  return String(name || '')
    .replace(/Ø/g, 'DIA')
    .replace(/ø/g, 'dia')
    .replace(/\s*\n\s*/g, ' ')
    .trim();
}

/* =================================================================
 * Komponen PrimeNG
 * ================================================================= */

/** Pilih opsi pada dropdown PrimeNG berdasarkan label field */
async function selectDropdown(root, fieldLabel, optionPrefix, { timeout = 8000 } = {}) {
  const field = findField(root, fieldLabel);
  if (!field) throw new Error(`Field "${fieldLabel}" tidak ditemukan.`);

  const trigger =
    field.querySelector('.p-dropdown-trigger') ||
    field.querySelector('button[aria-haspopup]') ||
    field.querySelector('.p-dropdown');
  if (!trigger) throw new Error(`Trigger dropdown "${fieldLabel}" tidak ditemukan.`);
  trigger.click();

  const option = await waitFor(
    () => {
      const panels = document.querySelectorAll('.p-dropdown-items, [role="listbox"]');
      for (const p of panels) {
        if (!isVisible(p)) continue;
        const items = p.querySelectorAll('[role="option"], li');
        for (const it of items) {
          if (it.textContent.trim().startsWith(optionPrefix)) return it;
        }
      }
      return null;
    },
    { timeout }
  );
  option.click();
  await sleep(250);
}

/** Klik radio berdasarkan label (mis: "NIK", "Jasa") */
async function clickRadio(root, radioLabel) {
  const radios = root.querySelectorAll('.p-radiobutton, [role="radio"]');
  for (const r of radios) {
    const inp = r.querySelector('input[type="radio"]') || r;
    const id = inp.id || r.id;
    if (!id) continue;
    const lbl = root.querySelector(`label[for="${id}"]`);
    if (lbl && lbl.textContent.trim() === radioLabel) {
      const box = r.querySelector('.p-radiobutton-box') || r;
      const opts = { bubbles: true, cancelable: true };
      box.dispatchEvent(new MouseEvent('mousedown', opts));
      box.dispatchEvent(new MouseEvent('mouseup', opts));
      box.dispatchEvent(new MouseEvent('click', opts));
      if (inp.tagName === 'INPUT' && inp.type === 'radio') {
        inp.checked = true;
        inp.dispatchEvent(new Event('change', { bubbles: true }));
      }
      await sleep(300);
      return true;
    }
  }
  throw new Error(`Radio "${radioLabel}" tidak ditemukan.`);
}

/** Buka kalender Tanggal Faktur & pilih tanggal (dd-mm-yyyy).
 *  Navigasi mendukung perpindahan bulan ke tahun sebelumnya maupun tahun depan. */
async function setTanggalFaktur(targetDMY) {
  const [dd, mm, yyyy] = targetDMY.split('-').map(Number);

  // Coretax bisa menampilkan nama bulan dalam Bahasa Inggris (default PrimeNG)
  // maupun Bahasa Indonesia tergantung bahasa yang dipilih user — dukung keduanya.
  // CATATAN: "Desember" (ID) ≠ "December" (EN); bulan inilah yang berbeda, dan
  // itulah penyebab navigasi kalender dulu gagal tepat di bulan Desember.
  const MONTHS_ID = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
  const MONTHS_EN = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  const monthToIndex = {};
  MONTHS_ID.forEach((n, i) => { monthToIndex[n.toLowerCase()] = i; });
  MONTHS_EN.forEach((n, i) => { monthToIndex[n.toLowerCase()] = i; });
  const monthLabel = idx => MONTHS_ID[idx]; // pesan error pakai Bahasa Indonesia

  const dateInput = await waitFor(() => {
    const inp = Array.from(document.querySelectorAll('input')).find(
      i => /^\d{2}-\d{2}-\d{4}$/.test(i.value) && i.placeholder === 'dd-mm-yyyy'
    );
    return inp || null;
  });
  dateInput.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  dateInput.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  dateInput.dispatchEvent(new FocusEvent('focus', { bubbles: true }));
  await sleep(400);

  // Panel kalender yang sedang tampil (boleh tahun berbeda dari target)
  const findPanel = () =>
    Array.from(document.querySelectorAll('.p-datepicker')).find(p => isVisible(p));

  /** Baca bulan+tahun panel kalender. Membaca tombol bulan & tahun secara terpisah
   *  (teks header bisa menjadi "December2026" tanpa spasi), lalu fallback regex. */
  const readPanelState = panel => {
    const monthBtn = panel.querySelector('.p-datepicker-month');
    const yearBtn = panel.querySelector('.p-datepicker-year');
    let monthIdx = -1, year = -1;
    if (monthBtn) monthIdx = monthToIndex[(monthBtn.textContent || '').trim().toLowerCase()];
    if (yearBtn) year = Number((yearBtn.textContent || '').trim());
    if (monthIdx === undefined || monthIdx < 0 || !Number.isFinite(year) || year < 1900) {
      // fallback: parsing teks judul, spasi opsional ("December2026" / "Desember 2026")
      const title = panel.querySelector('.p-datepicker-title');
      const headerText = title ? title.innerText : panel.innerText;
      const m = headerText.trim().match(/([A-Za-zÅÄÖÉÈ]+)\s*(\d{4})/);
      if (!m) return null;
      monthIdx = monthToIndex[m[1].toLowerCase()];
      if (monthIdx === undefined || monthIdx < 0) return null;
      year = Number(m[2]);
    }
    return { monthIdx, year, key: year * 12 + monthIdx };
  };

  /** Cari tombol prev/next — selector spesifik, JANGAN pakai .p-link
   *  (class .p-link juga dimiliki tombol prev, tombol judul bulan & tahun,
   *  sehingga querySelector daftar-selector bisa salah kembali ke tombol prev) */
  const findNavButton = (panel, direction) => {
    const byClass = panel.querySelector(`button.p-datepicker-${direction}`);
    if (byClass) return byClass;
    const ariaLabel = direction === 'next' ? 'Next Month' : 'Previous Month';
    const byAria = panel.querySelector(`button[aria-label="${ariaLabel}"]`);
    if (byAria) return byAria;
    // fallback: tombol terakhir (next) / pertama (prev) di header kalender
    const header = panel.querySelector('.p-datepicker-header');
    if (header) {
      const btns = Array.from(header.querySelectorAll('button'));
      if (btns.length) return direction === 'next' ? btns[btns.length - 1] : btns[0];
    }
    return null;
  };

  const targetKey = yyyy * 12 + (mm - 1); // urutan absolut bulan target

  // Navigasi bulan: maks 240 langkah = 20 tahun ke kedua arah
  for (let step = 0; step < 240; step++) {
    const panel = findPanel();
    if (!panel) throw new Error('Panel kalender tidak muncul.');
    const state = readPanelState(panel);

    if (state && state.key === targetKey) {
      // Bulan & tahun sudah cocok → pilih tanggal.
      // Perhatian: class p-disabled menempel di <span> hari, BUKAN di <td>;
      // hari masa depan yang non-aktif harus ikut disaring.
      const dayCell = Array.from(panel.querySelectorAll('td')).find(td => {
        if (td.classList.contains('p-datepicker-other-month')) return false;
        const span = td.querySelector('span');
        if (!span) return false;
        if (span.classList.contains('p-disabled') || td.classList.contains('p-disabled')) return false;
        return span.textContent.trim() === String(dd);
      });
      if (!dayCell) throw new Error(`Tanggal ${dd} ${monthLabel(mm - 1)} ${yyyy} tidak dapat dipilih — Coretax menonaktifkan tanggal di luar masa pajak yang diizinkan atau tanggal masa depan.`);
      const span = dayCell.querySelector('span');
      const opts = { bubbles: true, cancelable: true, view: window };
      span.dispatchEvent(new MouseEvent('mousedown', opts));
      span.dispatchEvent(new MouseEvent('mouseup', opts));
      span.dispatchEvent(new MouseEvent('click', opts));
      await sleep(400);
      return;
    }

    // tentukan arah dari urutan absolut (tahun×12 + bulan), bukan index bulan saja
    const direction = !state || targetKey > state.key ? 'next' : 'prev';
    const btn = findNavButton(panel, direction);
    if (!btn) throw new Error('Tombol navigasi kalender tidak ditemukan.');
    btn.click();
    await sleep(250);
  }
  throw new Error('Gagal menavigasi kalender ke bulan target.');
}

/** Centang checkbox dalam field yang labelnya cocok */
async function checkCheckbox(root, fieldText) {
  const fields = root.querySelectorAll('.field, .form-group, div');
  for (const f of fields) {
    if (!f.innerText.includes(fieldText)) continue;
    const cb = f.querySelector('input[type="checkbox"]');
    if (!cb) continue;
    if (cb.checked) return cb;
    const box = f.querySelector('.p-checkbox-box') || cb;
    box.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    if (!cb.checked) {
      cb.checked = true;
      cb.dispatchEvent(new Event('change', { bubbles: true }));
    }
    await sleep(400);
    return cb;
  }
  throw new Error(`Checkbox "${fieldText}" tidak ditemukan.`);
}

/* =================================================================
 * A. Dokumen Transaksi & Informasi Pembeli
 * ================================================================= */
async function fillHeader(erp, log, settings) {
  const L = (m, t = 'info') => log.push({ message: m, type: t });

  // 1. Kode Transaksi (default 04 - DPP Nilai Lain, bisa diubah di pengaturan)
  L(`Set Kode Transaksi → "${settings.kodeTransaksi}"`);
  await selectDropdown(document, 'Kode Transaksi', settings.kodeTransaksi);
  L('Kode Transaksi tersimpan', 'success');

  // 2. Tanggal Faktur = posting_date ERP (dd-mm-yyyy)
  if (erp.postingDate) {
    const target = formatDateToDMY(erp.postingDate);
    L(`Set Tanggal Faktur → ${target}`);
    await setTanggalFaktur(target);
    L('Tanggal Faktur tersimpan', 'success');
  }

  // 3. Referensi = Additional Note
  if (erp.additionalNote) {
    const refInput = document.querySelector('#Reference');
    if (refInput) {
      await setInput(refInput, erp.additionalNote);
      L(`Referensi ← "${erp.additionalNote}"`, 'success');
    }
  }

  // 4. Informasi Pembeli — Nomor Identitas WP (NPWP)
  L('Isi Nomor Identitas WP ← NPWP ERP');
  const tin = document.querySelector('#TIN');
  if (!tin) throw new Error('Field Nomor Identitas WP tidak ditemukan.');
  const npwpNormal = normalizeNpwp(erp.npwp);
  L(`NPWP ERP "${erp.npwp}" → input "${npwpNormal}"`);
  await setInput(tin, npwpNormal);

  // Tunggu hasil validasi Coretax. Sinyalnya ada dua:
  //   (a) toast "NPWP tidak ditemukan"   → cabang B (NIK)
  //   (b) field #Name terisi otomatis    → cabang A (ditemukan)
  // Kalau cuma nunggu toast, cabang A menunggu 6 detik penuh karena Coretax
  // tidak menampilkan toast saat NPWP ditemukan — itulah jeda sebelum Detail
  // Transaksi. Dengan sinyal (b), cabang A langsung dilanjutkan.
  const nameProbe = document.querySelector('#Name');
  let toastAfterTin = null;
  try {
    toastAfterTin = await waitFor(
      () => {
        const toast = readToasts().find(
          msg => /NPWP/i.test(msg) && (/tidak ditemukan/i.test(msg) || /ditemukan/i.test(msg))
        );
        if (toast) return toast;
        if (nameProbe && nameProbe.value.trim()) return 'AUTO-FILLED';
        return null;
      },
      { timeout: 6000, interval: 200 }
    );
  } catch {
    toastAfterTin = null; // timeout tanpa sinyal apapun → anggap ditemukan
  }

  if (toastAfterTin && /tidak ditemukan/i.test(toastAfterTin)) {
    L('NPWP tidak ditemukan di database Coretax → cabang NIK', 'info');

    // a. Kode Transaksi → nilai lain, lalu kembali ke kode pilihan user
    const kodeLain =
      settings.kodeTransaksi === KODE_TRANSAKSI_LAIN
        ? DEFAULT_SETTINGS.kodeTransaksi
        : KODE_TRANSAKSI_LAIN;
    await selectDropdown(document, 'Kode Transaksi', kodeLain);
    await selectDropdown(document, 'Kode Transaksi', settings.kodeTransaksi);

    // b. Pilih radio NIK
    await clickRadio(document, 'NIK');

    // c. Nomor Dokumen di-enable → isi NPWP (format 16 digit)
    const docInput = await waitFor(() => {
      const el = document.querySelector('#IDDocumentNumber');
      return el && !el.disabled ? el : null;
    }, { timeout: 6000 });
    await setInput(docInput, npwpNormal);
    const toastDoc = await waitForToast(t => /National ID|NIK/i.test(t));

    if (toastDoc && /valid/i.test(toastDoc) && !/tidak valid|invalid/i.test(toastDoc)) {
      L(`Nomor Dokumen valid (${npwpNormal})`, 'success');
      // d. Nama & Alamat dari ERP
      const nameEl = document.querySelector('#Name');
      if (nameEl && !nameEl.value.trim()) {
        await setInput(nameEl, erp.namaWajibPajak || erp.customerName || '');
        L('Nama pembeli terisi dari ERP', 'success');
      }
      const addrEl = document.querySelector('#Address');
      if (addrEl && !addrEl.value.trim() && erp.addressText) {
        await setInput(addrEl, erp.addressText);
        L('Alamat pembeli terisi dari ERP', 'success');
      }
    } else {
      // Cabang C: NPWP/NIK invalid → skip pembeli, lanjut ke item
      L('NPWP/NIK invalid di Coretax — bagian pembeli dilewati', 'error');
    }
  } else {
    L('NPWP ditemukan — Nama & Alamat terisi otomatis Coretax', 'success');
    // pastikan Nama/Alamat terisi; kalau kosong, isi dari ERP
    const nameEl = document.querySelector('#Name');
    if (nameEl && !nameEl.value.trim() && (erp.namaWajibPajak || erp.customerName)) {
      await setInput(nameEl, erp.namaWajibPajak || erp.customerName);
    }
    const addrEl = document.querySelector('#Address');
    if (addrEl && !addrEl.value.trim() && erp.addressText) {
      await setInput(addrEl, erp.addressText);
    }
  }
}

/** "2026-11-06" → "06-11-2026" */
function formatDateToDMY(isoDate) {
  const [y, m, d] = isoDate.split('-');
  return `${d}-${m}-${y}`;
}

/* =================================================================
 * B. Detail Transaksi — tambah item satu per satu
 * ================================================================= */
async function fillItems(erp, log, settings) {
  const L = (m, t = 'info') => log.push({ message: m, type: t });

  const items = (erp.items || []).filter(i => i.rate > 0);
  const skipped = (erp.items || []).length - items.length;
  if (skipped > 0) L(`${skipped} item di-skip (harga 0)`, 'info');
  if (items.length === 0) {
    L('Tidak ada item dengan harga > 0', 'error');
    return;
  }

  for (const item of items) {
    L(`Tambah item #${item.idx}: ${item.itemName.slice(0, 40)}`);
    await addItemRow(item, log, settings);
    L(`Item #${item.idx} tersimpan`, 'success');
  }
}

/** Proses satu item: buka modal, isi, simpan */
async function addItemRow(item, log, settings) {
  const L = (m, t = 'info') => log.push({ message: m, type: t });

  // 1. Klik tombol Tambah Transaksi
  const addBtn = await waitFor(() => {
    const btns = Array.from(document.querySelectorAll('button, a, .p-button'));
    return btns.find(
      b => b.textContent.trim().includes('Tambah Transaksi') && isVisible(b) && !b.disabled
    );
  });
  addBtn.click();

  // 2. Tunggu modal Add Transaction muncul
  const dialog = await waitFor(() => {
    const d = Array.from(document.querySelectorAll('.p-dialog, [role="dialog"]')).find(
      d => isVisible(d) && d.innerText.includes('Add Transaction')
    );
    return d || null;
  }, { timeout: 8000 });

  // 3. Tipe = Barang/Jasa (dari pengaturan)
  await clickRadio(dialog, settings.tipeItem);

  // 4. Kode = 000000 - Barang / 000000 - Jasa (mengikuti tipe)
  await selectDropdown(dialog, 'Kode', KODE_ITEM[settings.tipeItem]);

  // 5. Nama item (normalisasi: Ø → DIA, newline → spasi)
  const namaField = findField(dialog, 'Nama');
  if (!namaField) throw new Error('Field Nama pada modal tidak ditemukan.');
  const namaInput = namaField.querySelector('input, textarea');
  await setInput(namaInput, normalizeItemName(item.itemName));

  // 6. Satuan (dari pengaturan; daftar berbeda untuk Barang & Jasa)
  await selectDropdown(dialog, 'Satuan', settings.satuan);

  // 7. Harga Satuan: ada diskon → Price List Rate, tidak → Rate
  const hasDiscount = item.discountPercentage > 0;
  const hargaSatuan = hasDiscount ? item.priceListRate : item.rate;
  const hsField = findField(dialog, 'Harga Satuan');
  await setInput(hsField.querySelector('input'), fmtNumber(hargaSatuan));

  // 8. KUANTITAS
  const qtyField = findField(dialog, 'KUANTITAS');
  await setInput(qtyField.querySelector('input'), fmtNumber(item.qty));

  // 9. Potongan harga = PLR × qty × % diskon (truncate 2 desimal)
  const potField = findField(dialog, 'Potongan harga');
  if (hasDiscount) {
    const potongan = item.priceListRate * item.qty * (item.discountPercentage / 100);
    await setInput(potField.querySelector('input'), fmtNumber(potongan));
  }

  // 10. DPP Nilai Lain/DPP — Kode Transaksi 04: DPP = neto × ratio (default 11/12);
  // kode transaksi lain: DPP = neto penuh. Bila field tidak ada (bukan 04), dilewati.
  const isDppNilaiLain = settings.kodeTransaksi.startsWith('04');
  const neto = hargaSatuan * item.qty * ((100 - (hasDiscount ? item.discountPercentage : 0)) / 100);
  const dppValue = isDppNilaiLain ? neto * settings.ratioDPP : neto;
  try {
    await checkCheckbox(dialog, 'DPP Nilai Lain/DPP');
    const dppField = findField(dialog, 'DPP Nilai Lain/DPP');
    if (!dppField) throw new Error('Field DPP Nilai Lain/DPP pada modal tidak ditemukan.');
    const dppInput = await waitFor(() => {
      const inp = Array.from(dppField.querySelectorAll('input')).find(
        i => i.type !== 'checkbox' && !i.disabled
      );
      return inp || null;
    }, { timeout: 5000 });
    await setInput(dppInput, fmtNumber(dppValue));
    L(
      isDppNilaiLain
        ? `DPP Nilai Lain = neto × ratio (${fmtNumber(dppValue)})`
        : `DPP = neto penuh (${fmtNumber(dppValue)})`,
      'info'
    );
  } catch (err) {
    if (isDppNilaiLain) throw err; // kode 04 wajib ada field DPP
    // Kode transaksi bukan 04: field DPP mungkin tidak ada di modal → lanjut tanpa diisi
    L('Field DPP Nilai Lain/DPP tidak ada — dilewati (kode transaksi bukan 04)', 'info');
  }

  // 11. Verifikasi PPN otomatis (opsional, hanya log)
  const ppnField = findField(dialog, 'PPN');
  if (ppnField) {
    const ppnVal = ppnField.querySelector('input')?.value || '';
    log.push({ message: `PPN terhitung otomatis: ${ppnVal}`, type: 'info' });
  }

  // 12. Klik Simpan pada modal
  const simpanBtn = Array.from(dialog.querySelectorAll('button, .p-button')).find(
    b => b.textContent.trim() === 'Simpan' && !b.disabled
  );
  if (!simpanBtn) throw new Error('Tombol Simpan pada modal tidak ditemukan.');
  simpanBtn.click();

  // 13. Tunggu modal tertutup
  await waitFor(
    () => {
      const stillOpen = Array.from(document.querySelectorAll('.p-dialog, [role="dialog"]')).some(
        d => isVisible(d) && d.innerText.includes('Add Transaction')
      );
      return !stillOpen;
    },
    { timeout: 10000 }
  );
  await sleep(400);
}

/* =================================================================
 * Listener pesan dari background
 * ================================================================= */
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type !== 'FILL_CORETAX') return;

  (async () => {
    const log = [];
    const erpData = message.erpData;
    const doHeader = !!message.doHeader;
    const doItems = !!message.doItems;
    const settings = resolveSettings(message.settings);

    try {
      if (doHeader) {
        await fillHeader(erpData, log, settings);
      } else {
        log.push({ message: 'Bagian header dilewati (tidak dipilih).', type: 'info' });
      }

      if (doItems) {
        await fillItems(erpData, log, settings);
      } else {
        log.push({ message: 'Detail Transaksi dilewati (tidak dipilih).', type: 'info' });
      }

      sendResponse({
        ok: true,
        message: doHeader && doItems
          ? 'Header, Informasi Pembeli, dan semua item sudah diisi.'
          : doHeader
            ? 'Dokumen Transaksi & Informasi Pembeli sudah diisi.'
            : doItems
              ? 'Semua item sudah ditambah ke Detail Transaksi.'
              : 'Tidak ada opsi yang dipilih.',
        log
      });
    } catch (err) {
      log.push({ message: err.message, type: 'error' });
      sendResponse({ ok: false, error: err.message, log });
    }
  })();

  return true; // response async
});
