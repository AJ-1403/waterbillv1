/* Water Bill API adapter — non-blocking loading feedback.
   - ไม่มี overlay เต็มจอ: ใช้แถบ progress บาง ๆ ด้านบน + ปุ่มที่กดหมุนเอง (disabled กันกดซ้ำ)
   - มี timeout / ข้อความ error ภาษาไทยที่เข้าใจง่าย / แจ้ง error อัตโนมัติ */
const WATER_API_URL = String(window.WATER_API_URL || '').trim();
const WATER_SESSION_KEY = 'water_v5_session_token';
const WATER_API_TIMEOUT_MS = 30000;
const WATER_READ_ACTIONS = ['getAllData', 'getSyncState', 'login', 'logout', 'recordAuditLog', 'getSlip', 'getAttachment', 'listRecovery', 'getPublicInfo'];

let waterPending = 0;
let waterBarTimer = null;
let waterWritesPending = 0;        // จำนวนคำสั่งเขียนข้อมูลที่ยังค้างอยู่
let waterLastWriteVersion = 0;    // เลขเวอร์ชันข้อมูลจากคำสั่งเขียนล่าสุดของเครื่องนี้ (ข้อมูลที่โหลดต้องใหม่อย่างน้อยเท่านี้)
let waterLastWriteAt = 0;          // เวลาที่มีการเขียนข้อมูลล่าสุด (เริ่ม/จบ) ใช้ทิ้งผล refresh ที่อาจเก่ากว่าข้อมูลที่เพิ่งบันทึก
let waterLastClick = { el: null, at: 0 };
let waterDataInflight = null;
let waterAuditQueue = Promise.resolve();

/* ---------- แถบ progress ด้านบน (แสดงเมื่อช้ากว่า 150ms เท่านั้น ไม่กะพริบ) ---------- */
function waterProgressEl() {
  let bar = document.getElementById('water-progress');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'water-progress';
    bar.setAttribute('role', 'progressbar');
    bar.setAttribute('aria-label', 'กำลังติดต่อเซิร์ฟเวอร์');
    document.body.appendChild(bar);
  }
  return bar;
}
function waterProgressStart() {
  waterPending += 1;
  if (waterPending !== 1) return;
  clearTimeout(waterBarTimer);
  waterBarTimer = setTimeout(() => waterProgressEl().classList.add('is-active'), 150);
}
function waterProgressDone() {
  waterPending = Math.max(0, waterPending - 1);
  if (waterPending > 0) return;
  clearTimeout(waterBarTimer);
  const bar = document.getElementById('water-progress');
  if (bar) bar.classList.remove('is-active');
}

/* ---------- ปุ่มที่กด: หมุน + disabled ระหว่างรอ ---------- */
document.addEventListener('click', (e) => {
  const el = e.target && e.target.closest ? e.target.closest('button') : null;
  waterLastClick = { el, at: Date.now() };
}, true);
document.addEventListener('submit', (e) => {
  const el = e.submitter || (e.target && e.target.querySelector ? e.target.querySelector('button[type="submit"], button:not([type])') : null);
  waterLastClick = { el, at: Date.now() };
}, true);

function waterPickBusyButton(opts) {
  if (opts.silent || opts.busyButton === false) return null;
  const btn = opts.busyButton || waterLastClick.el;
  if (!btn || !btn.isConnected || btn.disabled) return null;
  if (!opts.busyButton && Date.now() - waterLastClick.at > 10000) return null;
  return btn;
}
function waterSetBusy(btn, on) {
  if (!btn) return;
  if (on) {
    btn.__wbBusy = (btn.__wbBusy || 0) + 1;
    if (btn.__wbBusy > 1) return;
    btn.__wbWasDisabled = btn.disabled;
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    const spin = document.createElement('span');
    spin.className = 'loading-spinner btn-spinner';
    spin.setAttribute('aria-hidden', 'true');
    btn.insertBefore(spin, btn.firstChild);
    btn.__wbSpinner = spin;
  } else {
    btn.__wbBusy = Math.max(0, (btn.__wbBusy || 1) - 1);
    if (btn.__wbBusy > 0) return;
    btn.disabled = !!btn.__wbWasDisabled;
    btn.removeAttribute('aria-busy');
    if (btn.__wbSpinner) btn.__wbSpinner.remove();
    btn.__wbSpinner = null;
  }
}

/* ---------- ข้อความ error ภาษาไทย ---------- */
function waterFriendlyError(err) {
  if (err && err.name === 'AbortError') return new Error('เซิร์ฟเวอร์ตอบสนองช้าเกินไป กรุณาลองใหม่อีกครั้ง');
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return new Error('ไม่มีการเชื่อมต่ออินเทอร์เน็ต กรุณาตรวจสอบสัญญาณแล้วลองใหม่');
  if (err instanceof TypeError) return new Error('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่');
  return err instanceof Error ? err : new Error(String(err || 'เกิดข้อผิดพลาด'));
}

/* ---------- ตัวเรียก API หลัก ----------
   opts.silent      = true  → ไม่แสดง progress/ปุ่มหมุน/toast (ใช้กับงานเบื้องหลัง)
   opts.toast       = false → ไม่ toast error เอง (ผู้เรียกจัดการข้อความเอง เช่น หน้า login)
   opts.busyButton  = false → ไม่ผูกกับปุ่มที่เพิ่งกด / หรือส่ง element ปุ่มมาโดยตรง
   opts.timeout     = ms                                                                   */
function waterApiRequest(action, data = {}, token = '', opts = {}) {
  if (!WATER_API_URL || !/^https:\/\/script\.google\.com\/macros\/s\/.+\/exec$/.test(WATER_API_URL)) {
    return Promise.reject(new Error('ยังไม่ได้ตั้งค่า Google Apps Script Web App URL'));
  }
  const silent = !!opts.silent;
  const btn = waterPickBusyButton(opts);
  const authToken = token || sessionStorage.getItem(WATER_SESSION_KEY) || '';
  const isWrite = !WATER_READ_ACTIONS.includes(action);
  if (isWrite) { waterWritesPending += 1; waterLastWriteAt = Date.now(); }
  if (!silent) { waterProgressStart(); waterSetBusy(btn, true); }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeout || WATER_API_TIMEOUT_MS);

  return fetch(WATER_API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action, session_token: authToken, ...data }),
    signal: ctrl.signal
  }).then(async (response) => {
    if (!response.ok) throw new Error('API ตอบกลับ HTTP ' + response.status);
    const result = await response.json();
    if (isWrite && result && result.data_version) waterLastWriteVersion = Math.max(waterLastWriteVersion, waterVersionNum(result.data_version));
    if (!result || result.status !== 'success') {
      const err = new Error(result?.message || 'ไม่สามารถดำเนินการได้');
      if (result && result.code) err.code = result.code;
      err.sessionExpired = /Session หมดอายุ/.test(err.message);
      throw err;
    }
    return result;
  }).catch((raw) => {
    const err = waterFriendlyError(raw);
    if (err.sessionExpired && typeof window.onWaterSessionExpired === 'function') window.onWaterSessionExpired();
    else if (!silent && opts.toast !== false && typeof showToast === 'function') { showToast(err.message, 'error'); err.toasted = true; }
    throw err;
  }).finally(() => {
    clearTimeout(timer);
    if (isWrite) { waterWritesPending = Math.max(0, waterWritesPending - 1); waterLastWriteAt = Date.now(); }
    if (!silent) { waterProgressDone(); waterSetBusy(btn, false); }
  });
}

function waterWriteActivitySince(t) { return waterWritesPending > 0 || waterLastWriteAt >= t; }
/* เลขเวอร์ชันรูปแบบ "<ms>-<สุ่ม>" → ใช้เลขหน้าเทียบลำดับ */
function waterVersionNum(v) { return parseInt(String(v || '').split('-')[0], 10) || 0; }
/* ข้อมูลชุดนี้รวมทุกรายการที่เครื่องนี้บันทึกไปแล้วหรือยัง (ใช้ตัดสินว่าจะรับผลโหลดเบื้องหลังได้ไหม) */
function waterSnapshotIncludesOwnWrites(version) {
  if (waterWritesPending > 0) return false;
  return waterVersionNum(version) >= waterLastWriteVersion;
}

/* ล็อกอิน: ขอข้อมูลทั้งหมดมาพร้อมกันในคำขอเดียว (with_data) → เร็วขึ้นหนึ่ง round-trip
   ถ้า Apps Script เป็นเวอร์ชันเก่าที่ไม่ส่ง data กลับมา หน้าเว็บจะโหลดข้อมูลแยกเองตามปกติ */
async function waterLogin(username, password, turnstileToken) {
  const result = await waterApiRequest('login', { username, password, with_data: true, turnstile_token: turnstileToken || '' }, '', { toast: false, busyButton: false });
  if (!result.session_token || !result.user) throw new Error('API ไม่ส่งข้อมูล Session กลับมา');
  sessionStorage.setItem(WATER_SESSION_KEY, result.session_token);
  return { user: result.user, data: result.data || null };
}

/* ชื่อหมู่บ้าน + สีธีมที่ Admin ตั้งไว้ สำหรับหน้า login (ไม่ต้องมี session) — ใช้เป็นการอุ่นเซิร์ฟเวอร์ไปในตัว */
function waterGetPublicInfo() {
  return waterApiRequest('getPublicInfo', {}, '', { silent: true });
}

/* โหลดข้อมูลทั้งหมด: ถ้ากำลังโหลดอยู่ ใช้ request เดิม ไม่ยิงซ้ำ */
function waterLoadData(opts = {}) {
  if (waterDataInflight) return waterDataInflight;
  waterDataInflight = waterApiRequest('getAllData', {}, '', { silent: !!opts.silent, toast: opts.toast, busyButton: false })
    .finally(() => { waterDataInflight = null; });
  return waterDataInflight;
}

/* ออกจากระบบ: เคลียร์ token ทันที แล้วค่อยแจ้งเซิร์ฟเวอร์เบื้องหลัง (ไม่ให้ผู้ใช้ต้องรอ) */
function waterEndSession(auditAction, auditDetail) {
  const token = sessionStorage.getItem(WATER_SESSION_KEY) || '';
  sessionStorage.removeItem(WATER_SESSION_KEY);
  if (!token) return;
  const quiet = { silent: true };
  const audit = auditAction
    ? waterApiRequest('recordAuditLog', { action_name: auditAction, detail: auditDetail || '', log_status: 'สำเร็จ' }, token, quiet).catch(() => {})
    : Promise.resolve();
  audit.then(() => waterApiRequest('logout', {}, token, quiet)).catch(() => {});
}
function waterLogout() { waterEndSession(); return Promise.resolve(); }

/* Audit log: ส่งเบื้องหลังทีละรายการ ไม่บล็อกหน้าจอและไม่ทำให้ผู้ใช้ต้องรอเพิ่ม */
function waterQueueAudit(payload) {
  const token = sessionStorage.getItem(WATER_SESSION_KEY) || '';
  waterAuditQueue = waterAuditQueue
    .then(() => waterApiRequest('recordAuditLog', payload, token, { silent: true }))
    .catch((error) => console.warn('ไม่สามารถบันทึก Audit Log บน Google Sheets ได้:', error));
  return waterAuditQueue;
}

/* ตัดอักขระที่ใช้โจมตีแบบ XSS ออกจากข้อความที่มาจากชีต (<  >  "  `  \) ก่อนนำไปแสดงบนหน้าเว็บ
   ชื่อ/ที่อยู่/หมายเหตุที่พิมพ์เข้ามาจึงไม่สามารถแทรก HTML หรือสคริปต์ได้ */
function waterDeepClean(value) {
  if (typeof value === 'string') return value.replace(/[<>"`\\]/g, '');
  if (Array.isArray(value)) return value.map(waterDeepClean);
  if (value && typeof value === 'object') { const out = {}; Object.keys(value).forEach((k) => { out[k] = waterDeepClean(value[k]); }); return out; }
  return value;
}

/* ตัวเลขจากชีตอาจมีจุลภาคคั่นหลักพัน (เช่น "1,250.00") → แปลงให้ถูกต้อง ไม่กลายเป็น NaN/0 */
function waterNum(v) {
  if (typeof v === 'number') return isFinite(v) ? v : 0;
  const n = Number(String(v ?? '').replace(/,/g, '').trim());
  return isFinite(n) ? n : 0;
}

/* สวิตช์ระบบจากเซิร์ฟเวอร์ (ใช้ร่วมกับการซิงก์เรียลไทม์ใน views-v71.js) */
function mapSettings(s) {
  s = s || {};
  const on = (v, def) => (v === undefined || v === null || v === '' ? def : v === true || String(v) === 'true');
  return {
    transferEnabled: on(s.transfer_enabled, true),
    billingEnabled: on(s.billing_enabled, true),
    billingAutoClose: on(s.billing_auto_close, false),
    billerCanCollect: on(s.biller_can_collect, false),
    closedCycles: Array.isArray(s.closed_cycles) ? s.closed_cycles.map(String) : []
  };
}

function waterMapRate(r) {
  r = r || {};
  return { id: String(r.rate_id || ''), effectiveCycle: String(r.effective_cycle || ''),
    pricePerUnit: waterNum(r.price_per_unit), serviceFee: waterNum(r.service_fee),
    meterFee: waterNum(r.meter_fee), vatPercent: waterNum(r.vat_percent),
    note: String(r.note || ''), createdBy: String(r.created_by || ''), createdAt: String(r.created_at || '') };
}

function waterMapData(data) {
  data = waterDeepClean(data);
  const num = waterNum;
  const users = (data.users || []).map(u => ({
    id: String(u.user_id || ''), userId: String(u.user_id || ''),
    username: String(u.username || u.house_no || ''),
    fullName: String(u.full_name || ''), role: u.role === 'resident' ? 'member' : u.role,
    houseNo: String(u.house_no || ''), phone: String(u.phone || ''),
    meterNo: String(u.meter_no || ''), lastMeter: num(u.last_meter),
    status: String(u.status || 'active').toLowerCase(),
    active: String(u.status || 'active').toLowerCase() !== 'inactive',
    position: String(u.position || '')
  }));
  const bank = data.bank || {}, village = data.village || {}, rates = data.rates || {};
  const members = users.filter(u => u.role === 'member');
  const bills = (data.bills || []).map(b => ({
    billId: String(b.bill_id || ''), billingMonth: String(b.billing_month || ''),
    houseNo: String(b.house_no || ''), userId: String(b.user_id || ''),
    memberName: String(b.full_name || ''), fullName: String(b.full_name || ''),
    prevMeter: num(b.prev_meter), currMeter: num(b.curr_meter),
    units: num(b.units), waterCost: num(b.water_cost),
    serviceFee: num(b.service_fee), meterFee: num(b.meter_fee),
    vat: num(b.vat), totalAmount: num(b.total_amount),
    status: String(b.status || 'รอชำระเงิน'), slipUrl: b.slip_url || '',
    paidDate: b.paid_date || '', transferAt: String(b.transfer_at || ''), transferAmount: b.transfer_amount === '' || b.transfer_amount == null ? null : num(b.transfer_amount), paymentMethod: b.payment_method || '', slipRef: b.slip_ref || (/^(ATT:|data:|HAS_SLIP)/.test(String(b.slip_url || '')) ? '' : (b.slip_url || '')),
    collectedBy: b.collected_by || '', verifiedBy: b.verified_by || '', rejectReason: String(b.reject_reason || ''),
    issuedBy: b.created_by || '', createdBy: b.created_by || '', createdAt: String(b.created_at || '')
  }));
  const rateSchedule = (data.rate_schedule || []).map(waterMapRate);
  return {
    users: users.filter(u => u.role !== 'member'), members, bills,
    village: { name: village.village_name || '', address: village.address || '',
      phone: village.phone || '', taxId: village.tax_id || '', billFooter: village.bill_header || '',
      themeColor: /^#[0-9a-fA-F]{6}$/.test(village.theme_color || '') ? village.theme_color.toLowerCase() : '' },
    bank: { bankName: bank.bank_name || '', accountName: bank.account_name || '',
      accountNo: bank.account_no || '', qrUrl: bank.qr_url || '' },
    rates: { pricePerUnit: num(rates.price_per_unit), serviceFee: num(rates.service_fee),
      vatPercent: num(rates.vat_percent), meterFee: num(rates.meter_fee), effectiveCycle: String(rates.effective_cycle || '') },
    rateSchedule,
    settings: mapSettings(data.settings),
    dataVersion: String(data.data_version || ''),
    serverCycle: String(data.server_cycle || ''),
    security: { timeoutMinutes: 15 },
    remittances: (data.remittances || []).map(r => ({ id:r.remittance_id || '', date:r.date || '', collectorName:r.collector_name || '', amount:num(r.amount), note:r.note || '', status:r.status || '', receivedBy:r.received_by || '', expectedAmount:r.expected_amount === '' || r.expected_amount == null ? null : num(r.expected_amount), attachmentId:String(r.attachment_id || ''), updatedBy:r.updated_by || '', updatedAt:r.updated_at || '' })),
    otherTransactions: (data.other_transactions || []).map(r => ({ id:r.transaction_id || '', date:r.date || '', type:r.type || '', category:r.category || '', amount:num(r.amount), note:r.note || '', channel:String(r.channel || ''), recordedBy:r.recorded_by || '', attachmentId:String(r.attachment_id || ''), updatedBy:r.updated_by || '', updatedAt:r.updated_at || '' })),
    reconciliations: (data.reconciliations || []).map(r => ({ id:r.reconciliation_id || '', date:r.date || '', systemBalance:num(r.system_balance), countedCash:num(r.counted_cash), bankBalance:num(r.bank_balance), diff:num(r.diff), systemCash:r.system_cash === '' || r.system_cash == null ? null : num(r.system_cash), systemBank:r.system_bank === '' || r.system_bank == null ? null : num(r.system_bank), note:r.note || '', auditor:r.auditor || '', attachmentId:String(r.attachment_id || ''), updatedBy:r.updated_by || '', updatedAt:r.updated_at || '' })),
    auditLogs: (data.audit_logs || []).map(r => ({ id:r.log_id || '', timestamp:r.timestamp || '', actor:r.actor || '', action:r.action || '', detail:r.detail || '', status:r.status || '' })),
    attachments: (data.attachments || []).map(a => ({ id:String(a.attachment_id || ''), fileName:a.file_name || '', mime:a.mime || '', size:num(a.size), refType:a.ref_type || '', refId:String(a.ref_id || ''), note:a.note || '', uploadedBy:a.uploaded_by || '', uploadedAt:a.uploaded_at || '' }))
  };
}
