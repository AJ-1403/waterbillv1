# Water Bill V5 — Google Sheets deployment notes

## Before enabling the updated V5 frontend

1. Make a backup copy of the live Google Spreadsheet.
2. Open the spreadsheet-bound Google Apps Script project.
3. Replace the existing server code with the updated `google_app_script/Code.gs` from this branch.
4. In the Apps Script editor, run `migrateBillsPaymentMethodColumn` once. This adds the optional `payment_method` column to `Bills`.
5. Run `setupFinanceSheets` once. It creates the additional V5 tabs:
   - `Remittances`
   - `OtherTransactions`
   - `Reconciliations`
   - `AuditLogs`
6. Review the permissions requested by Apps Script and confirm the project is bound to the intended spreadsheet.
7. Deploy a **new version** of the Web App. Prefer updating the existing deployment so its URL remains the one configured in `api.js`.
8. Confirm that the deployment URL is the full Web App `/exec` URL and that the web app executes as the spreadsheet owner with access configured for the intended users.
9. Test with a non-production account first: login, read data, create a test bill, report a payment, approve/reject it, and verify the rows in Sheets.

## Important limitations and safety notes

- Do not run the migration functions before making a spreadsheet backup.
- The uploaded workbook export showed legacy password values in the `Users` tab. The current compatibility code supports the existing SHA256 format and plaintext migration-on-login; rotate any default/shared passwords before production use.
- The current Apps Script password hash uses a source-defined salt. This is not a modern password-hashing scheme and should be replaced with a per-user salt and a stronger KDF in a separately tested security migration.
- V5 frontend and backend changes in this branch do not automatically deploy to GitHub Pages or Google Apps Script.
- Financial history tabs will be empty until new records are entered. The provided workbook export did not contain historical bills or financial-ledger records.
