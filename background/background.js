/**
 * Background service worker — ERP → Coretax Faktur Pajak Automation
 *
 * Alur:
 * 1. Terima perintah RUN_AUTOMATION dari popup (erpTabId, doHeader, doItems)
 * 2. Inject script ke tab ERP untuk membaca data Sales Invoice (cur_frm.doc)
 * 3. Kirim data ke tab Coretax (content script) untuk mengisi form
 * 4. Kembalikan hasil + log ke popup
 */

const CORETAX_DOMAIN = 'coretaxdjp.pajak.go.id';

/** Baca semua data Sales Invoice dari tab ERP (Frappe) */
async function extractErpData(erpTabId) {
  const results = await chrome.scripting.executeScript({
    target: { tabId: erpTabId },
    func: readErpInvoiceData,
    world: 'MAIN'
  });
  if (!results || !results[0]) throw new Error('Tidak dapat membaca data dari tab ERP.');
  const data = results[0].result;
  if (!data || data.error) throw new Error(data?.error || 'Data ERP tidak tersedia.');
  return data;
}

/**
 * Fungsi ini di-inject ke halaman ERP — harus mandiri (self-contained).
 * Membaca model Frappe (cur_frm.doc) + alamat pembeli dari field address_display.
 * Jika alamat belum dirender (accordion "Address and Contact" tertutup),
 * accordion di-klik dulu lalu dibaca ulang.
 */
async function readErpInvoiceData() {
  try {
    const doc = window.cur_frm && window.cur_frm.doc;
    if (!doc || doc.doctype !== 'Sales Invoice') {
      return { error: 'Halaman ini bukan Sales Invoice ERP. Buka invoice lalu coba lagi.' };
    }

    const items = (doc.items || []).map(i => ({
      idx: i.idx,
      itemCode: i.item_code || '',
      itemName: i.item_name || '',
      qty: Number(i.qty) || 0,
      priceListRate: Number(i.price_list_rate) || 0,
      discountPercentage: Number(i.discount_percentage) || 0,
      rate: Number(i.rate) || 0,
      amount: Number(i.amount) || 0
    }));

    // ---- Alamat pembeli (address_display) ----
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const readAddress = () => {
      const el = document.querySelector('[data-fieldname="address_display"]');
      if (!el) return '';
      // Hilangkan label "Address" jika ikut terbaca
      const txt = el.innerText.trim();
      return txt.replace(/^Address\s*/i, '').replace(/\n+/g, ', ').trim();
    };

    let addressText = readAddress();
    if (!addressText) {
      // Buka accordion "Address and Contact" (klik head section)
      const section = document.querySelector(
        '[data-fieldname="address_and_contact"] .section-head, [data-fieldname="address_and_contact"] .section-collapse-indicator, [data-fieldname="address_and_contact"] h6, [data-fieldname="address_and_contact"] a'
      );
      if (section) {
        section.click();
        await sleep(700);
        addressText = readAddress();
      }
    }

    return {
      invoiceName: doc.name || '',
      customer: doc.customer || '',
      customerName: doc.customer_name || '',
      namaWajibPajak: doc.nama_wajib_pajak || doc.customer_name || '',
      npwp: doc.npwp || '',
      postingDate: doc.posting_date || '',
      additionalNote: doc.additional_note || '',
      customerAddressName: doc.customer_address || '',
      addressText,
      grandTotal: Number(doc.grand_total) || 0,
      netTotal: Number(doc.net_total) || 0,
      totalTaxes: Number(doc.total_taxes_and_charges) || 0,
      items,
      itemCount: items.length
    };
  } catch (e) {
    return { error: 'Gagal membaca form ERP: ' + e.message };
  }
}

/** Cari tab Coretax yang aktif (edit-output-invoice) */
async function findCoretaxTab() {
  const tabs = await chrome.tabs.query({});
  // prioritas: halaman edit-output-invoice
  const editTab = tabs.find(
    t => t.url && t.url.includes(CORETAX_DOMAIN) && t.url.includes('edit-output-invoice')
  );
  if (editTab) return editTab;
  const anyCoretax = tabs.find(t => t.url && t.url.includes(CORETAX_DOMAIN));
  return anyCoretax || null;
}

/** Kirim perintah ke content script Coretax dan tunggu hasilnya */
function sendToCoretax(tabId, payload, timeoutMs = 10 * 60 * 1000) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      resolve({ ok: false, error: 'Timeout: Coretax tidak merespons dalam 10 menit.', log: [] });
    }, timeoutMs);

    chrome.tabs.sendMessage(tabId, payload, (response) => {
      clearTimeout(timer);
      if (chrome.runtime.lastError) {
        resolve({
          ok: false,
          error: 'Content script Coretax tidak dapat diakses: ' + chrome.runtime.lastError.message,
          log: []
        });
      } else {
        resolve(response || { ok: false, error: 'Respons kosong dari Coretax.', log: [] });
      }
    });
  });
}

/** Entry point pesan dari popup */
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type !== 'RUN_AUTOMATION') return;

  (async () => {
    const log = [];
    const pushLog = (message, type = 'info') => log.push({ message, type });

    try {
      // 1. Cari tab Coretax
      const coretaxTab = await findCoretaxTab();
      if (!coretaxTab) {
        sendResponse({ ok: false, error: 'Tidak ada tab Coretax yang terbuka.', log });
        return;
      }
      pushLog(`Tab Coretax ditemukan (id ${coretaxTab.id})`, 'success');

      // 2. Baca data ERP
      pushLog('Membaca data Sales Invoice dari ERP…');
      const erpData = await extractErpData(message.erpTabId);
      pushLog(
        `Invoice ${erpData.invoiceName} — ${erpData.customerName} (${erpData.itemCount} item)`,
        'success'
      );

      if (!erpData.npwp) {
        sendResponse({
          ok: false,
          error: 'NPWP kosong di ERP ini. Lengkapi Tax Information Details di ERP dahulu.',
          log
        });
        return;
      }

      // 3. Kirim ke Coretax
      pushLog('Mengirim data ke Coretax…');
      const result = await sendToCoretax(coretaxTab.id, {
        type: 'FILL_CORETAX',
        erpData,
        doHeader: !!message.doHeader,
        doItems: !!message.doItems,
        settings: message.settings || null
      });

      (result.log || []).forEach(l => pushLog(l.message, l.type));

      if (result.ok) {
        sendResponse({
          ok: true,
          message: result.message || 'Otomatisasi selesai.',
          log
        });
      } else {
        sendResponse({ ok: false, error: result.error || 'Gagal di sisi Coretax.', log });
      }
    } catch (err) {
      pushLog(err.message, 'error');
      sendResponse({ ok: false, error: err.message, log });
    }
  })();

  return true; // async response
});
