/**
 * Rates.gs — อัตราค่าน้ำแบบมีวันเริ่มใช้ (ชีต RateSchedule)
 * ตัวอย่าง: 01/2500 = 8 บาท/หน่วย, 01/2570 = 9 บาท/หน่วย → บิลรอบ 12/2569 คิด 8 บาท, รอบ 01/2570 คิด 9 บาท
 * กติกากันข้อมูลชน: เพิ่ม/แก้/ลบอัตราได้เฉพาะรอบที่ "ยังไม่มีบิลออก" เท่านั้น บิลที่ออกไปแล้วจึงไม่เปลี่ยนย้อนหลัง
 */
const RATE_HEADERS = ['rate_id', 'effective_cycle', 'price_per_unit', 'service_fee', 'meter_fee', 'vat_percent', 'note', 'created_by', 'created_at'];

function cycleNum(cycle) {
  const m = normalizeBillingMonth(cycle).match(/^(\d{2})\/(\d{4})$/);
  return m ? Number(m[2]) * 100 + Number(m[1]) : NaN;
}

function normalizeRate(r) {
  return {
    rate_id: String(r.rate_id || ''), effective_cycle: normalizeBillingMonth(r.effective_cycle || ''),
    price_per_unit: toNum(r.price_per_unit) || 0, service_fee: toNum(r.service_fee) || 0,
    meter_fee: toNum(r.meter_fee) || 0, vat_percent: toNum(r.vat_percent) || 0,
    note: String(r.note || ''), created_by: String(r.created_by || ''), created_at: String(r.created_at || '')
  };
}

/* ตารางอัตรา เรียงจากเก่าไปใหม่ (ถ้ายังไม่มีชีต RateSchedule ใช้แถวในชีต Rates เดิมเป็นอัตราเริ่มต้น) */
function getRateSchedule() {
  const rows = optionalSheetToJSON('RateSchedule').map(normalizeRate).filter(r => isFinite(cycleNum(r.effective_cycle)));
  rows.sort((a, b) => cycleNum(a.effective_cycle) - cycleNum(b.effective_cycle));
  return rows;
}
function legacyRate() {
  const r = getConfigRow('Rates');
  return normalizeRate({ rate_id: 'LEGACY', effective_cycle: '01/2500', price_per_unit: r.price_per_unit,
    service_fee: r.service_fee, meter_fee: r.meter_fee, vat_percent: r.vat_percent, note: 'อัตราเดิม (ชีต Rates)' });
}
function getRateForCycle(cycle, schedule) {
  const list = schedule || getRateSchedule();
  const n = cycleNum(cycle);
  let chosen = null;
  list.forEach(r => { if (cycleNum(r.effective_cycle) <= n) chosen = r; });
  return chosen || legacyRate();
}
function currentCycleKey() {
  const d = new Date();
  const m = Number(Utilities.formatDate(d, 'Asia/Bangkok', 'M')), y = Number(Utilities.formatDate(d, 'Asia/Bangkok', 'yyyy')) + 543;
  return ('0' + m).slice(-2) + '/' + y;
}

/* คำนวณยอดบิลที่เซิร์ฟเวอร์ (หน้าเว็บส่งมาแค่เลขมิเตอร์ ยอดเงินคำนวณที่นี่เท่านั้น) */
function computeBillAmounts(prevMeter, currMeter, rate) {
  const units = round2(currMeter - prevMeter);
  const waterCost = round2(units * rate.price_per_unit);
  const serviceFee = round2(rate.service_fee), meterFee = round2(rate.meter_fee);
  const vat = round2((waterCost + serviceFee + meterFee) * rate.vat_percent / 100);
  const total = round2(waterCost + serviceFee + meterFee + vat);
  return { units, water_cost: waterCost, service_fee: serviceFee, meter_fee: meterFee, vat, total_amount: total, price_per_unit: rate.price_per_unit, vat_percent: rate.vat_percent };
}

/* รอบบิลล่าสุดที่มีบิลออกแล้ว (เลข yyyymm) */
function latestBilledCycleNum(billValues, billHeaders) {
  const mi = billHeaders.indexOf('billing_month');
  let max = 0;
  for (let r = 1; r < billValues.length; r++) { const n = cycleNum(billValues[r][mi]); if (n > max) max = n; }
  return max;
}
function numToCycle(n) { return ('0' + (n % 100)).slice(-2) + '/' + Math.floor(n / 100); }

function validateRateInput(data) {
  const eff = normalizeBillingMonth(data && data.effective_cycle);
  if (!/^\d{2}\/\d{4}$/.test(eff) || Number(eff.slice(0, 2)) < 1 || Number(eff.slice(0, 2)) > 12) return 'กรุณาเลือกรอบบิลที่เริ่มใช้ให้ถูกต้อง';
  const fields = { price_per_unit: 'ค่าน้ำต่อหน่วย', service_fee: 'ค่าบริการ', meter_fee: 'ค่ารักษามิเตอร์', vat_percent: 'VAT' };
  for (const k in fields) {
    const v = toNum(data[k]);
    if (!isFinite(v) || v < 0) return fields[k] + ' ต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป';
    if (k === 'vat_percent' && v > 30) return 'VAT ต้องไม่เกิน 30%';
    if (v > 100000) return fields[k] + ' มีค่าสูงผิดปกติ';
  }
  return '';
}

/* เพิ่ม/แก้อัตรา (Admin) — ห้ามมีผลกับรอบที่ออกบิลไปแล้ว */
function saveRateSchedule(user, data) {
  const err = validateRateInput(data);
  if (err) return { status: 'error', message: err };
  return withWriteLock(() => {
    let sheet = SS.getSheetByName('RateSchedule');
    if (!sheet) { sheet = SS.insertSheet('RateSchedule'); sheet.getRange(1, 1, 1, RATE_HEADERS.length).setValues([RATE_HEADERS]); }
    const bills = readTable('Bills');
    const latest = latestBilledCycleNum(bills.values, bills.headers);
    const eff = normalizeBillingMonth(data.effective_cycle), effN = cycleNum(eff);
    const table = readTable('RateSchedule');
    const editRow = data.rate_id ? findRowIndex(table, 'rate_id', data.rate_id) : -1;
    if (data.rate_id && editRow < 0) return { status: 'error', message: 'ไม่พบอัตราที่ต้องการแก้ไข' };
    const oldEff = editRow > 0 ? cycleNum(table.values[editRow][table.headers.indexOf('effective_cycle')]) : Infinity;
    if (latest && Math.min(effN, oldEff) <= latest) {
      return { status: 'error', code: 'RATE_CONFLICT', message: 'รอบ ' + numToCycle(latest) + ' มีบิลออกแล้ว อัตราใหม่ต้องเริ่มตั้งแต่รอบ ' + numToCycle(latest % 100 === 12 ? latest + 89 : latest + 1) + ' เป็นต้นไป (กันยอดบิลที่ออกแล้วเปลี่ยนย้อนหลัง)' };
    }
    const effIdx = table.headers.indexOf('effective_cycle'), idIdx = table.headers.indexOf('rate_id');
    const dup = table.values.findIndex((r, i) => i > 0 && i !== editRow && normalizeBillingMonth(r[effIdx]) === eff);
    if (dup > 0) return { status: 'error', message: 'มีอัตราที่เริ่มรอบ ' + eff + ' อยู่แล้ว กรุณาแก้ไขรายการเดิมแทน' };
    const rec = {
      rate_id: editRow > 0 ? table.values[editRow][idIdx] : 'RATE-' + Utilities.getUuid().slice(0, 8),
      effective_cycle: eff, price_per_unit: String(round2(toNum(data.price_per_unit))), service_fee: String(round2(toNum(data.service_fee))),
      meter_fee: String(round2(toNum(data.meter_fee))), vat_percent: String(round2(toNum(data.vat_percent))),
      note: cleanText(data.note, 200), created_by: cleanText(actorName(user), 100), created_at: nowText()
    };
    const row = table.headers.map(h => rec[h] !== undefined ? rec[h] : '');
    if (editRow > 0) sheet.getRange(editRow + 1, 1, 1, row.length).setNumberFormat('@').setValues([row]);
    else sheet.getRange(sheet.getLastRow() + 1, 1, 1, row.length).setNumberFormat('@').setValues([row]);
    const describe = (r) => 'เริ่มรอบ ' + normalizeBillingMonth(r.effective_cycle) + ': ' + r.price_per_unit + ' บาท/หน่วย, ค่าบริการ ' + r.service_fee + ', ค่ารักษามิเตอร์ ' + r.meter_fee + ', VAT ' + r.vat_percent + '%';
    const before = editRow > 0 ? rowToObject(table.headers, table.values[editRow]) : null;
    appendAuditRow(user, editRow > 0 ? 'แก้ไขอัตราค่าน้ำ' : 'ตั้งอัตราค่าน้ำใหม่',
      (before ? 'เดิม ' + describe(before) + ' → ใหม่ ' : '') + describe(rec));
    return { status: 'success', rate: normalizeRate(rec) };
  });
}

function deleteRateSchedule(user, rateId) {
  return withWriteLock(() => {
    const table = readTable('RateSchedule');
    const r = findRowIndex(table, 'rate_id', rateId);
    if (r < 0) return { status: 'error', message: 'ไม่พบอัตราที่ต้องการลบ' };
    const rec = rowToObject(table.headers, table.values[r]);
    const bills = readTable('Bills');
    const latest = latestBilledCycleNum(bills.values, bills.headers);
    if (latest && cycleNum(rec.effective_cycle) <= latest) return { status: 'error', message: 'อัตรานี้ถูกใช้กับบิลที่ออกแล้ว ลบไม่ได้' };
    recycleRecord(user, 'RateSchedule', 'rate_id', rec);
    table.sheet.deleteRow(r + 1);
    appendAuditRow(user, 'ลบอัตราค่าน้ำ', 'เริ่มรอบ ' + rec.effective_cycle + ' (' + rec.price_per_unit + ' บาท/หน่วย)');
    return { status: 'success' };
  });
}
