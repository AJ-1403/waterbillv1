// *** นำ URL จากการ Deploy Google Apps Script มาใส่ที่นี่ ***
const API_URL = 'https://script.google.com/macros/s/AKfycbz3LdOuSh-5GX_PXTWgxR8jPyfvI-CNc_glo4zsx6gERo_4-d_7Y-7RlBTf5adRim3Arg/exec';
const CACHE_KEY = 'village_water_cache_v3';

// ลงทะเบียน PWA Service Worker
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    const isSub = window.location.pathname.includes('/admin/') ||
      window.location.pathname.includes('/staff/') ||
      window.location.pathname.includes('/member/');
    navigator.serviceWorker.register(isSub ? '../sw.js' : './sw.js').catch(() => { });
  });
}

// ตรวจสอบและแสดงปุ่มติดตั้งแอป PWA (รองรับทั้ง Android Chrome และ iOS Safari)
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
  try {
    const res = await fetch(API_URL, {
      method: 'POST',
      body: JSON.stringify({ action, ...payload })
    });
    const data = await res.json();
    if (options.showLoader && !options.silent) toggleLoader(false);

    if (['saveUser', 'deleteUser', 'saveBank', 'saveVillage', 'saveRates', 'saveBill', 'deleteBill', 'payBill', 'approveBill'].includes(action)) {
      localStorage.removeItem(CACHE_KEY);
      sessionStorage.removeItem(CACHE_KEY);
    }
    return data;
  } catch (err) {
    if (options.showLoader && !options.silent) toggleLoader(false);
    if (!options.silent) {
      alert('ไม่สามารถเชื่อมต่อ API ได้ กรุณาตรวจสอบ API_URL ในไฟล์ assets/js/config.js');
    }
    console.error(err);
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
  else if (role === 'staff') window.location.href = 'staff/billing.html';
  else window.location.href = 'member/home.html';
}

function logout() {
  if (!confirm('ต้องการออกจากระบบใช่หรือไม่?')) return;
  localStorage.removeItem('village_water_user');
  localStorage.removeItem(CACHE_KEY);
  sessionStorage.removeItem(CACHE_KEY);
  const isSubfolder = window.location.pathname.includes('/admin/') ||
    window.location.pathname.includes('/staff/') ||
    window.location.pathname.includes('/member/');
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
