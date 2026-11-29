/**
 * app.js
 * ตรรกะหลักของระบบจัดการน้ำประปาหมู่บ้านสะเดาพัฒนา (v5)
 * รองรับ RBAC, คำนวณค่าน้ำ + VAT 7%, ใบเสร็จทางการ, เหรัญญิก + กระทบยอดเงินสด, และธีมสี
 */
const STORAGE_KEY = "sadao_water_v5_encrypted_db";

const ROLE_CONFIG = {
  admin: {
    label: "ผู้ดูแลระบบ (Admin)",
    tabs: ["dashboard", "billing", "treasurer", "members", "settings"],
  },
  biller: {
    label: "พนักงานออกบิล (Biller)",
    tabs: ["dashboard", "billing", "members"],
  },
  treasurer: {
    label: "เหรัญญิก (Treasurer)",
    tabs: ["dashboard", "billing", "treasurer"],
  },
  member: {
    label: "สมาชิกผู้ใช้น้ำ (Member)",
    tabs: ["dashboard"],
  },
};

const TAB_LABELS = {
  dashboard: "📊 ภาพรวม & สถิติ 12 เดือน",
  billing: "🧾 จดมิเตอร์ & ออกบิลค่าน้ำ",
  treasurer: "💰 เหรัญญิก & ตรวจสอบบัญชี",
  members: "🏘️ ทะเบียนสมาชิกผู้ใช้น้ำ",
  settings: "🎨 ตั้งค่าธีม & ความปลอดภัย",
};

let appState = null;
let currentUser = null;
let deferredPrompt = null;

async function buildInitialState() {
  const defaultPassHash = await VillageCrypto.sha256("1234");
  return {
    settings: {
      themePreset: "teal",
      primaryColor: "#0f766e",
      accentColor: "#0284c7",
      ratePerUnit: 8,
      serviceFee: 10,
      vatRate: 0.07,
    },
    users: [
      { username: "admin", passwordHash: defaultPassHash, role: "admin", fullName: "ผู้ดูแลระบบหลัก" },
      { username: "biller", passwordHash: defaultPassHash, role: "biller", fullName: "สมชาย จดมิเตอร์" },
      { username: "treasurer", passwordHash: defaultPassHash, role: "treasurer", fullName: "สมหญิง เหรัญญิก" },
      { username: "m001", passwordHash: defaultPassHash, role: "member", memberId: "M001", fullName: "นายอนุสรณ์ บุญนาค (บ้าน 101/1)" },
    ],
    members: [
      { id: "M001", name: "นายอนุสรณ์ บุญนาค", houseNo: "101/1", meterNo: "WM-1001", lastUnit: 145 },
      { id: "M002", name: "นางมาลี ใจดี", houseNo: "101/2", meterNo: "WM-1002", lastUnit: 210 },
      { id: "M003", name: "นายสมศักดิ์ รักถิ่น", houseNo: "102/5", meterNo: "WM-1003", lastUnit: 98 },
    ],
    bills: [
      {
        billNo: "INV-202610-001",
        memberId: "M001",
        memberName: "นายอนุสรณ์ บุญนาค",
        houseNo: "101/1",
        month: "2026-10",
        prevUnit: 130,
        currUnit: 145,
        units: 15,
        waterCharge: 120,
        serviceFee: 10,
        subtotal: 130,
        vat: 9.1,
        total: 139.1,
        status: "paid",
        paidAt: "2026-10-12",
      },
      {
        billNo: "INV-202611-002",
        memberId: "M002",
        memberName: "นางมาลี ใจดี",
        houseNo: "101/2",
        month: "2026-11",
        prevUnit: 190,
        currUnit: 210,
        units: 20,
        waterCharge: 160,
        serviceFee: 10,
        subtotal: 170,
        vat: 11.9,
        total: 181.9,
        status: "unpaid",
        paidAt: null,
      },
    ],
    ledger: [
      { id: "L001", date: "2026-10-01", type: "income", desc: "ยอดยกมาต้นงวดกองทุนประปาหมู่บ้าน", amount: 15000.0, by: "treasurer" },
      { id: "L002", date: "2026-10-12", type: "income", desc: "รับชำระค่าน้ำ INV-202610-001 (101/1)", amount: 139.1, by: "treasurer" },
      { id: "L003", date: "2026-10-25", type: "expense", desc: "ชำระค่าไฟฟ้าสถานีสูบน้ำประจำเดือน ต.ค.", amount: 2450.0, by: "treasurer" },
    ],
    reconciliations: [],
    monthlyHistory: [
      { month: "ธ.ค.", units: 410 },
      { month: "ม.ค.", units: 435 },
      { month: "ก.พ.", units: 460 },
      { month: "มี.ค.", units: 520 },
      { month: "เม.ย.", units: 580 },
      { month: "พ.ค.", units: 510 },
      { month: "มิ.ย.", units: 470 },
      { month: "ก.ค.", units: 455 },
      { month: "ส.ค.", units: 440 },
      { month: "ก.ย.", units: 465 },
      { month: "ต.ค.", units: 490 },
      { month: "พ.ย.", units: 505 },
    ],
  };
}

async function saveState() {
  const encrypted = await VillageCrypto.encryptJSON(appState);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(encrypted));
  const syncEl = document.getElementById("sync-status");
  if (syncEl) {
    syncEl.textContent = `🔒 บันทึกและเข้ารหัส AES-GCM ล่าสุดเมื่อ ${new Date().toLocaleTimeString("th-TH")}`;
  }
}

async function loadState() {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) {
    appState = await buildInitialState();
    await saveState();
    return;
  }
  try {
    const parsed = JSON.parse(raw);
    const decrypted = await VillageCrypto.decryptJSON(parsed);
    appState = decrypted || (await buildInitialState());
  } catch (err) {
    console.error("Decryption failed, initializing clean state", err);
    appState = await buildInitialState();
    await saveState();
  }
}

function applyTheme() {
  const { primaryColor, accentColor } = appState.settings;
  document.documentElement.style.setProperty("--primary", primaryColor);
  document.documentElement.style.setProperty("--primary-dark", primaryColor);
  document.documentElement.style.setProperty("--accent", accentColor);
}

function formatMoney(num) {
  return Number(num || 0).toLocaleString("th-TH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function renderNavigation() {
  const nav = document.getElementById("sidebar-nav");
  nav.innerHTML = "";
  const allowedTabs = ROLE_CONFIG[currentUser.role].tabs;
  allowedTabs.forEach((tabKey, idx) => {
    const btn = document.createElement("button");
    btn.className = "nav-item" + (idx === 0 ? " active" : "");
    btn.textContent = TAB_LABELS[tabKey];
    btn.dataset.tab = tabKey;
    btn.addEventListener("click", () => switchTab(tabKey));
    nav.appendChild(btn);
  });
  switchTab(allowedTabs[0]);
}

function switchTab(tabKey) {
  document.querySelectorAll(".nav-item").forEach((el) => {
    el.classList.toggle("active", el.dataset.tab === tabKey);
  });
  document.querySelectorAll(".tab-panel").forEach((panel) => {
    panel.classList.toggle("hidden", panel.id !== `tab-${tabKey}`);
  });
  document.getElementById("page-title").textContent = TAB_LABELS[tabKey];
  refreshAllViews();
}

function getVisibleBills() {
  if (currentUser.role === "member") {
    return appState.bills.filter((b) => b.memberId === currentUser.memberId);
  }
  return appState.bills;
}

function calculateSystemBalance() {
  return appState.ledger.reduce((acc, item) => {
    return item.type === "income" ? acc + item.amount : acc - item.amount;
  }, 0);
}

function renderDashboard() {
  const bills = getVisibleBills();
  const totalRevenue = bills
    .filter((b) => b.status === "paid")
    .reduce((sum, b) => sum + b.total, 0);
  const unpaidTotal = bills
    .filter((b) => b.status === "unpaid")
    .reduce((sum, b) => sum + b.total, 0);
  const totalUnits = bills.reduce((sum, b) => sum + b.units, 0);
  const fundBalance = calculateSystemBalance();

  const kpiContainer = document.getElementById("dashboard-kpis");
  kpiContainer.innerHTML = `
    <div class="kpi-card">
      <div class="kpi-label">ยอดค่าน้ำที่ชำระแล้ว</div>
      <div class="kpi-value">${formatMoney(totalRevenue)} ฿</div>
    </div>
    <div class="kpi-card" style="border-left-color: var(--warning)">
      <div class="kpi-label">ยอดค้างชำระ</div>
      <div class="kpi-value">${formatMoney(unpaidTotal)} ฿</div>
    </div>
    <div class="kpi-card" style="border-left-color: var(--accent)">
      <div class="kpi-label">ปริมาณใช้น้ำรวมในระบบ</div>
      <div class="kpi-value">${totalUnits} หน่วย</div>
    </div>
    ${
      currentUser.role !== "member"
        ? `<div class="kpi-card" style="border-left-color: var(--success)">
            <div class="kpi-label">ยอดเงินกองทุนประปาคงเหลือ</div>
            <div class="kpi-value">${formatMoney(fundBalance)} ฿</div>
          </div>`
        : ""
    }
  `;

  // Chart 12 months
  const chartEl = document.getElementById("usage-chart");
  const maxVal = Math.max(...appState.monthlyHistory.map((m) => m.units), 1);
  chartEl.innerHTML = appState.monthlyHistory
    .map((item) => {
      const pct = Math.round((item.units / maxVal) * 80);
      return `
        <div class="bar-col">
          <div class="bar-val">${item.units}</div>
          <div class="bar-fill" style="height: ${pct}%"></div>
          <div class="bar-lbl">${item.month}</div>
        </div>
      `;
    })
    .join("");

  // Recent bills
  const tbody = document.getElementById("recent-bills-tbody");
  tbody.innerHTML = bills
    .slice()
    .reverse()
    .map(
      (b) => `
      <tr>
        <td><strong>${b.billNo}</strong></td>
        <td>${b.memberName} (${b.houseNo})</td>
        <td>${b.month}</td>
        <td>${b.units} หน่วย</td>
        <td><strong>${formatMoney(b.total)} ฿</strong></td>
        <td><span class="badge ${b.status === "paid" ? "badge-paid" : "badge-unpaid"}">${
        b.status === "paid" ? "ชำระแล้ว" : "รอชำระ"
      }</span></td>
        <td><button class="btn btn-outline btn-sm" onclick="openReceipt('${b.billNo}')">ดูใบเสร็จ</button></td>
      </tr>
    `
    )
    .join("");
}

function renderBillingView() {
  const memberSelect = document.getElementById("bill-member");
  const currentSelected = memberSelect.value;
  memberSelect.innerHTML = appState.members
    .map(
      (m) =>
        `<option value="${m.id}">${m.houseNo} - ${m.name} (มิเตอร์: ${m.meterNo})</option>`
    )
    .join("");
  if (currentSelected) memberSelect.value = currentSelected;
  updateMeterPreview();

  const keyword = (document.getElementById("bill-search").value || "").toLowerCase();
  const filtered = appState.bills.filter(
    (b) =>
      b.memberName.toLowerCase().includes(keyword) ||
      b.houseNo.toLowerCase().includes(keyword) ||
      b.billNo.toLowerCase().includes(keyword)
  );

  const tbody = document.getElementById("all-bills-tbody");
  tbody.innerHTML = filtered
    .slice()
    .reverse()
    .map(
      (b) => `
      <tr>
        <td>${b.billNo}</td>
        <td>${b.memberName} (${b.houseNo})</td>
        <td>${b.units}</td>
        <td>${formatMoney(b.total)} ฿</td>
        <td><span class="badge ${b.status === "paid" ? "badge-paid" : "badge-unpaid"}">${
        b.status === "paid" ? "ชำระแล้ว" : "ค้างชำระ"
      }</span></td>
        <td>
          <button class="btn btn-outline btn-sm" onclick="openReceipt('${b.billNo}')">ใบเสร็จ</button>
          ${
            b.status === "unpaid" && ["admin", "treasurer"].includes(currentUser.role)
              ? `<button class="btn btn-primary btn-sm" onclick="markBillPaid('${b.billNo}')">รับชำระ</button>`
              : ""
          }
        </td>
      </tr>
    `
    )
    .join("");
}

function updateMeterPreview() {
  const memberId = document.getElementById("bill-member").value;
  const member = appState.members.find((m) => m.id === memberId);
  if (!member) return;

  document.getElementById("bill-prev").value = member.lastUnit;
  document.getElementById("rate-display").textContent = appState.settings.ratePerUnit;

  const curr = Number(document.getElementById("bill-curr").value || 0);
  const units = Math.max(0, curr - member.lastUnit);
  const waterCharge = units * appState.settings.ratePerUnit;
  const subtotal = units > 0 ? waterCharge + appState.settings.serviceFee : 0;
  const vat = Number((subtotal * appState.settings.vatRate).toFixed(2));
  const total = Number((subtotal + vat).toFixed(2));

  document.getElementById("calc-units").textContent = units;
  document.getElementById("calc-subtotal").textContent = formatMoney(subtotal);
  document.getElementById("calc-vat").textContent = formatMoney(vat);
  document.getElementById("calc-total").textContent = formatMoney(total);
}

function renderTreasurerView() {
  const income = appState.ledger
    .filter((l) => l.type === "income")
    .reduce((s, l) => s + l.amount, 0);
  const expense = appState.ledger
    .filter((l) => l.type === "expense")
    .reduce((s, l) => s + l.amount, 0);
  const balance = income - expense;

  document.getElementById("treasurer-kpis").innerHTML = `
    <div class="kpi-card" style="border-left-color: var(--success)">
      <div class="kpi-label">รายรับสะสมทั้งหมด</div>
      <div class="kpi-value">${formatMoney(income)} ฿</div>
    </div>
    <div class="kpi-card" style="border-left-color: var(--danger)">
      <div class="kpi-label">รายจ่ายสะสมทั้งหมด</div>
      <div class="kpi-value">${formatMoney(expense)} ฿</div>
    </div>
    <div class="kpi-card" style="border-left-color: var(--primary)">
      <div class="kpi-label">ยอดคงเหลือสุทธิในบัญชี</div>
      <div class="kpi-value">${formatMoney(balance)} ฿</div>
    </div>
  `;

  document.getElementById("rec-system-balance").value = formatMoney(balance);
  updateReconcileDiff();

  const tbody = document.getElementById("ledger-tbody");
  tbody.innerHTML = appState.ledger
    .slice()
    .reverse()
    .map(
      (item) => `
      <tr>
        <td>${item.date}</td>
        <td><span class="badge ${item.type === "income" ? "badge-income" : "badge-expense"}">${
        item.type === "income" ? "รายรับ" : "รายจ่าย"
      }</span></td>
        <td>${item.desc}</td>
        <td>${item.type === "income" ? formatMoney(item.amount) : "-"}</td>
        <td>${item.type === "expense" ? formatMoney(item.amount) : "-"}</td>
        <td>${item.by}</td>
      </tr>
    `
    )
    .join("");
}

function updateReconcileDiff() {
  const sysBal = calculateSystemBalance();
  const cash = Number(document.getElementById("rec-cash").value || 0);
  const bank = Number(document.getElementById("rec-bank").value || 0);
  const diff = Number((cash + bank - sysBal).toFixed(2));
  const diffEl = document.getElementById("rec-diff-val");
  diffEl.textContent = `${diff >= 0 ? "+" : ""}${formatMoney(diff)}`;
  diffEl.style.color = Math.abs(diff) < 0.01 ? "var(--success)" : "var(--danger)";
}

function renderMembersView() {
  const tbody = document.getElementById("members-tbody");
  tbody.innerHTML = appState.members
    .map(
      (m) => `
      <tr>
        <td><strong>${m.id}</strong></td>
        <td>${m.name}</td>
        <td>${m.houseNo}</td>
        <td>${m.meterNo}</td>
        <td>${m.lastUnit} หน่วย</td>
      </tr>
    `
    )
    .join("");
}

function renderSettingsView() {
  document.getElementById("theme-preset").value = appState.settings.themePreset;
  document.getElementById("custom-primary").value = appState.settings.primaryColor;
  document.getElementById("custom-accent").value = appState.settings.accentColor;
  document.getElementById("setting-rate").value = appState.settings.ratePerUnit;
  document.getElementById("setting-service-fee").value = appState.settings.serviceFee;
}

function refreshAllViews() {
  renderDashboard();
  renderBillingView();
  renderTreasurerView();
  renderMembersView();
  renderSettingsView();
}

window.openReceipt = function (billNo) {
  const bill = appState.bills.find((b) => b.billNo === billNo);
  if (!bill) return;

  const body = document.getElementById("receipt-body");
  body.innerHTML = `
    <div class="receipt-row"><span>เลขที่เอกสาร:</span><strong>${bill.billNo}</strong></div>
    <div class="receipt-row"><span>รอบประจำเดือน:</span><span>${bill.month}</span></div>
    <div class="receipt-row"><span>ชื่อผู้ใช้น้ำ:</span><span>${bill.memberName}</span></div>
    <div class="receipt-row"><span>บ้านเลขที่:</span><span>${bill.houseNo}</span></div>
    <hr style="margin: 0.6rem 0; border-color: #e2e8f0;" />
    <div class="receipt-row"><span>เลขมิเตอร์ครั้งก่อน:</span><span>${bill.prevUnit} หน่วย</span></div>
    <div class="receipt-row"><span>เลขมิเตอร์ครั้งหลัง:</span><span>${bill.currUnit} หน่วย</span></div>
    <div class="receipt-row"><span>จำนวนหน่วยที่ใช้:</span><strong>${bill.units} หน่วย</strong></div>
    <div class="receipt-row"><span>ค่าน้ำประปา:</span><span>${formatMoney(bill.waterCharge)} บาท</span></div>
    <div class="receipt-row"><span>ค่ารักษามิเตอร์:</span><span>${formatMoney(bill.serviceFee)} บาท</span></div>
    <div class="receipt-row"><span>ภาษีมูลค่าเพิ่ม (VAT 7%):</span><span>${formatMoney(bill.vat)} บาท</span></div>
    <div class="receipt-row receipt-total"><span>ยอดชำระสุทธิ:</span><span>${formatMoney(bill.total)} บาท</span></div>
    <div class="receipt-row" style="margin-top:0.5rem;">
      <span>สถานะการชำระเงิน:</span>
      <strong>${bill.status === "paid" ? `ชำระแล้ว (${bill.paidAt})` : "ยังไม่ชำระเงิน"}</strong>
    </div>
  `;
  document.getElementById("receipt-modal").classList.remove("hidden");
};

window.markBillPaid = async function (billNo) {
  const bill = appState.bills.find((b) => b.billNo === billNo);
  if (!bill || bill.status === "paid") return;

  const today = new Date().toISOString().slice(0, 10);
  bill.status = "paid";
  bill.paidAt = today;

  appState.ledger.push({
    id: "L" + Date.now(),
    date: today,
    type: "income",
    desc: `รับชำระค่าน้ำ ${bill.billNo} (${bill.houseNo})`,
    amount: bill.total,
    by: currentUser.username,
  });

  await saveState();
  refreshAllViews();
  openReceipt(billNo);
};

document.addEventListener("DOMContentLoaded", async () => {
  await loadState();
  applyTheme();

  // Default dates
  document.getElementById("bill-month").value = new Date().toISOString().slice(0, 7);
  document.getElementById("ledger-date").value = new Date().toISOString().slice(0, 10);

  // Login
  document.getElementById("login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const username = document.getElementById("login-username").value.trim();
    const password = document.getElementById("login-password").value;
    const passHash = await VillageCrypto.sha256(password);

    const found = appState.users.find(
      (u) => u.username === username && u.passwordHash === passHash
    );
    if (!found) {
      alert("ชื่อผู้ใช้งานหรือรหัสผ่านไม่ถูกต้อง");
      return;
    }

    currentUser = found;
    document.getElementById("current-user-name").textContent = found.fullName;
    document.getElementById("current-user-role").textContent = ROLE_CONFIG[found.role].label;
    document.getElementById("login-view").classList.add("hidden");
    document.getElementById("app-shell").classList.remove("hidden");
    renderNavigation();
  });

  // Logout
  document.getElementById("btn-logout").addEventListener("click", () => {
    currentUser = null;
    document.getElementById("app-shell").classList.add("hidden");
    document.getElementById("login-view").classList.remove("hidden");
  });

  // Sync button
  document.getElementById("btn-sync-now").addEventListener("click", async () => {
    await saveState();
    refreshAllViews();
  });

  // Meter form listeners
  document.getElementById("bill-member").addEventListener("change", updateMeterPreview);
  document.getElementById("bill-curr").addEventListener("input", updateMeterPreview);
  document.getElementById("bill-search").addEventListener("input", renderBillingView);

  document.getElementById("meter-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const memberId = document.getElementById("bill-member").value;
    const member = appState.members.find((m) => m.id === memberId);
    const month = document.getElementById("bill-month").value;
    const currUnit = Number(document.getElementById("bill-curr").value);

    if (currUnit < member.lastUnit) {
      alert("เลขมิเตอร์ครั้งหลังต้องไม่น้อยกว่าเลขมิเตอร์ครั้งก่อน");
      return;
    }

    const units = currUnit - member.lastUnit;
    const waterCharge = units * appState.settings.ratePerUnit;
    const serviceFee = units > 0 ? appState.settings.serviceFee : 0;
    const subtotal = waterCharge + serviceFee;
    const vat = Number((subtotal * appState.settings.vatRate).toFixed(2));
    const total = Number((subtotal + vat).toFixed(2));

    const newBill = {
      billNo: `INV-${month.replace("-", "")}-${String(appState.bills.length + 1).padStart(3, "0")}`,
      memberId: member.id,
      memberName: member.name,
      houseNo: member.houseNo,
      month,
      prevUnit: member.lastUnit,
      currUnit,
      units,
      waterCharge,
      serviceFee,
      subtotal,
      vat,
      total,
      status: "unpaid",
      paidAt: null,
    };

    member.lastUnit = currUnit;
    appState.bills.push(newBill);
    appState.monthlyHistory[appState.monthlyHistory.length - 1].units += units;

    await saveState();
    document.getElementById("bill-curr").value = "";
    refreshAllViews();
    openReceipt(newBill.billNo);
  });

  // Treasurer ledger
  document.getElementById("ledger-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    appState.ledger.push({
      id: "L" + Date.now(),
      date: document.getElementById("ledger-date").value,
      type: document.getElementById("ledger-type").value,
      desc: document.getElementById("ledger-desc").value.trim(),
      amount: Number(document.getElementById("ledger-amount").value),
      by: currentUser.username,
    });
    document.getElementById("ledger-desc").value = "";
    document.getElementById("ledger-amount").value = "";
    await saveState();
    refreshAllViews();
  });

  // Reconciliation
  document.getElementById("rec-cash").addEventListener("input", updateReconcileDiff);
  document.getElementById("rec-bank").addEventListener("input", updateReconcileDiff);
  document.getElementById("reconcile-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const sysBal = calculateSystemBalance();
    const cash = Number(document.getElementById("rec-cash").value || 0);
    const bank = Number(document.getElementById("rec-bank").value || 0);
    const diff = Number((cash + bank - sysBal).toFixed(2));

    appState.reconciliations.push({
      date: new Date().toISOString(),
      systemBalance: sysBal,
      countedTotal: cash + bank,
      diff,
      note: document.getElementById("rec-note").value,
      auditor: currentUser.username,
    });
    await saveState();
    alert(`บันทึกการกระทบยอดเรียบร้อย (ผลต่าง: ${formatMoney(diff)} บาท)`);
  });

  // Members form
  document.getElementById("member-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const newId = "M" + String(appState.members.length + 1).padStart(3, "0");
    appState.members.push({
      id: newId,
      name: document.getElementById("mem-name").value.trim(),
      houseNo: document.getElementById("mem-house").value.trim(),
      meterNo: document.getElementById("mem-meter-no").value.trim(),
      lastUnit: Number(document.getElementById("mem-init-unit").value || 0),
    });
    e.target.reset();
    await saveState();
    refreshAllViews();
  });

  // Theme presets & settings
  const PRESETS = {
    teal: { primary: "#0f766e", accent: "#0284c7" },
    blue: { primary: "#1d4ed8", accent: "#0ea5e9" },
    emerald: { primary: "#047857", accent: "#10b981" },
    slate: { primary: "#334155", accent: "#6366f1" },
  };
  document.getElementById("theme-preset").addEventListener("change", (e) => {
    const p = PRESETS[e.target.value];
    if (p) {
      document.getElementById("custom-primary").value = p.primary;
      document.getElementById("custom-accent").value = p.accent;
    }
  });

  document.getElementById("theme-settings-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    appState.settings.themePreset = document.getElementById("theme-preset").value;
    appState.settings.primaryColor = document.getElementById("custom-primary").value;
    appState.settings.accentColor = document.getElementById("custom-accent").value;
    appState.settings.ratePerUnit = Number(document.getElementById("setting-rate").value);
    appState.settings.serviceFee = Number(document.getElementById("setting-service-fee").value);
    applyTheme();
    await saveState();
    refreshAllViews();
    alert("บันทึกการตั้งค่าธีมและอัตราค่าน้ำเรียบร้อยแล้ว");
  });

  // Export encrypted backup
  document.getElementById("btn-export-encrypted").addEventListener("click", async () => {
    const encrypted = await VillageCrypto.encryptJSON(appState);
    const blob = new Blob([JSON.stringify(encrypted, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `sadao-water-backup-${new Date().toISOString().slice(0, 10)}.enc.json`;
    a.click();
    URL.revokeObjectURL(url);
  });

  // Reset demo
  document.getElementById("btn-reset-demo").addEventListener("click", async () => {
    if (!confirm("ยืนยันการรีเซ็ตข้อมูลทั้งหมดกลับสู่ค่าเริ่มต้น?")) return;
    appState = await buildInitialState();
    applyTheme();
    await saveState();
    refreshAllViews();
  });

  // Modal controls
  document.getElementById("btn-close-receipt").addEventListener("click", () => {
    document.getElementById("receipt-modal").classList.add("hidden");
  });
  document.getElementById("btn-print-receipt").addEventListener("click", () => window.print());

  // PWA Service Worker & Install Prompt
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredPrompt = e;
    document.getElementById("btn-install-pwa").classList.remove("hidden");
  });
  document.getElementById("btn-install-pwa").addEventListener("click", async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    deferredPrompt = null;
    document.getElementById("btn-install-pwa").classList.add("hidden");
  });
});
