/* Water Bill API adapter. Configure the deployed Apps Script URL here. */
const WATER_API_URL = String(window.WATER_API_URL || '').trim();
const WATER_SESSION_KEY = 'water_v5_session_token';

const WATER_LOADING_LABELS = {
  login: ['กำลังเข้าสู่ระบบ', 'กำลังตรวจสอบบัญชีผู้ใช้'],
  getAllData: ['กำลังโหลดข้อมูล', 'กำลังดึงข้อมูลล่าสุด'],
  readMeterImage: ['กำลังอ่านเลขมิเตอร์', 'กำลังประมวลผลภาพจากกล้อง'],
  saveUser: ['กำลังบันทึกผู้ใช้งาน', 'กำลังบันทึกบัญชีและสิทธิ์'],
  deleteUser: ['กำลังลบบัญชีผู้ใช้งาน', 'กำลังปรับปรุงทะเบียนบัญชี'],
  resetPassword: ['กำลังรีเซ็ตรหัสผ่าน', 'กำลังบันทึกรหัสผ่านใหม่'],
  saveBill: ['กำลังบันทึกและออกบิล', 'กำลังบันทึกเลขมิเตอร์และใบแจ้งหนี้'],
  deleteBill: ['กำลังลบใบแจ้งหนี้', 'กำลังปรับปรุงประวัติบิล'],
  payBill: ['กำลังส่งข้อมูลชำระเงิน', 'กำลังบันทึกการแจ้งชำระ'],
  approveBill: ['กำลังปรับปรุงสถานะบิล', 'กำลังบันทึกผลตรวจสอบการชำระเงิน'],
  saveFinanceRecord: ['กำลังบันทึกรายการการเงิน', 'กำลังบันทึกข้อมูลการเงิน'],
  saveRates: ['กำลังบันทึกอัตราค่าน้ำ', 'กำลังปรับปรุงอัตราค่าบริการ'],
  saveVillage: ['กำลังบันทึกข้อมูลหมู่บ้าน', 'กำลังปรับปรุงข้อมูลหัวบิล'],
  saveBank: ['กำลังบันทึกบัญชีรับชำระ', 'กำลังปรับปรุงข้อมูลบัญชี'],
  logout: ['กำลังออกจากระบบ', 'กำลังปิดเซสชันอย่างปลอดภัย']
};
let waterLoadingCount = 0;
let waterLoadingTitle = '';
let waterLoadingDetail = '';
let waterLoadingVariant = 'spinner';

function showWaterLoading(action, options = {}) {
  const copy = WATER_LOADING_LABELS[action] || ['กำลังดำเนินการ', 'กำลังติดต่อระบบ กรุณารอสักครู่'];
  waterLoadingCount += 1;
  if (waterLoadingCount === 1) {
    waterLoadingTitle = copy[0];
    waterLoadingDetail = copy[1];
    waterLoadingVariant = options.variant || 'spinner';
  }
  let modal = document.getElementById('water-loading-dialog');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'water-loading-dialog';
    modal.className = 'water-loading-overlay';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-live', 'polite');
    modal.setAttribute('aria-label', 'สถานะการทำงาน');
    modal.innerHTML = '<div class="water-loading-card"><div class="water-loading-mascot" aria-hidden="true"><i class="fa-solid fa-droplet"></i></div><div class="water-loading-ring" aria-hidden="true"></div><h2 id="water-loading-title"></h2><p id="water-loading-detail"></p><div id="water-loading-stepper" class="water-loading-stepper" hidden><div class="water-loading-step" data-step="1"><span>1</span><small>ตรวจสอบบัญชี</small></div><i></i><div class="water-loading-step" data-step="2"><span>2</span><small>โหลดข้อมูล</small></div><i></i><div class="water-loading-step" data-step="3"><span>3</span><small>เตรียมหน้าหลัก</small></div></div><div class="water-loading-progress"><span id="water-loading-progress-bar"></span></div><span class="water-loading-footnote">กรุณารอสักครู่</span></div>';
    document.body.appendChild(modal);
  }
  const stepper = document.getElementById('water-loading-stepper');
  stepper.hidden = waterLoadingVariant !== 'stepper';
  document.getElementById('water-loading-title').textContent = waterLoadingTitle;
  document.getElementById('water-loading-detail').textContent = waterLoadingDetail;
  document.getElementById('water-loading-progress-bar').style.width = options.step ? (options.step * 33.333) + '%' : '18%';
  if (waterLoadingVariant === 'stepper') updateWaterLoadingStep(options.step || 1);
  modal.setAttribute('aria-hidden', 'false');
  document.querySelectorAll('#login-screen, #app-shell').forEach((surface) => { surface.inert = true; surface.setAttribute('aria-busy', 'true'); });
  modal.classList.add('is-visible');
}

function updateWaterLoadingStep(step, detail) {
  const modal = document.getElementById('water-loading-dialog');
  if (!modal) return;
  const steps = modal.querySelectorAll('.water-loading-step');
  steps.forEach((node) => {
    const n = Number(node.dataset.step);
    node.classList.toggle('is-active', n === step);
    node.classList.toggle('is-complete', n < step);
  });
  const bar = document.getElementById('water-loading-progress-bar');
  if (bar) bar.style.width = (step * 33.333) + '%';
  if (detail) document.getElementById('water-loading-detail').textContent = detail;
}

function hideWaterLoading() {
  waterLoadingCount = Math.max(0, waterLoadingCount - 1);
  if (waterLoadingCount === 0) {
    const modal = document.getElementById('water-loading-dialog');
    if (modal) {
      modal.classList.remove('is-visible');
      modal.setAttribute('aria-hidden', 'true');
      document.querySelectorAll('#login-screen, #app-shell').forEach((surface) => { surface.inert = false; surface.removeAttribute('aria-busy'); });
    }
  }
}

function waterApiRequest(action, data = {}, token = '') {
  if (!WATER_API_URL || !/^https:\/\/script\.google\.com\/macros\/s\/.+\/exec$/.test(WATER_API_URL)) {
    return Promise.reject(new Error('ยังไม่ได้ตั้งค่า Google Apps Script Web App URL'));
  }
  showWaterLoading(action);
  return fetch(WATER_API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action, session_token: token || sessionStorage.getItem(WATER_SESSION_KEY) || '', ...data })
  }).then(async response => {
    if (!response.ok) throw new Error('API ตอบกลับ HTTP ' + response.status);
    const result = await response.json();
    if (!result || result.status !== 'success') throw new Error(result?.message || 'ไม่สามารถดำเนินการได้');
    return result;
  }).finally(hideWaterLoading);
}

async function waterLogin(username, password) {
  const result = await waterApiRequest('login', { username, password }, '');
  if (!result.session_token || !result.user) throw new Error('API ไม่ส่งข้อมูล Session กลับมา');
  sessionStorage.setItem(WATER_SESSION_KEY, result.session_token);
  return result.user;
}

async function waterLoadData() {
  return waterApiRequest('getAllData');
}

async function waterLogout() {
  try { await waterApiRequest('logout'); } catch (_) {}
  sessionStorage.removeItem(WATER_SESSION_KEY);
}

function waterMapData(data) {
  const users = (data.users || []).map(u => ({
    id: String(u.user_id || ''), userId: String(u.user_id || ''),
    username: String(u.username || u.house_no || ''),
    fullName: String(u.full_name || ''), role: u.role === 'resident' ? 'member' : u.role,
    houseNo: String(u.house_no || ''), phone: String(u.phone || ''),
    meterNo: String(u.meter_no || ''), lastMeter: Number(u.last_meter || 0),
    active: String(u.status || 'active').toLowerCase() !== 'inactive',
    position: u.position || ''
  }));
  const bank = data.bank || {}, village = data.village || {}, rates = data.rates || {};
  const members = users.filter(u => u.role === 'member');
  const bills = (data.bills || []).map(b => ({
    billId: String(b.bill_id || ''), billingMonth: String(b.billing_month || ''),
    houseNo: String(b.house_no || ''), userId: String(b.user_id || ''),
    memberName: String(b.full_name || ''), fullName: String(b.full_name || ''),
    prevMeter: Number(b.prev_meter || 0), currMeter: Number(b.curr_meter || 0),
    units: Number(b.units || 0), waterCost: Number(b.water_cost || 0),
    serviceFee: Number(b.service_fee || 0), meterFee: Number(b.meter_fee || 0),
    vat: Number(b.vat || 0), totalAmount: Number(b.total_amount || 0),
    status: String(b.status || 'รอชำระเงิน'), slipUrl: b.slip_url || '',
    paidDate: b.paid_date || '', paymentMethod: b.payment_method || '', slipRef: b.slip_ref || b.slip_url || '',
    collectedBy: b.collected_by || '', verifiedBy: b.verified_by || '',
    issuedBy: b.created_by || '', createdBy: b.created_by || ''
  }));
  return {
    users: users.filter(u => u.role !== 'member'), members, bills,
    village: { name: village.village_name || '', address: village.address || '',
      phone: village.phone || '', taxId: village.tax_id || '', billFooter: village.bill_header || '' },
    bank: { bankName: bank.bank_name || '', accountName: bank.account_name || '',
      accountNo: bank.account_no || '', qrUrl: bank.qr_url || '' },
    rates: { pricePerUnit: Number(rates.price_per_unit || 0), serviceFee: Number(rates.service_fee || 0),
      vatPercent: Number(rates.vat_percent || 0), meterFee: Number(rates.meter_fee || 0) },
    security: { timeoutMinutes: 15 },
    remittances: (data.remittances || []).map(r => ({ id:r.remittance_id || '', date:r.date || '', collectorName:r.collector_name || '', amount:Number(r.amount || 0), note:r.note || '', status:r.status || '', receivedBy:r.received_by || '' })),
    otherTransactions: (data.other_transactions || []).map(r => ({ id:r.transaction_id || '', date:r.date || '', type:r.type || '', category:r.category || '', amount:Number(r.amount || 0), note:r.note || '', recordedBy:r.recorded_by || '' })),
    reconciliations: (data.reconciliations || []).map(r => ({ id:r.reconciliation_id || '', date:r.date || '', systemBalance:Number(r.system_balance || 0), countedCash:Number(r.counted_cash || 0), bankBalance:Number(r.bank_balance || 0), diff:Number(r.diff || 0), note:r.note || '', auditor:r.auditor || '' })),
    auditLogs: (data.audit_logs || []).map(r => ({ id:r.log_id || '', timestamp:r.timestamp || '', actor:r.actor || '', action:r.action || '', detail:r.detail || '', status:r.status || '' }))
  };
}
