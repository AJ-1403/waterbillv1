// *** นำ URL จากการ Deploy Google Apps Script มาใส่ที่นี่ ***
const API_URL = 'https://script.google.com/macros/s/AKfycbxcVpDXdAB2s730RgCwj1yTIjnv_WxQrFimuJOIHqSW16bd-g5ZL8YeE7EAnebMPZjucQ/exec';
const CACHE_KEY = 'village_water_cache_v2';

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

// เรียก API พร้อมระบบ Cache อัจฉริยะ (แสดงข้อมูลทันที ไม่ต้องรอหมุนนาน)
async function apiCall(action, payload = {}, options = { showLoader: true, silent: false }) {
  if (options.showLoader && !options.silent) toggleLoader(true);
  try {
    const res = await fetch(API_URL, {
      method: 'POST',
      body: JSON.stringify({ action, ...payload })
    });
    const data = await res.json();
    if (options.showLoader && !options.silent) toggleLoader(false);

    // ถ้ามีการแก้ไขข้อมูล ให้ล้าง Cache เก่าเพื่อให้รอบถัดไปได้ข้อมูลล่าสุดเสมอ
    if (['saveUser', 'deleteUser', 'saveBank', 'saveVillage', 'saveRates', 'saveBill', 'deleteBill', 'payBill', 'approveBill'].includes(action)) {
      localStorage.removeItem(CACHE_KEY);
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

// ดึงข้อมูลแบบ Instant-Load (แสดงผลจาก Cache ทันที 0ms แล้วอัปเดตข้อมูลใหม่เบื้องหลัง)
async function fetchAppDataFast(onDataReady) {
  const cachedRaw = sessionStorage.getItem(CACHE_KEY) || localStorage.getItem(CACHE_KEY);
  let hasCache = false;

  if (cachedRaw) {
    try {
      const cached = JSON.parse(cachedRaw);
      if (cached && cached.status === 'success') {
        hasCache = true;
        onDataReady(cached, true); // แสดงผลทันทีจาก Cache
      }
    } catch (e) {}
  }

  // ดึงข้อมูลสดจาก Google Sheet เบื้องหลัง (ถ้าไม่มี Cache ให้แสดง Loader)
  const fresh = await apiCall('getAllData', {}, { showLoader: !hasCache, silent: hasCache });
  if (fresh && fresh.status === 'success') {
    const serialized = JSON.stringify(fresh);
    sessionStorage.setItem(CACHE_KEY, serialized);
    localStorage.setItem(CACHE_KEY, serialized);
    onDataReady(fresh, false); // อัปเดตหน้าจอด้วยข้อมูลล่าสุด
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
