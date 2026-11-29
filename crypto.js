/* =========================================================================
   CRYPTO.JS — Web Crypto API (AES-GCM 256-bit + SHA-256) & Shared Vault State
========================================================================= */
const STORAGE_KEY_ENCRYPTED = 'village_water_secure_vault_v6';
const STORAGE_KEY_SESSION = 'village_water_active_session_v6';
const STORAGE_KEY_THEME = 'village_water_theme_v6';
const SYSTEM_SALT = 'VILLAGE_WATER_SECURE_SALT_2026_TH';

let sessionCryptoKey = null;
let currentUser = null;
let appState = null;

async function sha256Hash(plainText) {
  const encoder = new TextEncoder();
  const data = encoder.encode(SYSTEM_SALT + ':' + String(plainText));
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function getVaultAesKey() {
  if (sessionCryptoKey) return sessionCryptoKey;
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode('VILLAGE_WATER_MASTER_VAULT_SECRET_KEY_256'),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );
  sessionCryptoKey = await crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: encoder.encode(SYSTEM_SALT),
      iterations: 100000,
      hash: 'SHA-256'
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
  return sessionCryptoKey;
}

async function saveEncryptedState() {
  try {
    const key = await getVaultAesKey();
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encoder = new TextEncoder();
    const encodedData = encoder.encode(JSON.stringify(appState));
    const encryptedBuffer = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encodedData);

    const payload = {
      alg: 'AES-GCM-256',
      iv: Array.from(iv),
      ciphertext: Array.from(new Uint8Array(encryptedBuffer)),
      updatedAt: new Date().toISOString()
    };
    localStorage.setItem(STORAGE_KEY_ENCRYPTED, JSON.stringify(payload));
  } catch (err) {
    console.error('Encryption error:', err);
  }
}

async function loadEncryptedState() {
  const raw = localStorage.getItem(STORAGE_KEY_ENCRYPTED);
  if (!raw) return null;
  try {
    const payload = JSON.parse(raw);
    const key = await getVaultAesKey();
    const iv = new Uint8Array(payload.iv);
    const ciphertext = new Uint8Array(payload.ciphertext);
    const decryptedBuffer = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
    const decoder = new TextDecoder();
    return JSON.parse(decoder.decode(decryptedBuffer));
  } catch (err) {
    console.error('Decryption error:', err);
    return null;
  }
}

async function saveEncryptedSession(userObj) {
  currentUser = userObj;
  // เผย currentUser ไว้ที่ window ให้ config.js และไฟล์อื่นๆ อ่านได้ทันที
  window.currentUser = userObj;
  if (!userObj) {
    sessionStorage.removeItem(STORAGE_KEY_SESSION);
    localStorage.removeItem('village_water_user');
    return;
  }
  const key = await getVaultAesKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(JSON.stringify(userObj));
  const encryptedBuffer = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);
  sessionStorage.setItem(
    STORAGE_KEY_SESSION,
    JSON.stringify({
      iv: Array.from(iv),
      ciphertext: Array.from(new Uint8Array(encryptedBuffer))
    })
  );
  // เขียนลง localStorage ด้วยเพื่อให้ config.js getCurrentUser() อ่านได้ถูกต้อง (เข้ารหัสรหัสผ่านแล้วไม่มีใน object นี้อยู่แล้ว)
  localStorage.setItem('village_water_user', JSON.stringify(userObj));
}

async function loadEncryptedSession() {
  const raw = sessionStorage.getItem(STORAGE_KEY_SESSION);
  if (!raw) return null;
  try {
    const payload = JSON.parse(raw);
    const key = await getVaultAesKey();
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: new Uint8Array(payload.iv) },
      key,
      new Uint8Array(payload.ciphertext)
    );
    currentUser = JSON.parse(new TextDecoder().decode(decrypted));
    return currentUser;
  } catch (e) {
    return null;
  }
}

function getRoleLabel(role) {
  const map = {
    admin: 'ผู้ดูแลระบบ (Admin)',
    treasurer: 'เหรัญญิก (Treasurer)',
    staff: 'พนักงานออกบิล (Staff)',
    member: 'สมาชิกผู้ใช้น้ำ (Member)'
  };
  return map[role] || role;
}

async function recordAuditLog(action, detail, status = 'สำเร็จ') {
  if (!appState) return;
  const now = new Date();
  const timestamp = now.toLocaleDateString('th-TH') + ' ' + now.toLocaleTimeString('th-TH');
  appState.auditLogs.unshift({
    id: 'LOG-' + Date.now(),
    timestamp,
    actor: currentUser ? `${currentUser.fullName} (${getRoleLabel(currentUser.role)})` : 'ระบบ / ผู้เยี่ยมชม',
    action,
    detail,
    status
  });
  if (appState.auditLogs.length > 150) appState.auditLogs.pop();
  await saveEncryptedState();
}

async function initializeSystemData() {
  const existing = await loadEncryptedState();
  if (existing) {
    appState = existing;
    return;
  }

  // ระบบจริง: เริ่มต้นด้วยข้อมูลต้นทุนต่ำสุด มีเฉพาะบัญชี admin bootstrap
  // เพื่อให้เข้าไปตั้งค่าระบบได้ครั้งแรก หลังจากนั้นให้เพิ่มผู้ใช้จริงผ่านหน้า "จัดการผู้ใช้งานและสิทธิ์"
  const defaultPassHash = await sha256Hash('1234');
  appState = {
    village: {
      name: 'การประปาหมู่บ้าน',
      address: '',
      phone: '',
      billFooter: 'กรุณาชำระค่าน้ำภายในวันที่ 15 ของทุกเดือน'
    },
    rates: {
      pricePerUnit: 8.0,
      serviceFee: 15.0,
      meterFee: 10.0,
      vatPercent: 7.0
    },
    bank: {
      bankName: 'ธนาคารกรุงไทย (Krungthai)',
      accountName: 'กองทุนประปาหมู่บ้านสุขสันต์ หมู่ 5',
      accountNo: '123-4-56789-0'
    },
    security: {
      timeoutMinutes: 15,
      encryptionMode: 'AES-GCM-256 + SHA-256'
    },
    users: [
      { id: 'ADMIN-001', username: 'admin', passwordHash: defaultPassHash, fullName: 'ผู้ดูแลระบบ', role: 'admin', position: 'ผู้ดูแลระบบหลัก', active: true }
    ],
    members: [],
    bills: [],
    remittances: [],
    otherTransactions: [],
    reconciliations: [],
    auditLogs: []
  };

  await saveEncryptedState();
}

/* Theme Helper */
const THEME_PRESETS = [
  { name: 'สีน้ำเงินมาตรฐาน (Classic Blue)', hex: '#1d4ed8' },
  { name: 'สีเขียวมรกต (Emerald Green)', hex: '#059669' },
  { name: 'สีน้ำเงินกรมท่า (Deep Navy)', hex: '#0f172a' },
  { name: 'สีม่วงรอยัล (Royal Purple)', hex: '#7c3aed' },
  { name: 'สีส้มอำพัน (Vibrant Orange)', hex: '#ea580c' },
  { name: 'สีฟ้าครามน้ำทะเล (Ocean Cyan)', hex: '#0284c7' }
];

function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  const num = parseInt(clean, 16);
  return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
}

function darkenHex(hex, percent) {
  const { r, g, b } = hexToRgb(hex);
  const f = 1 - percent / 100;
  const nr = Math.max(0, Math.round(r * f));
  const ng = Math.max(0, Math.round(g * f));
  const nb = Math.max(0, Math.round(b * f));
  return '#' + [nr, ng, nb].map((x) => x.toString(16).padStart(2, '0')).join('');
}

function applyThemeColor(hexColor, save = true) {
  if (!/^#[0-9A-Fa-f]{6}$/.test(hexColor)) return;
  const { r, g, b } = hexToRgb(hexColor);
  const hoverHex = darkenHex(hexColor, 15);
  const root = document.documentElement;
  root.style.setProperty('--primary', hexColor);
  root.style.setProperty('--primary-hover', hoverHex);
  root.style.setProperty('--primary-light', `rgba(${r}, ${g}, ${b}, 0.1)`);
  root.style.setProperty('--primary-border', `rgba(${r}, ${g}, ${b}, 0.3)`);
  root.style.setProperty('--primary-text', hoverHex);
  if (save) localStorage.setItem(STORAGE_KEY_THEME, hexColor);
}

function loadSavedTheme() {
  const saved = localStorage.getItem(STORAGE_KEY_THEME) || '#1d4ed8';
  applyThemeColor(saved, false);
}

function formatMoney(val) {
  return Number(val || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const colors = { success: 'bg-emerald-600 text-white', error: 'bg-red-600 text-white', info: 'bg-slate-800 text-white' };
  const icons = { success: 'fa-circle-check', error: 'fa-circle-exclamation', info: 'fa-circle-info' };
  const toast = document.createElement('div');
  toast.className = `${colors[type]} px-4 py-3 rounded-xl shadow-xl text-xs font-medium flex items-center gap-2.5 pointer-events-auto transition-all duration-300`;
  toast.innerHTML = `<i class="fa-solid ${icons[type]} text-sm"></i><span>${message}</span>`;
  container.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    setTimeout(() => toast.remove(), 300);
  }, 3200);
}

function openModal(htmlContent, maxWidthClass = 'max-w-2xl') {
  const modal = document.getElementById('global-modal');
  const box = document.getElementById('global-modal-box');
  box.className = `bg-white rounded-2xl shadow-2xl w-full ${maxWidthClass} overflow-hidden my-auto`;
  box.innerHTML = htmlContent;
  modal.classList.remove('hidden');
  modal.classList.add('flex');
}

function closeModal() {
  const modal = document.getElementById('global-modal');
  modal.classList.add('hidden');
  modal.classList.remove('flex');
}


function toCamelCase(obj) {
  const result = {};
  for (const [key, val] of Object.entries(obj)) {
    // แปลง snake_case → camelCase เช่น member_id → memberId, full_name → fullName
    let camelKey = key.replace(/([-_][a-z])/g, (m) => m.toUpperCase().replace(/[-_]/g, ''));
    // ถ้า key ว่างหรือมีตัวอักษรพิเศษ ให้ใช้ key เดิม
    if (!camelKey) camelKey = key;
    result[camelKey] = val;
  }
  return result;
}

async function syncFromCloudIfAvailable() {
  if (typeof apiCall !== 'function') return false;
  try {
    const res = await apiCall('getAllData', {}, { showLoader: false, silent: true });
    if (!res) {
      console.warn('syncFromCloud: API คืนค่า null (อาจไม่มีการเชื่อมต่ออินเทอร์เน็ต)');
      return false;
    }
    if (res.status !== 'success') {
      console.warn('syncFromCloud: API คืน error:', res.message);
      return false;
    }

    // โหลดข้อมูลตั้งค่าหมู่บ้าน
    if (res.village && res.village.village_name) {
      appState.village.name = res.village.village_name;
      appState.village.address = res.village.address || appState.village.address;
      appState.village.phone = res.village.phone || appState.village.phone;
      appState.village.billFooter = res.village.bill_header || appState.village.billFooter;
    }
    if (res.bank && res.bank.bank_name) {
      appState.bank.bankName = res.bank.bank_name;
      appState.bank.accountName = res.bank.account_name || appState.bank.accountName;
      appState.bank.accountNo = res.bank.account_no || appState.bank.accountNo;
    }
    if (res.rates && res.rates.price_per_unit !== undefined) {
      appState.rates.pricePerUnit = Number(res.rates.price_per_unit);
      appState.rates.serviceFee = Number(res.rates.service_fee || 0);
      appState.rates.meterFee = Number(res.rates.meter_fee || 0);
      appState.rates.vatPercent = Number(res.rates.vat_percent || 7);
    }

    // โหลดข้อมูลหลักจาก Google Sheet (แปลง snake_case → camelCase)
    if (Array.isArray(res.users)) appState.users = res.users.map(toCamelCase);
    if (Array.isArray(res.members)) appState.members = res.members.map(toCamelCase);
    if (Array.isArray(res.bills)) appState.bills = res.bills.map(toCamelCase);
    if (Array.isArray(res.remittances)) appState.remittances = res.remittances.map(toCamelCase);
    if (Array.isArray(res.otherTransactions)) appState.otherTransactions = res.otherTransactions.map(toCamelCase);

    console.log('syncFromCloud: โหลดข้อมูลแล้ว → users:', appState.users.length, 'members:', appState.members.length, 'bills:', appState.bills.length);

    await saveEncryptedState();
    return true;
  } catch (e) {
    console.error('syncFromCloud error:', e);
    return false;
  }
}

async function syncBillApprovalToCloud(billId, status, paymentMethod) {
  if (typeof apiCall !== 'function') return;
  try {
    await apiCall('approveBill', { bill_id: billId, status, payment_method: paymentMethod }, { showLoader: false, silent: true });
  } catch (e) {}
}
