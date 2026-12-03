/* =========================================================================
   TREASURER.JS — หน้าเหรัญญิก (V7.4) แบบ "งานวันนี้ + ตรวจสลิปทีละใบ"
   - ภาพรวม: เงินกองทุนแยก ธนาคาร / เงินสดกับเหรัญญิก / อยู่กับผู้เก็บเงิน + งานที่ต้องทำวันนี้
   - ตรวจสลิป: ทีละใบ ระบบเช็กยอด เลขอ้างอิงซ้ำ เวลาโอน ให้ก่อน · ปฏิเสธต้องมีเหตุผล (ลูกบ้านเห็น)
   - รับเงินสดนำส่ง: แสดงบิลที่ยังไม่นำส่ง นับเงินจริงแล้วเทียบ (ขาดต้องมีเหตุผล เกินบันทึกไม่ได้)
   - สมุดเงินสด: ทุกบาทที่อยู่ในความดูแลของเหรัญญิก พร้อมยอดคงเหลือสะสม
   - ลูกหนี้ค้างชำระ / กระทบยอด / รายงานรอบบิล (พิมพ์ A4) / ประวัติการแก้ไข
   สิทธิ์และการตรวจยอดทั้งหมดบังคับที่เซิร์ฟเวอร์ (Main.gs ACTION_ROLES, Finance.gs, Bills.gs)
   สูตรเงินกองทุนตรงกับ computeFundSplit ใน Finance.gs — แก้ที่หนึ่งต้องแก้อีกที่ด้วย
========================================================================= */
let trCharts = [];
function destroyTrCharts() { trCharts.forEach((c) => c.destroy()); trCharts = []; }

const trState = { reviewId: '', handoverName: '', handoverCount: '', handoverReason: '', ledgerMonth: '', ledgerFilter: 'all', debtFilter: 'all', debtQ: '', reportCycle: '', auditQ: '', auditFilter: 'fin', recCash: '', recBank: '', recNote: '', showAllUnremitted: false };
const trSlipCache = new Map();   // billId → { state: 'loading'|'ok'|'none'|'error', url, pdf }
const TXN = { IN: 'รายรับ', OUT: 'รายจ่าย', DEPOSIT: 'ฝากธนาคาร', WITHDRAW: 'ถอนเงินสด' };
const TR_DEPOSIT_HINT = 5000;   // เงินสดกับเหรัญญิกเกินเท่านี้ → แนะนำให้นำฝากธนาคาร
const TR_EXPENSE_CATS = [['fa-bolt', 'ค่าไฟปั๊มน้ำ'], ['fa-wrench', 'ซ่อมบำรุง'], ['fa-flask', 'สารเคมี/คลอรีน'], ['fa-gauge', 'มิเตอร์/อะไหล่'], ['fa-user-tie', 'ค่าตอบแทน'], ['fa-ellipsis', 'อื่น ๆ']];
const TR_INCOME_CATS = [['fa-gauge', 'ค่าติดตั้งมิเตอร์'], ['fa-hand-holding-heart', 'เงินสมทบ/อุดหนุน'], ['fa-percent', 'ดอกเบี้ยธนาคาร'], ['fa-gavel', 'ค่าปรับ'], ['fa-ellipsis', 'อื่น ๆ']];

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const trMoney = (n) => formatMoney(n);
const trSigned = (n) => (n > 0 ? '+' : n < 0 ? '−' : '') + formatMoney(Math.abs(n));
function trRerender() { if (typeof navigateTo === 'function') navigateTo(activeRoute, true); }
function switchTrTab(tabId) {
  const routes = { overview: 'fin-overview', payers: 'fin-payers', collectors: 'fin-collectors', reconcile: 'fin-reconcile', ledger: 'fin-ledger' };
  navigateTo(routes[tabId] || 'fin-overview', true);
}
function trNowText() { const now = new Date(); return now.toLocaleDateString('th-TH') + ' ' + now.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }); }
function trDaysAgo(t) {
  if (!t) return '';
  const d0 = new Date(); d0.setHours(0, 0, 0, 0);
  const d1 = new Date(t); d1.setHours(0, 0, 0, 0);
  const days = Math.round((d0 - d1) / 86400000);
  return days <= 0 ? 'วันนี้' : days === 1 ? 'เมื่อวาน' : days + ' วันก่อน';
}
function trShortDate(t, withTime = true) {
  if (!t) return '-';
  const d = new Date(t);
  return `${d.getDate()} ${TH_MONTHS_SHORT[d.getMonth()]} ${String(d.getFullYear() + 543).slice(-2)}${withTime ? ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') : ''}`;
}
const trCycleShort = (bm) => { const p = cycleParts(bm); return p.yy ? `${p.mon} ${p.yy}` : String(bm || ''); };
const trTransferTime = (v) => { const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(String(v || '')); return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime() : 0; };
const txnChannel = (t) => (t.channel === 'เงินสด' ? 'เงินสด' : 'ธนาคาร');   // รายการเก่าที่ไม่ระบุ นับเป็นธนาคาร (ตรงกับ Finance.gs)
const treasurerNames = () => appState.users.filter((u) => u.role === 'treasurer').map((u) => u.fullName);
const isTreasurerRole = () => !!currentUser && currentUser.role === 'treasurer';

/* หัวของหน้าเหรัญญิก (เหรัญญิกไม่มีแถบหัวของแอป ปุ่มออกจากระบบอยู่ที่นี่) */
function trHeader(title, sub, actions = '') {
  return `<header class="cl-head tr-head">
    <div class="cl-head-main">
      <p class="cl-head-role">${escapeHtml(getRoleLabel(currentUser.role))} · <span class="cl-live">อัปเดตสด</span></p>
      <h1>${title}</h1>
      ${sub ? `<p class="cl-head-sub">${sub}</p>` : ''}
    </div>
    ${actions ? `<div class="tr-head-actions">${actions}</div>` : ''}
    ${isTreasurerRole() ? `<button type="button" onclick="logoutUser()" class="mb-hero-logout cl-logout tr-logout" aria-label="ออกจากระบบ" title="ออกจากระบบ"><i class="fa-solid fa-right-from-bracket" aria-hidden="true"></i><span>ออกจากระบบ</span></button>` : ''}
  </header>`;
}
const trBtn = (label, onclick, icon = '', cls = '') => `<button type="button" onclick="${onclick}" class="tr-btn ${cls}">${icon ? `<i class="fa-solid ${icon}" aria-hidden="true"></i>` : ''}<span>${label}</span></button>`;
const trEmpty = (icon, text) => `<div class="tr-empty"><i class="fa-solid ${icon}" aria-hidden="true"></i><p>${text}</p></div>`;

/* =========================================================================
   ตัวเลขการเงิน (ตรงกับ Finance.gs computeFundSplit)
========================================================================= */
/* เงินสดของผู้เก็บเงินแต่ละคน + บิลที่ยังไม่นำส่ง (นับยอดนำส่งชดบิลเก่าสุดก่อน) */
function trCollectorStats() {
  const tn = treasurerNames();
  const map = new Map();
  const get = (n) => {
    if (!map.has(n)) map.set(n, { name: n, user: appState.users.find((u) => u.fullName === n) || null, bills: [], remits: [], collected: 0, remitted: 0 });
    return map.get(n);
  };
  appState.users.filter((u) => ['collector', 'staff', 'admin'].includes(u.role) && u.active !== false).forEach((u) => get(u.fullName));
  appState.bills.forEach((b) => {
    if (b.status === 'ชำระแล้ว' && b.paymentMethod === 'เงินสด' && b.collectedBy && !tn.includes(b.collectedBy)) { const c = get(b.collectedBy); c.bills.push(b); c.collected += Number(b.totalAmount) || 0; }
  });
  (appState.remittances || []).forEach((r) => { if (r.status === 'รับยอดแล้ว') { const c = get(r.collectorName); c.remits.push(r); c.remitted += Number(r.amount) || 0; } });
  return [...map.values()].map((c) => {
    c.collected = r2(c.collected); c.remitted = r2(c.remitted); c.holding = r2(c.collected - c.remitted);
    let left = c.remitted;
    c.unremitted = [];
    [...c.bills].sort((a, b) => stampTime(a.paidDate) - stampTime(b.paidDate)).forEach((b) => {
      const amt = Number(b.totalAmount) || 0;
      if (left >= amt - 0.001) { left = r2(left - amt); return; }
      c.unremitted.push({ bill: b, left: r2(amt - left), t: stampTime(b.paidDate) });
      left = 0;
    });
    c.oldest = c.unremitted.length ? c.unremitted[0].t : 0;
    c.lastRemit = c.remits.reduce((m, r) => Math.max(m, stampTime(r.date)), 0);
    return c;
  }).sort((a, b) => b.holding - a.holding || a.name.localeCompare(b.name, 'th'));
}

function computeFinancialMetrics() {
  const tn = treasurerNames();
  const paid = appState.bills.filter((b) => b.status === 'ชำระแล้ว');
  let bank = 0, cash = 0;
  paid.forEach((b) => {
    const amt = Number(b.totalAmount) || 0;
    if (b.paymentMethod === 'เงินสด') { if (tn.includes(b.collectedBy)) cash += amt; } else bank += amt;
  });
  (appState.remittances || []).forEach((r) => { if (r.status === 'รับยอดแล้ว') cash += Number(r.amount) || 0; });
  (appState.otherTransactions || []).forEach((t) => {
    const amt = Number(t.amount) || 0;
    if (t.type === TXN.IN) { if (txnChannel(t) === 'เงินสด') cash += amt; else bank += amt; }
    else if (t.type === TXN.OUT) { if (txnChannel(t) === 'เงินสด') cash -= amt; else bank -= amt; }
    else if (t.type === TXN.DEPOSIT) { cash -= amt; bank += amt; }
    else if (t.type === TXN.WITHDRAW) { cash += amt; bank -= amt; }
  });
  const collectors = trCollectorStats();
  const cashOutstanding = r2(collectors.reduce((s, c) => s + Math.max(0, c.holding), 0));
  const sum = (list) => r2(list.reduce((s, b) => s + (Number(b.totalAmount) || 0), 0));
  const pending = appState.bills.filter((b) => b.status === 'รอตรวจสอบ');
  const unpaid = appState.bills.filter((b) => b.status === 'รอชำระเงิน');
  const trx = appState.otherTransactions || [];
  const otherIncome = r2(trx.filter((t) => t.type === TXN.IN).reduce((s, t) => s + t.amount, 0));
  const otherExpense = r2(trx.filter((t) => t.type === TXN.OUT).reduce((s, t) => s + t.amount, 0));
  bank = r2(bank); cash = r2(cash);
  return {
    bank, treasurerCash: cash, cashOutstanding, collectors,
    netFundBalance: r2(bank + cash + cashOutstanding), expectedBalance: r2(bank + cash),
    paidWater: sum(paid), pendingVerify: sum(pending), pendingCount: pending.length, unpaidWater: sum(unpaid), unpaidCount: unpaid.length,
    cashTotal: sum(paid.filter((b) => b.paymentMethod === 'เงินสด')), transferTotal: sum(paid.filter((b) => b.paymentMethod !== 'เงินสด')),
    otherIncome, otherExpense
  };
}

/* รายการเงินที่อยู่ในความดูแลของเหรัญญิก (ธนาคาร + เงินสดเหรัญญิก) เรียงตามเวลา พร้อมยอดสะสม */
function trLedgerEntries() {
  const tn = treasurerNames();
  const out = [];
  appState.bills.forEach((b) => {
    if (b.status !== 'ชำระแล้ว') return;
    const amt = Number(b.totalAmount) || 0;
    const base = { t: stampTime(b.paidDate), kind: 'water', label: `ค่าน้ำ บ้าน ${b.houseNo}`, who: b.memberName, amount: amt, ref: { type: 'bill', id: b.billId } };
    if (b.paymentMethod === 'เงินสด') {
      if (!tn.includes(b.collectedBy)) return;   // ผู้เก็บเงินรับ → เข้ากองทุนตอนนำส่ง
      out.push({ ...base, cash: amt, bank: 0, sub: `รอบ ${trCycleShort(b.billingMonth)} · เงินสด · รับโดย ${b.collectedBy}`, tag: 'ค่าน้ำ · เงินสด', by: b.collectedBy });
    } else {
      out.push({ ...base, cash: 0, bank: amt, sub: `รอบ ${trCycleShort(b.billingMonth)} · โอน${b.verifiedBy ? ' · อนุมัติโดย ' + b.verifiedBy : ''}`, tag: 'ค่าน้ำ · โอน', by: b.verifiedBy || '-', slip: true });
    }
  });
  (appState.remittances || []).forEach((r) => {
    if (r.status !== 'รับยอดแล้ว') return;
    out.push({ t: stampTime(r.date), kind: 'remit', label: `รับเงินสดจาก ${r.collectorName}`, sub: r.note || 'นำส่งเงินสด', tag: 'รับเงินสด', amount: r.amount, cash: r.amount, bank: 0, by: r.receivedBy, rec: r, recType: 'remittance' });
  });
  (appState.otherTransactions || []).forEach((t) => {
    const ch = txnChannel(t), amt = Number(t.amount) || 0;
    const legacy = (t.type === TXN.IN || t.type === TXN.OUT) && !t.channel;
    const e = { t: stampTime(t.date), label: t.category, sub: [t.note, legacy ? 'ไม่ได้ระบุช่องทาง (นับเป็นธนาคาร)' : ''].filter(Boolean).join(' · '), amount: amt, by: t.recordedBy, rec: t, recType: 'transaction', legacy };
    if (t.type === TXN.IN) out.push({ ...e, kind: 'income', tag: 'รายรับอื่น · ' + ch, cash: ch === 'เงินสด' ? amt : 0, bank: ch === 'เงินสด' ? 0 : amt });
    else if (t.type === TXN.OUT) out.push({ ...e, kind: 'expense', tag: t.category + ' · ' + ch, cash: ch === 'เงินสด' ? -amt : 0, bank: ch === 'เงินสด' ? 0 : -amt });
    else if (t.type === TXN.DEPOSIT) out.push({ ...e, kind: 'move', label: 'ฝากเงินสดเข้าธนาคาร', tag: 'ฝากธนาคาร', cash: -amt, bank: amt });
    else if (t.type === TXN.WITHDRAW) out.push({ ...e, kind: 'move', label: 'ถอนเงินสดจากธนาคาร', tag: 'ถอนเงินสด', cash: amt, bank: -amt });
  });
  out.sort((a, b) => a.t - b.t);
  let bal = 0;
  out.forEach((e) => { e.delta = r2(e.cash + e.bank); bal = r2(bal + e.delta); e.balance = bal; });
  return out;
}
const trMonthKey = (t) => { const d = new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); };
const trMonthLabel = (k) => { const [y, m] = k.split('-').map(Number); return TH_MONTHS[m - 1] + ' ' + (y + 543); };
const trMonthRange = (k) => { const [y, m] = k.split('-').map(Number); return [new Date(y, m - 1, 1).getTime(), new Date(y, m, 1).getTime() - 1]; };

/* ลูกหนี้: บิลรอชำระเงินรวมตามบ้าน */
function trDebtors() {
  const map = new Map();
  appState.bills.filter((b) => b.status === 'รอชำระเงิน').forEach((b) => {
    const h = String(b.houseNo).trim();
    if (!map.has(h)) map.set(h, { houseNo: h, name: b.memberName, bills: [], amount: 0 });
    const d = map.get(h);
    d.bills.push(b); d.amount = r2(d.amount + (Number(b.totalAmount) || 0));
  });
  return [...map.values()].map((d) => {
    d.bills.sort((a, b) => billSortKey(a) - billSortKey(b));
    d.name = d.bills[d.bills.length - 1].memberName || d.name;
    d.count = d.bills.length;
    d.bucket = d.count >= 3 ? '3' : String(d.count);
    return d;
  }).sort((a, b) => b.count - a.count || b.amount - a.amount || houseSort(a.houseNo, b.houseNo));
}

/* =========================================================================
   หน้าแรก: งานวันนี้
========================================================================= */
function trTasks(m) {
  const tasks = [];
  const pend = appState.bills.filter((b) => b.status === 'รอตรวจสอบ');
  const oldest = pend.reduce((min, b) => { const t = stampTime(b.paidDate); return t && (!min || t < min) ? t : min; }, 0);
  tasks.push(pend.length
    ? { icon: 'fa-receipt', tone: 'blue', title: `ตรวจสลิปโอน ${pend.length} รายการ`, sub: `รวม ${trMoney(m.pendingVerify)} บาท${oldest ? ' · เก่าสุด ' + trDaysAgo(oldest) : ''}`, cta: 'เริ่มตรวจ', go: "navigateTo('fin-payers')", primary: true }
    : { done: true, title: 'ไม่มีสลิปรอตรวจ', go: "navigateTo('fin-payers')" });
  const holders = m.collectors.filter((c) => c.holding > 0.009);
  tasks.push(holders.length
    ? { icon: 'fa-hand-holding-dollar', tone: 'amber', title: 'รับเงินสดจากผู้เก็บเงิน', sub: holders.slice(0, 2).map((c) => `${c.name.split(' ')[0]} ${trMoney(c.holding)}`).join(' · ') + (holders.length > 2 ? ` · อีก ${holders.length - 2} คน` : ''), cta: 'รับเงิน', go: "navigateTo('fin-collectors')" }
    : { done: true, title: 'ผู้เก็บเงินนำส่งครบแล้ว', go: "navigateTo('fin-collectors')" });
  if (m.treasurerCash > TR_DEPOSIT_HINT) tasks.push({ icon: 'fa-building-columns', tone: 'teal', title: `นำเงินสด ${trMoney(m.treasurerCash)} บาทฝากธนาคาร`, sub: 'เงินสดกับเหรัญญิกเกิน ' + trMoney(TR_DEPOSIT_HINT) + ' บาท', cta: 'บันทึกฝาก', go: "openTrEntryModal('ฝากธนาคาร')" });
  const recs = appState.reconciliations || [];
  const lastRec = recs.reduce((best, r) => (stampTime(r.date) > (best ? stampTime(best.date) : 0) ? r : best), null);
  const thisMonth = lastRec && trMonthKey(stampTime(lastRec.date)) === trMonthKey(Date.now());
  tasks.push(thisMonth
    ? { done: true, title: `กระทบยอดเดือนนี้แล้ว${Math.abs(lastRec.diff) < 0.01 ? ' · ตรงยอด' : ' · ต่าง ' + trSigned(lastRec.diff)}`, go: "navigateTo('fin-reconcile')" }
    : { icon: 'fa-scale-balanced', tone: 'slate', title: 'กระทบยอดเดือนนี้', sub: lastRec ? `ครั้งล่าสุด ${trShortDate(stampTime(lastRec.date), false)} · ${Math.abs(lastRec.diff) < 0.01 ? 'ตรงยอด' : 'ต่าง ' + trSigned(lastRec.diff)}` : 'ยังไม่เคยกระทบยอด', cta: 'นับเงิน', go: "navigateTo('fin-reconcile')" });
  const long = trDebtors().filter((d) => d.count >= 3);
  if (long.length) tasks.push({ icon: 'fa-user-clock', tone: 'red', title: `ลูกบ้านค้าง 3 รอบขึ้นไป ${long.length} บ้าน`, sub: `รวม ${trMoney(long.reduce((s, d) => s + d.amount, 0))} บาท`, cta: 'ดูรายชื่อ', go: "trState.debtFilter='3';navigateTo('fin-debtors')" });
  return tasks;
}
function trTaskRow(t) {
  if (t.done) return `<button type="button" onclick="${t.go}" class="tr-task is-done"><i class="fa-solid fa-circle-check" aria-hidden="true"></i><span>${t.title}</span></button>`;
  return `<button type="button" onclick="${t.go}" class="tr-task">
    <span class="tr-task-ic is-${t.tone}"><i class="fa-solid ${t.icon}" aria-hidden="true"></i></span>
    <span class="tr-task-txt"><b>${t.title}</b><small>${t.sub}</small></span>
    <span class="tr-task-cta ${t.primary ? 'is-primary' : ''}">${t.cta}</span>
  </button>`;
}

function renderTrOverview(container) {
  const m = computeFinancialMetrics();
  const tasks = trTasks(m);
  const open = tasks.filter((t) => !t.done).length;
  const latest = latestBilledCycleNum();
  const cycle = latest ? cycleFromNum(latest) : '';
  const cyc = appState.bills.filter((b) => cycle && normMonth(b.billingMonth) === cycle);
  const cnt = (s) => cyc.filter((b) => b.status === s).length;
  const amt = (s) => cyc.filter((b) => b.status === s).reduce((x, b) => x + b.totalAmount, 0);
  const pct = (n) => (cyc.length ? (n / cyc.length) * 100 : 0);
  const fin = /เงิน|สลิป|นำส่ง|กระทบยอด|รายรับ|รายจ่าย|ฝาก|ถอน|ชำระ/;
  const logs = (appState.auditLogs || []).filter((l) => fin.test(l.action)).slice(0, 6);
  const hello = (() => { const h = new Date().getHours(); return h < 12 ? 'สวัสดีตอนเช้า' : h < 17 ? 'สวัสดีตอนบ่าย' : 'สวัสดีตอนเย็น'; })();
  container.innerHTML = `<div class="cl-page tr-page">
    ${trHeader(escapeHtml(currentUser.fullName), hello + ' · ' + (open ? `วันนี้มีงาน ${open} อย่าง` : 'วันนี้ไม่มีงานค้าง'))}
    <div class="tr-home">
      <div class="tr-home-side">
        <section class="tr-fund" aria-label="เงินกองทุน">
          <span>เงินกองทุนประปาทั้งหมด</span>
          <div class="tr-fund-big num">${trMoney(m.netFundBalance)} <small>บาท</small></div>
          <div class="tr-fund-bar" aria-hidden="true">
            <span style="flex:${Math.max(0, m.bank)};background:#60a5fa"></span><span style="flex:${Math.max(0, m.treasurerCash)};background:#2dd4bf"></span><span style="flex:${Math.max(0, m.cashOutstanding)};background:#fbbf24"></span>
          </div>
          <dl class="tr-fund-g">
            <div><dt><i class="tr-sw" style="background:#60a5fa"></i>ในบัญชีธนาคาร</dt><dd class="num">${trMoney(m.bank)}</dd></div>
            <div><dt><i class="tr-sw" style="background:#2dd4bf"></i>เงินสดกับเหรัญญิก</dt><dd class="num">${trMoney(m.treasurerCash)}</dd></div>
            <div><dt><i class="tr-sw" style="background:#fbbf24"></i>อยู่กับผู้เก็บเงิน</dt><dd class="num">${trMoney(m.cashOutstanding)}</dd></div>
            <div><dt><i class="tr-sw" style="background:transparent;border:1px dashed #94a3b8"></i>รอตรวจสลิป (ยังไม่นับ)</dt><dd class="num">${trMoney(m.pendingVerify)}</dd></div>
          </dl>
          <button type="button" onclick="navigateTo('fin-ledger')" class="cl-wallet-link">ดูสมุดเงินสด <i class="fa-solid fa-chevron-right" aria-hidden="true"></i></button>
        </section>
        ${cycle ? `<button type="button" onclick="trState.reportCycle='${cycle}';navigateTo('fin-report')" class="cl-prog tr-cycle">
          <div class="cl-ring" style="--p1:${pct(cnt('ชำระแล้ว'))}%;--p2:${pct(cnt('ชำระแล้ว') + cnt('รอตรวจสอบ'))}%"><div><b class="num">${cnt('ชำระแล้ว')}</b><small>/ ${cyc.length} บิล</small></div></div>
          <div class="min-w-0 text-left"><h2>รอบ ${escapeHtml(cycleLabel(cycle))}</h2>
            <p><span class="cl-dot is-paid"></span>เก็บแล้ว ${trMoney(amt('ชำระแล้ว'))} · <span class="cl-dot is-pending"></span>รอตรวจ ${cnt('รอตรวจสอบ')}<br><span class="cl-dot is-due"></span>ค้าง ${cnt('รอชำระเงิน')} บิล · <b class="num">${trMoney(amt('รอชำระเงิน'))} ฿</b></p>
            <span class="tr-link">ดูรายงานรอบนี้ <i class="fa-solid fa-chevron-right" aria-hidden="true"></i></span></div>
        </button>` : ''}
      </div>
      <div class="tr-home-main">
        <section class="tr-card">
          <div class="tr-card-h"><h2>งานที่ต้องทำวันนี้</h2><span class="tr-muted">${open ? open + ' งาน' : 'เรียบร้อย'}</span></div>
          <div class="tr-tasks">${tasks.filter((t) => !t.done).map(trTaskRow).join('')}${tasks.filter((t) => t.done).map(trTaskRow).join('')}</div>
        </section>
        <section class="tr-card">
          <div class="tr-card-h"><h2>ความเคลื่อนไหวล่าสุด</h2><button type="button" onclick="navigateTo('fin-audit')" class="tr-link">ดูทั้งหมด</button></div>
          ${logs.length ? `<ul class="tr-feed">${logs.map((l) => `<li><b>${escapeHtml(l.action.replace(/^\[หน้าเว็บ\]\s*/, ''))}</b><span>${escapeHtml(l.detail)}</span><small>${escapeHtml(l.actor)} · ${escapeHtml(formatStamp(l.timestamp))}</small></li>`).join('')}</ul>` : '<p class="tr-muted text-sm">ยังไม่มีรายการ</p>'}
        </section>
      </div>
    </div>
  </div>`;
}

/* =========================================================================
   ตรวจสลิปโอนทีละใบ
========================================================================= */
const trPendingBills = () => appState.bills.filter((b) => b.status === 'รอตรวจสอบ').sort((a, b) => (stampTime(a.paidDate) || 0) - (stampTime(b.paidDate) || 0));

function trSlipChecks(b) {
  const checks = [];
  if (b.transferAmount == null) checks.push({ s: 'info', t: 'ลูกบ้านไม่ได้กรอกยอดโอน', v: 'เทียบกับสลิปเอง' });
  else if (Math.abs(b.transferAmount - b.totalAmount) < 0.01) checks.push({ s: 'ok', t: 'ยอดโอนตรงกับบิล', v: trMoney(b.transferAmount) });
  else checks.push({ s: 'bad', t: `ยอดโอน ${trMoney(b.transferAmount)} ไม่ตรงกับบิล`, v: (b.transferAmount > b.totalAmount ? 'เกิน ' : 'ขาด ') + trMoney(Math.abs(b.transferAmount - b.totalAmount)) });
  const ref = String(b.slipRef || '').trim().toLowerCase();
  if (!ref) checks.push({ s: 'info', t: 'ไม่มีเลขอ้างอิงสลิป', v: 'ดูจากรูปสลิป' });
  else {
    const dup = appState.bills.filter((x) => x.billId !== b.billId && String(x.slipRef || '').trim().toLowerCase() === ref && x.status !== 'รอชำระเงิน');
    if (dup.length) {
      const sameHouse = dup.every((x) => x.houseNo === b.houseNo);
      checks.push({ s: sameHouse ? 'warn' : 'bad', t: `เลขอ้างอิงซ้ำกับ${dup.map((x) => ' บ้าน ' + escapeHtml(x.houseNo) + ' (' + trCycleShort(x.billingMonth) + ')').join(',')}`, v: sameHouse ? 'โอนครั้งเดียวจ่ายหลายรอบ?' : 'อาจใช้สลิปซ้ำ' });
    } else checks.push({ s: 'ok', t: 'เลขอ้างอิงไม่ซ้ำกับบิลอื่น', v: `<span class="font-mono">${escapeHtml(b.slipRef.length > 12 ? b.slipRef.slice(0, 5) + '…' + b.slipRef.slice(-4) : b.slipRef)}</span>` });
  }
  const tt = trTransferTime(b.transferAt), created = stampTime(b.createdAt);
  if (!tt) checks.push({ s: 'info', t: 'ไม่ได้ระบุเวลาโอน', v: 'ดูจากรูปสลิป' });
  else if (tt > Date.now() + 10 * 60000) checks.push({ s: 'bad', t: 'เวลาโอนอยู่ในอนาคต', v: escapeHtml(formatTransferAt(b.transferAt)) });
  else if (created && tt < created - 86400000) checks.push({ s: 'warn', t: 'โอนก่อนวันออกบิล', v: escapeHtml(formatTransferAt(b.transferAt)) });
  else checks.push({ s: 'ok', t: 'โอนหลังออกบิล', v: escapeHtml(formatTransferAt(b.transferAt)) });
  checks.push({ s: 'manual', t: 'เช็กในแอปธนาคารว่าเงินเข้าจริง', v: 'คุณเช็กเอง' });
  const worst = checks.some((c) => c.s === 'bad') ? 'bad' : checks.some((c) => c.s === 'warn') ? 'warn' : checks.some((c) => c.s === 'info') ? 'info' : 'ok';
  const badge = { bad: checks[0].s === 'bad' ? 'ยอดไม่ตรง' : 'ต้องระวัง', warn: 'ตรวจให้ดี', info: 'ตรวจเอง', ok: 'ผ่านทุกข้อ' }[worst];
  return { checks, worst, badge };
}
const TR_CHECK_ICON = { ok: 'fa-circle-check', bad: 'fa-circle-xmark', warn: 'fa-triangle-exclamation', info: 'fa-circle-info', manual: 'fa-building-columns' };

function trSlipHtml(b) {
  const c = trSlipCache.get(b.billId);
  const facts = `<dl class="tr-slip-facts">
    <div><dt>เวลาโอน</dt><dd>${b.transferAt ? escapeHtml(formatTransferAt(b.transferAt)) : '-'}</dd></div>
    <div><dt>ยอดที่แจ้ง</dt><dd class="num">${b.transferAmount != null ? trMoney(b.transferAmount) + ' บาท' : '-'}</dd></div>
    <div><dt>เลขอ้างอิง</dt><dd class="font-mono">${escapeHtml(b.slipRef || '-')}</dd></div>
  </dl>`;
  if (!c || c.state === 'loading') return `<div class="tr-slip-ph"><span class="loading-spinner" aria-hidden="true"></span><p>กำลังโหลดรูปสลิป…</p></div>`;
  if (c.state === 'none') return `<div class="tr-slip-ph"><i class="fa-regular fa-image" aria-hidden="true"></i><p>ลูกบ้านไม่ได้แนบรูปสลิป<br><small>ตรวจจากข้อมูลที่แจ้งและแอปธนาคาร</small></p>${facts}</div>`;
  if (c.state === 'error') return `<div class="tr-slip-ph"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i><p>โหลดรูปสลิปไม่สำเร็จ</p><button type="button" class="tr-btn" onclick="trSlipCache.delete('${esc(b.billId)}');trLoadSlip('${esc(b.billId)}')">ลองใหม่</button>${facts}</div>`;
  if (c.pdf) return `<div class="tr-slip-ph"><i class="fa-solid fa-file-pdf" aria-hidden="true"></i><p>สลิปเป็นไฟล์ PDF</p><a class="tr-btn" href="${c.url}" target="_blank" rel="noopener">เปิดไฟล์</a>${facts}</div>`;
  return `<img src="${c.url}" alt="สลิปโอนเงิน บ้าน ${esc(b.houseNo)}" class="tr-slip-img" style="transform:rotate(${c.rot || 0}deg)">
    <div class="tr-slip-tools"><button type="button" class="chip" onclick="trRotateSlip('${esc(b.billId)}')"><i class="fa-solid fa-rotate-right" aria-hidden="true"></i> หมุน</button>
    <a class="chip" href="${c.url}" target="_blank" rel="noopener"><i class="fa-solid fa-magnifying-glass-plus" aria-hidden="true"></i> ขยาย</a></div>`;
}
function trPaintSlip(billId) {
  const el = document.getElementById('tr-slip');
  const b = appState && appState.bills.find((x) => x.billId === billId);
  if (el && b && el.dataset.bill === billId) el.innerHTML = trSlipHtml(b);
}
function trRotateSlip(billId) { const c = trSlipCache.get(billId); if (c) { c.rot = ((c.rot || 0) + 90) % 360; trPaintSlip(billId); } }
async function trLoadSlip(billId) {
  if (trSlipCache.has(billId)) return;
  const b = appState.bills.find((x) => x.billId === billId);
  if (!b) return;
  const att = billSlipAttachmentId(b);
  if (!att && !/^(HAS_SLIP|data:image)/.test(String(b.slipUrl || ''))) { trSlipCache.set(billId, { state: 'none' }); trPaintSlip(billId); return; }
  trSlipCache.set(billId, { state: 'loading' });
  trPaintSlip(billId);
  try {
    if (att) {
      const res = await waterApiRequest('getAttachment', { attachment_id: att }, '', { silent: true, busyButton: false, timeout: 60000 });
      const bytes = Uint8Array.from(atob(res.data), (ch) => ch.charCodeAt(0));
      trSlipCache.set(billId, { state: 'ok', url: URL.createObjectURL(new Blob([bytes], { type: res.mime })), pdf: res.mime === 'application/pdf' });
    } else {
      const res = await waterApiRequest('getSlip', { bill_id: billId }, '', { silent: true, busyButton: false });
      const url = String(res.slip_url || '');
      trSlipCache.set(billId, /^data:image\//.test(url) ? { state: 'ok', url } : { state: 'none' });
    }
  } catch (e) {
    trSlipCache.set(billId, { state: 'error' });
  }
  trPaintSlip(billId);
}
function trPick(id) { trState.reviewId = id; trRerender(); }

function renderTrPayers(container) {
  const queue = trPendingBills();
  const total = queue.reduce((s, b) => s + b.totalAmount, 0);
  const recent = appState.bills.filter((b) => b.status === 'ชำระแล้ว' && b.paymentMethod !== 'เงินสด').sort((a, b) => stampTime(b.paidDate) - stampTime(a.paidDate)).slice(0, 8);
  const recentHtml = `<section class="tr-card"><div class="tr-card-h"><h2>อนุมัติแล้วล่าสุด</h2><button type="button" onclick="navigateTo('fin-ledger')" class="tr-link">ดูในสมุดเงินสด</button></div>
    ${recent.length ? `<ul class="tr-rows">${recent.map((b) => `<li><span class="tr-house">${escapeHtml(b.houseNo)}</span><span class="tr-rows-txt">${escapeHtml(b.memberName)}<small>รอบ ${trCycleShort(b.billingMonth)} · ${b.verifiedBy ? 'อนุมัติโดย ' + escapeHtml(b.verifiedBy) : ''}</small></span><b class="num pos">${trMoney(b.totalAmount)}</b></li>`).join('')}</ul>` : '<p class="tr-muted text-sm">ยังไม่มีรายการ</p>'}</section>`;
  if (!queue.length) {
    container.innerHTML = `<div class="cl-page tr-page">${trHeader('ตรวจสลิปโอน', 'ไม่มีสลิปรอตรวจ')}
      <section class="tr-card">${trEmpty('fa-circle-check', 'ตรวจครบทุกใบแล้ว<br><small>เมื่อลูกบ้านแจ้งโอน รายการจะขึ้นที่นี่ทันที</small>')}</section>${recentHtml}</div>`;
    return;
  }
  let idx = queue.findIndex((b) => b.billId === trState.reviewId);
  if (idx < 0) idx = 0;
  const b = queue[idx];
  trState.reviewId = b.billId;
  const ck = trSlipChecks(b);
  const prev = queue[idx - 1], next = queue[idx + 1];
  container.innerHTML = `<div class="cl-page tr-page">
    ${trHeader('ตรวจสลิปโอน', `${queue.length} รายการ รวม ${trMoney(total)} บาท · ระบบเทียบยอดและเลขอ้างอิงให้ก่อนแล้ว`)}
    <div class="tr-review">
      <aside class="tr-card tr-queue" aria-label="คิวรอตรวจ">
        <div class="tr-card-h"><h2>คิวรอตรวจ</h2><span class="tr-muted">${queue.length}</span></div>
        <ul>${queue.map((q) => { const c = trSlipChecks(q); return `<li><button type="button" onclick="trPick('${esc(q.billId)}')" class="tr-q ${q.billId === b.billId ? 'is-on' : ''}" ${q.billId === b.billId ? 'aria-current="true"' : ''}>
          <span class="tr-q-top"><b>${escapeHtml(q.houseNo)} · ${escapeHtml(q.memberName)}</b><span class="num">${trMoney(q.totalAmount)}</span></span>
          <span class="tr-q-bot"><small>แจ้ง ${escapeHtml(formatStamp(q.paidDate))}</small><span class="tr-pill is-${c.worst}">${c.badge}</span></span></button></li>`; }).join('')}</ul>
      </aside>
      <div class="tr-review-mobilebar">
        <div class="tr-steps" aria-hidden="true">${queue.map((q, i) => `<span class="${i < idx ? 'is-done' : i === idx ? 'is-on' : ''}"></span>`).join('')}</div>
        <div class="tr-steps-nav"><button type="button" class="tr-icon-btn" ${prev ? `onclick="trPick('${esc(prev.billId)}')"` : 'disabled'} aria-label="ใบก่อนหน้า"><i class="fa-solid fa-chevron-left"></i></button>
          <span>ใบที่ ${idx + 1} จาก ${queue.length}</span>
          <button type="button" class="tr-icon-btn" ${next ? `onclick="trPick('${esc(next.billId)}')"` : 'disabled'} aria-label="ใบถัดไป"><i class="fa-solid fa-chevron-right"></i></button></div>
      </div>
      <section class="tr-card tr-bill">
        <p class="tr-muted text-xs">บิล ${escapeHtml(b.billId)} · รอบ ${escapeHtml(cycleLabel(normMonth(b.billingMonth)))}</p>
        <h2>บ้าน ${escapeHtml(b.houseNo)} · ${escapeHtml(b.memberName)}</h2>
        <div class="tr-bill-amt num">${trMoney(b.totalAmount)} <small>บาท</small></div>
        <p class="tr-muted text-xs">แจ้งโอนเมื่อ ${escapeHtml(formatStamp(b.paidDate))}</p>
      </section>
      <section class="tr-card tr-slip" id="tr-slip" data-bill="${esc(b.billId)}" aria-label="รูปสลิป">${trSlipHtml(b)}</section>
      <section class="tr-card tr-checks" aria-label="ผลการตรวจอัตโนมัติ">
        <ul>${ck.checks.map((c) => `<li class="is-${c.s}"><i class="fa-solid ${TR_CHECK_ICON[c.s]}" aria-hidden="true"></i><span>${c.t}</span><span class="tr-check-v">${c.v}</span></li>`).join('')}</ul>
      </section>
      <div class="tr-actions">
        <button type="button" onclick="trApprove('${esc(b.billId)}', this)" class="tr-btn is-go is-lg"><i class="fa-solid fa-check" aria-hidden="true"></i><span>อนุมัติ${next ? ' แล้วไปใบถัดไป' : ''}</span></button>
        <button type="button" onclick="trRejectModal('${esc(b.billId)}')" class="tr-btn is-danger is-lg"><span>ปฏิเสธ พร้อมเหตุผล</span></button>
      </div>
    </div>
    ${recentHtml}
  </div>`;
  trLoadSlip(b.billId);
  if (next) trLoadSlip(next.billId);   // โหลดใบถัดไปไว้ล่วงหน้า
}

async function trApprove(billId, button) {
  const queue = trPendingBills();
  const i = queue.findIndex((x) => x.billId === billId);
  const b = queue[i];
  if (!b) return;
  const next = queue[i + 1] || queue[i - 1];
  try {
    await waterApiRequest('approveBill', { bill_id: billId, status: 'ชำระแล้ว', payment_method: 'โอนเงิน' }, '', { toast: false, busyButton: button });
    Object.assign(b, { status: 'ชำระแล้ว', paymentMethod: 'โอนเงิน', verifiedBy: currentUser.fullName, rejectReason: '' });
    showToast(`อนุมัติบ้าน ${b.houseNo} ${trMoney(b.totalAmount)} บาทแล้ว`, 'success');
    trState.reviewId = next ? next.billId : '';
    trRerender();
  } catch (error) {
    showToast(error.message || 'อนุมัติไม่สำเร็จ กรุณาลองอีกครั้ง', 'error');
    if (serverError(error)) refreshSoon();
  }
}
function trRejectModal(billId) {
  const b = appState.bills.find((x) => x.billId === billId);
  if (!b) return;
  const presets = ['ไม่พบเงินเข้าบัญชี', 'ยอดเงินไม่ตรงกับบิล', 'รูปสลิปไม่ชัด', 'สลิปซ้ำกับที่เคยแจ้ง', 'โอนผิดบัญชี'];
  openModal(`<div class="p-5 sm:p-6 space-y-4">
    <div class="flex justify-between items-start gap-3"><div><h3 class="font-bold text-base">ปฏิเสธสลิป บ้าน ${escapeHtml(b.houseNo)}</h3><p class="text-xs text-slate-500">${escapeHtml(b.memberName)} · ${trMoney(b.totalAmount)} บาท · บิลจะกลับเป็น "รอชำระเงิน"</p></div>
      <button type="button" onclick="closeModal()" class="text-slate-400 p-1" aria-label="ปิด"><i class="fa-solid fa-xmark"></i></button></div>
    <form id="tr-reject-form" class="space-y-3 text-sm" novalidate>
      <div class="flex flex-wrap gap-2">${presets.map((p) => `<button type="button" class="chip" onclick="document.getElementById('tr-reject-reason').value='${p}'">${p}</button>`).join('')}</div>
      <div><label class="block text-xs font-semibold mb-1" for="tr-reject-reason">เหตุผล * (ลูกบ้านจะเห็นข้อความนี้)</label><input id="tr-reject-reason" maxlength="200" required class="w-full border rounded-xl p-2.5" placeholder="เช่น ไม่พบเงินเข้าบัญชีตามเวลาที่แจ้ง"></div>
      <div class="flex justify-end gap-2"><button type="button" onclick="closeModal()" class="tr-btn">ยกเลิก</button><button type="submit" class="tr-btn is-danger-solid">ปฏิเสธสลิป</button></div>
    </form></div>`, 'max-w-md');
  document.getElementById('tr-reject-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const reason = document.getElementById('tr-reject-reason').value.trim();
    if (reason.length < 3) { showToast('กรุณาระบุเหตุผลอย่างน้อย 3 ตัวอักษร', 'error'); return; }
    const queue = trPendingBills();
    const i = queue.findIndex((x) => x.billId === billId);
    const next = queue[i + 1] || queue[i - 1];
    try {
      await waterApiRequest('approveBill', { bill_id: billId, status: 'รอชำระเงิน', payment_method: 'โอนเงิน', reason }, '', { toast: false, busyButton: e.submitter });
      Object.assign(b, { status: 'รอชำระเงิน', verifiedBy: '', paidDate: '', paymentMethod: '', collectedBy: '', transferAt: '', transferAmount: null, rejectReason: reason });
      closeModal();
      showToast(`ปฏิเสธสลิปบ้าน ${b.houseNo} แล้ว ลูกบ้านจะเห็นเหตุผล`, 'info');
      trState.reviewId = next ? next.billId : '';
      trRerender();
    } catch (error) {
      showToast(error.message || 'บันทึกไม่สำเร็จ', 'error');
      if (serverError(error)) { closeModal(); refreshSoon(); }
    }
  });
}

/* =========================================================================
   รับเงินสดนำส่งจากผู้เก็บเงิน
========================================================================= */
function renderTrCollectors(container) {
  const stats = trCollectorStats();
  const active = stats.filter((c) => c.holding > 0.009 || c.collected > 0);
  let cur = stats.find((c) => c.name === trState.handoverName);
  if (!cur) cur = stats.find((c) => c.holding > 0.009) || null;
  if (cur) trState.handoverName = cur.name;
  const totalHolding = stats.reduce((s, c) => s + Math.max(0, c.holding), 0);
  const remits = [...(appState.remittances || [])].sort((a, b) => stampTime(b.date) - stampTime(a.date));
  const list = (active.length ? active : stats).map((c) => `<li><button type="button" onclick="trState.handoverName='${esc(c.name)}';trState.handoverCount='';trState.handoverReason='';trState.showAllUnremitted=false;trRerender()" class="tr-col ${cur && cur.name === c.name ? 'is-on' : ''}">
      <span class="tr-av">${escapeHtml(c.name.charAt(0))}</span>
      <span class="tr-col-txt"><b>${escapeHtml(c.name)}</b><small>${escapeHtml(c.user ? (c.user.position || getRoleLabel(c.user.role)) : 'อดีตเจ้าหน้าที่')}${c.unremitted.length ? ' · ค้าง ' + c.unremitted.length + ' บิล · ' + trDaysAgo(c.oldest) : ''}</small></span>
      <b class="num ${c.holding > 0.009 ? 'amb' : 'pos'}">${trMoney(Math.max(0, c.holding))}</b></button></li>`).join('');
  container.innerHTML = `<div class="cl-page tr-page">
    ${trHeader('รับเงินสดนำส่ง', `ผู้เก็บเงินถือเงินสดอยู่รวม ${trMoney(totalHolding)} บาท`)}
    <div class="tr-split">
      <aside class="tr-card"><div class="tr-card-h"><h2>ผู้เก็บเงิน</h2><span class="tr-muted">ถืออยู่</span></div><ul class="tr-cols">${list || '<li class="tr-muted text-sm p-3">ยังไม่มีผู้เก็บเงิน</li>'}</ul></aside>
      <div class="tr-split-main">${cur ? trHandoverHtml(cur) : `<section class="tr-card">${trEmpty('fa-circle-check', 'ไม่มีเงินสดค้างนำส่ง')}</section>`}</div>
    </div>
    <section class="tr-card"><div class="tr-card-h"><h2>ประวัติการรับเงินนำส่ง</h2><span class="tr-muted">${remits.length} ครั้ง</span></div>
      ${remits.length ? `<ul class="tr-rows tr-remit-hist">${remits.map((r) => { const short = r.expectedAmount != null && r.amount < r.expectedAmount - 0.009; return `<li><span class="tr-rows-txt"><b>${escapeHtml(r.collectorName)}</b><small>${escapeHtml(formatStamp(r.date))} · รับโดย ${escapeHtml(r.receivedBy || '-')}${r.expectedAmount != null ? ' · ยอดค้างตอนนั้น ' + trMoney(r.expectedAmount) : ''}</small>${r.note ? `<small>หมายเหตุ: ${escapeHtml(r.note)}</small>` : ''}${r.updatedBy ? `<small class="text-amber-700">แก้ไขโดย ${escapeHtml(r.updatedBy)}</small>` : ''}</span><span class="text-right"><b class="num">${trMoney(r.amount)}</b>${short ? `<div class="tr-pill is-warn">ขาด ${trMoney(r.expectedAmount - r.amount)}</div>` : ''}<div class="whitespace-nowrap">${finRowActions('remittance', r)}</div></span></li>`; }).join('')}</ul>` : '<p class="tr-muted text-sm">ยังไม่มีการรับเงินนำส่ง</p>'}</section>
  </div>`;
  if (cur && cur.holding > 0.009) trBindHandover(cur);
}
function trHandoverHtml(c) {
  if (c.holding <= 0.009) return `<section class="tr-card">${trEmpty('fa-circle-check', `${escapeHtml(c.name)} นำส่งครบแล้ว<br><small>เก็บทั้งหมด ${trMoney(c.collected)} · นำส่งแล้ว ${trMoney(c.remitted)} บาท</small>`)}</section>`;
  const items = c.unremitted;
  const shown = trState.showAllUnremitted ? items : items.slice(0, 5);
  const range = items.length ? `${trShortDate(items[0].t, false)} – ${trShortDate(items[items.length - 1].t, false)}` : '';
  return `<section class="tr-card tr-handover">
    <p class="tr-muted text-xs">ยังไม่นำส่ง ${items.length} บิล${range ? ' (' + range + ')' : ''}</p>
    <h2>${escapeHtml(c.name)}</h2>
    <div class="tr-bill-amt num">${trMoney(c.holding)} <small>บาท</small></div>
    <ul class="tr-rows">${shown.map((u) => `<li><span class="tr-house">${escapeHtml(u.bill.houseNo)}</span><span class="tr-rows-txt">${escapeHtml(u.bill.memberName)}<small>รอบ ${trCycleShort(u.bill.billingMonth)} · รับเมื่อ ${trShortDate(u.t)}${u.left < u.bill.totalAmount - 0.009 ? ' · เหลือส่ง ' + trMoney(u.left) : ''}</small></span><b class="num">${trMoney(u.left)}</b></li>`).join('')}</ul>
    ${items.length > 5 ? `<button type="button" class="tr-link" onclick="trState.showAllUnremitted=!trState.showAllUnremitted;trRerender()">${trState.showAllUnremitted ? 'ย่อรายการ' : 'ดูทั้งหมด ' + items.length + ' บิล'}</button>` : ''}
    <form id="tr-handover-form" class="tr-form" novalidate>
      <label for="tr-ho-count" class="tr-label">นับเงินที่ได้รับจริง (บาท)</label>
      <div class="tr-amount-row"><input id="tr-ho-count" type="number" inputmode="decimal" step="0.01" min="0" max="${c.holding}" class="tr-amount num" placeholder="0.00" value="${esc(trState.handoverCount)}" autocomplete="off">
        <button type="button" class="chip" onclick="trState.handoverCount='${c.holding}';document.getElementById('tr-ho-count').value='${c.holding}';trHandoverDiff()">นับได้ครบ ${trMoney(c.holding)}</button></div>
      <div id="tr-ho-diff" aria-live="polite"></div>
      <div id="tr-ho-reason-wrap" hidden><label for="tr-ho-reason" class="tr-label">เหตุผลที่รับไม่ครบ *</label><input id="tr-ho-reason" maxlength="300" class="tr-input" placeholder="เช่น ทอนเงินผิด จะนำมาส่งพรุ่งนี้" value="${esc(trState.handoverReason)}"></div>
      <div><label for="tr-ho-file" class="tr-label">แนบรูปใบนำส่ง (ไม่บังคับ)</label><input id="tr-ho-file" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" class="tr-input text-xs"></div>
      <button type="submit" id="tr-ho-submit" class="tr-btn is-go is-lg" disabled><i class="fa-solid fa-check" aria-hidden="true"></i><span>รับเงิน</span></button>
      <p class="tr-muted text-xs text-center">${escapeHtml(c.name.split(' ')[0])}จะเห็นรายการนี้ในหน้า "เงินในมือ" ทันที</p>
    </form>
  </section>`;
}
function trHandoverDiff() {
  const c = trCollectorStats().find((x) => x.name === trState.handoverName);
  const input = document.getElementById('tr-ho-count');
  if (!c || !input) return;
  trState.handoverCount = input.value;
  const v = parseFloat(input.value);
  const box = document.getElementById('tr-ho-diff'), wrap = document.getElementById('tr-ho-reason-wrap'), btn = document.getElementById('tr-ho-submit');
  wrap.hidden = true;
  if (!(v > 0)) { box.innerHTML = ''; btn.disabled = true; btn.querySelector('span').textContent = 'รับเงิน'; return; }
  const d = r2(v - c.holding);
  if (d > 0.009) { box.innerHTML = `<div class="tr-diff is-bad"><i class="fa-solid fa-circle-xmark" aria-hidden="true"></i><span><b>เกินยอดที่ถืออยู่ ${trMoney(d)} บาท</b> กรุณานับอีกครั้ง (บันทึกเกินยอดไม่ได้)</span></div>`; btn.disabled = true; }
  else if (d < -0.009) { box.innerHTML = `<div class="tr-diff is-warn"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i><span><b>ขาด ${trMoney(-d)} บาท</b> ยอดที่ขาดจะยังค้างอยู่กับ${escapeHtml(c.name.split(' ')[0])}</span></div>`; wrap.hidden = false; btn.disabled = false; }
  else { box.innerHTML = `<div class="tr-diff is-ok"><i class="fa-solid fa-circle-check" aria-hidden="true"></i><span><b>ครบพอดี</b> ${c.unremitted.length} บิล</span></div>`; btn.disabled = false; }
  btn.querySelector('span').textContent = 'รับเงิน ' + trMoney(v) + ' บาท';
}
function trBindHandover(c) {
  const input = document.getElementById('tr-ho-count');
  input.addEventListener('input', trHandoverDiff);
  document.getElementById('tr-ho-reason').addEventListener('input', (e) => { trState.handoverReason = e.target.value; });
  trHandoverDiff();
  document.getElementById('tr-handover-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const amount = r2(parseFloat(input.value));
    if (!(amount > 0) || amount > c.holding + 0.009) { showToast('กรุณากรอกยอดที่นับได้ให้ถูกต้อง', 'error'); return; }
    const short = amount < c.holding - 0.009;
    const reason = document.getElementById('tr-ho-reason').value.trim();
    if (short && reason.length < 3) { showToast('รับไม่ครบยอด กรุณาระบุเหตุผล', 'error'); document.getElementById('tr-ho-reason').focus(); return; }
    const note = short ? reason : `นับครบ ${c.unremitted.length} บิล`;
    const remId = 'REM-' + Date.now() + '-' + Math.floor(Math.random() * 1000);
    try {
      const file = document.getElementById('tr-ho-file').files[0];
      const att = file ? await uploadFile(file, 'remittance', remId, '', e.submitter) : null;
      const res = await waterApiRequest('saveFinanceRecord', { record_type: 'remittance', data: { remittance_id: remId, collector_name: c.name, amount: String(amount), note, attachment_id: att ? att.attachment_id : '' } }, '', { busyButton: e.submitter });
      const rec = (res && res.record) || {};
      if (!res.duplicate) appState.remittances.unshift({ id: remId, date: rec.date || trNowText(), collectorName: c.name, amount: waterNum(rec.amount || amount), note, status: 'รับยอดแล้ว', receivedBy: rec.received_by || currentUser.fullName, expectedAmount: rec.expected_amount != null ? waterNum(rec.expected_amount) : c.holding, attachmentId: att ? att.attachment_id : '' });
      trState.handoverCount = ''; trState.handoverReason = '';
      showToast(`รับเงินสด ${trMoney(amount)} บาทจาก ${c.name} แล้ว`, 'success');
      trRerender();
    } catch (error) {
      if (!error.toasted) showToast(error.message || 'บันทึกไม่สำเร็จ', 'error');
      if (/มากกว่าเงินสด|ไม่ครบยอด/.test(error.message || '')) refreshSoon();
    }
  });
}

/* =========================================================================
   สมุดเงินสด
========================================================================= */
const TR_LEDGER_FILTERS = [['all', 'ทั้งหมด'], ['water', 'ค่าน้ำ'], ['remit', 'รับเงินสด'], ['income', 'รายรับอื่น'], ['expense', 'รายจ่าย'], ['move', 'ฝาก/ถอน']];
const TR_KIND_ICON = { water: ['fa-droplet', 'is-blue'], remit: ['fa-hand-holding-dollar', 'is-green'], income: ['fa-arrow-down', 'is-green'], expense: ['fa-arrow-up', 'is-red'], move: ['fa-right-left', 'is-slate'] };
function renderTrLedger(container) {
  const all = trLedgerEntries();
  const nowKey = trMonthKey(Date.now());
  const months = [...new Set(all.filter((e) => e.t).map((e) => trMonthKey(e.t)).concat(nowKey))].sort();
  if (!months.includes(trState.ledgerMonth)) trState.ledgerMonth = nowKey;
  const key = trState.ledgerMonth;
  const [from, to] = trMonthRange(key);
  const opening = r2(all.filter((e) => e.t < from).reduce((s, e) => s + e.delta, 0));
  const inMonth = all.filter((e) => e.t >= from && e.t <= to);
  const inSum = r2(inMonth.filter((e) => e.kind !== 'move' && e.delta > 0).reduce((s, e) => s + e.delta, 0));
  const outSum = r2(inMonth.filter((e) => e.kind !== 'move' && e.delta < 0).reduce((s, e) => s + e.delta, 0));
  const closing = r2(opening + inSum + outSum);
  const counts = Object.fromEntries(TR_LEDGER_FILTERS.map(([k]) => [k, k === 'all' ? inMonth.length : inMonth.filter((e) => e.kind === k).length]));
  const rows = inMonth.filter((e) => trState.ledgerFilter === 'all' || e.kind === trState.ledgerFilter).reverse();
  const mi = months.indexOf(key);
  const m = computeFinancialMetrics();
  const actions = (e) => (e.rec ? finRowActions(e.recType, e.rec) : e.slip && billSlipAttachmentId(appState.bills.find((b) => b.billId === e.ref.id) || {}) ? `<button type="button" onclick="openAttachment('${esc(billSlipAttachmentId(appState.bills.find((b) => b.billId === e.ref.id)))}')" class="px-2 py-1 rounded-lg bg-slate-100 text-slate-700 text-xs" title="ดูสลิป"><i class="fa-solid fa-image"></i></button>` : '');
  container.innerHTML = `<div class="cl-page tr-page">
    ${trHeader('สมุดเงินสด', `เงินในความดูแลของเหรัญญิก (ธนาคาร ${trMoney(m.bank)} + เงินสด ${trMoney(m.treasurerCash)}) · ไม่รวมเงินสด ${trMoney(m.cashOutstanding)} ที่ยังอยู่กับผู้เก็บเงิน`,
      trBtn('ส่งออก CSV', 'trLedgerCsv()', 'fa-file-csv') + trBtn('บันทึกรายการ', "openTrEntryModal('รายจ่าย')", 'fa-plus', 'is-primary'))}
    <div class="tr-month">
      <button type="button" class="tr-icon-btn" ${mi > 0 ? `onclick="trState.ledgerMonth='${months[mi - 1]}';trRerender()"` : 'disabled'} aria-label="เดือนก่อน"><i class="fa-solid fa-chevron-left"></i></button>
      <b>${trMonthLabel(key)}</b>
      <button type="button" class="tr-icon-btn" ${mi < months.length - 1 ? `onclick="trState.ledgerMonth='${months[mi + 1]}';trRerender()"` : 'disabled'} aria-label="เดือนถัดไป"><i class="fa-solid fa-chevron-right"></i></button>
    </div>
    <div class="tr-kpis">
      <div class="tr-kpi"><small>ยอดยกมา</small><b class="num">${trMoney(opening)}</b></div>
      <div class="tr-kpi"><small>เงินเข้า</small><b class="num pos">${trSigned(inSum)}</b></div>
      <div class="tr-kpi"><small>เงินออก</small><b class="num neg">${trSigned(outSum)}</b></div>
      <div class="tr-kpi is-main"><small>คงเหลือ${key === nowKey ? 'วันนี้' : 'สิ้นเดือน'}</small><b class="num">${trMoney(closing)}</b></div>
    </div>
    <section class="tr-card tr-ledger">
      <div class="tr-chips" role="tablist">${TR_LEDGER_FILTERS.map(([k, l]) => `<button type="button" role="tab" aria-selected="${trState.ledgerFilter === k}" onclick="trState.ledgerFilter='${k}';trRerender()" class="chip ${trState.ledgerFilter === k ? 'is-active' : ''}">${l} <b>${counts[k]}</b></button>`).join('')}</div>
      ${rows.length ? `<ul class="tr-entries">${rows.map((e) => { const [ic, tone] = TR_KIND_ICON[e.kind]; return `<li class="tr-entry">
          <span class="tr-task-ic ${tone}"><i class="fa-solid ${ic}" aria-hidden="true"></i></span>
          <span class="tr-entry-txt"><b>${escapeHtml(e.label)}</b><small>${escapeHtml(e.who ? e.who + ' · ' : '')}${escapeHtml(e.sub || '')}</small><small class="tr-entry-meta">${trShortDate(e.t)} · ${escapeHtml(e.by || '-')}</small></span>
          <span class="tr-entry-tag"><span class="tr-pill ${e.delta < 0 ? 'is-bad' : e.kind === 'move' ? 'is-info' : 'is-ok'} ${e.legacy ? 'is-legacy' : ''}">${escapeHtml(e.tag)}</span></span>
          <span class="tr-entry-amt"><b class="num ${e.kind === 'move' ? '' : e.delta < 0 ? 'neg' : 'pos'}">${e.kind === 'move' ? trMoney(e.amount) : trSigned(e.delta)}</b><small class="num">${trMoney(e.balance)}</small></span>
          <span class="tr-entry-act">${actions(e)}</span></li>`; }).join('')}</ul>` : trEmpty('fa-book-open', 'ไม่มีรายการในเดือนนี้')}
    </section>
  </div>`;
}
function trLedgerCsv() {
  const key = trState.ledgerMonth || trMonthKey(Date.now());
  const [from, to] = trMonthRange(key);
  const rows = trLedgerEntries().filter((e) => e.t >= from && e.t <= to);
  const q = (v) => '"' + String(v ?? '').replace(/"/g, '""').replace(/^([=+\-@])/, "'$1") + '"';
  let csv = '﻿วันที่,รายการ,รายละเอียด,หมวด,ผู้บันทึก,เงินเข้า,เงินออก,ธนาคาร,เงินสด,คงเหลือ\n';
  rows.forEach((e) => { csv += [q(trShortDate(e.t)), q(e.label), q((e.who ? e.who + ' · ' : '') + (e.sub || '')), q(e.tag), q(e.by), e.delta > 0 ? e.delta.toFixed(2) : '', e.delta < 0 ? (-e.delta).toFixed(2) : '', e.bank.toFixed(2), e.cash.toFixed(2), e.balance.toFixed(2)].join(',') + '\n'; });
  trDownload(csv, `สมุดเงินสด_${key}.csv`);
  if (typeof recordAuditLog === 'function') recordAuditLog('เหรัญญิกส่งออกสมุดเงินสด', trMonthLabel(key));
}
function trDownload(text, name) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8;' }));
  const a = document.createElement('a'); a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  showToast('ดาวน์โหลด ' + name + ' แล้ว', 'success');
}

/* บันทึกรายการ: เงินออก / เงินเข้า / ฝากธนาคาร / ถอนเงินสด */
function openTrEntryModal(type = 'รายจ่าย') {
  const m = computeFinancialMetrics();
  const state = { type, cat: '', channel: type === TXN.IN ? 'ธนาคาร' : 'เงินสด' };
  const types = [[TXN.OUT, 'เงินออก'], [TXN.IN, 'เงินเข้า'], [TXN.DEPOSIT, 'ฝากธนาคาร'], [TXN.WITHDRAW, 'ถอนเงินสด']];
  openModal(`<div class="p-5 sm:p-6 tr-entry-modal">
    <div class="flex justify-between items-center mb-3"><h3 class="font-bold text-lg">บันทึกรายการใหม่</h3><button type="button" onclick="closeModal()" class="text-slate-400 p-1" aria-label="ปิด"><i class="fa-solid fa-xmark"></i></button></div>
    <form id="tr-entry-form" class="tr-form" novalidate>
      <div class="tr-seg" role="radiogroup" aria-label="ประเภท">${types.map(([v, l]) => `<button type="button" role="radio" data-type="${v}" class="tr-seg-b">${l}</button>`).join('')}</div>
      <label class="tr-label" for="tr-en-amt">จำนวนเงิน (บาท)</label>
      <input id="tr-en-amt" type="number" inputmode="decimal" step="0.01" min="0.01" class="tr-amount num" placeholder="0.00" required>
      <div id="tr-en-cat-wrap"><span class="tr-label">หมวด</span><div id="tr-en-cats" class="tr-cats"></div></div>
      <div id="tr-en-ch-wrap"><span class="tr-label">จ่าย/รับเป็น</span><div class="tr-seg is-small" role="radiogroup" aria-label="ช่องทาง"><button type="button" role="radio" data-ch="เงินสด" class="tr-seg-b">เงินสด</button><button type="button" role="radio" data-ch="ธนาคาร" class="tr-seg-b">ธนาคาร</button></div></div>
      <label class="tr-label" for="tr-en-note">รายละเอียด</label>
      <input id="tr-en-note" maxlength="300" class="tr-input" placeholder="เช่น ค่าไฟปั๊มน้ำ เดือน พ.ย.">
      <div id="tr-en-warn" aria-live="polite"></div>
      <label class="tr-attach" for="tr-en-file"><i class="fa-solid fa-camera" aria-hidden="true"></i><span><b>ถ่ายรูป/แนบใบเสร็จ</b><small id="tr-en-file-name">ไม่บังคับ แต่ควรแนบทุกครั้ง</small></span>
        <input id="tr-en-file" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" capture="environment" class="sr-only"></label>
      <button type="submit" id="tr-en-submit" class="tr-btn is-primary is-lg"><span>บันทึก</span></button>
      <p class="tr-muted text-xs text-center">บันทึกแล้วแก้ไขได้เฉพาะผู้ดูแลระบบ พร้อมเหตุผล</p>
    </form></div>`, 'max-w-md');
  const $ = (id) => document.getElementById(id);
  const paint = () => {
    document.querySelectorAll('#tr-entry-form [data-type]').forEach((b) => { const on = b.dataset.type === state.type; b.classList.toggle('is-on', on); b.classList.toggle('is-out', on && state.type === TXN.OUT); b.setAttribute('aria-checked', on); });
    document.querySelectorAll('#tr-entry-form [data-ch]').forEach((b) => { const on = b.dataset.ch === state.channel; b.classList.toggle('is-on', on); b.setAttribute('aria-checked', on); });
    const transfer = state.type === TXN.DEPOSIT || state.type === TXN.WITHDRAW;
    $('tr-en-cat-wrap').hidden = transfer; $('tr-en-ch-wrap').hidden = transfer;
    const cats = state.type === TXN.IN ? TR_INCOME_CATS : TR_EXPENSE_CATS;
    if (!cats.some((c) => c[1] === state.cat)) state.cat = '';
    $('tr-en-cats').innerHTML = cats.map(([ic, l]) => `<button type="button" data-cat="${l}" class="tr-cat ${state.cat === l ? 'is-on' : ''}" aria-pressed="${state.cat === l}"><i class="fa-solid ${ic}" aria-hidden="true"></i>${l}</button>`).join('');
    $('tr-en-cats').querySelectorAll('[data-cat]').forEach((b) => b.addEventListener('click', () => { state.cat = b.dataset.cat; paint(); }));
    const label = { [TXN.OUT]: 'บันทึกรายจ่าย', [TXN.IN]: 'บันทึกรายรับ', [TXN.DEPOSIT]: 'บันทึกการฝากเงิน', [TXN.WITHDRAW]: 'บันทึกการถอนเงิน' }[state.type];
    $('tr-en-submit').querySelector('span').textContent = label;
    const amt = parseFloat($('tr-en-amt').value) || 0;
    const fromCash = (state.type === TXN.OUT && state.channel === 'เงินสด') || state.type === TXN.DEPOSIT;
    const fromBank = (state.type === TXN.OUT && state.channel === 'ธนาคาร') || state.type === TXN.WITHDRAW;
    const warn = fromCash && amt > m.treasurerCash + 0.009 ? `เงินสดกับเหรัญญิกตามระบบมี ${trMoney(m.treasurerCash)} บาท น้อยกว่ายอดนี้` : fromBank && amt > m.bank + 0.009 ? `ยอดธนาคารตามระบบมี ${trMoney(m.bank)} บาท น้อยกว่ายอดนี้` : '';
    $('tr-en-warn').innerHTML = warn ? `<div class="tr-diff is-warn"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i><span>${warn} ตรวจสอบช่องทางอีกครั้ง</span></div>` : '';
  };
  document.querySelectorAll('#tr-entry-form [data-type]').forEach((b) => b.addEventListener('click', () => { state.type = b.dataset.type; if (state.type === TXN.IN) state.channel = 'ธนาคาร'; paint(); }));
  document.querySelectorAll('#tr-entry-form [data-ch]').forEach((b) => b.addEventListener('click', () => { state.channel = b.dataset.ch; paint(); }));
  $('tr-en-amt').addEventListener('input', paint);
  $('tr-en-file').addEventListener('change', (e) => { const f = e.target.files[0]; $('tr-en-file-name').textContent = f ? 'แนบแล้ว · ' + f.name : 'ไม่บังคับ แต่ควรแนบทุกครั้ง'; });
  paint();
  $('tr-en-amt').focus();
  $('tr-entry-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const amount = r2(parseFloat($('tr-en-amt').value));
    const note = $('tr-en-note').value.trim();
    const transfer = state.type === TXN.DEPOSIT || state.type === TXN.WITHDRAW;
    if (!(amount > 0)) { showToast('กรุณากรอกจำนวนเงิน', 'error'); $('tr-en-amt').focus(); return; }
    if (!transfer && !state.cat) { showToast('กรุณาเลือกหมวด', 'error'); return; }
    if (state.cat === 'อื่น ๆ' && note.length < 3) { showToast('หมวด "อื่น ๆ" กรุณาระบุรายละเอียด', 'error'); $('tr-en-note').focus(); return; }
    const category = transfer ? state.type : state.cat;
    const channel = transfer ? '' : state.channel;
    const trxId = 'TRX-' + Date.now() + '-' + Math.floor(Math.random() * 1000);
    try {
      const file = $('tr-en-file').files[0];
      const att = file ? await uploadFile(file, 'transaction', trxId, note, e.submitter) : null;
      const res = await waterApiRequest('saveFinanceRecord', { record_type: 'transaction', data: { transaction_id: trxId, type: state.type, category, amount: String(amount), note, channel, attachment_id: att ? att.attachment_id : '' } }, '', { busyButton: e.submitter });
      const rec = (res && res.record) || {};
      if (!res.duplicate) appState.otherTransactions.unshift({ id: trxId, date: rec.date || trNowText(), type: state.type, category, amount: waterNum(rec.amount || amount), note, channel, recordedBy: rec.recorded_by || currentUser.fullName, attachmentId: att ? att.attachment_id : '' });
      closeModal();
      showToast('บันทึกรายการเรียบร้อยแล้ว', 'success');
      trRerender();
    } catch (error) { if (!error.toasted) showToast(error.message || 'บันทึกไม่สำเร็จ', 'error'); }
  });
}

/* =========================================================================
   ลูกหนี้ค้างชำระ
========================================================================= */
function renderTrDebtors(container) {
  const all = trDebtors();
  const total = r2(all.reduce((s, d) => s + d.amount, 0));
  const bucket = (k) => all.filter((d) => d.bucket === k);
  const q = trState.debtQ.trim().toLowerCase();
  const list = all.filter((d) => (trState.debtFilter === 'all' || d.bucket === trState.debtFilter) && (!q || d.houseNo.toLowerCase().includes(q) || String(d.name).toLowerCase().includes(q)));
  const box = (k, label) => { const b = bucket(k); return `<button type="button" onclick="trState.debtFilter=trState.debtFilter==='${k}'?'all':'${k}';trRerender()" class="tr-age ${trState.debtFilter === k ? 'is-on' : ''} ${k === '3' ? 'is-red' : ''}" aria-pressed="${trState.debtFilter === k}"><small>${label}</small><b class="num">${b.length}</b><span class="num">${trMoney(b.reduce((s, d) => s + d.amount, 0))}</span></button>`; };
  container.innerHTML = `<div class="cl-page tr-page">
    ${trHeader('ลูกหนี้ค้างชำระ', `${all.length} บ้าน · ${trMoney(total)} บาท (ไม่รวมบิลที่แจ้งโอนรอตรวจ)`, trBtn('ส่งออก CSV', 'trDebtorsCsv()', 'fa-file-csv'))}
    <div class="tr-ages">${box('1', 'ค้าง 1 รอบ')}${box('2', 'ค้าง 2 รอบ')}${box('3', '3 รอบขึ้นไป')}</div>
    <section class="tr-card">
      <div class="tr-card-h"><h2>${trState.debtFilter === 'all' ? 'ทุกบ้านที่ค้าง' : trState.debtFilter === '3' ? 'ค้าง 3 รอบขึ้นไป' : 'ค้าง ' + trState.debtFilter + ' รอบ'}</h2>
        <label class="tr-search"><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i><input id="tr-debt-q" type="search" placeholder="ค้นบ้านเลขที่ หรือชื่อ" value="${esc(trState.debtQ)}" aria-label="ค้นหาลูกหนี้"></label></div>
      ${list.length ? `<ul class="tr-debts">${list.map((d) => `<li><button type="button" onclick="trDebtorModal('${esc(d.houseNo)}')" class="tr-debt">
        <span class="tr-house ${d.count >= 3 ? 'is-red' : ''}">${escapeHtml(d.houseNo)}</span>
        <span class="tr-rows-txt"><b>${escapeHtml(d.name)}</b><small>ค้าง ${d.bills.map((b) => trCycleShort(b.billingMonth)).join(', ')} · ${d.count} รอบ</small></span>
        <b class="num neg">${trMoney(d.amount)}</b><i class="fa-solid fa-chevron-right tr-muted" aria-hidden="true"></i></button></li>`).join('')}</ul>` : trEmpty('fa-face-smile', all.length ? 'ไม่พบบ้านที่ตรงกับเงื่อนไข' : 'ไม่มีลูกบ้านค้างชำระ')}
    </section>
  </div>`;
  const input = document.getElementById('tr-debt-q');
  input.addEventListener('input', () => {
    trState.debtQ = input.value;
    clearTimeout(input._t);
    input._t = setTimeout(() => { const pos = input.selectionStart; trRerender(); const n = document.getElementById('tr-debt-q'); if (n) { n.focus(); n.setSelectionRange(pos, pos); } }, 250);
  });
}
function trDebtorModal(houseNo) {
  const d = trDebtors().find((x) => x.houseNo === houseNo);
  if (!d) return;
  openModal(`<div class="p-5 sm:p-6 space-y-4">
    <div class="flex justify-between items-start gap-3"><div><h3 class="font-bold text-lg">บ้าน ${escapeHtml(d.houseNo)} · ${escapeHtml(d.name)}</h3><p class="text-xs text-slate-500">ค้าง ${d.count} รอบ รวม <b class="text-red-700">${trMoney(d.amount)} บาท</b></p></div>
      <button type="button" onclick="closeModal()" class="text-slate-400 p-1" aria-label="ปิด"><i class="fa-solid fa-xmark"></i></button></div>
    <ul class="tr-rows">${d.bills.map((b) => `<li><span class="tr-rows-txt"><b>รอบ ${escapeHtml(cycleLabel(normMonth(b.billingMonth)))}</b><small>${b.units} หน่วย${b.rejectReason ? ' · สลิปถูกปฏิเสธ: ' + escapeHtml(b.rejectReason) : ''}</small></span><b class="num">${trMoney(b.totalAmount)}</b>
      <button type="button" class="tr-btn" onclick="closeModal();openReceiptModal('${esc(b.billId)}')"><i class="fa-solid fa-print" aria-hidden="true"></i><span>ใบแจ้งหนี้</span></button></li>`).join('')}</ul>
    <div class="flex flex-wrap justify-end gap-2"><button type="button" class="tr-btn is-go" onclick="closeModal();navigateTo('collect')"><i class="fa-solid fa-hand-holding-dollar" aria-hidden="true"></i><span>รับเงินสดที่หน้าเก็บเงิน</span></button></div>
  </div>`, 'max-w-lg');
}
function trDebtorsCsv() {
  const q = (v) => '"' + String(v ?? '').replace(/"/g, '""').replace(/^([=+\-@])/, "'$1") + '"';
  let csv = '﻿บ้านเลขที่,ชื่อผู้ใช้น้ำ,จำนวนรอบที่ค้าง,รอบที่ค้าง,ยอดค้าง(บาท)\n';
  trDebtors().forEach((d) => { csv += [q(d.houseNo), q(d.name), d.count, q(d.bills.map((b) => normMonth(b.billingMonth)).join(' ')), d.amount.toFixed(2)].join(',') + '\n'; });
  trDownload(csv, `ลูกหนี้ค้างชำระ_${new Date().toISOString().slice(0, 10)}.csv`);
}

/* =========================================================================
   กระทบยอด: นับเงินสดในมือ + ยอดสมุดบัญชีธนาคาร เทียบกับระบบ (แยกเงินสด/ธนาคาร)
========================================================================= */
function renderTrReconcile(container) {
  const m = computeFinancialMetrics();
  const recs = [...(appState.reconciliations || [])].sort((a, b) => stampTime(b.date) - stampTime(a.date));
  container.innerHTML = `<div class="cl-page tr-page">
    ${trHeader('กระทบยอด', 'นับเงินสดที่อยู่กับเหรัญญิก และดูยอดในสมุดบัญชีธนาคาร แล้วเทียบกับระบบ')}
    <div class="tr-split is-wide">
      <section class="tr-card">
        <form id="tr-rec-form" class="tr-form" novalidate>
          <div class="tr-rec-box"><div><small>เงินสดกับเหรัญญิก (ตามระบบ)</small><b class="num">${trMoney(m.treasurerCash)}</b></div>
            <label class="tr-label" for="tr-rec-cash">นับได้จริง (บาท)</label><input id="tr-rec-cash" type="number" inputmode="decimal" step="0.01" min="0" class="tr-amount num" placeholder="0.00" value="${esc(trState.recCash)}"><div id="tr-rec-cash-d"></div></div>
          <div class="tr-rec-box"><div><small>ในบัญชีธนาคาร (ตามระบบ)</small><b class="num">${trMoney(m.bank)}</b></div>
            <label class="tr-label" for="tr-rec-bank">ยอดในสมุดบัญชี / แอปธนาคาร (บาท)</label><input id="tr-rec-bank" type="number" inputmode="decimal" step="0.01" min="0" class="tr-amount num" placeholder="0.00" value="${esc(trState.recBank)}"><div id="tr-rec-bank-d"></div></div>
          ${m.cashOutstanding > 0.009 ? `<p class="tr-note"><i class="fa-solid fa-circle-info" aria-hidden="true"></i> ไม่รวมเงินสด ${trMoney(m.cashOutstanding)} บาทที่ยังอยู่กับผู้เก็บเงิน</p>` : ''}
          <label class="tr-label" for="tr-rec-note">หมายเหตุ</label><input id="tr-rec-note" maxlength="300" class="tr-input" placeholder="เช่น ตรวจนับสิ้นเดือน พ.ย." value="${esc(trState.recNote)}">
          <div><label for="tr-rec-file" class="tr-label">แนบรูปสมุดบัญชี (ไม่บังคับ)</label><input id="tr-rec-file" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" class="tr-input text-xs"></div>
          <button type="submit" class="tr-btn is-primary is-lg"><span>บันทึกผลกระทบยอด</span></button>
          <p class="tr-muted text-xs">ยอดระบบคำนวณซ้ำที่เซิร์ฟเวอร์ตอนบันทึก (กันยอดคลาดเมื่อมีคนบันทึกพร้อมกัน)</p>
        </form>
      </section>
      <section class="tr-card"><div class="tr-card-h"><h2>ประวัติการกระทบยอด</h2><span class="tr-muted">${recs.length} ครั้ง</span></div>
        ${recs.length ? `<ul class="tr-rows">${recs.map((r) => {
            const dc = r.systemCash != null ? r2(r.countedCash - r.systemCash) : null, db = r.systemBank != null ? r2(r.bankBalance - r.systemBank) : null, ok = Math.abs(r.diff) < 0.01;
            const where = dc != null && !ok ? [Math.abs(dc) >= 0.01 ? 'เงินสด ' + trSigned(dc) : '', Math.abs(db) >= 0.01 ? 'ธนาคาร ' + trSigned(db) : ''].filter(Boolean).join(' · ') : '';
            return `<li><span class="tr-rows-txt"><b>${escapeHtml(formatStamp(r.date))}</b><small>ระบบ ${trMoney(r.systemBalance)} · นับได้ สด ${trMoney(r.countedCash)} + ธ. ${trMoney(r.bankBalance)}</small><small>ผู้ตรวจ ${escapeHtml(r.auditor || '-')}${r.note ? ' · ' + escapeHtml(r.note) : ''}</small>${r.updatedBy ? `<small class="text-amber-700">แก้ไขโดย ${escapeHtml(r.updatedBy)}</small>` : ''}</span>
              <span class="text-right"><b class="num ${ok ? 'pos' : 'neg'}">${ok ? 'ตรงยอด' : trSigned(r.diff)}</b>${where ? `<small class="tr-muted block text-[11px]">${where}</small>` : ''}<div class="whitespace-nowrap">${finRowActions('reconciliation', r)}</div></span></li>`; }).join('')}</ul>` : '<p class="tr-muted text-sm">ยังไม่เคยกระทบยอด</p>'}</section>
    </div>
  </div>`;
  const $ = (id) => document.getElementById(id);
  const diff = (inputId, sys, outId, key) => {
    trState[key] = $(inputId).value;
    const v = parseFloat($(inputId).value);
    if (!(v >= 0) || $(inputId).value === '') { $(outId).innerHTML = ''; return; }
    const d = r2(v - sys);
    $(outId).innerHTML = Math.abs(d) < 0.01 ? '<div class="tr-diff is-ok"><i class="fa-solid fa-circle-check"></i><span><b>ตรงยอด</b></span></div>' : `<div class="tr-diff is-warn"><i class="fa-solid fa-triangle-exclamation"></i><span><b>${d > 0 ? 'เกิน' : 'ขาด'} ${trMoney(Math.abs(d))} บาท</b> จากระบบ</span></div>`;
  };
  const paint = () => { diff('tr-rec-cash', m.treasurerCash, 'tr-rec-cash-d', 'recCash'); diff('tr-rec-bank', m.bank, 'tr-rec-bank-d', 'recBank'); };
  $('tr-rec-cash').addEventListener('input', paint); $('tr-rec-bank').addEventListener('input', paint);
  $('tr-rec-note').addEventListener('input', (e) => { trState.recNote = e.target.value; });
  paint();
  $('tr-rec-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const countedCash = parseFloat($('tr-rec-cash').value), bankBalance = parseFloat($('tr-rec-bank').value);
    if (!(countedCash >= 0) || !(bankBalance >= 0)) { showToast('กรุณากรอกเงินสดที่นับได้และยอดธนาคาร', 'error'); return; }
    const note = $('tr-rec-note').value.trim();
    const recId = 'REC-' + Date.now() + '-' + Math.floor(Math.random() * 1000);
    try {
      const file = $('tr-rec-file').files[0];
      const att = file ? await uploadFile(file, 'reconciliation', recId, '', e.submitter) : null;
      const res = await waterApiRequest('saveFinanceRecord', { record_type: 'reconciliation', data: { reconciliation_id: recId, counted_cash: String(countedCash), bank_balance: String(bankBalance), note, attachment_id: att ? att.attachment_id : '' } }, '', { busyButton: e.submitter });
      const rec = (res && res.record) || {};
      if (!res.duplicate) appState.reconciliations.unshift({ id: recId, date: rec.date || trNowText(), systemBalance: waterNum(rec.system_balance), countedCash, bankBalance, diff: waterNum(rec.diff), systemCash: rec.system_cash != null ? waterNum(rec.system_cash) : null, systemBank: rec.system_bank != null ? waterNum(rec.system_bank) : null, note, auditor: rec.auditor || currentUser.fullName, attachmentId: att ? att.attachment_id : '' });
      if (Math.abs(waterNum(rec.system_balance) - m.expectedBalance) >= 0.01) showToast('ยอดระบบล่าสุดที่เซิร์ฟเวอร์คือ ' + trMoney(waterNum(rec.system_balance)) + ' บาท (มีข้อมูลเปลี่ยนระหว่างกรอก)', 'info');
      else showToast(Math.abs(waterNum(rec.diff)) < 0.01 ? 'บันทึกแล้ว · ตรงยอด' : 'บันทึกแล้ว · ผลต่าง ' + trSigned(waterNum(rec.diff)) + ' บาท', 'success');
      trState.recCash = ''; trState.recBank = ''; trState.recNote = '';
      trRerender();
    } catch (error) { if (!error.toasted) showToast(error.message || 'บันทึกไม่สำเร็จ', 'error'); }
  });
}

/* =========================================================================
   รายงานรอบบิล (พิมพ์ A4 / CSV) — ส่วนการเก็บเงินใช้บิลของรอบนั้น ส่วนงบเงินสดใช้เดือนปฏิทินเดียวกัน
========================================================================= */
function trReportData(cycle) {
  const bills = appState.bills.filter((b) => normMonth(b.billingMonth) === cycle);
  const by = (s) => bills.filter((b) => b.status === s);
  const sum = (l) => r2(l.reduce((x, b) => x + (Number(b.totalAmount) || 0), 0));
  const paid = by('ชำระแล้ว');
  const [mm, be] = cycle.split('/').map(Number);
  const key = (be - 543) + '-' + String(mm).padStart(2, '0');
  const [from, to] = trMonthRange(key);
  const end = Math.min(to, Date.now());
  const entries = trLedgerEntries();
  const month = entries.filter((e) => e.t >= from && e.t <= to);
  const opening = r2(entries.filter((e) => e.t < from).reduce((s, e) => s + e.delta, 0));
  const water = r2(month.filter((e) => e.kind === 'water' || e.kind === 'remit').reduce((s, e) => s + e.delta, 0));
  const income = month.filter((e) => e.kind === 'income');
  const expense = month.filter((e) => e.kind === 'expense');
  const incSum = r2(income.reduce((s, e) => s + e.delta, 0)), expSum = r2(-expense.reduce((s, e) => s + e.delta, 0));
  const upto = entries.filter((e) => e.t <= end);
  const bankEnd = r2(upto.reduce((s, e) => s + e.bank, 0)), cashEnd = r2(upto.reduce((s, e) => s + e.cash, 0));
  // เงินสดที่ยังอยู่กับผู้เก็บเงิน ณ สิ้นงวด
  const tn = treasurerNames(); const hold = {};
  appState.bills.forEach((b) => { if (b.status === 'ชำระแล้ว' && b.paymentMethod === 'เงินสด' && b.collectedBy && !tn.includes(b.collectedBy) && stampTime(b.paidDate) <= end) hold[b.collectedBy] = (hold[b.collectedBy] || 0) + b.totalAmount; });
  (appState.remittances || []).forEach((r) => { if (r.status === 'รับยอดแล้ว' && stampTime(r.date) <= end) hold[r.collectorName] = (hold[r.collectorName] || 0) - r.amount; });
  const collectorsEnd = r2(Object.values(hold).reduce((s, v) => s + Math.max(0, v), 0));
  const expCats = {};
  expense.forEach((e) => { expCats[e.rec.category] = r2((expCats[e.rec.category] || 0) - e.delta); });
  return { cycle, key, bills, paid, pending: by('รอตรวจสอบ'), unpaid: by('รอชำระเงิน'), sum,
    cashPaid: sum(paid.filter((b) => b.paymentMethod === 'เงินสด')), transferPaid: sum(paid.filter((b) => b.paymentMethod !== 'เงินสด')),
    opening, water, income, incSum, expSum, expCats, closing: r2(opening + water + incSum - expSum), bankEnd, cashEnd, collectorsEnd, isCurrent: end < to, end };
}
function renderTrReport(container) {
  const cycles = [...new Set(appState.bills.map((b) => normMonth(b.billingMonth)).filter((c) => /^\d{2}\/\d{4}$/.test(c)))].sort((a, b) => cycleNumOf(b) - cycleNumOf(a));
  if (!cycles.length) { container.innerHTML = `<div class="cl-page tr-page">${trHeader('รายงานรอบบิล', '')}<section class="tr-card">${trEmpty('fa-file-lines', 'ยังไม่มีบิล')}</section></div>`; return; }
  if (!cycles.includes(trState.reportCycle)) trState.reportCycle = cycles[0];
  const d = trReportData(trState.reportCycle);
  const i = cycles.indexOf(d.cycle);
  const v = appState.village || {};
  const row = (l, n, cls = '') => `<tr class="${cls}"><td>${l}</td><td class="r num">${trMoney(n)}</td></tr>`;
  const nowTxt = trShortDate(Date.now());
  container.innerHTML = `<div class="cl-page tr-page">
    ${trHeader('รายงานรอบบิล', 'สรุปรายรับ-รายจ่ายประจำรอบ สำหรับรายงานที่ประชุมหมู่บ้าน',
      `<span class="tr-cycle-nav"><button type="button" class="tr-icon-btn" ${cycles[i + 1] ? `onclick="trState.reportCycle='${cycles[i + 1]}';trRerender()"` : 'disabled'} aria-label="รอบก่อน"><i class="fa-solid fa-chevron-left"></i></button>
        <select id="tr-rep-cycle" class="tr-select" aria-label="เลือกรอบบิล">${cycles.map((c) => `<option value="${c}" ${c === d.cycle ? 'selected' : ''}>${escapeHtml(cycleLabel(c))}</option>`).join('')}</select>
        <button type="button" class="tr-icon-btn" ${i > 0 ? `onclick="trState.reportCycle='${cycles[i - 1]}';trRerender()"` : 'disabled'} aria-label="รอบถัดไป"><i class="fa-solid fa-chevron-right"></i></button></span>`
      + trBtn('CSV', 'trReportCsv()', 'fa-file-csv') + trBtn('พิมพ์ / PDF', 'trPrintReport()', 'fa-print', 'is-go'))}
    <div class="tr-paper-wrap"><article id="tr-printable" class="tr-paper">
      <h2>รายงานการเงินกองทุน${escapeHtml(v.name || 'ประปาหมู่บ้าน')}</h2>
      <p class="tr-paper-sub">รอบบิล ${escapeHtml(cycleLabel(d.cycle))} · พิมพ์เมื่อ ${nowTxt}</p>
      <h3>1. การเก็บค่าน้ำรอบ ${escapeHtml(cycleLabel(d.cycle))}</h3>
      <table>${row(`ออกบิล ${d.bills.length} บ้าน`, d.sum(d.bills))}
        ${row(`รับชำระแล้ว ${d.paid.length} บ้าน (เงินสด ${trMoney(d.cashPaid)} / โอน ${trMoney(d.transferPaid)})`, d.sum(d.paid))}
        ${d.pending.length ? row(`แจ้งโอน รอตรวจสลิป ${d.pending.length} บ้าน`, d.sum(d.pending)) : ''}
        ${row(`ค้างชำระ ${d.unpaid.length} บ้าน`, d.sum(d.unpaid))}
        <tr class="is-total"><td>เก็บได้ ${d.bills.length ? ((d.paid.length / d.bills.length) * 100).toFixed(1) : '0.0'}% ของบ้านทั้งหมด</td><td></td></tr></table>
      <h3>2. งบเงินสด เดือน${trMonthLabel(d.key)}${d.isCurrent ? ' (ถึงวันนี้)' : ''}</h3>
      <table>${row('ยอดยกมา', d.opening)}
        ${row('บวก รับค่าน้ำ (โอน + เงินสดที่เหรัญญิกได้รับ)', d.water)}
        ${d.income.length ? row('บวก รายรับอื่น (' + d.income.map((e) => escapeHtml(e.label)).join(', ') + ')', d.incSum) : row('บวก รายรับอื่น', 0)}
        ${row('หัก รายจ่าย' + (Object.keys(d.expCats).length ? ' (' + Object.entries(d.expCats).map(([k, n]) => escapeHtml(k) + ' ' + trMoney(n)).join(' · ') + ')' : ''), d.expSum)}
        ${row('คงเหลือยกไป', d.closing, 'is-total')}</table>
      <h3>3. เงินคงเหลืออยู่ที่ (${d.isCurrent ? 'ณ วันนี้' : 'ณ สิ้นเดือน'})</h3>
      <table>${row('บัญชีธนาคาร' + (appState.bank.bankName ? ' ' + escapeHtml(appState.bank.bankName) : '') + (appState.bank.accountNo ? ' ···' + escapeHtml(String(appState.bank.accountNo).slice(-4)) : ''), d.bankEnd)}
        ${row('เงินสดกับเหรัญญิก', d.cashEnd)}
        ${row('รวม', r2(d.bankEnd + d.cashEnd), 'is-total')}
        ${d.collectorsEnd > 0.009 ? `<tr><td colspan="2" class="tr-paper-note">นอกจากนี้มีเงินสด ${trMoney(d.collectorsEnd)} บาท อยู่กับผู้เก็บเงิน ยังไม่นำส่ง</td></tr>` : ''}</table>
      <div class="tr-sign"><div>ลงชื่อ ........................................<br>เหรัญญิก</div><div>ลงชื่อ ........................................<br>ประธานกรรมการประปา</div></div>
    </article></div>
  </div>`;
  document.getElementById('tr-rep-cycle').addEventListener('change', (e) => { trState.reportCycle = e.target.value; trRerender(); });
}
function trPrintReport() {
  if (typeof recordAuditLog === 'function') recordAuditLog('เหรัญญิกพิมพ์รายงานรอบบิล', cycleLabel(trState.reportCycle));
  window.print();
}
function trReportCsv() {
  const d = trReportData(trState.reportCycle);
  const q = (v) => '"' + String(v ?? '').replace(/"/g, '""').replace(/^([=+\-@])/, "'$1") + '"';
  let csv = '﻿เลขที่บิล,รอบบิล,บ้านเลขที่,ชื่อผู้ใช้น้ำ,หน่วยน้ำ,ยอดรวม(บาท),สถานะ,ช่องทางชำระ,วันที่ชำระ,ผู้รับเงิน,ผู้ตรวจสอบ\n';
  d.bills.forEach((b) => { csv += [q(b.billId), q(normMonth(b.billingMonth)), q(b.houseNo), q(b.memberName), b.units, b.totalAmount.toFixed(2), q(b.status), q(b.paymentMethod || '-'), q(b.paidDate || '-'), q(b.collectedBy || '-'), q(b.verifiedBy || '-')].join(',') + '\n'; });
  trDownload(csv, `รายงานรอบบิล_${d.cycle.replace('/', '-')}.csv`);
  if (typeof recordAuditLog === 'function') recordAuditLog('เหรัญญิกส่งออกรายงาน CSV', 'รอบ ' + d.cycle);
}

/* =========================================================================
   ประวัติการแก้ไข (Audit Log) — ดูได้อย่างเดียว (เซิร์ฟเวอร์ส่ง 300 รายการล่าสุด)
========================================================================= */
function renderTrAudit(container) {
  const fin = /เงิน|สลิป|นำส่ง|กระทบยอด|รายรับ|รายจ่าย|ฝาก|ถอน|ชำระ|บิล|รายงาน/;
  const logs = appState.auditLogs || [];
  const q = trState.auditQ.trim().toLowerCase();
  const filters = [['fin', 'การเงิน'], ['edit', 'แก้ไข / ลบ'], ['all', 'ทั้งหมด']];
  const list = logs.filter((l) => (trState.auditFilter === 'all' || (trState.auditFilter === 'fin' ? fin.test(l.action) : /แก้ไข|ลบ|กู้คืน|ปฏิเสธ/.test(l.action)))
    && (!q || (l.action + ' ' + l.detail + ' ' + l.actor).toLowerCase().includes(q)));
  container.innerHTML = `<div class="cl-page tr-page">
    ${trHeader('ประวัติการแก้ไข', 'ทุกการบันทึก แก้ไข และลบ ถูกเก็บที่เซิร์ฟเวอร์ ลบหรือแก้ประวัตินี้ไม่ได้')}
    <section class="tr-card">
      <div class="tr-card-h is-wrap"><div class="tr-chips">${filters.map(([k, l]) => `<button type="button" onclick="trState.auditFilter='${k}';trRerender()" class="chip ${trState.auditFilter === k ? 'is-active' : ''}" aria-pressed="${trState.auditFilter === k}">${l}</button>`).join('')}</div>
        <label class="tr-search"><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i><input id="tr-audit-q" type="search" placeholder="ค้นหา เช่น บ้าน 12/3, สมศรี" value="${esc(trState.auditQ)}" aria-label="ค้นหาประวัติ"></label></div>
      ${list.length ? `<ul class="tr-audit">${list.slice(0, 200).map((l) => { const danger = /ลบ|ปฏิเสธ/.test(l.action), edit = /แก้ไข|กู้คืน/.test(l.action); return `<li class="${danger ? 'is-red' : edit ? 'is-amber' : ''}">
        <span class="tr-audit-when">${escapeHtml(formatStamp(l.timestamp))}</span>
        <span class="tr-audit-txt"><b>${escapeHtml(l.action.replace(/^\[หน้าเว็บ\]\s*/, ''))}</b><span>${escapeHtml(l.detail)}</span></span>
        <span class="tr-audit-who">${escapeHtml(l.actor)}</span></li>`; }).join('')}</ul>` : trEmpty('fa-clock-rotate-left', 'ไม่พบรายการ')}
      <p class="tr-muted text-xs mt-3">แสดง 300 รายการล่าสุดจากเซิร์ฟเวอร์ · ดูย้อนหลังทั้งหมดได้ในชีต AuditLogs</p>
    </section>
  </div>`;
  const input = document.getElementById('tr-audit-q');
  input.addEventListener('input', () => {
    trState.auditQ = input.value;
    clearTimeout(input._t);
    input._t = setTimeout(() => { const pos = input.selectionStart; trRerender(); const n = document.getElementById('tr-audit-q'); if (n) { n.focus(); n.setSelectionRange(pos, pos); } }, 250);
  });
}

/* เลขอ้างอิงเดียวกันถูกใช้กับบิลอื่นแล้ว (ใช้ในหน้าบิลอื่น ๆ) */
function duplicateSlipRefNote(b) {
  const ref = String(b.slipRef || '').trim().toLowerCase();
  if (!ref) return '';
  const dup = appState.bills.filter((x) => x.billId !== b.billId && String(x.slipRef || '').trim().toLowerCase() === ref && x.status !== 'รอชำระเงิน');
  return dup.length ? `<p class="text-xs font-semibold text-red-700 bg-red-50 rounded-lg px-2 py-1 mt-1"><i class="fa-solid fa-triangle-exclamation"></i> เลขอ้างอิงนี้ซ้ำกับบิล ${dup.map((x) => escapeHtml(x.billId) + ' (บ้าน ' + escapeHtml(x.houseNo) + ')').join(', ')}</p>` : '';
}
