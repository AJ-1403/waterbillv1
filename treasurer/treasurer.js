/* =========================================================================
   TREASURER.JS — Dedicated Treasurer & Financial Audit Logic (V5)
========================================================================= */
let activeTrTab = 'overview';
let trCharts = [];

function setTreasurerButtonBusy() { return function restoreButton() {}; }
function destroyTrCharts() {
  trCharts.forEach((c) => c.destroy());
  trCharts = [];
}

function toggleTrSidebar(show) {
  const sidebar = document.getElementById('tr-sidebar');
  const backdrop = document.getElementById('tr-sidebar-backdrop');
  if (show) {
    sidebar.classList.remove('-translate-x-full');
    backdrop.classList.remove('hidden');
  } else {
    sidebar.classList.add('-translate-x-full');
    backdrop.classList.add('hidden');
  }
}

function updatePendingSlipsBadge() {
  const count = appState.bills.filter((b) => b.status === 'รอตรวจสอบ').length;
  const badge = document.getElementById('badge-pending-slips');
  if (badge) badge.innerText = count;
}

function switchTrTab(tabId) {
  const routes = { overview: 'fin-overview', payers: 'fin-payers', collectors: 'fin-collectors', reconcile: 'fin-reconcile', ledger: 'fin-ledger' };
  const routeId = routes[tabId] || routes.overview;
  // กดบันทึกแล้วอยู่หน้าเดิม → บังคับวาดใหม่เพื่อให้รายการอัปเดต
  if (typeof navigateTo === 'function') navigateTo(routeId, routeId === activeRoute);
}

/* แนบไฟล์ (ถ้าเลือก) ก่อนบันทึกรายการ → ได้ attachment_id ไปผูกกับรายการ */
const TR_FILE_FIELD = (id) => `<div><label class="block text-xs font-semibold mb-1" for="${id}">แนบสลิป/เอกสาร (ไม่บังคับ)</label><input type="file" id="${id}" accept="image/jpeg,image/png,image/webp,application/pdf" class="w-full border rounded-xl p-2 text-xs" /></div>`;
async function trUploadOptional(inputId, refType, refId, btn) {
  const input = document.getElementById(inputId);
  const file = input && input.files && input.files[0];
  if (!file) return '';
  const att = await uploadFile(file, refType, refId, '', btn);
  return att ? att.attachment_id : '';
}
function trNowText() { const now = new Date(); return now.toLocaleDateString('th-TH') + ' ' + now.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }); }
const TR_CASH_ROLES = ['staff', 'admin', 'collector'];

function computeFinancialMetrics() {
  const paidWater = appState.bills.filter((b) => b.status === 'ชำระแล้ว').reduce((s, b) => s + Number(b.totalAmount), 0);
  const pendingVerify = appState.bills.filter((b) => b.status === 'รอตรวจสอบ').reduce((s, b) => s + Number(b.totalAmount), 0);
  const unpaidWater = appState.bills.filter((b) => b.status === 'รอชำระเงิน').reduce((s, b) => s + Number(b.totalAmount), 0);
  const cashTotal = appState.bills.filter((b) => b.status === 'ชำระแล้ว' && b.paymentMethod === 'เงินสด').reduce((s, b) => s + Number(b.totalAmount), 0);
  const transferTotal = appState.bills.filter((b) => b.status === 'ชำระแล้ว' && b.paymentMethod === 'โอนเงิน').reduce((s, b) => s + Number(b.totalAmount), 0);
  const otherIncome = appState.otherTransactions.filter((t) => t.type === 'รายรับ').reduce((s, t) => s + Number(t.amount), 0);
  const otherExpense = appState.otherTransactions.filter((t) => t.type === 'รายจ่าย').reduce((s, t) => s + Number(t.amount), 0);
  const netFundBalance = +(paidWater + otherIncome - otherExpense).toFixed(2);
  // เงินสดที่เจ้าหน้าที่เก็บไว้แต่ยังไม่นำส่งเหรัญญิก ยังไม่ได้อยู่ในมือเหรัญญิก/ธนาคาร จึงต้องหักออกตอนกระทบยอด
  const treasurerNames = appState.users.filter((u) => u.role === 'treasurer').map((u) => u.fullName);
  const collectors = [...new Set(appState.bills.filter((b) => b.status === 'ชำระแล้ว' && b.paymentMethod === 'เงินสด' && b.collectedBy && !treasurerNames.includes(b.collectedBy)).map((b) => b.collectedBy))];
  const cashOutstanding = +collectors.reduce((sum, name) => {
    const collected = appState.bills.filter((b) => b.status === 'ชำระแล้ว' && b.paymentMethod === 'เงินสด' && b.collectedBy === name).reduce((x, b) => x + Number(b.totalAmount), 0);
    const remitted = appState.remittances.filter((r) => r.collectorName === name && r.status === 'รับยอดแล้ว').reduce((x, r) => x + Number(r.amount), 0);
    return sum + Math.max(0, collected - remitted);
  }, 0).toFixed(2);
  const expectedBalance = +(netFundBalance - cashOutstanding).toFixed(2);
  return { paidWater, pendingVerify, unpaidWater, cashTotal, transferTotal, otherIncome, otherExpense, netFundBalance, cashOutstanding, expectedBalance };
}

function renderTrOverview(container) {
  const m = computeFinancialMetrics();
  container.innerHTML = `
    <div class="bg-gradient-to-r from-emerald-900 via-emerald-800 to-teal-700 text-white p-6 rounded-2xl shadow-lg flex flex-wrap items-center justify-between gap-4">
      <div>
        <span class="text-[11px] uppercase tracking-wider bg-white/15 px-3 py-1 rounded-full">ภาพรวมการเงิน</span>
        <h2 class="text-sm font-semibold text-emerald-100 mt-2">ยอดเงินกองทุนประปาคงเหลือสุทธิ</h2>
        <div class="fit-money text-3xl font-bold tabular-nums">${formatMoney(m.netFundBalance)} <span class="text-lg">บาท</span></div>
        <p class="text-xs text-emerald-100 mt-1">บัญชีรับชำระ: ${appState.bank.bankName} เลขที่ <b>${appState.bank.accountNo}</b></p>
      </div>
      <div class="flex flex-wrap gap-2">
        <button onclick="switchTrTab('payers')" class="bg-amber-400 hover:bg-amber-300 text-slate-950 px-4 py-2.5 rounded-xl text-xs font-bold shadow">
          <i class="fa-solid fa-magnifying-glass-dollar mr-1"></i> ตรวจสลิปรออนุมัติ (${appState.bills.filter((b) => b.status === 'รอตรวจสอบ').length})
        </button>
        <button onclick="switchTrTab('reconcile')" class="bg-white/15 hover:bg-white/25 text-white border border-white/25 px-4 py-2.5 rounded-xl text-xs font-semibold">
          <i class="fa-solid fa-scale-balanced mr-1"></i> บันทึกกระทบยอด
        </button>
      </div>
    </div>

    <div class="grid grid-cols-2 lg:grid-cols-5 gap-3 sm:gap-4">
      <div class="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
        <div class="text-xs text-slate-500">รายรับค่าน้ำที่อนุมัติแล้ว</div>
        <div class="fit-money text-xl font-bold text-emerald-600 mt-1">${formatMoney(m.paidWater)} ฿</div>
        <div class="text-[11px] text-slate-400 mt-1">สด ${formatMoney(m.cashTotal)} | โอน ${formatMoney(m.transferTotal)}</div>
      </div>
      <div class="bg-white p-4 rounded-2xl border border-blue-200 shadow-xs">
        <div class="text-xs text-blue-700 font-semibold">ยอดโอนรอตรวจสลิป</div>
        <div class="fit-money text-xl font-bold text-blue-700 mt-1">${formatMoney(m.pendingVerify)} ฿</div>
        <div class="text-[11px] text-slate-400 mt-1">${appState.bills.filter((b) => b.status === 'รอตรวจสอบ').length} รายการรอตรวจ</div>
      </div>
      <div class="bg-white p-4 rounded-2xl border border-amber-200 shadow-xs">
        <div class="text-xs text-amber-700 font-semibold">ยอดค้างชำระลูกบ้าน</div>
        <div class="fit-money text-xl font-bold text-amber-600 mt-1">${formatMoney(m.unpaidWater)} ฿</div>
        <div class="text-[11px] text-slate-400 mt-1">${appState.bills.filter((b) => b.status === 'รอชำระเงิน').length} บิลยังไม่ชำระ</div>
      </div>
      <button type="button" onclick="switchTrTab('collectors')" class="text-left bg-white p-4 rounded-2xl border ${m.cashOutstanding > 0 ? 'border-red-300' : 'border-slate-200/80'} shadow-xs">
        <div class="text-xs ${m.cashOutstanding > 0 ? 'text-red-700' : 'text-slate-500'} font-semibold">เงินสดค้างนำส่ง</div>
        <div class="fit-money text-xl font-bold ${m.cashOutstanding > 0 ? 'text-red-600' : 'text-emerald-600'} mt-1">${formatMoney(m.cashOutstanding)} ฿</div>
        <div class="text-[11px] text-slate-400 mt-1">เจ้าหน้าที่เก็บแล้วแต่ยังไม่ส่งเหรัญญิก</div>
      </button>
      <div class="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
        <div class="text-xs text-slate-500">รายรับ-รายจ่ายอื่นสุทธิ</div>
        <div class="text-sm font-bold text-emerald-600 mt-1">+${formatMoney(m.otherIncome)} ฿</div>
        <div class="text-sm font-bold text-red-600">-${formatMoney(m.otherExpense)} ฿</div>
      </div>
    </div>

    <div class="grid grid-cols-1 lg:grid-cols-2 gap-5">
      <div class="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs">
        <h3 class="font-bold text-sm text-slate-800 mb-3">เปรียบเทียบรายรับ (เงินสด vs โอนเงิน) และรายจ่าย</h3>
        <canvas id="trOverviewBar" height="160"></canvas>
      </div>
      <div class="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs">
        <h3 class="font-bold text-sm text-slate-800 mb-3">สัดส่วนช่องทางการชำระค่าน้ำ</h3>
        <div class="max-w-[260px] mx-auto">
          <canvas id="trChannelDoughnut" height="160"></canvas>
        </div>
      </div>
    </div>
  `;

  const c1 = new Chart(document.getElementById('trOverviewBar'), {
    type: 'bar',
    data: {
      labels: ['รายรับเงินสด', 'รายรับโอนบัญชี', 'รายรับอื่น ๆ', 'รายจ่ายกองทุน'],
      datasets: [{
        label: 'จำนวนเงิน (บาท)',
        data: [m.cashTotal, m.transferTotal, m.otherIncome, m.otherExpense],
        backgroundColor: ['#10b981', '#2563eb', '#14b8a6', '#ef4444'],
        borderRadius: 8
      }]
    },
    options: { responsive: true, plugins: { legend: { display: false } } }
  });

  const c2 = new Chart(document.getElementById('trChannelDoughnut'), {
    type: 'doughnut',
    data: {
      labels: ['เงินสด (Cash)', 'โอนเงินธนาคาร (Transfer)'],
      datasets: [{
        data: [m.cashTotal, m.transferTotal],
        backgroundColor: ['#10b981', '#2563eb'],
        borderWidth: 0
      }]
    },
    options: { responsive: true, plugins: { legend: { position: 'bottom' } } }
  });
  trCharts.push(c1, c2);
}

function renderTrPayers(container) {
  const pendingBills = appState.bills.filter((b) => b.status === 'รอตรวจสอบ');
  const verifiedBills = appState.bills.filter((b) => b.status === 'ชำระแล้ว');

  container.innerHTML = `
    <div class="space-y-6">
      <div class="bg-white rounded-2xl shadow-xs border border-blue-200 overflow-hidden">
        <div class="p-5 bg-blue-50/70 border-b border-blue-100">
          <h2 class="font-bold text-base text-blue-950">รายการแจ้งโอนเงินรอเหรัญญิกตรวจสอบ (${pendingBills.length} รายการ)</h2>
          <p class="text-xs text-blue-700 mt-0.5">ตรวจสอบเลขอ้างอิงสลิปและยอดเงินโอนเข้าบัญชีธนาคารก่อนอนุมัติ</p>
        </div>
        <div class="p-5">
          ${pendingBills.length === 0
            ? '<div class="text-center py-8 text-sm text-slate-400">✅ ไม่มีรายการสลิปรอตรวจสอบในขณะนี้</div>'
            : `<div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                ${pendingBills.map((b) => `
                  <div class="border border-slate-200 rounded-2xl p-4 bg-slate-50/50 space-y-3">
                    <div class="flex justify-between items-start">
                      <div>
                        <span class="text-[11px] font-mono bg-blue-100 text-blue-800 px-2 py-0.5 rounded font-bold">${b.billId}</span>
                        <h4 class="font-bold text-base text-slate-800 mt-1">บ้านเลขที่ ${b.houseNo} - ${b.memberName}</h4>
                        <p class="text-xs text-slate-500">วันที่แจ้งโอน: ${escapeHtml(b.paidDate)}</p>
                        ${b.transferAt ? `<p class="text-xs text-slate-600">โอนเมื่อ (ตามที่ลูกบ้านกรอก): <b>${escapeHtml(typeof formatTransferAt === 'function' ? formatTransferAt(b.transferAt) : b.transferAt)}</b></p>` : ''}
                        <p class="text-xs text-slate-600">เลขอ้างอิงสลิป: <b class="font-mono">${escapeHtml(b.slipRef || '-')}</b></p>
                        ${b.transferAmount != null ? `<p class="text-xs ${Math.abs(b.transferAmount - b.totalAmount) > 0.009 ? 'font-semibold text-red-700' : 'text-slate-600'}">ยอดที่แจ้งว่าโอน: <b>${formatMoney(b.transferAmount)} บาท</b>${Math.abs(b.transferAmount - b.totalAmount) > 0.009 ? ' (ไม่ตรงกับยอดบิล)' : ''}</p>` : ''}
                        ${duplicateSlipRefNote(b)}
                      </div>
                      <div class="text-right">
                        <div class="text-lg font-bold text-blue-700 whitespace-nowrap tabular-nums">${formatMoney(b.totalAmount)} ฿</div>
                        <span class="text-[11px] text-slate-500">${b.paymentMethod}</span>
                      </div>
                    </div>
                    <div class="flex gap-2 pt-2 border-t">
                      ${billSlipButton(b)}
                      <button onclick="approveTrBill('${b.billId}', true, this)" class="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white py-2 rounded-xl text-xs font-semibold">
                        <i class="fa-solid fa-check"></i> อนุมัติรับยอดเงิน
                      </button>
                      <button onclick="approveTrBill('${b.billId}', false, this)" class="px-3 py-2 bg-red-100 hover:bg-red-200 text-red-700 rounded-xl text-xs font-semibold">
                        ปฏิเสธสลิป
                      </button>
                    </div>
                  </div>
                `).join('')}
              </div>`
          }
        </div>
      </div>

      <div class="bg-white rounded-2xl shadow-xs border border-slate-200/80 overflow-hidden">
        <div class="p-4 border-b border-slate-100"><h3 class="font-bold text-sm text-slate-800">ประวัติการรับชำระที่ยืนยันยอดแล้ว</h3></div>
        <div class="overflow-x-auto">
          <table class="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr class="bg-slate-50 border-b text-slate-600">
                <th class="p-3">วัน-เวลาชำระ</th>
                <th class="p-3">บ้านเลขที่ / ผู้จ่าย</th>
                <th class="p-3">ช่องทาง</th>
                <th class="p-3 text-right">จำนวนเงิน</th>
                <th class="p-3">ผู้รับเงิน / ผู้ตรวจสอบ</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              ${verifiedBills.map((b) => `
                <tr class="hover:bg-slate-50">
                  <td class="p-3 text-xs">${b.paidDate}</td>
                  <td class="p-3"><b>${b.houseNo}</b> - ${b.memberName}</td>
                  <td class="p-3">${b.paymentMethod}</td>
                  <td class="p-3 text-right font-bold text-emerald-600">${formatMoney(b.totalAmount)} ฿</td>
                  <td class="p-3 text-xs text-slate-600">รับเงิน: ${b.collectedBy || '-'} | ตรวจ: ${b.verifiedBy || 'รอรับยอด'}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;
}

async function approveTrBill(billId, isApproved, button) {
  const b = appState.bills.find((x) => x.billId === billId);
  if (!b) return;
  const restoreButton = setTreasurerButtonBusy(button, isApproved ? 'กำลังอนุมัติ…' : 'กำลังบันทึก…');
  try {
  if (isApproved) {
    await waterApiRequest('approveBill', { bill_id: billId, status: 'ชำระแล้ว', payment_method: b.paymentMethod || 'โอนเงิน' }, '', { toast: false });
    b.status = 'ชำระแล้ว';
    b.verifiedBy = currentUser.fullName;
    showToast(`อนุมัติยอดบิล ${b.billId} สำเร็จ`, 'success');
  } else {
    await waterApiRequest('approveBill', { bill_id: billId, status: 'รอชำระเงิน', payment_method: b.paymentMethod || 'โอนเงิน' }, '', { toast: false });
    b.status = 'รอชำระเงิน';
    b.verifiedBy = '';
    showToast(`ปฏิเสธสลิป ${b.billId} เรียบร้อยแล้ว`, 'info');
  }
  switchTrTab('payers');
  } catch (error) {
    showToast(error.message || 'ดำเนินการไม่สำเร็จ กรุณาลองอีกครั้ง', 'error');
    if (serverError(error)) refreshSoon();   // มีคนอื่นเปลี่ยนสถานะบิลไปแล้ว → ดึงข้อมูลล่าสุด
  } finally { restoreButton(); }
}

function renderTrCollectors(container) {
  const staffMembers = appState.users.filter((u) => TR_CASH_ROLES.includes(u.role));
  const stats = staffMembers.map((staff) => {
    const collectedBills = appState.bills.filter((b) => b.status === 'ชำระแล้ว' && b.paymentMethod === 'เงินสด' && b.collectedBy === staff.fullName);
    const totalCollected = collectedBills.reduce((s, b) => s + Number(b.totalAmount), 0);
    const remitted = appState.remittances.filter((r) => r.collectorName === staff.fullName && r.status === 'รับยอดแล้ว').reduce((s, r) => s + Number(r.amount), 0);
    const diff = +(totalCollected - remitted).toFixed(2);
    return { staff, billCount: collectedBills.length, totalCollected, remitted, diff };
  });

  container.innerHTML = `
    <div class="space-y-6">
      <div class="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="font-bold text-base text-slate-800">เงินสดที่เจ้าหน้าที่เก็บ / นำส่งเหรัญญิก</h2>
          <p class="text-xs text-slate-500">เทียบเงินสดที่เจ้าหน้าที่เก็บจากลูกบ้าน กับยอดที่นำส่งเหรัญญิกจริง — ถ้ามียอด “ค้างนำส่ง” ให้กดบันทึกรับเงินเมื่อได้รับเงินแล้ว</p>
        </div>
        <button onclick="openTrRemitModal()" class="bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2.5 rounded-xl text-xs font-semibold shadow">
          + บันทึกรับเงินสดนำส่งจากเจ้าหน้าที่
        </button>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
        ${stats.map((c) => `
          <div class="bg-white p-5 rounded-2xl border ${c.diff > 0 ? 'border-amber-400 bg-amber-50/20' : 'border-slate-200'} shadow-xs space-y-3">
            <div>
              <div class="font-bold text-sm text-slate-800">${c.staff.fullName}</div>
              <div class="text-[11px] text-slate-500">${escapeHtml(c.staff.position || getRoleLabel(c.staff.role))}</div>
            </div>
            <div class="space-y-1.5 text-xs pt-2 border-t">
              <div class="flex justify-between"><span>เก็บเงินสดได้ (${c.billCount} บิล):</span><b>${formatMoney(c.totalCollected)} ฿</b></div>
              <div class="flex justify-between"><span>นำส่งเหรัญญิกแล้ว:</span><b class="text-emerald-600">${formatMoney(c.remitted)} ฿</b></div>
              <div class="flex justify-between pt-1.5 border-t border-dashed">
                <span class="font-bold">ค้างนำส่งเหรัญญิก:</span>
                <b class="${c.diff > 0 ? 'text-amber-600' : 'text-emerald-600'}">${formatMoney(c.diff)} ฿</b>
              </div>
            </div>
          </div>
        `).join('')}
      </div>

      <div class="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div class="p-4 border-b border-slate-100"><h3 class="font-bold text-sm text-slate-800">ประวัติการรับมอบเงินสดเข้ากองทุน</h3></div>
        <div class="overflow-x-auto">
          <table class="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr class="bg-slate-50 border-b text-slate-600">
                <th class="p-3">วัน-เวลา</th>
                <th class="p-3">เจ้าหน้าที่ผู้นำส่ง</th>
                <th class="p-3 text-right">จำนวนเงิน</th>
                <th class="p-3">หมายเหตุ</th>
                <th class="p-3">เหรัญญิกผู้รับเงิน</th>
                <th class="p-3"></th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              ${appState.remittances.map((r) => `
                <tr>
                  <td class="p-3 text-xs">${r.date}</td>
                  <td class="p-3 font-semibold">${r.collectorName}</td>
                  <td class="p-3 text-right font-bold text-emerald-600">${formatMoney(r.amount)} ฿</td>
                  <td class="p-3 text-xs text-slate-500">${r.note}</td>
                  <td class="p-3 text-xs">${r.receivedBy}${r.updatedBy ? `<div class="text-[10px] text-amber-700">แก้ไขโดย ${r.updatedBy}</div>` : ''}</td>
                  <td class="p-3 whitespace-nowrap text-right">${finRowActions('remittance', r)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;
}

function openTrRemitModal() {
  const options = appState.users.filter((u) => TR_CASH_ROLES.includes(u.role)).map((u) => `<option value="${escapeHtml(u.fullName)}">${escapeHtml(u.fullName)} (${escapeHtml(getRoleLabel(u.role))})</option>`).join('');
  openModal(`
    <div class="p-6 space-y-4">
      <div class="flex justify-between items-center border-b pb-3">
        <h3 class="font-bold text-base">บันทึกรับเงินสดนำส่งจากเจ้าหน้าที่</h3>
        <button onclick="closeModal()" class="text-slate-400"><i class="fa-solid fa-xmark"></i></button>
      </div>
      <form id="tr-remit-form" class="space-y-3 text-sm">
        <div><label class="block text-xs font-semibold mb-1">เจ้าหน้าที่ผู้นำส่ง</label><select id="tr-rem-col" class="w-full border rounded-xl p-2.5">${options}</select></div>
        <div><label class="block text-xs font-semibold mb-1">จำนวนเงิน (บาท)</label><input type="number" step="0.01" id="tr-rem-amt" required class="w-full border rounded-xl p-2.5 font-bold" /></div>
        <div><label class="block text-xs font-semibold mb-1">หมายเหตุ</label><input type="text" id="tr-rem-note" required class="w-full border rounded-xl p-2.5" placeholder="ระบุรอบบิลหรือบ้านเลขที่" /></div>
        ${TR_FILE_FIELD('tr-rem-file')}
        <div class="flex justify-end gap-2 pt-2">
          <button type="button" onclick="closeModal()" class="px-4 py-2 border rounded-xl text-xs">ยกเลิก</button>
          <button type="submit" class="px-4 py-2 bg-emerald-600 text-white rounded-xl text-xs font-semibold">บันทึกรับยอด</button>
        </div>
      </form>
    </div>
  `, 'max-w-md');

  // เลือกเจ้าหน้าที่แล้วเติมยอดค้างนำส่งให้อัตโนมัติ (แก้ไขได้ถ้านำส่งบางส่วน)
  const fillOutstanding = () => {
    const name = document.getElementById('tr-rem-col').value;
    const collected = appState.bills.filter((b) => b.status === 'ชำระแล้ว' && b.paymentMethod === 'เงินสด' && b.collectedBy === name).reduce((x, b) => x + Number(b.totalAmount), 0);
    const remitted = appState.remittances.filter((r) => r.collectorName === name && r.status === 'รับยอดแล้ว').reduce((x, r) => x + Number(r.amount), 0);
    const left = Math.max(0, +(collected - remitted).toFixed(2));
    document.getElementById('tr-rem-amt').value = left || '';
    document.getElementById('tr-rem-note').placeholder = left ? 'ค้างนำส่ง ' + formatMoney(left) + ' บาท' : 'ระบุรอบบิลหรือบ้านเลขที่';
  };
  document.getElementById('tr-rem-col').addEventListener('change', fillOutstanding);
  fillOutstanding();

  document.getElementById('tr-remit-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const restoreButton = setTreasurerButtonBusy(e.submitter, 'กำลังบันทึกรับยอด…');
    try {
    const collectorName = document.getElementById('tr-rem-col').value;
    const amount = parseFloat(document.getElementById('tr-rem-amt').value);
    if (!(amount > 0)) { showToast('กรุณากรอกจำนวนเงินที่รับให้ถูกต้อง', 'error'); return; }
    const note = document.getElementById('tr-rem-note').value.trim();
    const remId = 'REM-' + Date.now() + '-' + Math.floor(Math.random() * 1000);
    const attachmentId = await trUploadOptional('tr-rem-file', 'remittance', remId, e.submitter);
    const res = await waterApiRequest('saveFinanceRecord', { record_type: 'remittance', data: {
      remittance_id: remId, collector_name: collectorName, amount: String(amount), note, attachment_id: attachmentId
    }});
    const rec = (res && res.record) || {};
    if (!res.duplicate) appState.remittances.unshift({
      id: remId, date: rec.date || trNowText(), collectorName, amount: waterNum(rec.amount || amount), note,
      status: 'รับยอดแล้ว', receivedBy: rec.received_by || currentUser.fullName, attachmentId
    });
    closeModal();
    showToast('บันทึกรับยอดเงินเรียบร้อยแล้ว', 'success');
    switchTrTab('collectors');
    } catch (error) {
      showToast(error.message || 'บันทึกข้อมูลไม่สำเร็จ', 'error');
    } finally { restoreButton(); }
  });
}

function renderTrReconcile(container) {
  const m = computeFinancialMetrics();
  if (!appState.reconciliations) appState.reconciliations = [];

  container.innerHTML = `
    <div class="grid grid-cols-1 lg:grid-cols-12 gap-6">
      <div class="lg:col-span-5 bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs space-y-4">
        <h3 class="font-bold text-base text-slate-800 border-b pb-2.5">บันทึกกระทบยอดเงินสดในลิ้นชัก &amp; สมุดบัญชีธนาคาร</h3>
        <div class="bg-emerald-50 border border-emerald-200 p-3 rounded-xl text-xs">
          <span>ยอดที่ควรมี (เงินสดในมือ + ธนาคาร):</span>
          <div class="fit-money text-lg font-bold text-emerald-800 mt-0.5">${formatMoney(m.expectedBalance)} บาท</div>
          ${m.cashOutstanding > 0 ? `<div class="text-[11px] text-emerald-700 mt-1">ยอดกองทุนรวม ${formatMoney(m.netFundBalance)} หักเงินสดค้างนำส่ง ${formatMoney(m.cashOutstanding)} บาท</div>` : ''}
        </div>
        <form id="reconcile-form" class="space-y-3 text-sm">
          <div><label class="block text-xs font-semibold mb-1">เงินสดนับได้จริงในมือ (บาท)</label><input type="number" step="0.01" id="rec-cash" required class="w-full border rounded-xl p-2.5" placeholder="0.00" /></div>
          <div><label class="block text-xs font-semibold mb-1">ยอดเงินคงเหลือในสมุดบัญชีธนาคาร (บาท)</label><input type="number" step="0.01" id="rec-bank" required class="w-full border rounded-xl p-2.5" placeholder="0.00" /></div>
          <div><label class="block text-xs font-semibold mb-1">หมายเหตุการตรวจนับ</label><input type="text" id="rec-note" class="w-full border rounded-xl p-2.5" placeholder="เช่น ตรวจนับประจำสัปดาห์" /></div>
          ${TR_FILE_FIELD('rec-file')}
          <p class="text-[11px] text-slate-500">ยอดที่ควรมีจะคำนวณซ้ำที่เซิร์ฟเวอร์จากข้อมูลล่าสุดตอนบันทึก (กันยอดคลาดเคลื่อนเมื่อมีคนบันทึกพร้อมกัน)</p>
          <button type="submit" class="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-semibold py-2.5 rounded-xl shadow">บันทึกผลการกระทบยอด</button>
        </form>
      </div>

      <div class="lg:col-span-7 bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div class="p-4 border-b border-slate-100"><h3 class="font-bold text-base text-slate-800">ประวัติการกระทบยอดบัญชีของเหรัญญิก</h3></div>
        <div class="overflow-x-auto">
          <table class="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr class="bg-slate-50 border-b text-slate-600">
                <th class="p-3">วัน-เวลา</th>
                <th class="p-3 text-right">ยอดระบบ</th>
                <th class="p-3 text-right">สด + ธนาคารจริง</th>
                <th class="p-3 text-right">ผลต่าง</th>
                <th class="p-3">ผู้ตรวจ</th>
                <th class="p-3"></th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              ${appState.reconciliations.map((r) => `
                <tr>
                  <td class="p-3 text-xs">${r.date}<div class="text-[11px] text-slate-400">${r.note || ''}</div></td>
                  <td class="p-3 text-right">${formatMoney(r.systemBalance)}</td>
                  <td class="p-3 text-right font-semibold">${formatMoney(r.countedCash + r.bankBalance)}</td>
                  <td class="p-3 text-right font-bold ${Math.abs(r.diff) < 0.01 ? 'text-emerald-600' : 'text-red-600'}">${formatMoney(r.diff)}</td>
                  <td class="p-3 text-xs">${r.auditor}${r.updatedBy ? `<div class="text-[10px] text-amber-700">แก้ไขโดย ${r.updatedBy}</div>` : ''}</td>
                  <td class="p-3 whitespace-nowrap text-right">${finRowActions('reconciliation', r)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  document.getElementById('reconcile-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const restoreButton = setTreasurerButtonBusy(e.submitter, 'กำลังบันทึกผล…');
    try {
    const countedCash = parseFloat(document.getElementById('rec-cash').value);
    const bankBalance = parseFloat(document.getElementById('rec-bank').value);
    const note = document.getElementById('rec-note').value.trim();
    if (!(countedCash >= 0) || !(bankBalance >= 0)) { showToast('กรุณากรอกยอดเงินสดและยอดธนาคารให้ถูกต้อง', 'error'); return; }
    const recId = 'REC-' + Date.now() + '-' + Math.floor(Math.random() * 1000);
    const attachmentId = await trUploadOptional('rec-file', 'reconciliation', recId, e.submitter);
    const res = await waterApiRequest('saveFinanceRecord', { record_type: 'reconciliation', data: {
      reconciliation_id: recId, counted_cash: String(countedCash), bank_balance: String(bankBalance), note, attachment_id: attachmentId
    }});
    const rec = (res && res.record) || {};
    if (!res.duplicate) appState.reconciliations.unshift({
      id: recId, date: rec.date || trNowText(), systemBalance: waterNum(rec.system_balance), countedCash, bankBalance,
      diff: waterNum(rec.diff), note, auditor: rec.auditor || currentUser.fullName, attachmentId
    });
    if (Math.abs(waterNum(rec.system_balance) - m.expectedBalance) >= 0.01) showToast('ยอดระบบล่าสุดที่เซิร์ฟเวอร์คือ ' + formatMoney(waterNum(rec.system_balance)) + ' บาท (มีข้อมูลเปลี่ยนระหว่างกรอก)', 'info');
    showToast('บันทึกผลการกระทบยอดเรียบร้อยแล้ว', 'success');
    switchTrTab('reconcile');
    } catch (error) {
      showToast(error.message || 'บันทึกข้อมูลไม่สำเร็จ', 'error');
    } finally { restoreButton(); }
  });
}

function renderTrLedger(container) {
  container.innerHTML = `
    <div class="grid grid-cols-1 lg:grid-cols-12 gap-6">
      <div class="lg:col-span-4 bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs space-y-4">
        <h3 class="font-bold text-base text-slate-800 border-b pb-2.5">บันทึกรายรับ-รายจ่ายอื่น ๆ</h3>
        <form id="tr-ledger-form" class="space-y-3 text-sm">
          <div>
            <label class="block text-xs font-semibold mb-1">ประเภท</label>
            <select id="trl-type" class="w-full border rounded-xl p-2.5">
              <option value="รายจ่าย">รายจ่าย (ค่าไฟฟ้า / ซ่อมท่อ / อะไหล่)</option>
              <option value="รายรับ">รายรับ (ค่าติดตั้งมิเตอร์ / เงินสมทบ)</option>
            </select>
          </div>
          <div><label class="block text-xs font-semibold mb-1">รายการ</label><input type="text" id="trl-cat" required class="w-full border rounded-xl p-2.5" /></div>
          <div><label class="block text-xs font-semibold mb-1">จำนวนเงิน (บาท)</label><input type="number" step="0.01" id="trl-amt" required class="w-full border rounded-xl p-2.5 font-bold" /></div>
          <div><label class="block text-xs font-semibold mb-1">หมายเหตุ</label><input type="text" id="trl-note" class="w-full border rounded-xl p-2.5" /></div>
          ${TR_FILE_FIELD('trl-file')}
          <button type="submit" class="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-semibold py-2.5 rounded-xl shadow">บันทึกรายการ</button>
        </form>
      </div>

      <div class="lg:col-span-8 bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div class="p-4 border-b border-slate-100"><h3 class="font-bold text-base text-slate-800">สมุดบัญชีรายรับ-รายจ่ายอื่น ๆ</h3></div>
        <div class="overflow-x-auto">
          <table class="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr class="bg-slate-50 border-b text-slate-600">
                <th class="p-3">วันที่</th>
                <th class="p-3">ประเภท</th>
                <th class="p-3">รายการ</th>
                <th class="p-3 text-right">จำนวนเงิน</th>
                <th class="p-3">ผู้บันทึก</th>
                <th class="p-3"></th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              ${appState.otherTransactions.map((t) => `
                <tr>
                  <td class="p-3 text-xs">${t.date}</td>
                  <td class="p-3"><span class="px-2 py-0.5 rounded-full text-[11px] font-semibold ${t.type === 'รายรับ' ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'}">${t.type}</span></td>
                  <td class="p-3"><div class="font-medium">${t.category}</div><div class="text-[11px] text-slate-400">${t.note || '-'}</div></td>
                  <td class="p-3 text-right font-bold ${t.type === 'รายรับ' ? 'text-emerald-600' : 'text-red-600'}">${t.type === 'รายรับ' ? '+' : '-'}${formatMoney(t.amount)} ฿</td>
                  <td class="p-3 text-xs text-slate-500">${t.recordedBy}${t.updatedBy ? `<div class="text-[10px] text-amber-700">แก้ไขโดย ${t.updatedBy}</div>` : ''}</td>
                  <td class="p-3 whitespace-nowrap text-right">${finRowActions('transaction', t)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  document.getElementById('tr-ledger-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const restoreButton = setTreasurerButtonBusy(e.submitter, 'กำลังบันทึกรายการ…');
    try {
    const type = document.getElementById('trl-type').value;
    const category = document.getElementById('trl-cat').value.trim();
    const amount = parseFloat(document.getElementById('trl-amt').value);
    const note = document.getElementById('trl-note').value.trim();
    if (!(amount > 0) || !category) { showToast('กรุณากรอกรายการและจำนวนเงินให้ถูกต้อง', 'error'); return; }
    const trxId = 'TRX-' + Date.now() + '-' + Math.floor(Math.random() * 1000);
    const attachmentId = await trUploadOptional('trl-file', 'transaction', trxId, e.submitter);
    const res = await waterApiRequest('saveFinanceRecord', { record_type: 'transaction', data: {
      transaction_id: trxId, type, category, amount: String(amount), note, attachment_id: attachmentId
    }});
    const rec = (res && res.record) || {};
    if (!res.duplicate) appState.otherTransactions.unshift({
      id: trxId, date: rec.date || trNowText(), type, category, amount: waterNum(rec.amount || amount), note,
      recordedBy: rec.recorded_by || currentUser.fullName, attachmentId
    });
    showToast('บันทึกรายการเรียบร้อยแล้ว', 'success');
    switchTrTab('ledger');
    } catch (error) {
      showToast(error.message || 'บันทึกข้อมูลไม่สำเร็จ', 'error');
    } finally { restoreButton(); }
  });
}

function exportFinancialCsv() {
  let csv = '\uFEFFเลขที่บิล,รอบบิล,บ้านเลขที่,ชื่อผู้ใช้น้ำ,หน่วยน้ำ,ยอดรวม(บาท),สถานะ,ช่องทางชำระ,ผู้รับเงิน,ผู้ตรวจสอบ\n';
  appState.bills.forEach((b) => {
    csv += `"${b.billId}","${b.billingMonth}","${b.houseNo}","${b.memberName}",${b.units},${b.totalAmount},"${b.status}","${b.paymentMethod || '-'}","${b.collectedBy || '-'}","${b.verifiedBy || '-'}"\n`;
  });
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `รายงานการเงินเหรัญญิก_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  recordAuditLog('เหรัญญิกส่งออกรายงาน CSV', 'ดาวน์โหลดไฟล์สรุปยอดบิลและการชำระเงิน');
  showToast('ดาวน์โหลดรายงาน CSV เรียบร้อยแล้ว', 'success');
}

/* เลขอ้างอิงเดียวกันถูกใช้กับบิลอื่นแล้ว → อาจเป็นสลิปซ้ำ ให้เหรัญญิกตรวจให้ดี (ไม่บล็อก เผื่อโอนครั้งเดียวจ่ายหลายบิล) */
function duplicateSlipRefNote(b) {
  const ref = String(b.slipRef || '').trim().toLowerCase();
  if (!ref) return '';
  const dup = appState.bills.filter((x) => x.billId !== b.billId && String(x.slipRef || '').trim().toLowerCase() === ref && x.status !== 'รอชำระเงิน');
  return dup.length ? `<p class="text-xs font-semibold text-red-700 bg-red-50 rounded-lg px-2 py-1 mt-1"><i class="fa-solid fa-triangle-exclamation"></i> เลขอ้างอิงนี้ซ้ำกับบิล ${dup.map((x) => escapeHtml(x.billId) + ' (บ้าน ' + escapeHtml(x.houseNo) + ')').join(', ')}</p>` : '';
}
