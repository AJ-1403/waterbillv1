/* ============================================================================
   หน้าของผู้ใช้น้ำ (ลูกบ้าน): หน้าหลัก / ชำระเงิน / บิลของฉัน / รายละเอียดบิล
   - บิลแสดงแบบ "ใบแจ้งค่าน้ำ" กระดาษ อ่านจากบนลงล่างได้ว่าทำไมต้องจ่ายเท่านี้
   - เส้นสถานะแบบติดตามพัสดุ: ออกบิล → ชำระ/แจ้งโอน → เหรัญญิกตรวจ → เสร็จ
     ลูกบ้านรู้เองว่าระบบได้รับเงินแล้วหรือยัง ไม่ต้องโทรถามกรรมการ
   - ไม่มีแถบหัวของแอป (ซ่อนด้วย body.role-member) หัวของแต่ละหน้าอยู่ในหน้านั้นเอง
   ========================================================================== */

const TH_MONTHS_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const MEMBER_STATUS = {
  'รอชำระเงิน': { stamp: 'ยังไม่ชำระ', cls: 'is-due', pill: 'ยังไม่ชำระ' },
  'รอตรวจสอบ': { stamp: 'รอตรวจสอบ', cls: 'is-pending', pill: 'รอตรวจสอบ' },
  'ชำระแล้ว': { stamp: 'ชำระแล้ว', cls: 'is-paid', pill: 'ชำระแล้ว' }
};
const memberStatus = (s) => MEMBER_STATUS[s] || MEMBER_STATUS['รอชำระเงิน'];

function shortCycle(billingMonth) {                 // "11/2569" → "พ.ย. 69"
  const m = /^(\d{2})\/(\d{4})$/.exec(normMonth(billingMonth));
  return m ? `${TH_MONTHS_SHORT[Number(m[1]) - 1] || m[1]} ${m[2].slice(-2)}` : cycleLabel(normMonth(billingMonth));
}
function cycleParts(billingMonth) {                 // → { mon: 'พ.ย.', yy: '69', year: '2569' }
  const m = /^(\d{2})\/(\d{4})$/.exec(normMonth(billingMonth));
  return m ? { mon: TH_MONTHS_SHORT[Number(m[1]) - 1] || m[1], yy: m[2].slice(-2), year: m[2] } : { mon: billingMonth, yy: '', year: '' };
}
const beYY = (y) => String(Number(y) > 2400 ? Number(y) : Number(y) + 543).slice(-2);
function formatTransferAt(v) {                     // "2026-12-02 10:32" → "2 ธ.ค. 69 10:32 น."
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(String(v || ''));
  return m ? `${Number(m[3])} ${TH_MONTHS_SHORT[Number(m[2]) - 1]} ${beYY(m[1])} ${m[4]}:${m[5]} น.` : String(v || '');
}
function formatStamp(v) {                          // "02/12/2026 10:32:05" → "2 ธ.ค. 69 10:32 น."
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ ,]+(\d{1,2}):(\d{2}))?/.exec(String(v || '').trim());
  if (!m) return String(v || '');
  return `${Number(m[1])} ${TH_MONTHS_SHORT[Number(m[2]) - 1] || m[2]} ${beYY(m[3])}${m[4] ? ` ${m[4].padStart(2, '0')}:${m[5]} น.` : ''}`;
}
const meterDigits = (v) => escapeHtml(String(v ?? 0).padStart(5, '0'));
const memberBills = () => sortBillsDesc(getVisibleBills());

/* หัวของหน้าผู้ใช้น้ำ (แทนแถบหัวของแอป) */
function memberHeader(icon, title, stats) {
  return `<header class="mb-ph">
    <div class="mb-ph-top">
      <span class="mb-ph-icon" aria-hidden="true"><i class="fa-solid ${icon}"></i></span>
      <div class="min-w-0 flex-1"><h1 class="truncate">${title}</h1>
        <p class="mb-ph-house"><i class="fa-solid fa-house" aria-hidden="true"></i> บ้านเลขที่ ${escapeHtml(currentUser.houseNo || '-')}</p></div>
      <button type="button" onclick="logoutUser()" class="mb-hero-logout" aria-label="ออกจากระบบ" title="ออกจากระบบ"><i class="fa-solid fa-right-from-bracket" aria-hidden="true"></i><span>ออกจากระบบ</span></button>
    </div>
    ${stats && stats.length ? `<dl class="mb-ph-stats">${stats.map((x) => `<div class="mb-ph-stat ${x.tone ? 'is-' + x.tone : ''}"><dt>${x.label}</dt><dd>${x.value}${x.unit ? ` <small>${x.unit}</small>` : ''}</dd></div>`).join('')}</dl>` : ''}
  </header>`;
}

/* ---------- ใบแจ้งค่าน้ำ ---------- */
function memberBillSlip(b, prevBill) {
  const st = memberStatus(b.status);
  const rate = b.units > 0 ? b.waterCost / b.units : 0;
  const diff = prevBill ? b.units - prevBill.units : null;
  const diffText = diff === null ? '' : diff === 0 ? ' · เท่ากับเดือนก่อน' : ` · ${diff > 0 ? 'มากกว่า' : 'น้อยกว่า'}เดือนก่อน ${Math.abs(diff)} หน่วย`;
  const line = (label, v) => `<div class="mb-line"><span>${label}</span><span>${formatMoney(v)}</span></div>`;
  return `<div class="mb-slip-wrap"><article class="mb-slip" aria-label="ใบแจ้งค่าน้ำรอบ ${escapeHtml(cycleLabel(normMonth(b.billingMonth)))}">
    <div class="mb-head">
      <div class="min-w-0"><h2>ใบแจ้งค่าน้ำประปา</h2><p>รอบ ${escapeHtml(cycleLabel(normMonth(b.billingMonth)))} · เลขที่ ${escapeHtml(b.billId)}</p></div>
      <span class="mb-stamp ${st.cls}">${st.stamp}</span>
    </div>
    <div class="mb-meter"><div><span>ครั้งก่อน</span><b>${meterDigits(b.prevMeter)}</b></div><i class="fa-solid fa-arrow-right" aria-hidden="true"></i><div><span>ครั้งนี้</span><b>${meterDigits(b.currMeter)}</b></div></div>
    <div class="mb-use">ใช้น้ำ <b>${escapeHtml(b.units)}</b> หน่วย${diffText}</div>
    ${line(rate ? `ค่าน้ำ ${b.units} หน่วย × ${formatMoney(rate)} บาท` : 'ค่าน้ำ', b.waterCost)}
    ${b.serviceFee ? line('ค่าบริการ', b.serviceFee) : ''}
    ${b.meterFee ? line('ค่ารักษามิเตอร์', b.meterFee) : ''}
    ${b.vat ? line('ภาษีมูลค่าเพิ่ม', b.vat) : ''}
    <div class="mb-total"><span>${b.status === 'ชำระแล้ว' ? 'ยอดที่ชำระ' : 'รวมที่ต้องชำระ'}</span><b class="fit-money">${formatMoney(b.totalAmount)}<small>บาท</small></b></div>
  </article><div class="mb-tear" aria-hidden="true"></div></div>`;
}

/* ปุ่มใต้บิล: ชำระเงิน (เฉพาะบิลค้าง) + พิมพ์/ใบเสร็จ */
function memberBillActions(b) {
  const doc = `<button type="button" onclick="openReceiptModal('${escapeHtml(b.billId)}')" class="mb-btn mb-btn-ghost ${b.status === 'รอชำระเงิน' ? '' : 'flex-1'}" aria-label="${b.status === 'ชำระแล้ว' ? 'ดูใบเสร็จ' : 'ดูใบแจ้งหนี้ / พิมพ์'}"><i class="fa-solid ${b.status === 'ชำระแล้ว' ? 'fa-receipt' : 'fa-print'}" aria-hidden="true"></i><span class="${b.status === 'รอชำระเงิน' ? 'hidden sm:inline' : ''}">${b.status === 'ชำระแล้ว' ? 'ดูใบเสร็จ' : 'ใบแจ้งหนี้ / พิมพ์'}</span></button>`;
  if (b.status !== 'รอชำระเงิน') return `<div class="mb-actions">${doc}</div>`;
  if (!appSettings().transferEnabled) {
    return `<div class="mb-cash-only" role="note"><i class="fa-solid fa-hand-holding-dollar" aria-hidden="true"></i>
        <div><b>ขณะนี้รับชำระเฉพาะเงินสด</b><p>กรุณาชำระ <strong>${formatMoney(b.totalAmount)} บาท</strong> กับผู้เก็บเงินของหมู่บ้าน ผู้เก็บเงินจะบันทึกในระบบและออกใบเสร็จให้</p></div></div>
      <div class="mb-actions">${doc.replace('mb-btn mb-btn-ghost ', 'mb-btn mb-btn-ghost flex-1 ').replace('hidden sm:inline', '')}</div>`;
  }
  return `<div class="mb-actions"><button type="button" onclick="openMemberPayModal('${escapeHtml(b.billId)}')" class="mb-btn mb-btn-pay"><i class="fa-solid fa-qrcode" aria-hidden="true"></i> ชำระเงิน</button>${doc}</div>
    <p class="mb-note">จ่ายเงินสดกับผู้เก็บเงินได้ ไม่ต้องกดแจ้งในระบบ</p>`;
}

/* ---------- เส้นสถานะแบบติดตามพัสดุ ---------- */
function memberTimelineSteps(b) {
  const issued = { state: 'done', icon: 'fa-file-invoice', title: 'ออกบิลแล้ว', sub: `${b.createdAt ? formatStamp(b.createdAt) + ' · ' : ''}ใช้น้ำ ${b.units} หน่วย ยอด ${formatMoney(b.totalAmount)} บาท` };
  const slip = billSlipAttachmentId(b);
  const slipBtn = slip ? `<button type="button" onclick="openAttachment('${escapeHtml(slip)}')" class="mb-tl-link"><i class="fa-solid fa-image" aria-hidden="true"></i> ดูสลิปที่ส่ง</button>` : '';
  if (b.status === 'รอชำระเงิน') return [issued,
    { state: 'now', icon: 'fa-wallet', title: 'รอคุณชำระเงิน', sub: appSettings().transferEnabled ? 'โอนแล้วกด “ชำระเงิน” เพื่อแนบสลิป หรือจ่ายเงินสดกับผู้เก็บเงิน' : 'ชำระเงินสดกับผู้เก็บเงินของหมู่บ้าน' },
    { state: 'todo', icon: 'fa-receipt', title: 'ชำระเสร็จ รับใบเสร็จ', sub: '' }];
  if (b.status === 'รอตรวจสอบ') return [issued,
    { state: 'done', icon: 'fa-paper-plane', title: 'คุณแจ้งโอนเงินแล้ว', sub: b.transferAt ? `โอนเมื่อ ${formatTransferAt(b.transferAt)}` : (b.paidDate ? `แจ้งเมื่อ ${formatStamp(b.paidDate)}` : ''), extra: (b.slipRef ? `<span class="mb-tl-ref">เลขที่รายการ ${escapeHtml(b.slipRef)}</span>` : '') + slipBtn },
    { state: 'now', icon: 'fa-magnifying-glass', title: 'เหรัญญิกกำลังตรวจสอบ', sub: 'ไม่ต้องทำอะไรเพิ่ม หน้านี้จะอัปเดตเองเมื่อตรวจเสร็จ' },
    { state: 'todo', icon: 'fa-receipt', title: 'ชำระเสร็จ รับใบเสร็จ', sub: '' }];
  const cash = b.paymentMethod === 'เงินสด';
  return [issued,
    cash ? { state: 'done', icon: 'fa-money-bill-wave', title: 'ชำระเงินสดแล้ว', sub: b.collectedBy ? `รับเงินโดย ${b.collectedBy}` : '' }
      : { state: 'done', icon: 'fa-paper-plane', title: 'คุณแจ้งโอนเงินแล้ว', sub: b.transferAt ? `โอนเมื่อ ${formatTransferAt(b.transferAt)}` : '', extra: slipBtn },
    { state: 'done', icon: 'fa-user-check', title: cash ? 'บันทึกรับเงินแล้ว' : 'เหรัญญิกยืนยันยอดเงินแล้ว', sub: b.verifiedBy ? `โดย ${b.verifiedBy}` : '' },
    { state: 'done', icon: 'fa-receipt', title: 'ชำระเสร็จเรียบร้อย', sub: b.paidDate ? formatStamp(b.paidDate) : '', extra: `<button type="button" onclick="openReceiptModal('${escapeHtml(b.billId)}')" class="mb-tl-link"><i class="fa-solid fa-receipt" aria-hidden="true"></i> ดูใบเสร็จ</button>` }];
}
function memberTimeline(b) {
  const steps = memberTimelineSteps(b), st = memberStatus(b.status);
  const head = { 'รอชำระเงิน': 'ยังไม่ได้รับเงิน', 'รอตรวจสอบ': 'ได้รับแจ้งโอนแล้ว รอตรวจยอด', 'ชำระแล้ว': 'ระบบได้รับเงินแล้ว' }[b.status] || '';
  return `<section class="mb-card" aria-label="สถานะการชำระบิลรอบ ${escapeHtml(cycleLabel(normMonth(b.billingMonth)))}">
    <div class="mb-card-h"><h3>สถานะการชำระ</h3><span class="mb-pill ${st.cls}">${head}</span></div>
    <ol class="mb-tl">${steps.map((s) => `<li class="mb-tl-step is-${s.state}" ${s.state === 'now' ? 'aria-current="step"' : ''}>
      <span class="mb-tl-dot" aria-hidden="true"><i class="fa-solid ${s.state === 'done' ? 'fa-check' : s.icon}"></i></span>
      <div class="min-w-0"><b>${s.title}</b>${s.sub ? `<small>${escapeHtml(s.sub)}</small>` : ''}${s.extra ? `<div class="mb-tl-extra">${s.extra}</div>` : ''}</div>
    </li>`).join('')}</ol>
  </section>`;
}

/* ---------- ส่วนหัวหน้าหลัก: คำทักทาย + สถานะ + หน้าปัดเลขมิเตอร์ล่าสุด ---------- */
function thaiGreeting() {
  const h = (new Date().getUTCHours() + 7) % 24;      // เวลาไทยเสมอ ไม่ขึ้นกับเขตเวลาของเครื่อง
  return h >= 5 && h < 12 ? 'สวัสดีตอนเช้า' : h >= 12 && h < 17 ? 'สวัสดีตอนบ่าย' : h >= 17 && h < 21 ? 'สวัสดีตอนเย็น' : 'สวัสดี';
}
function memberHero(mine, due, pending) {
  const me = appState.members.find((m) => String(m.houseNo) === String(currentUser.houseNo)) || {};
  const last = mine[0];
  const reading = Math.max(Number(me.lastMeter) || 0, last ? Number(last.currMeter) || 0 : 0);
  const digits = String(reading).padStart(5, '0').split('');
  const readOn = last && last.createdAt ? formatStamp(last.createdAt).replace(/ \d{2}:\d{2} น\.$/, '') : '';
  let status;
  if (due.length) status = { cls: 'is-due', icon: 'fa-circle-exclamation', text: `ค้างชำระ ${due.length} บิล`, amt: `${formatMoney(sumBy(due, (b) => b.totalAmount))} บาท` };
  else if (pending.length) status = { cls: 'is-pending', icon: 'fa-hourglass-half', text: 'แจ้งโอนแล้ว รอเหรัญญิกตรวจสอบ', amt: '' };
  else if (mine.length) status = { cls: 'is-paid', icon: 'fa-circle-check', text: 'ไม่มียอดค้างชำระ ขอบคุณครับ', amt: '' };
  else status = { cls: 'is-none', icon: 'fa-file-invoice', text: 'ยังไม่มีบิลค่าน้ำ', amt: '' };
  return `<section class="mb-hero">
    <div class="mb-hero-who">
      <div class="mb-hero-top">
        <div class="min-w-0"><p class="mb-hero-hi">${thaiGreeting()}</p><h1 class="truncate">คุณ${escapeHtml(currentUser.fullName)}</h1>
          <p class="mb-hero-house"><i class="fa-solid fa-house" aria-hidden="true"></i> บ้านเลขที่ ${escapeHtml(currentUser.houseNo || '-')}</p></div>
        <button type="button" onclick="logoutUser()" class="mb-hero-logout" aria-label="ออกจากระบบ" title="ออกจากระบบ"><i class="fa-solid fa-right-from-bracket" aria-hidden="true"></i><span>ออกจากระบบ</span></button>
      </div>
      <div class="mb-hero-status ${status.cls}"><i class="fa-solid ${status.icon}" aria-hidden="true"></i><span>${status.text}</span>${status.amt ? `<b>${status.amt}</b>` : ''}</div>
    </div>
    <div class="mb-odo-box" role="group" aria-label="เลขมิเตอร์ล่าสุด ${reading} ลูกบาศก์เมตร">
      <div class="mb-odo-label">เลขมิเตอร์ล่าสุด${readOn ? ' · จด ' + escapeHtml(readOn) : ''}</div>
      <div class="mb-odo" aria-hidden="true">${digits.map((d, i) => `<span class="${i === digits.length - 1 ? 'is-last' : ''}">${escapeHtml(d)}</span>`).join('')}<em>ลบ.ม.</em></div>
      ${last ? `<div class="mb-odo-sub">เพิ่มจากครั้งก่อน ${escapeHtml(last.units)} หน่วย (${meterDigits(last.prevMeter)} → ${meterDigits(last.currMeter)})</div>` : ''}
    </div>
  </section>`;
}

/* ---------- หน้าหลัก ---------- */
function renderMemberHome(container) {
  const mine = memberBills();
  const due = mine.filter((b) => b.status === 'รอชำระเงิน');
  const pending = mine.filter((b) => b.status === 'รอตรวจสอบ');
  const focus = due[0] || pending[0] || mine[0];
  const prevOf = (b) => mine[mine.indexOf(b) + 1];
  const others = mine.filter((b) => b !== focus).slice(0, 4);
  const series = mine.slice(0, 12).reverse();
  const avg = series.length ? sumBy(series, (b) => b.units) / series.length : 0;
  const more = due.length > 1 ? `<button type="button" onclick="navigateTo('billing-unpaid')" class="mb-more"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> ยังมีบิลค้างรวม ${due.length} บิล ${formatMoney(sumBy(due, (x) => x.totalAmount))} บาท · ดูทั้งหมด</button>` : '';

  container.innerHTML = `<div class="mb-page">
    ${memberHero(mine, due, pending)}
    <div class="mb-grid">
      <div class="mb-col">
        ${focus ? memberBillSlip(focus, prevOf(focus)) + memberBillActions(focus) + more
          : '<div class="mb-empty"><i class="fa-solid fa-file-invoice" aria-hidden="true"></i><p>ยังไม่มีบิลค่าน้ำ เมื่อผู้จดมิเตอร์ออกบิลแล้วจะแสดงที่นี่ทันที</p></div>'}
      </div>
      <div class="mb-col">
        ${focus ? memberTimeline(focus) : ''}
        ${series.length > 1 ? `<section class="mb-card">
          <div class="mb-card-h"><h3>การใช้น้ำย้อนหลัง</h3><span>เฉลี่ย ${avg.toFixed(1)} หน่วย/เดือน</span></div>
          <div class="mb-chart"><canvas id="memberUsageChart" role="img" aria-label="กราฟหน่วยน้ำที่ใช้ ${series.length} เดือนล่าสุด"></canvas></div>
        </section>` : ''}
        ${others.length ? `<section class="mb-card">
          <div class="mb-card-h"><h3>บิลก่อนหน้า</h3><button type="button" onclick="navigateTo('billing-history')" class="mb-link">ดูทั้งหมด</button></div>
          <div class="mb-rows">${others.map(memberBillRow).join('')}</div>
        </section>` : ''}
      </div>
    </div></div>`;
  if (series.length > 1) drawMemberUsageChart(series, avg, focus);
}

function drawMemberUsageChart(series, avg, focus) {
  const el = document.getElementById('memberUsageChart');
  if (!el || !window.Chart) return;
  const css = getComputedStyle(document.documentElement);
  const primary = css.getPropertyValue('--primary').trim() || '#1d4ed8';
  const light = css.getPropertyValue('--primary-border').trim() || '#bfdbfe';
  const focusIdx = series.indexOf(focus);
  activeCharts.push(new Chart(el, {
    data: {
      labels: series.map((b) => shortCycle(b.billingMonth)),
      datasets: [
        { type: 'bar', label: 'หน่วยที่ใช้', data: series.map((b) => b.units), backgroundColor: series.map((_, i) => (i === focusIdx ? primary : light)), borderRadius: 6, maxBarThickness: 36, order: 2 },
        { type: 'line', label: 'ค่าเฉลี่ย', data: series.map(() => Number(avg.toFixed(1))), borderColor: '#64748b', borderDash: [5, 4], borderWidth: 1.5, pointRadius: 0, order: 1 }
      ]
    },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false,
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: (ctx) => ctx.datasetIndex === 0 ? `${ctx.parsed.y} หน่วย · ${formatMoney(series[ctx.dataIndex].totalAmount)} บาท` : `เฉลี่ย ${ctx.parsed.y} หน่วย` } } },
      scales: { y: { beginAtZero: true, ticks: { precision: 0 }, grid: { color: '#eef2f7' } }, x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true, font: { size: 10 } } } }
    }
  }));
}

/* แถวบิลแบบย่อ: กดแล้วเปิดรายละเอียดบิล */
function memberBillRow(b) {
  const st = memberStatus(b.status);
  return `<button type="button" onclick="openMemberBillDetail('${escapeHtml(b.billId)}')" class="mb-row">
    <span class="mb-row-m">${escapeHtml(shortCycle(b.billingMonth))}</span>
    <span class="mb-row-u">${escapeHtml(b.units)} หน่วย <span class="mb-pill ${st.cls}">${st.pill}</span></span>
    <b>${formatMoney(b.totalAmount)}</b></button>`;
}

/* ---------- หน้า "ชำระเงิน" และ "บิลของฉัน" ---------- */
let memberListFilter = 'all';
function renderMemberBillsView(container, onlyOpen) {
  const mine = memberBills();
  if (onlyOpen) {
    const open = mine.filter((b) => b.status !== 'ชำระแล้ว');
    const due = open.filter((b) => b.status === 'รอชำระเงิน');
    const stats = due.length
      ? [{ label: 'ค้างชำระ', value: `${due.length}`, unit: 'บิล', tone: 'due' }, { label: 'ยอดที่ต้องชำระ', value: formatMoney(sumBy(due, (b) => b.totalAmount)), unit: 'บาท', tone: 'due' }]
      : open.length ? [{ label: 'สถานะ', value: 'แจ้งโอนครบแล้ว รอเหรัญญิกตรวจสอบ', tone: 'pending' }]
        : [{ label: 'สถานะ', value: 'ไม่มียอดค้างชำระ', tone: 'paid' }];
    container.innerHTML = `<div class="mb-page">${memberHeader('fa-wallet', 'ชำระเงิน', stats)}
      ${open.length ? open.map((b) => { const i = mine.indexOf(b); return `<div class="mb-grid mb-pay-item">
          <div class="mb-col">${memberBillSlip(b, mine[i + 1])}${memberBillActions(b)}</div>
          <div class="mb-col">${memberTimeline(b)}</div></div>`; }).join('')
        : `<div class="mb-empty"><i class="fa-solid fa-circle-check text-emerald-600" aria-hidden="true"></i><p><b>ไม่มีค่าน้ำค้างชำระ</b><br>ขอบคุณที่ชำระตรงเวลา บิลใหม่จะแสดงที่นี่ทันทีที่ออก</p>
          <button type="button" onclick="navigateTo('billing-history')" class="mb-link mt-2">ดูบิลที่ผ่านมา</button></div>`}
</div>`;
    return;
  }
  const year = String(new Date().getFullYear() + 543);
  const paidThisYear = mine.filter((b) => b.status === 'ชำระแล้ว' && cycleParts(b.billingMonth).year === year);
  const stats = mine.length
    ? [{ label: `ชำระแล้ว ปี ${year}`, value: `${paidThisYear.length}`, unit: 'บิล' }, { label: 'ยอดรวมปีนี้', value: formatMoney(sumBy(paidThisYear, (b) => b.totalAmount)), unit: 'บาท' }]
    : [{ label: 'สถานะ', value: 'ยังไม่มีบิลค่าน้ำ' }];
  const tabs = [['all', 'ทั้งหมด'], ['รอชำระเงิน', 'ค้างชำระ'], ['รอตรวจสอบ', 'รอตรวจ'], ['ชำระแล้ว', 'ชำระแล้ว']];
  const count = (k) => (k === 'all' ? mine.length : mine.filter((b) => b.status === k).length);
  container.innerHTML = `<div class="mb-page">${memberHeader('fa-file-invoice', 'บิลของฉัน', stats)}
    <div class="mb-tabs" role="group" aria-label="กรองตามสถานะ">${tabs.map(([k, l]) => `<button type="button" onclick="setMemberListFilter('${k}')" class="mb-tab ${memberListFilter === k ? 'is-active' : ''}" aria-pressed="${memberListFilter === k}">${l}${k !== 'all' && count(k) ? ` <span>${count(k)}</span>` : ''}</button>`).join('')}</div>
    <div class="mb-hist"><div id="mb-list-body" class="mb-hist-main"></div>
      <aside id="mb-hist-detail" class="mb-hist-detail" aria-label="รายละเอียดบิลที่เลือก" aria-live="polite"></aside></div></div>`;
  paintMemberList();
}
/* เดสก์ท็อป: เลือกบิลแล้วแสดงรายละเอียดข้างรายการ (มือถือ/แท็บเล็ตเปิดเป็นแผ่นล่างเหมือนเดิม) */
let memberSelectedBill = '';
const memberWide = () => window.matchMedia('(min-width:1024px)').matches;
function memberPickBill(billId) {
  if (!memberWide() || !document.getElementById('mb-hist-detail')) { openMemberBillDetail(billId); return; }
  memberSelectedBill = billId;
  document.querySelectorAll('.mb-hist .mb-bill').forEach((el) => { const on = el.dataset.bill === billId; el.classList.toggle('is-selected', on); el.querySelector('.mb-bill-main').setAttribute('aria-pressed', on); });
  paintMemberDetail();
}
function paintMemberDetail() {
  const box = document.getElementById('mb-hist-detail');
  if (!box) return;
  const mine = memberBills(), b = mine.find((x) => x.billId === memberSelectedBill);
  box.innerHTML = b ? `<div class="mb-hist-detail-h"><h2>บิลรอบ ${escapeHtml(cycleLabel(normMonth(b.billingMonth)))}</h2></div>${memberBillDetailBody(b, false)}` : '';
}
function setMemberListFilter(k) {
  memberListFilter = k;
  document.querySelectorAll('.mb-tab').forEach((t) => { const on = t.getAttribute('onclick').includes(`'${k}'`); t.classList.toggle('is-active', on); t.setAttribute('aria-pressed', on); });
  paintMemberList();
}
function paintMemberList() {
  const body = document.getElementById('mb-list-body');
  if (!body) return;
  const list = memberBills().filter((b) => memberListFilter === 'all' || b.status === memberListFilter);
  if (!list.length) { body.innerHTML = '<div class="mb-empty"><i class="fa-solid fa-inbox" aria-hidden="true"></i><p>ไม่มีบิลในหมวดนี้</p></div>'; memberSelectedBill = ''; paintMemberDetail(); return; }
  const years = [];
  list.forEach((b) => { const y = cycleParts(b.billingMonth).year; let g = years.find((x) => x.y === y); if (!g) years.push(g = { y, items: [] }); g.items.push(b); });
  body.innerHTML = years.map((g) => `<section class="mb-year"><h2>${escapeHtml(g.y)}<span>${g.items.length} บิล · ${formatMoney(sumBy(g.items, (b) => b.totalAmount))} บาท</span></h2>
    <div class="mb-list">${g.items.map((b) => memberBillCard(b, false)).join('')}</div></section>`).join('');
  if (!list.some((b) => b.billId === memberSelectedBill)) memberSelectedBill = list[0].billId;
  if (memberWide()) memberPickBill(memberSelectedBill);
}

/* การ์ดบิลในรายการ: เดือน · สถานะ · มิเตอร์ · ยอด */
function memberBillCard(b, withPay) {
  const st = memberStatus(b.status), c = cycleParts(b.billingMonth);
  const line = b.status === 'ชำระแล้ว' ? `ชำระแล้ว${b.paidDate ? ' ' + formatStamp(b.paidDate).replace(/ \d{2}:\d{2} น\.$/, '') : ''} · ${b.paymentMethod || 'โอนเงิน'}`
    : b.status === 'รอตรวจสอบ' ? 'แจ้งโอนแล้ว รอเหรัญญิกตรวจ' : 'ยังไม่ชำระ';
  return `<article class="mb-bill ${st.cls}" data-bill="${escapeHtml(b.billId)}">
    <button type="button" onclick="memberPickBill('${escapeHtml(b.billId)}')" class="mb-bill-main" aria-label="ดูรายละเอียดบิลรอบ ${escapeHtml(cycleLabel(normMonth(b.billingMonth)))}">
      <span class="mb-bill-mo"><b>${escapeHtml(c.mon)}</b><small>${escapeHtml(c.yy)}</small></span>
      <span class="min-w-0"><b class="mb-bill-st">${line}</b><small>มิเตอร์ ${escapeHtml(b.prevMeter)} → ${escapeHtml(b.currMeter)} · ${escapeHtml(b.units)} หน่วย</small></span>
      <span class="mb-bill-amt"><b>${formatMoney(b.totalAmount)}</b><span class="mb-pill ${st.cls}">${st.pill}</span></span>
    </button>
    ${withPay && b.status === 'รอชำระเงิน' && appSettings().transferEnabled ? `<button type="button" onclick="openMemberPayModal('${escapeHtml(b.billId)}')" class="mb-btn mb-btn-pay mb-bill-pay"><i class="fa-solid fa-qrcode" aria-hidden="true"></i> ชำระ ${formatMoney(b.totalAmount)} บาท</button>` : ''}
  </article>`;
}

/* ---------- รายละเอียดบิล (แผ่นล่างบนมือถือ / แผงข้างรายการบนเดสก์ท็อป) ---------- */
function memberBillDetailBody(b, inModal) {
  const mine = memberBills();
  const fix = (h) => (inModal ? h.replace(/openMemberPayModal\(/g, 'closeModal();openMemberPayModal(').replace(/openReceiptModal\(/g, 'closeModal();openReceiptModal(') : h);
  return `${memberBillSlip(b, mine[mine.indexOf(b) + 1])}
    ${inModal && b.status !== 'รอชำระเงิน' ? '' : fix(memberBillActions(b))}
    ${fix(memberTimeline(b))}`;
}
function openMemberBillDetail(billId) {
  const b = memberBills().find((x) => x.billId === billId);
  if (!b) return;
  openModal(`<div class="p-4 sm:p-6 space-y-3 bg-slate-100">
    <div class="flex justify-between items-center"><h3 class="font-bold text-base">บิลรอบ ${escapeHtml(cycleLabel(normMonth(b.billingMonth)))}</h3>
      <button type="button" onclick="closeModal()" class="text-slate-500 p-1" aria-label="ปิด"><i class="fa-solid fa-xmark"></i></button></div>
    ${memberBillDetailBody(b, true)}
  </div>`, 'max-w-md');
}
