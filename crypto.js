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
  if (!userObj) {
    sessionStorage.removeItem(STORAGE_KEY_SESSION);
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

  const defaultPassHash = await sha256Hash('1234');
  appState = {
    village: {
      name: 'การประปาหมู่บ้านสุขสันต์ หมู่ที่ 6',
      address: '99 หมู่ 5 ต.บ้านใหม่ อ.เมือง จ.ปทุมธานี 12000',
      phone: '02-999-5544',
      billFooter: 'กรุณาชำระค่าน้ำภายในวันที่ 15 ของทุกเดือน หากเกินกำหนดจะดำเนินการงดจ่ายน้ำชั่วคราว'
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
      { id: 'U001', username: 'admin', passwordHash: defaultPassHash, fullName: 'นายสมชาย ใจดี', role: 'admin', position: 'ประธานคณะกรรมการ / ผู้ดูแลระบบ', active: true },
      { id: 'U002', username: 'treasurer', passwordHash: defaultPassHash, fullName: 'นางสาวกานดา รักษาทรัพย์', role: 'treasurer', position: 'เหรัญญิกหมู่บ้าน', active: true },
      { id: 'U003', username: 'staff', passwordHash: defaultPassHash, fullName: 'นายมานะ ขยันจด', role: 'staff', position: 'พนักงานจดมิเตอร์และออกบิล', active: true },
      { id: 'U004', username: 'staff2', passwordHash: defaultPassHash, fullName: 'นายสมปอง บริการไว', role: 'staff', position: 'เจ้าหน้าที่เก็บเงินภาคสนาม', active: true }
    ],
    members: [
      { id: 'M001', houseNo: '99/1', username: '99/1', passwordHash: defaultPassHash, fullName: 'นายประสิทธิ์ มั่งมี', phone: '081-234-5678', lastMeter: 1245, status: 'ปกติ' },
      { id: 'M002', houseNo: '99/2', username: '99/2', passwordHash: defaultPassHash, fullName: 'นางสมหญิง จริงใจ', phone: '089-876-5432', lastMeter: 980, status: 'ปกติ' },
      { id: 'M003', houseNo: '99/3', username: '99/3', passwordHash: defaultPassHash, fullName: 'นายวิชัย ก้าวหน้า', phone: '086-111-2233', lastMeter: 1510, status: 'ปกติ' },
      { id: 'M004', houseNo: '99/4', username: '99/4', passwordHash: defaultPassHash, fullName: 'นางสาวนภา สดใส', phone: '082-444-5566', lastMeter: 740, status: 'ปกติ' },
      { id: 'M005', houseNo: '99/5', username: '99/5', passwordHash: defaultPassHash, fullName: 'นายธนากร รุ่งเรือง', phone: '085-777-8899', lastMeter: 2115, status: 'ปกติ' }
    ],
    bills: [
      {
        billId: 'BILL-256910-001',
        billingMonth: '10/2569',
        houseNo: '99/1',
        memberName: 'นายประสิทธิ์ มั่งมี',
        prevMeter: 1220,
        currMeter: 1245,
        units: 25,
        waterCost: 200.0,
        serviceFee: 25.0,
        vat: 15.75,
        totalAmount: 240.75,
        status: 'ชำระแล้ว',
        paymentMethod: 'โอนเงิน',
        paidDate: '05/11/2569 09:30',
        issuedBy: 'นายมานะ ขยันจด',
        collectedBy: 'โอนเข้าบัญชีหมู่บ้าน',
        verifiedBy: 'นางสาวกานดา รักษาทรัพย์',
        slipRef: 'REF-KTB-8849201'
      },
      {
        billId: 'BILL-256910-002',
        billingMonth: '10/2569',
        houseNo: '99/2',
        memberName: 'นางสมหญิง จริงใจ',
        prevMeter: 962,
        currMeter: 980,
        units: 18,
        waterCost: 144.0,
        serviceFee: 25.0,
        vat: 11.83,
        totalAmount: 180.83,
        status: 'ชำระแล้ว',
        paymentMethod: 'เงินสด',
        paidDate: '06/11/2569 14:15',
        issuedBy: 'นายมานะ ขยันจด',
        collectedBy: 'นายมานะ ขยันจด',
        verifiedBy: 'นางสาวกานดา รักษาทรัพย์',
        slipRef: ''
      },
      {
        billId: 'BILL-256911-001',
        billingMonth: '11/2569',
        houseNo: '99/3',
        memberName: 'นายวิชัย ก้าวหน้า',
        prevMeter: 1480,
        currMeter: 1510,
        units: 30,
        waterCost: 240.0,
        serviceFee: 25.0,
        vat: 18.55,
        totalAmount: 283.55,
        status: 'รอตรวจสอบ',
        paymentMethod: 'โอนเงิน',
        paidDate: '28/11/2569 18:45',
        issuedBy: 'นายสมปอง บริการไว',
        collectedBy: 'โอนเข้าบัญชีหมู่บ้าน',
        verifiedBy: '',
        slipRef: 'REF-KTB-9920144'
      },
      {
        billId: 'BILL-256911-002',
        billingMonth: '11/2569',
        houseNo: '99/4',
        memberName: 'นางสาวนภา สดใส',
        prevMeter: 725,
        currMeter: 740,
        units: 15,
        waterCost: 120.0,
        serviceFee: 25.0,
        vat: 10.15,
        totalAmount: 155.15,
        status: 'ชำระแล้ว',
        paymentMethod: 'เงินสด',
        paidDate: '27/11/2569 10:20',
        issuedBy: 'นายสมปอง บริการไว',
        collectedBy: 'นายสมปอง บริการไว',
        verifiedBy: '',
        slipRef: ''
      },
      {
        billId: 'BILL-256911-003',
        billingMonth: '11/2569',
        houseNo: '99/5',
        memberName: 'นายธนากร รุ่งเรือง',
        prevMeter: 2075,
        currMeter: 2115,
        units: 40,
        waterCost: 320.0,
        serviceFee: 25.0,
        vat: 24.15,
        totalAmount: 369.15,
        status: 'รอชำระเงิน',
        paymentMethod: '',
        paidDate: '',
        issuedBy: 'นายมานะ ขยันจด',
        collectedBy: '',
        verifiedBy: '',
        slipRef: ''
      }
    ],
    remittances: [
      {
        id: 'REM-001',
        date: '07/11/2569 16:00',
        collectorName: 'นายมานะ ขยันจด',
        amount: 180.83,
        note: 'นำส่งเงินสดค่าประปารอบ 10/2569 บ้าน 99/2',
        status: 'รับยอดแล้ว',
        receivedBy: 'นางสาวกานดา รักษาทรัพย์'
      }
    ],
    otherTransactions: [
      { id: 'TRX-001', date: '10/11/2569', type: 'รายจ่าย', category: 'ค่าไฟฟ้าปั๊มน้ำบาดาล', amount: 1250.0, note: 'บิลค่าไฟฟ้าการไฟฟ้าส่วนภูมิภาค', recordedBy: 'นางสาวกานดา รักษาทรัพย์' },
      { id: 'TRX-002', date: '15/11/2569', type: 'รายจ่าย', category: 'ซื้อท่อ PVC และข้อต่อซ่อมท่อแตก', amount: 480.0, note: 'ซ่อมท่อเมนซอย 2', recordedBy: 'นางสาวกานดา รักษาทรัพย์' },
      { id: 'TRX-003', date: '20/11/2569', type: 'รายรับ', category: 'ค่าธรรมเนียมขอติดตั้งมิเตอร์ใหม่', amount: 1500.0, note: 'บ้านเลขที่ 99/12', recordedBy: 'นางสาวกานดา รักษาทรัพย์' }
    ],
    reconciliations: [
      {
        id: 'REC-001',
        date: '25/11/2569 17:00',
        systemBalance: 346.73,
        countedCash: 155.15,
        bankBalance: 191.58,
        diff: 0.0,
        note: 'ตรวจนับเงินสดในลิ้นชักและยอดสมุดบัญชีธนาคารตรงกันครบถ้วน',
        auditor: 'นางสาวกานดา รักษาทรัพย์'
      }
    ],
    auditLogs: [
      { id: 'LOG-001', timestamp: '29/11/2569 08:00:00', actor: 'ระบบความปลอดภัย', action: 'เริ่มต้นระบบเข้ารหัส', detail: 'เปิดใช้งาน AES-GCM-256 และ SHA-256 เรียบร้อย', status: 'สำเร็จ' }
    ]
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


async function syncFromCloudIfAvailable() {
  if (typeof apiCall !== 'function') return false;
  try {
    const res = await apiCall('getAllData', {}, { showLoader: false, silent: true });
    if (res && res.status === 'success' && Array.isArray(res.bills) && res.bills.length > 0) {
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
      await saveEncryptedState();
      return true;
    }
  } catch (e) {}
  return false;
}

async function syncBillApprovalToCloud(billId, status, paymentMethod) {
  if (typeof apiCall !== 'function') return;
  try {
    await apiCall('approveBill', { bill_id: billId, status, payment_method: paymentMethod }, { showLoader: false, silent: true });
  } catch (e) {}
}
