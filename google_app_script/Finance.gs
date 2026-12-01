/**
 * Finance.gs — รายการการเงิน (นำส่งเงิน, รายรับ-รายจ่ายอื่น, กระทบยอด) และ Audit Log
 */
function saveFinanceRecord(recordType, data) {
  if (!data || typeof data !== 'object') return { status: 'error', message: 'ข้อมูลรายการไม่ถูกต้อง' };
  const config = {
    remittance: ['Remittances', 'remittance_id'],
    transaction: ['OtherTransactions', 'transaction_id'],
    reconciliation: ['Reconciliations', 'reconciliation_id']
  }[String(recordType || '')];
  if (!config) return { status: 'error', message: 'ไม่รองรับประเภทรายการนี้' };
  if (!SS.getSheetByName(config[0])) return { status: 'error', message: 'ยังไม่มีชีต ' + config[0] + ' กรุณารัน setupFinanceSheets หลังสำรองข้อมูล' };
  return upsertRow(config[0], config[1], data);
}

function appendAuditLog(user, actionName, detail, logStatus) {
  const sheet = SS.getSheetByName('AuditLogs');
  if (!sheet) return { status: 'error', message: 'ยังไม่มีชีต AuditLogs กรุณารัน setupFinanceSheets หลังสำรองข้อมูล' };
  return withWriteLock(() => {
    sheet.appendRow([
      'LOG-' + Utilities.getUuid(), Utilities.formatDate(new Date(), 'Asia/Bangkok', 'dd/MM/yyyy HH:mm:ss'),
      String(user.full_name || user.username || ''), String(actionName || ''), String(detail || ''), String(logStatus || 'สำเร็จ')
    ]);
    return { status: 'success' };
  });
}
