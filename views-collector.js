/* ============================================================================
   หน้าผู้เก็บเงิน (V7.4) — แบบ "กระเป๋าเงินสด + ผังบ้าน"
   - หน้าเก็บเงิน: การ์ดเงินสดในมือ + วงแหวนความคืบหน้ารอบบิล + ผังบ้านสี
       กรอบแดง = ยังไม่จ่าย, เหลือง = แจ้งโอนแล้ว (รอเหรัญญิก), เขียว = จ่ายแล้ว
   - กดบ้าน → แผ่นรับเงินตัวใหญ่: "รับเงินพอดี" ปุ่มเดียวจบ หรือ "รับเงินแล้วต้องทอน"
     บ้านที่ค้างหลายรอบเลือกรวมรับครั้งเดียวได้ (บันทึกทีละบิลด้วย approveBill เดิม)
   - หน้านำส่งเงิน: ยอดในมือ = รับเงินสดของฉัน − ที่เหรัญญิกรับยอดแล้ว + ความเคลื่อนไหวย้อนหลัง
   สิทธิ์ทั้งหมดบังคับที่เซิร์ฟเวอร์ (Bills.gs approveBill): ผู้เก็บเงินรับได้เฉพาะเงินสด
   และรับบิลที่ลูกบ้านแจ้งโอนไว้แล้วไม่ได้ — หน้านี้ล็อกปุ่มให้ตรงกันเพื่อความสะดวกเท่านั้น
   ========================================================================== */

let collectState = { q: '', filter: 'all' };
const COLLECT_FILTERS = [['all', 'ทั้งหมด'], ['due', 'ต้องเก็บ'], ['pending', 'แจ้งโอน'], ['paid', 'จ่ายแล้ว']];
const isCollectorRole = () => !!currentUser && currentUser.role === 'collector';
const canTakePendingAsCash = () => isRole('admin', 'treasurer');   // ตรงกับ Bills.gs (cashOnly ห้ามรับบิลรอตรวจสอบ)
const houseSort = (a, b) => String(a).localeCompare(String(b), 'th', { numeric: true });

/* "02/12/2026 10:32:05" (หรือปี พ.ศ.) → เวลาเป็นตัวเลขไว้เรียงลำดับ */
function stampTime(v) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ ,]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(String(v || '').trim());
  if (!m) return 0;
  const y = Number(m[3]) > 2400 ? Number(m[3]) - 543 : Number(m[3]);
  return new Date(y, Number(m[2]) - 1, Number(m[1]), Number(m[4] || 0), Number(m[5] || 0), Number(m[6] || 0)).getTime();
}
function isToday(v) {
  const t = stampTime(v); if (!t) return false;
  const d = new Date(t), n = new Date();
  return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
}

/* เงินสดของฉัน: รับเงินสดทั้งหมด − ที่เหรัญญิกรับยอดแล้ว */
function myCashSummary() {
  const name = currentUser.fullName;
  const mine = appState.bills.filter((b) => b.status === 'ชำระแล้ว' && b.paymentMethod === 'เงินสด' && b.collectedBy === name);
  const remits = (appState.remittances || []).filter((r) => r.collectorName === name && r.status === 'รับยอดแล้ว');
  const collected = sumBy(mine, (b) => b.totalAmount);
  const remitted = sumBy(remits, (r) => r.amount);
  const todays = mine.filter((b) => isToday(b.paidDate));
  return { mine, remits, collected, remitted, holding: Math.max(0, +(collected - remitted).toFixed(2)), todays, todayAmt: sumBy(todays, (b) => b.totalAmount) };
}

/* สถานะของแต่ละบ้าน (สำหรับผังบ้าน) */
function collectHouses() {
  const latest = latestBilledCycleNum();
  const cycle = latest ? cycleFromNum(latest) : '';
  const byHouse = new Map();
  const touch = (h) => { if (!byHouse.has(h)) byHouse.set(h, { houseNo: h, name: '', due: [], pending: [], paidNow: [] }); return byHouse.get(h); };
  appState.bills.forEach((b) => {
    const inCycle = cycle && normMonth(b.billingMonth) === cycle;
    if (!inCycle && b.status === 'ชำระแล้ว') return;
    const h = touch(String(b.houseNo));
    if (!h.name || inCycle) h.name = b.memberName;
    if (b.status === 'รอชำระเงิน') h.due.push(b);
    else if (b.status === 'รอตรวจสอบ') h.pending.push(b);
    else h.paidNow.push(b);
  });
  const houses = [...byHouse.values()].map((h) => {
    h.state = h.due.length ? 'due' : h.pending.length ? 'pending' : 'paid';
    h.dueAmt = sumBy(h.due, (b) => b.totalAmount);
    return h;
  }).sort((a, b) => houseSort(a.houseNo, b.houseNo));
  // ความคืบหน้าของรอบล่าสุด (นับเฉพาะบิลของรอบนั้น)
  const cyc = appState.bills.filter((b) => cycle && normMonth(b.billingMonth) === cycle);
  const prog = {
    cycle, total: cyc.length,
    paid: cyc.filter((b) => b.status === 'ชำระแล้ว').length,
    pending: cyc.filter((b) => b.status === 'รอตรวจสอบ').length,
    due: cyc.filter((b) => b.status === 'รอชำระเงิน').length,
    dueAmt: sumBy(cyc.filter((b) => b.status === 'รอชำระเงิน'), (b) => b.totalAmount)
  };
  return { houses, prog };
}
const houseZone = (no) => { const s = String(no); const i = s.indexOf('/'); return i > 0 ? s.slice(0, i) : (s.match(/^\d+/) ? String(Math.floor(Number(s.match(/^\d+/)[0]) / 100) * 100 || '') : '') || 'อื่น ๆ'; };

/* หัวของหน้าผู้เก็บเงิน (ผู้เก็บเงินไม่มีแถบหัวของแอป ปุ่มออกจากระบบอยู่ที่นี่) */
function collectorHeader(title, sub) {
  const s = appSettings();
  return `<header class="cl-head">
    <div class="cl-head-main">
      <p class="cl-head-role">${escapeHtml(getRoleLabel(currentUser.role))} · <span class="cl-live">อัปเดตสด</span></p>
      <h1>${title}</h1>
      ${sub ? `<p class="cl-head-sub">${sub}</p>` : ''}
    </div>
    <span class="cl-mode ${s.transferEnabled ? '' : 'is-cash'}" title="ตั้งค่าโดยผู้ดูแลระบบ">${s.transferEnabled ? '<i class="fa-solid fa-building-columns" aria-hidden="true"></i> ลูกบ้านโอนได้ด้วย' : '<i class="fa-solid fa-money-bill" aria-hidden="true"></i> ขณะนี้รับเฉพาะเงินสด'}</span>
    ${isCollectorRole() ? `<button type="button" onclick="logoutUser()" class="mb-hero-logout cl-logout" aria-label="ออกจากระบบ" title="ออกจากระบบ"><i class="fa-solid fa-right-from-bracket" aria-hidden="true"></i><span>ออกจากระบบ</span></button>` : ''}
  </header>`;
}

/* ---------- หน้าเก็บเงิน ---------- */
function renderCollectView(container) {
  if (!canCollectCash()) {
    container.innerHTML = sectionCard('<p class="text-sm text-slate-600"><i class="fa-solid fa-lock mr-1"></i>บัญชีนี้ยังไม่มีสิทธิ์รับเงิน (แอดมินเปิดสิทธิ์ผู้ออกบิลรับเงินได้ที่ ตั้งค่า → เปิด/ปิดระบบ)</p>');
    return;
  }
  const s = myCashSummary();
  const { houses, prog } = collectHouses();
  const pct = (n) => prog.total ? (n / prog.total) * 100 : 0;
  const pPaid = pct(prog.paid), pPend = pct(prog.pending);
  const housesDue = houses.filter((h) => h.state === 'due').length;
  container.innerHTML = `<div class="cl-page">
    ${collectorHeader('พนักงานเก็บค่าน้ำ', escapeHtml(currentUser.fullName))}
    <div class="cl-layout">
      <div class="cl-side">
        <section class="cl-wallet" aria-label="เงินสดในมือ">
          <span>เงินสดในมือ ต้องนำส่งเหรัญญิก</span>
          <div class="cl-wallet-big num">${formatMoney(s.holding)} <small>บาท</small></div>
          <dl class="cl-wallet-g">
            <div><dt>เก็บวันนี้</dt><dd class="num">${formatMoney(s.todayAmt)}</dd><dd class="cl-sm">${s.todays.length} บิล</dd></div>
            <div><dt>เก็บทั้งหมด</dt><dd class="num">${formatMoney(s.collected)}</dd><dd class="cl-sm">${s.mine.length} บิล</dd></div>
            <div><dt>นำส่งแล้ว</dt><dd class="num">${formatMoney(s.remitted)}</dd><dd class="cl-sm">${s.remits.length} ครั้ง</dd></div>
          </dl>
          ${isCollectorRole() || isRole('staff') ? `<button type="button" class="cl-wallet-link" onclick="navigateTo('collect-cash')">ดูที่มาของเงินในมือ <i class="fa-solid fa-chevron-right" aria-hidden="true"></i></button>` : ''}
        </section>
        ${prog.total ? `<section class="cl-prog" aria-label="ความคืบหน้ารอบบิล">
          <div class="cl-ring" style="--p1:${pPaid}%;--p2:${pPaid + pPend}%" role="img" aria-label="จ่ายแล้ว ${prog.paid} จาก ${prog.total} บิล"><div><b class="num">${prog.paid}</b><small>/ ${prog.total} บิล</small></div></div>
          <div class="min-w-0"><h2>รอบ ${escapeHtml(cycleLabel(prog.cycle))}</h2>
            <p><i class="cl-dot is-paid"></i>จ่ายแล้ว ${prog.paid} · <i class="cl-dot is-pending"></i>แจ้งโอน ${prog.pending}</p>
            <p><i class="cl-dot is-due"></i>ยังไม่จ่าย ${prog.due} บิล · <b class="num">${formatMoney(prog.dueAmt)} ฿</b></p></div>
        </section>` : ''}
      </div>
      <section class="cl-mapwrap" aria-label="ผังบ้าน">
        <div class="cl-tools">
          <label class="cl-search"><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i>
            <input id="collect-q" type="search" inputmode="search" autocomplete="off" value="${escapeHtml(collectState.q)}" placeholder="ค้นบ้านเลขที่ หรือชื่อ" aria-label="ค้นบ้านเลขที่ หรือชื่อ"
              oninput="collectState.q=this.value.trim().toLowerCase();paintCollectMap()" onkeydown="if(event.key==='Enter'){event.preventDefault();openFirstCollectHouse()}"></label>
          <div class="cl-seg" role="tablist" aria-label="กรองบ้าน">${COLLECT_FILTERS.map(([id, label]) => {
            const n = id === 'all' ? houses.length : houses.filter((h) => h.state === id).length;
            return `<button type="button" role="tab" aria-selected="${collectState.filter === id}" class="${collectState.filter === id ? 'is-on' : ''}" onclick="collectState.filter='${id}';renderWorkspaceView(activeRoute)">${label} <span class="num">${n}</span></button>`;
          }).join('')}</div>
        </div>
        <div class="cl-legend" aria-hidden="true"><span><i class="is-due"></i>ยังไม่จ่าย</span><span><i class="is-pending"></i>แจ้งโอน รอตรวจ</span><span><i class="is-paid"></i>จ่ายแล้ว</span>
          <span class="cl-legend-n">ต้องเก็บ ${housesDue} บ้าน</span></div>
        <div id="collect-map"></div>
      </section>
    </div>
  </div>`;
  paintCollectMap(houses);
}

function filteredCollectHouses(houses) {
  let list = houses || collectHouses().houses;
  if (collectState.filter !== 'all') list = list.filter((h) => h.state === collectState.filter);
  const q = collectState.q;
  if (q) list = list.filter((h) => String(h.houseNo).toLowerCase().includes(q) || String(h.name).toLowerCase().includes(q)
    || h.due.concat(h.pending, h.paidNow).some((b) => String(b.billId).toLowerCase().includes(q)));
  return list;
}
function paintCollectMap(houses) {
  const el = document.getElementById('collect-map'); if (!el) return;
  const list = filteredCollectHouses(houses);
  if (!list.length) {
    el.innerHTML = `<p class="cl-empty"><i class="fa-solid fa-circle-check" aria-hidden="true"></i>${collectState.q || collectState.filter !== 'all' ? 'ไม่พบบ้านตามเงื่อนไขนี้' : 'ยังไม่มีบิลในระบบ'}</p>`;
    return;
  }
  const zones = new Map();
  list.forEach((h) => { const z = houseZone(h.houseNo); if (!zones.has(z)) zones.set(z, []); zones.get(z).push(h); });
  el.innerHTML = [...zones.entries()].map(([z, hs]) => `<div class="cl-zone">
      <h3>บ้านเลขที่ ${escapeHtml(z)}${String(hs[0].houseNo).includes('/') ? '/…' : ''} <span>${hs.filter((h) => h.state === 'due').length ? `ค้าง ${hs.filter((h) => h.state === 'due').length} บ้าน` : 'ครบแล้ว'}</span></h3>
      <div class="cl-grid">${hs.map(houseTile).join('')}</div></div>`).join('');
}
function houseTile(h) {
  const sub = h.state === 'due' ? (h.due.length > 1 ? `${h.due.length} รอบ` : formatMoney(h.dueAmt).replace(/\.00$/, ''))
    : h.state === 'pending' ? 'รอตรวจ' : 'จ่ายแล้ว';
  const label = `บ้านเลขที่ ${h.houseNo} ${h.name} — ${h.state === 'due' ? `ยังไม่จ่าย ${formatMoney(h.dueAmt)} บาท` : h.state === 'pending' ? 'แจ้งโอนแล้ว รอเหรัญญิกตรวจ' : 'จ่ายแล้ว'}`;
  return `<button type="button" class="cl-tile is-${h.state}" onclick="openCollectSheet('${escapeHtml(h.houseNo)}')" aria-label="${escapeHtml(label)}" title="${escapeHtml(h.name)}">
    <b>${escapeHtml(h.houseNo)}</b><small>${h.state === 'paid' ? '<i class="fa-solid fa-check" aria-hidden="true"></i> ' : ''}${sub}</small></button>`;
}
function openFirstCollectHouse() {
  const list = filteredCollectHouses();
  const exact = list.find((h) => String(h.houseNo).toLowerCase() === collectState.q);
  const pick = exact || list.find((h) => h.state === 'due') || list[0];
  if (pick) openCollectSheet(pick.houseNo);
}

/* ---------- แผ่นรับเงิน ---------- */
let collectSheet = null;   // { houseNo, picked:Set<billId>, busy }
function openCollectSheet(houseNo) {
  if (!canCollectCash()) { showToast('บัญชีนี้ไม่มีสิทธิ์รับเงินสด', 'error'); return; }
  const bills = appState.bills.filter((b) => String(b.houseNo) === String(houseNo));
  if (!bills.length) return;
  const due = bills.filter((b) => b.status === 'รอชำระเงิน');
  collectSheet = { houseNo: String(houseNo), picked: new Set(due.map((b) => b.billId)), busy: false, change: false };
  paintCollectSheet();
}
function collectSheetBills() {
  const all = appState.bills.filter((b) => String(b.houseNo) === collectSheet.houseNo);
  const open = all.filter((b) => b.status !== 'ชำระแล้ว').sort((a, b) => cycleNumOf(a.billingMonth) - cycleNumOf(b.billingMonth));
  const latest = latestBilledCycleNum();
  const paid = sortBillsDesc(all.filter((b) => b.status === 'ชำระแล้ว' && cycleNumOf(b.billingMonth) >= latest - 1)).slice(0, 2);
  return { all, open, paid };
}
function paintCollectSheet() {
  if (!collectSheet) return;
  const { all, open, paid } = collectSheetBills();
  const name = (sortBillsDesc(all)[0] || {}).memberName || '';
  const picked = open.filter((b) => collectSheet.picked.has(b.billId));
  const total = +sumBy(picked, (b) => b.totalAmount).toFixed(2);
  const line = (b) => {
    const pending = b.status === 'รอตรวจสอบ';
    const locked = pending && !canTakePendingAsCash();
    const on = collectSheet.picked.has(b.billId);
    return `<label class="cl-bill ${locked ? 'is-locked' : ''}">
      <input type="checkbox" ${on ? 'checked' : ''} ${locked ? 'disabled' : ''} onchange="toggleCollectBill('${escapeHtml(b.billId)}',this.checked)" aria-label="รับเงินรอบ ${escapeHtml(cycleLabel(normMonth(b.billingMonth)))}">
      <span class="min-w-0"><b>${escapeHtml(cycleLabel(normMonth(b.billingMonth)))}</b>
        <small>${Number(b.units) || 0} หน่วย · ${escapeHtml(b.billId)}${pending ? ' · <em>แจ้งโอนแล้ว รอเหรัญญิกตรวจ</em>' : ''}</small></span>
      <span class="num cl-bill-amt">${formatMoney(b.totalAmount)}</span></label>`;
  };
  const quick = [...new Set([100, 500, 1000].map((n) => Math.ceil(total / n) * n))].filter((v) => v > total).slice(0, 3);
  const body = !open.length
    ? `<div class="cl-allpaid"><i class="fa-solid fa-circle-check" aria-hidden="true"></i><b>บ้านนี้ไม่มีบิลค้าง</b>
        ${paid.map((b) => `<button type="button" class="cl-receipt" onclick="openReceiptModal('${escapeHtml(b.billId)}')"><span>${escapeHtml(cycleLabel(normMonth(b.billingMonth)))} · ${escapeHtml(b.paymentMethod || '')}${b.collectedBy ? ' · ' + escapeHtml(b.collectedBy) : ''}</span><span class="num">${formatMoney(b.totalAmount)} ฿ <i class="fa-solid fa-receipt" aria-hidden="true"></i></span></button>`).join('')}</div>`
    : `<div class="cl-bills">${open.map(line).join('')}</div>
      ${picked.length ? `<div class="cl-amt"><span>ต้องรับเงิน${picked.length > 1 ? ` (${picked.length} รอบ)` : ''}</span><b class="num">${formatMoney(total)}</b><span>บาท</span></div>` : ''}
      ${!picked.length ? `<p class="cl-hint">${open.every((b) => b.status === 'รอตรวจสอบ') && !canTakePendingAsCash() ? 'ลูกบ้านแจ้งโอนไว้แล้ว รอเหรัญญิกตรวจสลิป ไม่ต้องรับเงินสด' : 'เลือกรอบที่ต้องการรับเงิน'}</p>`
      : collectSheet.change ? `<form id="cl-change-form" class="cl-change" novalidate>
          <label class="cl-rcv"><span>รับเงินมา</span><input id="cl-received" type="number" inputmode="decimal" step="0.01" min="${total}" value="${quick[0] || total}" aria-describedby="cl-change-out"></label>
          <div class="cl-quick">${quick.map((v) => `<button type="button" class="chip" onclick="setCollectReceived(${v})">${formatMoney(v).replace(/\.00$/, '')}</button>`).join('')}</div>
          <div class="cl-changeout"><span><i class="fa-solid fa-coins" aria-hidden="true"></i> เงินทอน</span><b id="cl-change-out" class="num" aria-live="polite">0.00 บาท</b></div>
          <button type="submit" class="cl-btn cl-btn-go" ${collectSheet.busy ? 'disabled' : ''}><i class="fa-solid fa-check" aria-hidden="true"></i> ยืนยันรับเงิน ${formatMoney(total)} บาท</button>
          <button type="button" class="cl-btn cl-btn-ghost" onclick="collectSheet.change=false;paintCollectSheet()">กลับ</button>
        </form>`
        : `<div class="cl-actions">
          <button type="button" class="cl-btn cl-btn-go" ${collectSheet.busy ? 'disabled' : ''} onclick="submitCollect(${total})"><i class="fa-solid fa-check" aria-hidden="true"></i> รับเงินพอดี ${formatMoney(total).replace(/\.00$/, '')} บาท</button>
          <button type="button" class="cl-btn cl-btn-ghost" ${collectSheet.busy ? 'disabled' : ''} onclick="collectSheet.change=true;paintCollectSheet()"><i class="fa-solid fa-coins" aria-hidden="true"></i> รับเงินแล้วต้องทอน</button>
        </div>`}
      ${picked.length ? `<p class="cl-foot">บันทึกในชื่อ <b>${escapeHtml(currentUser.fullName)}</b> และออกใบเสร็จทันที</p>` : ''}`;
  openModal(`<div class="cl-sheet">
      <div class="cl-sheet-h"><div class="min-w-0"><h2>${escapeHtml(collectSheet.houseNo)}</h2><p>${escapeHtml(name)}</p></div>
        <button type="button" onclick="closeCollectSheet()" class="hb-close" aria-label="ปิด"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>
      ${body}</div>`, 'max-w-md');
  const form = document.getElementById('cl-change-form');
  if (form) {
    const input = document.getElementById('cl-received');
    input.addEventListener('input', () => updateCollectChange(total));
    updateCollectChange(total);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const received = Number(input.value);
      if (!(received >= total)) { showToast('จำนวนเงินที่รับน้อยกว่ายอดที่ต้องชำระ', 'error'); input.focus(); return; }
      submitCollect(received);
    });
  }
}
function closeCollectSheet() { collectSheet = null; closeModal(); renderWorkspaceView(activeRoute); }   // ข้อมูลที่ซิงก์มาระหว่างเปิดแผ่นจะแสดงทันที
function toggleCollectBill(id, on) { if (!collectSheet) return; if (on) collectSheet.picked.add(id); else collectSheet.picked.delete(id); paintCollectSheet(); }
function setCollectReceived(v) { const i = document.getElementById('cl-received'); if (i) { i.value = v; i.dispatchEvent(new Event('input')); } }
function updateCollectChange(total) {
  const received = Number((document.getElementById('cl-received') || {}).value || 0);
  const el = document.getElementById('cl-change-out'); if (!el) return;
  el.textContent = received >= total ? formatMoney(received - total) + ' บาท' : 'รับไม่ครบ';
  el.classList.toggle('is-short', received < total);
}

/* บันทึกรับเงินทีละบิล (approveBill เดิม เซิร์ฟเวอร์ตรวจสิทธิ์/สถานะทุกครั้ง) */
async function submitCollect(received) {
  if (!collectSheet || collectSheet.busy) return;
  const { open } = collectSheetBills();
  const bills = open.filter((b) => collectSheet.picked.has(b.billId));
  if (!bills.length) return;
  const total = +sumBy(bills, (b) => b.totalAmount).toFixed(2);
  if (!(received >= total)) { showToast('จำนวนเงินที่รับน้อยกว่ายอดที่ต้องชำระ', 'error'); return; }
  collectSheet.busy = true;
  document.querySelectorAll('.cl-sheet .cl-btn').forEach((b) => { b.disabled = true; });
  const done = [];
  let failure = null;
  for (const b of bills) {
    try {
      const res = await waterApiRequest('approveBill', { bill_id: b.billId, status: 'ชำระแล้ว', payment_method: 'เงินสด' }, '', { toast: false });
      const sb = (res && res.bill) || {};
      Object.assign(b, { status: String(sb.status || 'ชำระแล้ว'), paymentMethod: String(sb.payment_method || 'เงินสด'), collectedBy: String(sb.collected_by || currentUser.fullName),
        verifiedBy: String(sb.verified_by || ''), paidDate: String(sb.paid_date || '') });
      done.push(b);
    } catch (err) { failure = err; break; }
  }
  collectSheet = null;
  closeModal();
  renderWorkspaceView(activeRoute);
  const doneAmt = +sumBy(done, (b) => b.totalAmount).toFixed(2);
  if (failure) {
    showToast((done.length ? `บันทึกแล้ว ${done.length} บิล (${formatMoney(doneAmt)} บาท) แต่ ` : '') + (failure.message || 'บันทึกรับเงินไม่สำเร็จ'), 'error');
    refreshSoon();
  }
  if (!done.length) return;
  const change = done.length === bills.length ? received - doneAmt : 0;
  showToast(`รับเงินสด ${formatMoney(doneAmt)} บาท${change > 0 ? ' · ทอน ' + formatMoney(change) + ' บาท' : ''}`, 'success');
  if (done.length === 1) { openReceiptModal(done[0].billId); return; }
  openModal(`<div class="cl-sheet">
    <div class="cl-done"><i class="fa-solid fa-circle-check" aria-hidden="true"></i><h2>รับเงินแล้ว ${formatMoney(doneAmt)} บาท</h2>
      <p>บ้านเลขที่ ${escapeHtml(done[0].houseNo)} · ${done.length} รอบ${change > 0 ? ` · ทอน ${formatMoney(change)} บาท` : ''}</p></div>
    ${done.map((b) => `<button type="button" class="cl-receipt" onclick="openReceiptModal('${escapeHtml(b.billId)}')"><span>ใบเสร็จ ${escapeHtml(cycleLabel(normMonth(b.billingMonth)))}</span><span class="num">${formatMoney(b.totalAmount)} ฿ <i class="fa-solid fa-receipt" aria-hidden="true"></i></span></button>`).join('')}
    <button type="button" class="cl-btn cl-btn-ghost" onclick="closeModal()">เสร็จ</button></div>`, 'max-w-md');
}

/* ---------- หน้านำส่งเงิน: ที่มาของเงินในมือ ---------- */
function renderCollectCashView(container) {
  if (!canCollectCash()) { container.innerHTML = sectionCard('<p class="text-sm text-slate-600">บัญชีนี้ยังไม่มีสิทธิ์รับเงิน</p>'); return; }
  const s = myCashSummary();
  const events = s.mine.map((b) => ({ t: stampTime(b.paidDate), kind: 'in', title: `รับเงิน ${b.houseNo} ${b.memberName}`, sub: `${formatStamp(b.paidDate)} · รอบ ${shortCycle(b.billingMonth)}`, amt: b.totalAmount, billId: b.billId }))
    .concat(s.remits.map((r) => ({ t: stampTime(r.date), kind: 'out', title: 'เหรัญญิกรับยอดนำส่ง', sub: `${formatStamp(r.date)}${r.receivedBy ? ' · โดย ' + r.receivedBy : ''}${r.note ? ' · ' + r.note : ''}`, amt: r.amount })))
    .sort((a, b) => b.t - a.t);
  const PAGE = 60;
  container.innerHTML = `<div class="cl-page cl-page-narrow">
    ${collectorHeader('เงินในมือ / นำส่ง', 'เหรัญญิกเป็นผู้บันทึกรับยอดนำส่ง เมื่อบันทึกแล้วยอดในมือจะลดลงทันที')}
    <section class="cl-sum" aria-label="สรุปเงินสด">
      <div><span>รับเงินสดทั้งหมดของฉัน</span><b class="num">${formatMoney(s.collected)}</b></div>
      <div><span>เหรัญญิกรับยอดแล้ว</span><b class="num is-out">− ${formatMoney(s.remitted)}</b></div>
      <div class="is-total"><span>คงอยู่ในมือ</span><b class="num">${formatMoney(s.holding)} ฿</b></div>
    </section>
    <section class="cl-feed" aria-label="ความเคลื่อนไหว"><h2>ความเคลื่อนไหว</h2>
      ${events.length ? `<ol class="cl-tl">${events.slice(0, PAGE).map((e) => `<li class="is-${e.kind}">
        <span class="cl-tl-ic" aria-hidden="true"><i class="fa-solid ${e.kind === 'in' ? 'fa-hand-holding-dollar' : 'fa-building-columns'}"></i></span>
        <div class="min-w-0"><b>${escapeHtml(e.title)}</b><small>${escapeHtml(e.sub)}</small></div>
        <span class="cl-tl-amt num">${e.kind === 'in' ? '+' : '−'}${formatMoney(e.amt)}</span>
        ${e.billId ? `<button type="button" class="cl-tl-rc" onclick="openReceiptModal('${escapeHtml(e.billId)}')" aria-label="ใบเสร็จ"><i class="fa-solid fa-receipt" aria-hidden="true"></i></button>` : '<span></span>'}
      </li>`).join('')}</ol>${events.length > PAGE ? `<p class="cl-hint">แสดง ${PAGE} รายการล่าสุด จากทั้งหมด ${events.length} รายการ</p>` : ''}`
      : '<p class="cl-hint">ยังไม่มีรายการรับเงินสด</p>'}
    </section>
  </div>`;
}
