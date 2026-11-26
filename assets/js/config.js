// *** นำ URL จากการ Deploy Google Apps Script มาใส่ที่นี่ ***
const API_URL = 'https://script.google.com/macros/s/AKfycbyz30Je8gNHt14IPEM3FKNo1lkmpsu-IrchLyID1JJ4YFv3kirdBY2r9vcltKTRpO39Fg/exec';

function toggleLoader(show) {
  let loader = document.getElementById('global-loader');
  if (!loader) {
    loader = document.createElement('div');
    loader.id = 'global-loader';
    loader.className = 'fixed inset-0 bg-black bg-opacity-50 z-50 flex items-center justify-center hidden';
    loader.innerHTML = `
      <div class="bg-white p-5 rounded-xl shadow-lg flex items-center space-x-3">
        <div class="animate-spin rounded-full h-7 w-7 border-b-2 border-blue-600"></div>
        <span class="font-medium text-gray-700">กำลังโหลดข้อมูล...</span>
      </div>`;
    document.body.appendChild(loader);
  }
  loader.classList.toggle('hidden', !show);
}

async function apiCall(action, payload = {}) {
  toggleLoader(true);
  try {
    const res = await fetch(API_URL, {
      method: 'POST',
      body: JSON.stringify({ action, ...payload })
    });
    const data = await res.json();
    toggleLoader(false);
    return data;
  } catch (err) {
    toggleLoader(false);
    alert('ไม่สามารถเชื่อมต่อ API ได้ กรุณาตรวจสอบ API_URL ในไฟล์ assets/js/config.js');
    console.error(err);
    return null;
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
  const isSubfolder = window.location.pathname.includes('/admin/') ||
                      window.location.pathname.includes('/staff/') ||
                      window.location.pathname.includes('/member/');
  window.location.href = isSubfolder ? '../index.html' : 'index.html';
}

function formatCurrency(num) {
  return parseFloat(num || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
