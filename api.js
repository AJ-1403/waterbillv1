/* Water Bill V5 API adapter. Configure the deployed Apps Script URL here. */
const WATER_API_URL = 'https://script.google.com/macros/s/AKfycbxjML9ageAkp2BuO77yUE3Ka5KL7hOkLNzCTd5MYHCtOkt6ZHcEyL8X_0SUeIOk-Z6jUA/exec';
const WATER_SESSION_KEY = 'water_v5_session_token';

function waterApiRequest(action, data = {}, token = '') {
  if (!WATER_API_URL || !/^https:\/\/script\.google\.com\/macros\/s\/.+\/exec$/.test(WATER_API_URL)) {
    return Promise.reject(new Error('ยังไม่ได้ตั้งค่า Google Apps Script Web App URL'));
  }
  return fetch(WATER_API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action, session_token: token || sessionStorage.getItem(WATER_SESSION_KEY) || '', ...data })
  }).then(async response => {
    if (!response.ok) throw new Error('API ตอบกลับ HTTP ' + response.status);
    const result = await response.json();
    if (!result || result.status !== 'success') throw new Error(result?.message || 'ไม่สามารถดำเนินการได้');
    return result;
  });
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
