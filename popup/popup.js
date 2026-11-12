/**
 * Popup script — ERP → Coretax Faktur Pajak Automation
 *
 * Tanggung jawab:
 * 1. Cek domain aktif (hanya aktif di Coretax / coretaxdjp.pajak.go.id)
 * 2. Daftar tab ERP yang URL-nya diawali "https://erpintidaya.jasaweb.co/app/sales-invoice"
 *    (yang lain tidak ditampilkan)
 * 3. Opsi otomatisasi: "Dokumen Transaksi & Informasi Pembeli" / "Detail Transaksi"
 * 4. Tombol "Mulai Otomatisasi" → suruh background/service worker menjalankan alur
 */

/* ================= Konstanta ================= */
const ERP_BASE = 'https://erpintidaya.jasaweb.co/app/sales-invoice';
const CORETAX_DOMAIN = 'coretaxdjp.pajak.go.id';
const SETTINGS_KEY = 'fakturAutomationSettings';

const KODE_TRANSAKSI_OPTIONS = [
  '01 - kepada selain Pemungut PPN',
  '02 - kepada Pemungut PPN Instansi Pemerintah',
  '03 - kepada Pemungut PPN selain Instansi Pemerintah',
  '04 - DPP Nilai Lain',
  '05 - Besaran tertentu',
  '06 - kepada orang pribadi pemegang paspor luas negeri (16E UU PPN)',
  '07 - penyerahan dengan fasilitas PPN atau PPN dan PPnBM tidak dipungut/ditanggung pemerintah',
  '08 - penyerahan dengan fasilitas dibebaskan PPN atau PPN dan PPnBM',
  '09 - penyerahan aktiva yang menurut tujuan semula tidak diperjualbelikan (16D UU PPN)',
  '10 - Penyerahan lainnya'
];

const SATUAN_BARANG = [
  'Ampere', 'Barrel', 'Boks', 'Drum', 'Gram', 'Inci', 'Karat', 'Karton',
  'Kilogram', 'Kiloliter', 'Kwh', 'Lainnya', 'Lembar', 'Liter', 'Lusin',
  'MMBTU', 'Meter', 'Meter Kubik', 'Meter Persegi', 'Metrik Ton', 'Piece',
  'Roll', 'Sentimeter', 'Sentimeter Kubik', 'Sentimeter Persegi', 'Set',
  'Unit', 'Wet Ton', 'Yard'
];

const SATUAN_JASA = [
  'Bahan', 'Bulan', 'Hari', 'Jam', 'Kegiatan', 'Lainnya', 'Laporan',
  'Menit', 'Minggu', 'Persen', 'Tahun'
];

const DEFAULT_SETTINGS = {
  kodeTransaksi: '04 - DPP Nilai Lain',
  tipeItem: 'Jasa',
  satuanBarang: 'Piece',
  satuanJasa: 'Kegiatan',
  ratioDPP: '11/12'
};

/* ================= DOM elements ================= */
const domainWarning = document.getElementById('domainWarning');
const erpTabSelect = document.getElementById('erpTabSelect');
const erpTabHint = document.getElementById('erpTabHint');
const optHeader = document.getElementById('optHeader');
const optItems = document.getElementById('optItems');
const optError = document.getElementById('optError');
const runBtn = document.getElementById('runBtn');
const refreshTabsBtn = document.getElementById('refreshTabsBtn');
const progressSection = document.getElementById('progressSection');
const progressTitle = document.getElementById('progressTitle');
const logList = document.getElementById('logList');
const resultSection = document.getElementById('resultSection');
const resultTitle = document.getElementById('resultTitle');
const resultMessage = document.getElementById('resultMessage');

/* ================= Pengaturan lainnya ================= */
const settingsToggle = document.getElementById('settingsToggle');
const settingsBody = document.getElementById('settingsBody');
const inpRatioDPP = document.getElementById('inpRatioDPP');
const resetSettingsBtn = document.getElementById('resetSettingsBtn');
const settingsError = document.getElementById('settingsError');

/** Dropdown dengan pencarian. Mengembalikan { get, set, updateOptions }. */
function createCombo(inputId, listId, options) {
  const input = document.getElementById(inputId);
  const list = document.getElementById(listId);
  const toggle = input.parentElement.querySelector('.combo-toggle');
  let value = '';

  const render = () => {
    const filter = input.value.trim().toLowerCase();
    list.innerHTML = '';
    const matches = options.filter(o => o.toLowerCase().includes(filter));
    if (matches.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'combo-empty';
      empty.textContent = 'Tidak ada yang cocok';
      list.appendChild(empty);
      return;
    }
    matches.forEach(o => {
      const opt = document.createElement('div');
      opt.className = 'combo-option' + (o === value ? ' selected' : '');
      opt.textContent = o;
      // mousedown + preventDefault agar input tidak ke-blur duluan
      opt.addEventListener('mousedown', e => {
        e.preventDefault();
        choose(o);
      });
      list.appendChild(opt);
    });
  };

  const openList = () => {
    list.classList.remove('hidden');
    render();
  };

  const closeList = () => {
    list.classList.add('hidden');
  };

  const choose = o => {
    value = o;
    input.value = o;
    closeList();
  };

  input.addEventListener('focus', openList);
  input.addEventListener('input', openList);
  input.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      closeList();
      input.blur();
    }
    if (e.key === 'Enter') {
      // pilih opsi pertama yang cocok dengan teks pencarian
      const filter = input.value.trim().toLowerCase();
      const match = options.find(o => o.toLowerCase().includes(filter));
      if (match) {
        e.preventDefault();
        choose(match);
      }
    }
  });
  input.addEventListener('blur', () => {
    // beri jeda agar klik opsi terdaftar; teks tidak valid → kembalikan ke nilai terpilih
    setTimeout(() => {
      closeList();
      if (!options.includes(input.value)) input.value = value;
    }, 130);
  });
  toggle.addEventListener('click', () => {
    if (!list.classList.contains('hidden')) {
      closeList();
      input.blur();
    } else {
      input.focus();
    }
  });

  return {
    get: () => value,
    set: v => {
      value = options.includes(v) ? v : (options[0] || '');
      input.value = value;
    },
    updateOptions: (newOptions, selectValue) => {
      options = newOptions;
      value = options.includes(selectValue) ? selectValue : (options[0] || '');
      input.value = value;
    }
  };
}

const comboKodeTransaksi = createCombo(
  'comboKodeTransaksiInput',
  'comboKodeTransaksiList',
  KODE_TRANSAKSI_OPTIONS
);
const comboSatuan = createCombo('comboSatuanInput', 'comboSatuanList', SATUAN_JASA);

// Cache pengaturan (disimpan ke storage saat Mulai Otomatisasi dijalankan)
let settingsCache = { ...DEFAULT_SETTINGS };

function currentTipe() {
  const checked = document.querySelector('input[name="tipeItem"]:checked');
  return checked && checked.value === 'Barang' ? 'Barang' : 'Jasa';
}

function satuanOptionsFor(tipe) {
  return tipe === 'Barang' ? SATUAN_BARANG : SATUAN_JASA;
}

function defaultSatuanFor(tipe) {
  return tipe === 'Barang' ? DEFAULT_SETTINGS.satuanBarang : DEFAULT_SETTINGS.satuanJasa;
}

function applySettings(s) {
  settingsCache = { ...DEFAULT_SETTINGS, ...s };
  comboKodeTransaksi.set(settingsCache.kodeTransaksi);

  const tipe = settingsCache.tipeItem === 'Barang' ? 'Barang' : 'Jasa';
  const radio = document.querySelector(`input[name="tipeItem"][value="${tipe}"]`);
  if (radio) radio.checked = true;
  comboSatuan.updateOptions(
    satuanOptionsFor(tipe),
    tipe === 'Barang' ? settingsCache.satuanBarang : settingsCache.satuanJasa
  );

  inpRatioDPP.value = settingsCache.ratioDPP || DEFAULT_SETTINGS.ratioDPP;
}

/** Baca UI ke settingsCache (satuan disimpan per tipe) */
function syncFromUI() {
  const tipe = currentTipe();
  settingsCache.kodeTransaksi = comboKodeTransaksi.get();
  settingsCache.tipeItem = tipe;
  settingsCache.ratioDPP = inpRatioDPP.value.trim();
  if (tipe === 'Barang') settingsCache.satuanBarang = comboSatuan.get();
  else settingsCache.satuanJasa = comboSatuan.get();
}

/** Parse "11/12", "0,9167", "1" → number; null bila tidak valid */
function parseRatio(text) {
  const t = String(text).trim().replace(/\s+/g, '');
  if (!t) return null;
  const frac = t.match(/^(\d+(?:[.,]\d+)?)\/(\d+(?:[.,]\d+)?)$/);
  if (frac) {
    const a = parseFloat(frac[1].replace(',', '.'));
    const b = parseFloat(frac[2].replace(',', '.'));
    return b > 0 ? a / b : null;
  }
  const v = parseFloat(t.replace(',', '.'));
  return Number.isFinite(v) && v > 0 ? v : null;
}

settingsToggle.addEventListener('click', () => {
  const nowHidden = settingsBody.classList.toggle('hidden');
  settingsToggle.setAttribute('aria-expanded', String(!nowHidden));
});

document.querySelectorAll('input[name="tipeItem"]').forEach(radio => {
  radio.addEventListener('change', () => {
    syncFromUI(); // simpan satuan tipe lama dulu
    const tipe = currentTipe();
    // ganti tipe → satuan langsung kembali ke default (Piece / Kegiatan)
    comboSatuan.updateOptions(satuanOptionsFor(tipe), defaultSatuanFor(tipe));
  });
});

resetSettingsBtn.addEventListener('click', () => {
  applySettings(DEFAULT_SETTINGS);
  settingsError.classList.add('hidden');
});

/** Muat parameter dari local storage; selalu isi dropdown (default bila kosong) */
async function loadSettings() {
  try {
    const data = await chrome.storage.local.get(SETTINGS_KEY);
    const saved = data[SETTINGS_KEY];
    applySettings(saved || {});
    if (saved) {
      if (typeof saved.doHeader === 'boolean') optHeader.checked = saved.doHeader;
      if (typeof saved.doItems === 'boolean') optItems.checked = saved.doItems;
    }
  } catch (err) {
    applySettings(DEFAULT_SETTINGS);
    console.error('loadSettings error', err);
  }
}

/* ================= Util ================= */
/** Ubah milidetik → "5 detik 234 milidetik" */
function formatDuration(ms) {
  const seconds = Math.floor(ms / 1000);
  const millis = ms % 1000;
  return `${seconds} detik ${String(millis).padStart(3, '0')} milidetik`;
}

function log(message, type = 'info') {
  const icons = { success: '✓', error: '✕', info: '•' };
  const item = document.createElement('div');
  item.className = `log-item ${type}`;
  item.innerHTML = `<span class="log-icon">${icons[type] || '•'}</span><span>${message}</span>`;
  logList.appendChild(item);
  logList.scrollTop = logList.scrollHeight;
}

function showProgress(title) {
  progressSection.classList.remove('hidden');
  resultSection.classList.add('hidden');
  progressTitle.textContent = title;
  logList.innerHTML = '';
}

function showResult(title, message, isError = false) {
  progressSection.classList.add('hidden');
  resultSection.classList.remove('hidden');
  resultSection.classList.toggle('error', isError);
  resultTitle.textContent = title;
  resultMessage.textContent = message;
}

function setRunning(running) {
  runBtn.disabled = running || !erpTabSelect.value;
  erpTabSelect.disabled = running;
  refreshTabsBtn.disabled = running;
}

/* ================= Cek domain aktif ================= */
async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

/**
 * Ekstrak judul tab ERP menjadi nomor invoice + nama customer, mis:
 * "NITO HARIANTO - SI-JBR-18-26-11-00107" → tampil di dropdown
 */
function describeErpTab(tab) {
  let label = tab.title || tab.url;
  if (label.includes(' - ')) {
    // "NITO HARIANTO - SI-JBR-18-26-11-00107"
    const parts = label.split(' - ');
    const inv = parts[parts.length - 1].trim();
    const name = parts.slice(0, -1).join(' - ').trim();
    if (/^SI-/i.test(inv)) label = `${inv} — ${name}`;
  }
  return label;
}

/* ================= Daftar tab ERP ================= */
async function loadErpTabs() {
  try {
    const tabs = await chrome.tabs.query({});
    // hanya tab ERP sales-invoice, selain itu tidak ditampilkan
    const erpTabs = tabs.filter(
      t => t.url && t.url.startsWith(ERP_BASE) && !t.url.includes('/view/list')
    );

    erpTabSelect.innerHTML = '';
    erpTabSelect.disabled = false; // ← pastikan select bisa dipilih setelah daftar tab dimuat

    if (erpTabs.length === 0) {
      erpTabSelect.innerHTML = '<option value="">Tidak ada tab ERP Sales Invoice terbuka</option>';
      erpTabSelect.disabled = true;
      erpTabHint.textContent = 'Buka halaman Sales Invoice ERP, lalu klik "Muat ulang".';
      runBtn.disabled = true;
      return;
    }

    erpTabs.forEach(t => {
      const opt = document.createElement('option');
      opt.value = t.id;
      opt.textContent = describeErpTab(t);
      erpTabSelect.appendChild(opt);
    });

    erpTabHint.textContent = `${erpTabs.length} tab ERP ditemukan. Pilih invoice yang akan diproses.`;
    updateRunButton();
  } catch (err) {
    console.error('loadErpTabs error', err);
    erpTabSelect.innerHTML = '<option value="">Gagal memuat daftar tab</option>';
  }
}

/* ================= Validasi opsi ================= */
function updateRunButton() {
  const anyChecked = optHeader.checked || optItems.checked;
  optError.classList.toggle('hidden', anyChecked);
  runBtn.disabled = !anyChecked || !erpTabSelect.value;
}

optHeader.addEventListener('change', updateRunButton);
optItems.addEventListener('change', updateRunButton);
erpTabSelect.addEventListener('change', updateRunButton);
refreshTabsBtn.addEventListener('click', loadErpTabs);

/* ================= Jalankan otomatisasi ================= */
runBtn.addEventListener('click', async () => {
  const erpTabId = parseInt(erpTabSelect.value, 10);
  const doHeader = optHeader.checked;
  const doItems = optItems.checked;

  if (!erpTabId || (!doHeader && !doItems)) return;

  // Baca parameter pengaturan & validasi ratio sebelum menjalankan
  syncFromUI();
  if (parseRatio(settingsCache.ratioDPP) === null) {
    settingsError.textContent =
      'Ratio DPP tidak valid. Gunakan format seperti "11/12" atau "0,9167".';
    settingsError.classList.remove('hidden');
    settingsBody.classList.remove('hidden'); // buka accordion agar pesan terlihat
    settingsToggle.setAttribute('aria-expanded', 'true');
    inpRatioDPP.focus();
    return;
  }
  settingsError.classList.add('hidden');

  // Simpan parameter + pilihan otomatisasi — dipakai pada otomatisasi berikutnya
  try {
    await chrome.storage.local.set({ [SETTINGS_KEY]: { ...settingsCache, doHeader, doItems } });
  } catch (err) {
    console.error('gagal menyimpan pengaturan', err);
  }

  const startedAt = Date.now(); // awal hitung durasi otomatisasi
  setRunning(true);
  showProgress('Menyiapkan otomatisasi…');
  log(`Tab ERP: ${erpTabSelect.selectedOptions[0].textContent}`, 'info');
  log(
    `Opsi: ${[doHeader && 'Header', doItems && 'Detail Transaksi'].filter(Boolean).join(' + ')}`,
    'info'
  );
  log(
    `Parameter: ${settingsCache.kodeTransaksi} · Tipe ${settingsCache.tipeItem} · ` +
    `Satuan ${comboSatuan.get()} · Ratio ${settingsCache.ratioDPP}`,
    'info'
  );

  try {
    // Kirim perintah ke background (service worker) yang mengkoordinasikan
    // pengambilan data ERP + eksekusi di tab Coretax.
    const response = await chrome.runtime.sendMessage({
      type: 'RUN_AUTOMATION',
      erpTabId,
      doHeader,
      doItems,
      settings: {
        kodeTransaksi: settingsCache.kodeTransaksi,
        tipeItem: settingsCache.tipeItem,
        satuan: comboSatuan.get(),
        ratioDPP: settingsCache.ratioDPP
      }
    });

    if (response && response.ok) {
      const lines = (response.log || []).map(l => log(l.message, l.type));
      const duration = formatDuration(Date.now() - startedAt);
      showResult(
        'Otomatisasi selesai!',
        `${response.message || 'Data ERP sudah dimasukkan ke form Coretax. Periksa kembali sebelum menyimpan.'} — selesai dalam ${duration}`
      );
    } else {
      (response?.log || []).forEach(l => log(l.message, l.type));
      showResult(
        'Otomatisasi gagal',
        response?.error || 'Terjadi kesalahan tidak diketahui.',
        true
      );
    }
  } catch (err) {
    log(err.message, 'error');
    showResult('Otomatisasi gagal', err.message, true);
  } finally {
    setRunning(false);
  }
});

/* ================= Popup kontak pembuat ================= */
const creditName = document.getElementById('creditName');
const contactPopover = document.getElementById('contactPopover');
const contactClose = document.getElementById('contactClose');

// Klik nama → tampilkan/sembunyikan popup kontak tepat di atasnya
creditName.addEventListener('click', (e) => {
  e.stopPropagation();
  contactPopover.classList.toggle('hidden');
});

// Tombol × menutup popup
contactClose.addEventListener('click', () => {
  contactPopover.classList.add('hidden');
});

// Klik di luar popup kontak → tutup
document.addEventListener('click', (e) => {
  if (!contactPopover.contains(e.target)) {
    contactPopover.classList.add('hidden');
  }
});

/* ================= Init ================= */
(async function init() {
  // Muat parameter & pilihan otomatisasi dari local storage sebelumnya
  await loadSettings();
  updateRunButton();

  const activeTab = await getActiveTab();
  const onCoretax = activeTab && activeTab.url && activeTab.url.includes(CORETAX_DOMAIN);

  if (!onCoretax) {
    domainWarning.classList.remove('hidden');
    erpTabSelect.disabled = true;
    runBtn.disabled = true;
    refreshTabsBtn.disabled = true;
    erpTabHint.textContent = 'Nonaktif — buka tab Coretax (edit Output Invoice) untuk mengaktifkan.';
    return;
  }

  await loadErpTabs();
})();
