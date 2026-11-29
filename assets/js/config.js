// *** นำ URL จากการ Deploy Google Apps Script มาใส่ที่นี่ ***
const GAS_DEPLOYMENT_ID = 'https://script.google.com/macros/s/AKfycbz_vpNNq28I2qeoR74sSXATQzaM5OGNZHKzai1s7TUF2NP0HntOpb7QqVZRc2ZdmwUp/exec';
const API_URL = GAS_DEPLOYMENT_ID.startsWith('http')
  ? GAS_DEPLOYMENT_ID
  : `https://script.google.com/macros/s/${GAS_DEPLOYMENT_ID}/exec`;
const CACHE_KEY = 'village_water_cache_v6';

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    const isSub = window.location.pathname.includes('/admin/') ||
      window.location.pathname.includes('/staff/') ||
      window.location.pathname.includes('/member/') ||
      window.location.pathname.includes('/treasurer/');
    navigator.serviceWorker.register(isSub ? '../sw.js' : './sw.js').catch(() => { });
  });
}

let deferredInstallPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  const banner = document.getElementById('pwa-install-banner');
  if (banner) banner.classList.remove('hidden');
});

function initPwaInstallHelper() {
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  if (isStandalone) return;
  const isIos = /iphone|ipad|ipod/i.test(window.navigator.userAgent);
  const banner = document.getElementById('pwa-install-banner');
  const iosGuide = document.getElementById('ios-install-guide');
  if (isIos && banner && iosGuide) {
    banner.classList.remove('hidden');
    iosGuide.classList.remove('hidden');
    const androidBtn = document.getElementById('btn-android-install');
    if (androidBtn) androidBtn.classList.add('hidden');
  }
}

async function triggerAndroidInstall() {
  if (!deferredInstallPrompt) return;
  deferredInstallPrompt.prompt();
  await deferredInstallPrompt.userChoice;
  deferredInstallPrompt = null;
  const banner = document.getElementById('pwa-install-banner');
  if (banner) banner.classList.add('hidden');
}

function toggleLoader(show, text = 'กำลังประมวลผล...') {
  let loader = document.getElementById('global-loader');
  if (!loader) {
    loader = document.createElement('div');
    loader.id = 'global-loader';
    loader.className = 'fixed inset-0 bg-black/40 z-50 flex items-center justify-center hidden backdrop-blur-[1px]';
    loader.innerHTML = `
      <div class="bg-white px-5 py-3.5 rounded-xl shadow-xl flex items-center space-x-3">
        <div class="animate-spin rounded-full h-6 w-6 border-2 border-blue-600 border-t-transparent"></div>
        <span id="loader-text" class="text-sm font-medium text-slate-700">${text}</span>
      </div>`;
    document.body.appendChild(loader);
  }
  const txtEl = document.getElementById('loader-text');
  if (txtEl) txtEl.innerText = text;
  loader.classList.toggle('hidden', !show);
}

async function apiCall(action, payload = {}, options = { showLoader: true, silent: false }) {
  if (options.showLoader && !options.silent) toggleLoader(true);
  const user = getCurrentUser();
  try {
    const res = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action,
        session_token: user ? (user.session_token || '') : '',
        requester_id: user ? (user.user_id || user.id) : '',
        ...payload
      })
    });
    const data = await res.json();
    if (options.showLoader && !options.silent) toggleLoader(false);

    if (data && data.status === 'error' && !options.silent) {
      if (typeof showToast === 'function') showToast(data.message || 'เกิดข้อผิดพลาดในการดำเนินการ', 'error');
      else alert(data.message || 'เกิดข้อผิดพลาดในการดำเนินการ');
    }

    if (['saveUser', 'resetPassword', 'deleteUser', 'saveBank', 'saveVillage', 'saveRates', 'saveBill', 'deleteBill', 'payBill', 'approveBill'].includes(action)) {
      localStorage.removeItem(CACHE_KEY);
      sessionStorage.removeItem(CACHE_KEY);
    }
    return data;
  } catch (err) {
    if (options.showLoader && !options.silent) toggleLoader(false);
    if (!options.silent) {
      console.warn('API connection warning, falling back to local encrypted vault:', err);
    }
    return null;
  }
}

async function fetchAppDataFast(onDataReady) {
  const cachedRaw = sessionStorage.getItem(CACHE_KEY) || localStorage.getItem(CACHE_KEY);
  let hasCache = false;
  if (cachedRaw) {
    try {
      const cached = JSON.parse(cachedRaw);
      if (cached && cached.status === 'success') {
        hasCache = true;
        onDataReady(cached, true);
      }
    } catch (e) { }
  }
  const fresh = await apiCall('getAllData', {}, { showLoader: !hasCache, silent: hasCache });
  if (fresh && fresh.status === 'success') {
    const serialized = JSON.stringify(fresh);
    sessionStorage.setItem(CACHE_KEY, serialized);
    localStorage.setItem(CACHE_KEY, serialized);
    onDataReady(fresh, false);
  }
}

function getCurrentUser() {
  // อ่านจาก window.currentUser ก่อน (ถูกเซตโดย crypto.js saveEncryptedSession แล้ว)
  if (typeof window !== 'undefined' && window.currentUser) return window.currentUser;
  const raw = localStorage.getItem('village_water_user');
  return raw ? JSON.parse(raw) : null;
}

function requireAuth(allowedRoles = []) {
  const user = getCurrentUser();
  if (!user) {
    window.location.href = '../index.html';
    return null;
  }
  if (allowedRoles.length > 0 && !allowedRoles.includes(user.role)) {
    alert('คุณไม่มีสิทธิ์เข้าถึงหน้านี้');
    redirectByRole(user.role);
    return null;
  }
  return user;
}

function redirectByRole(role) {
  if (role === 'admin') window.location.href = 'admin/dashboard.html';
  else if (role === 'treasurer') window.location.href = 'treasurer/treasurer.html';
  else if (role === 'staff') window.location.href = 'staff/billing.html';
  else window.location.href = 'member/home.html';
}

function logout() {
  if (!confirm('ต้องการออกจากระบบใช่หรือไม่?')) return;
  localStorage.removeItem('village_water_user');
  localStorage.removeItem(CACHE_KEY);
  sessionStorage.removeItem(CACHE_KEY);
  sessionStorage.removeItem('village_water_active_session_v6');
  const isSubfolder = window.location.pathname.includes('/admin/') ||
    window.location.pathname.includes('/staff/') ||
    window.location.pathname.includes('/member/') ||
    window.location.pathname.includes('/treasurer/');
  window.location.href = isSubfolder ? '../index.html' : 'index.html';
}

function formatCurrency(num) {
  return parseFloat(num || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function toggleMobileDrawer(show) {
  const drawer = document.getElementById('mobile-more-drawer');
  if (!drawer) return;
  drawer.classList.toggle('hidden', !show);
}

function numberToThaiBahtText(amount) {
  const num = parseFloat(amount || 0).toFixed(2);
  const [intPart, decPart] = num.split('.');
  const digits = ['ศูนย์', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า'];
  const units = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน', 'ล้าน'];

  function readGroup(str) {
    let res = '';
    const len = str.length;
    for (let i = 0; i < len; i++) {
      const n = parseInt(str[i], 10);
      const pos = (len - i - 1) % 6;
      if (n !== 0) {
        if (pos === 1 && n === 1) res += 'สิบ';
        else if (pos === 1 && n === 2) res += 'ยี่สิบ';
        else if (pos === 0 && n === 1 && len > 1 && str[len - 2] !== '0') res += 'เอ็ด';
        else res += digits[n] + units[pos];
      }
      if (pos === 0 && len - i - 1 >= 6) res += 'ล้าน';
    }
    return res;
  }

  let bahtText = parseInt(intPart, 10) === 0 ? 'ศูนย์บาท' : readGroup(intPart) + 'บาท';
  if (decPart === '00') {
    bahtText += 'ถ้วน';
  } else {
    bahtText += readGroup(decPart) + 'สตางค์';
  }
  return '(' + bahtText + ')';
}

function openBeautifulReceipt(bill, village = {}, bank = {}) {
  let modal = document.getElementById('beautiful-receipt-modal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'beautiful-receipt-modal';
    modal.className = 'fixed inset-0 bg-slate-900/70 backdrop-blur-xs hidden items-center justify-center p-3 md:p-6 z-50 overflow-y-auto';
    document.body.appendChild(modal);
  }

  const isPaid = bill.status === 'ชำระแล้ว';
  const docTitle = isPaid ? 'ใบเสร็จรับเงิน / RECEIPT' : 'ใบแจ้งหนี้ค่าน้ำประปา / INVOICE';
  const badgeColor = isPaid ? 'bg-emerald-100 text-emerald-800 border-emerald-300' : 'bg-amber-100 text-amber-800 border-amber-300';
  const watermarkText = isPaid ? 'PAID • ชำระแล้ว' : 'UNPAID • รอชำระเงิน';
  const watermarkColor = isPaid ? 'text-emerald-600' : 'text-amber-600';

  const svcTotal = parseFloat(bill.service_fee || 0) + parseFloat(bill.meter_fee || 0);
  const subTotal = parseFloat(bill.water_cost || 0) + svcTotal;
  const thaiText = numberToThaiBahtText(bill.total_amount);

  modal.innerHTML = `
    <div class="w-full max-w-2xl my-auto">
      <div class="flex justify-between items-center bg-slate-800 text-white px-4 py-3 rounded-t-2xl no-print">
        <span class="text-sm font-semibold">📄 ตัวอย่างเอกสาร (${isPaid ? 'ใบเสร็จรับเงิน' : 'ใบแจ้งหนี้'})</span>
        <div class="flex items-center gap-2">
          <button onclick="window.print()" class="bg-blue-600 hover:bg-blue-500 text-white px-4 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 shadow">
            🖨️ พิมพ์ / บันทึก PDF
          </button>
          <button onclick="closeBeautifulReceipt()" class="bg-slate-700 hover:bg-slate-600 text-slate-200 px-3 py-1.5 rounded-lg text-xs">
            ✕ ปิด
          </button>
        </div>
      </div>

      <div id="receipt-printable" class="receipt-paper bg-white p-6 md:p-8 rounded-b-2xl shadow-2xl border border-slate-200 text-slate-800">
        <div class="receipt-watermark ${watermarkColor}">${watermarkText}</div>

        <div class="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b-2 border-blue-900 pb-5">
          <div class="flex items-center gap-3.5">
            <div class="w-12 h-12 rounded-2xl bg-gradient-to-br from-blue-700 to-cyan-600 text-white flex items-center justify-center text-2xl shadow-md shrink-0">
              💧
            </div>
            <div>
              <h2 class="text-lg md:text-xl font-bold text-blue-950">${village.village_name || 'กิจการประปาหมู่บ้าน'}</h2>
              <p class="text-xs text-slate-500 mt-0.5">${village.address || 'สำนักงานคณะกรรมการบริหารประปาหมู่บ้าน'}</p>
              <p class="text-xs text-slate-500">โทรศัพท์ติดต่อ: ${village.phone || '-'}</p>
            </div>
          </div>
          <div class="sm:text-right">
            <span class="inline-block px-3 py-1 rounded-lg border text-xs font-bold ${badgeColor}">
              ${docTitle}
            </span>
            <p class="text-xs text-slate-500 mt-2">เลขที่เอกสาร: <b class="text-slate-800">${bill.bill_id}</b></p>
            <p class="text-xs text-slate-500">ประจำรอบบิล: <b class="text-blue-700">${bill.billing_month}</b></p>
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 my-5 bg-slate-50 p-4 rounded-xl border border-slate-200/80 text-xs md:text-sm">
          <div class="space-y-1">
            <p class="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">ข้อมูลผู้ใช้น้ำ (Customer)</p>
            <p class="font-bold text-slate-900 text-base">บ้านเลขที่ ${bill.house_no}</p>
            <p class="text-slate-700">ชื่อผู้ใช้น้ำ: <b>${bill.full_name}</b></p>
            <p class="text-slate-500 text-xs">สถานะการชำระ: <b class="${isPaid ? 'text-emerald-700' : 'text-amber-700'}">${bill.status}</b></p>
          </div>
          <div class="sm:border-l sm:pl-4 border-slate-200 space-y-1">
            <p class="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">รายละเอียดมาตรวัดน้ำ (Meter Info)</p>
            <div class="flex justify-between">
              <span class="text-slate-500">เลขมิเตอร์ครั้งก่อน:</span>
              <span class="font-mono font-semibold">${Number(bill.prev_meter || 0).toLocaleString()}</span>
            </div>
            <div class="flex justify-between">
              <span class="text-slate-500">เลขมิเตอร์ครั้งนี้:</span>
              <span class="font-mono font-semibold">${Number(bill.curr_meter || 0).toLocaleString()}</span>
            </div>
            <div class="flex justify-between pt-1 border-t border-slate-200">
              <span class="font-semibold text-blue-900">ปริมาณน้ำที่ใช้สุทธิ:</span>
              <span class="font-bold text-blue-700">${Number(bill.units || 0).toLocaleString()} หน่วย</span>
            </div>
          </div>
        </div>

        <div class="overflow-hidden rounded-xl border border-slate-200 mb-5">
          <table class="w-full text-left border-collapse text-xs md:text-sm">
            <thead>
              <tr class="bg-blue-950 text-white">
                <th class="py-2.5 px-3.5 font-medium">ลำดับ</th>
                <th class="py-2.5 px-3.5 font-medium">รายการค่าใช้จ่าย</th>
                <th class="py-2.5 px-3.5 text-right font-medium">จำนวนเงิน (บาท)</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-200">
              <tr>
                <td class="py-2.5 px-3.5 text-slate-500">1</td>
                <td class="py-2.5 px-3.5">ค่าน้ำประปาประจำรอบบิล ${bill.billing_month} (${bill.units} หน่วย)</td>
                <td class="py-2.5 px-3.5 text-right font-medium">${formatCurrency(bill.water_cost)}</td>
              </tr>
              <tr>
                <td class="py-2.5 px-3.5 text-slate-500">2</td>
                <td class="py-2.5 px-3.5">ค่าบริการรายเดือน และค่ารักษามาตรวัดน้ำ</td>
                <td class="py-2.5 px-3.5 text-right font-medium">${formatCurrency(svcTotal)}</td>
              </tr>
              <tr class="bg-slate-50/70">
                <td colspan="2" class="py-2 px-3.5 text-right text-slate-600">รวมเงินก่อนภาษีมูลค่าเพิ่ม</td>
                <td class="py-2 px-3.5 text-right font-medium">${formatCurrency(subTotal)}</td>
              </tr>
              <tr>
                <td colspan="2" class="py-2 px-3.5 text-right text-slate-600">ภาษีมูลค่าเพิ่ม (VAT)</td>
                <td class="py-2 px-3.5 text-right font-medium">${formatCurrency(bill.vat)}</td>
              </tr>
            </tbody>
            <tfoot>
              <tr class="bg-blue-50 border-t-2 border-blue-900">
                <td colspan="2" class="py-3 px-3.5">
                  <span class="font-bold text-blue-950 block">ยอดเงินรวมสุทธิ (Grand Total)</span>
                  <span class="text-xs text-blue-700 font-medium">${thaiText}</span>
                </td>
                <td class="py-3 px-3.5 text-right text-lg md:text-xl font-bold text-blue-900">
                  ${formatCurrency(bill.total_amount)} ฿
                </td>
              </tr>
            </tfoot>
          </table>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 text-xs text-slate-600">
          <div class="bg-slate-50 p-3.5 rounded-xl border border-slate-200/80">
            ${isPaid ? `
              <p class="font-bold text-emerald-800 mb-1">✅ บันทึกการรับชำระเงินเรียบร้อย</p>
              <p><b>ช่องทางชำระ:</b> ${bill.payment_method || 'โอนเงินผ่านธนาคาร'}</p>
              <p><b>วันที่-เวลาชำระ:</b> ${bill.paid_date || '-'}</p>
              <p class="text-[11px] text-slate-400 mt-1">${village.bill_header || 'ขอบคุณที่ชำระค่าน้ำตรงเวลา'}</p>
            ` : `
              <p class="font-bold text-blue-900 mb-1">🏦 ช่องทางโอนชำระค่าน้ำประปา</p>
              <p><b>ธนาคาร:</b> ${bank.bank_name || '-'}</p>
              <p><b>เลขที่บัญชี:</b> ${bank.account_no || '-'}</p>
              <p><b>ชื่อบัญชี:</b> ${bank.account_name || '-'}</p>
            `}
          </div>
          <div class="flex flex-col justify-between items-center text-center p-3">
            <div class="w-full pt-5 border-b border-dashed border-slate-400"></div>
            <p class="mt-1.5 font-medium text-slate-700">(${bill.created_by || 'เจ้าหน้าที่การเงิน / ผู้รับเงิน'})</p>
            <p class="text-[11px] text-slate-400">ผู้จัดทำเอกสาร / ผู้รับเงิน</p>
          </div>
        </div>
      </div>
    </div>
  `;

  modal.classList.replace('hidden', 'flex');
}

function closeBeautifulReceipt() {
  const modal = document.getElementById('beautiful-receipt-modal');
  if (modal) modal.classList.replace('flex', 'hidden');
}
