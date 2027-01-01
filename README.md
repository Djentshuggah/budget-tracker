# Pocket Ledger

A local-first expense tracker and project planner. It runs in a modern browser with no backend, accounts, analytics, external services or build step.

## Getting started

Open the app over HTTPS. Open Plan to set category amounts, repeating payments and optional automatic logging. An anchored bill counts in the months when it falls due. Without a reference date, irregular bills use a monthly average. Automatic entries are calculated locally and assume a payment happened. Check Activity before adding a payment manually. An edited or removed automatic occurrence overrides just that one entry.

Use the plus button to log spending. Negative amounts record refunds. Pending and future transactions stay out of posted totals. Select a month to review or preview a plan. Changing a plan affects the current and future months. Projects use the optional starting balance from Forecast and planned cash after expenses and savings. Estimates assume projects are funded in order. No money moves automatically.

## Expense budget and cash flow

**Expense budget left** is the month's expense plan minus expenses posted so far. Tap **Reserved for bills** to see the unpaid amounts for automatic payments, bills in selected months and non-monthly bills with a reference date. **For other expenses** shows how much expense budget remains after those reserves. It can include money budgeted for groceries, transport and other flexible spending.

**Monthly cash flow** compares the full plan with posted amounts. Each column calculates **net cash = income − expenses − savings**. Refunds reduce expenses. **After bills & savings** starts with posted net cash and subtracts the bill reserves and the amount still needed to meet the month's total savings target. It counts each posted payment and savings contribution once. This figure excludes the opening bank balance, income still to come and other spending you have yet to record. It can be negative before payday.

## History

**Year to date** and **Last 12 months** share the **Include current month** switch. Each phone remembers its own choice across both the monthly and category views. Turn it off to compare only completed months, including their plans and posted transactions.

**Year to date** starts on January 1 and ends today by default. With the switch off, it ends on the last day of the previous month. In January, the first completed month will appear on February 1.

**Last 12 months** includes the current month to date and the 11 preceding calendar months by default. With the switch off, it shows the 12 most recent completed calendar months. Selecting a previous year always shows its January–December totals.

Monthly bars extend right for a surplus and left for a deficit. A dash means no entries have posted. Tap a month for its income, expenses, savings and cumulative net cash from the beginning of the selected period. Use **Open month** to inspect its categories. The plan comparison includes full monthly targets, even in the current partial month. The separate completed-month list compares expenses with expense budgets across all years.

Choose **By category** to compare posted totals with the sum of each month's plan. Expenses over budget and shortfalls in income or savings appear first in their groups. Tap a category for monthly amounts and a month with entries for the transactions behind them. The **+/−** column is posted minus planned. Refunds reduce the posted amount. Pending and future entries are excluded.

The comparison groups matching category names within each type, ignoring capitalization and surrounding spaces. A change in the target keeps earlier monthly targets intact. A different name appears separately. Transactions with no plan in the selected period are marked **Unplanned** and compared with zero.

## Forecast

**Forecast** uses the full plan for the current calendar month and the following 11 months. Filled bars show monthly income minus expenses and savings. Outlined bars show projected month-end balances if a starting balance is set, or running net change from zero otherwise. Both series share a scale. Tap a month to see the calculation and individual outflows.

Tap **Starting balance → Add balance** and enter the account balance at the beginning of this month, before any of this month's transactions. A zero or negative balance is valid. The forecast adds each full month's planned net cash once. For example, a starting balance of 2,000 and planned net cash of −150 give an end balance of 1,850. Project purchases and payment timing within a month are excluded.

When a new month begins, the opening balance carries forward using posted income minus expenses and savings from completed months. Pending items are excluded. Tap **Starting balance** to update the figure for the current month or clear it. The balance is a local preference included in encrypted backups and JSON snapshots. It stays on this phone during QR sync.

### Project funding

With a starting balance, Projects allocates the available cash in priority order, followed by planned net cash from the current month onward. If the balance includes money recorded as **Already set aside**, tick the box in the balance editor. This reserves those amounts before distributing the rest. Leave the box clear for project savings held separately. Each project's saved amount reduces its own remaining cost in either case.

Projects covered by starting cash are marked **Funded at month start**. Later estimates show the month after the required amount is reached. The dates do not reserve a buffer for later shortfalls. Check the low point in Forecast before deciding to spend. With the balance cleared, Projects starts from next month's plan. Estimates do not create transactions or change saved amounts.

## Sync by QR

Use two trusted phones. Back up both ledgers first. Check Settings on each phone for Pocket Ledger 2.4.0 or later to share plans. Keep an existing pairing. If an older version is still open, visit online, close all app windows and reopen. Use the same currency on both phones. No currency conversion occurs. Enable device encryption on each phone under Sync or Settings. Use independent local passwords and keep each one safe.

1. On the first phone tap Sync → Start pairing. On the second tap Sync → Scan pairing code and aim the rear camera at the first screen.
2. Tap Scan reply on the first phone and scan the second screen. Compare the eight digits in person. Tap Numbers match on both only when identical. Cancel if they differ.
3. Tap **Share updates**. The default sends one month of transactions and the full plan. For a full copy, choose **Transactions and plan → All months** on version 2.8.0 or later. You can also choose **Plan only** or **Transactions only**.
4. Tap **Show QR code**. On the receiving phone tap **Scan updates**. Hold the entire code in view until the review appears. Codes repeat for larger transfers. Pause and advance manually if needed. With reduced motion enabled, use Play or Next.
5. Choose how to handle the scan. **Review full replacement** copies both complete lists. **Review plan replacement** leaves your transactions alone. **Merge updates** combines the ledgers.
6. For a merge, **Use other phone for all plan conflicts** (version 2.4.1 or later) selects the sender's version of each conflict, including conflicting deletions. Categories unique to this phone stay in the plan. Open **Review individual plan choices** to make exceptions. Resolve transaction conflicts separately and tap **Import updates** to save. Swap roles and scan again to send changes and conflict decisions back. Rescanning the same versions does not duplicate them.

### Replace the entire plan and transaction history

Use version 2.8.0 or later on both phones. On the phone you want to copy, choose **Sync → Share updates → Transactions and plan → All months → Show QR code**. Keep both phones unlocked while the codes cycle. On the receiving phone, use **Scan updates → Review full replacement**. Check the counts, tick the confirmation and tap **Replace all**. This option is available even if a normal merge finds nothing new. A single month, a plan-only or transaction-only code and older transfers cannot authorize full replacement.

This copies the sender's plan versions and stored transactions in order, including independent identical purchases, pending entries, refunds, future entries, edits, skips and saved automatic payments from earlier schedules. It removes receiver-only records and overwrites newer local changes. An empty full copy clears both lists. The currency label follows the sender, with no conversion. Projects, bank shortcuts, theme, device preferences, password and pairing stay on the receiving device. A local recovery copy replaces the previous undo point. Use **Settings → Review recovery copy** to inspect it before making further edits.

Compare Overview and Activity using the same month and clear any Activity filters. Automatic payments are calculated through each phone's local date. Different local dates can also change spending pace. A normal merge preserves local-only items and can have a different order or protected payment history. For an exact match, use full replacement from a fresh scan.

### Replace the plan and keep your transactions

Use Pocket Ledger 2.5.0 or later on both phones. On the phone with the plan you want, choose **Share updates → Plan only → Show QR code**. On your phone, scan the code and tap **Review plan replacement**. Check which current categories will disappear and expand **View incoming plan** to see the replacement. Tick the confirmation box and tap **Replace plan**. Cancel leaves your ledger and any pending merge choices untouched.

Replacement copies the other phone's plan for **all months**, including older versions and future schedules. It removes categories found only on this phone and overwrites even newer local plan edits. You can explicitly share an empty plan with **Plan only**. Replacing with it clears every plan version. The app saves a recovery copy first, replacing the previous undo point. The pairing stays connected.

This action ignores any transactions in a combined transfer. Your recorded payments, pending entries, refunds, edited or skipped payments and transaction labels stay intact. A transaction under a removed category can appear as unplanned. For replaced schedules, each phone keeps its own automatic payment history through the replacement date. Pocket Ledger saves previously calculated payments and marks past dates on new schedules as skipped where necessary. Future payments follow the incoming schedules. A transaction-only scan cannot replace a plan.

### What a normal merge shares

**Plans** include expense, income and savings categories, amounts, earlier versions, repeating schedules, automatic logging and saved changes or skips for those schedules. Each phone calculates automatic payments locally. Editing or removing a category preserves prior months. Changes to different categories merge independently. If both phones change the same category, or already have overlapping categories with the same name and type, the review lets you choose one version, including its associated payment history. Deletions are tracked from pairing or the upgrade to plan sharing. A missing category from before that point cannot be distinguished from a new category on the other phone.

**Transactions** include manual and receipt entries, pending items, income, savings, descriptions and category labels. Choose the new month for a moved entry. Deletions use the last recorded month. For a possible duplicate, choose **Add as a separate transaction** or **Skip this time**. When renaming a category, include the current month's transactions to send updated labels too. Choose **Transactions only** when sharing with version 2.3. Projects, settings, passwords and bank links stay on each device during a merge.

Transfers are limited to 300 frames, 5000 records and 2 MB before compression. Oversized copies are rejected in full. For large histories, you can merge the plan and individual months separately. Partial transfers cannot replace the entire ledger.

No sync server or network connection is required after installation. Camera permission is needed only to scan. Pairing exchanges public keys. Web Crypto uses P-256 ECDH, HKDF with SHA-256 and AES-256-GCM with a fresh random IV per transfer. The pairing key and revision counters stay inside the encrypted local ledger. Only a complete, authenticated transfer from this pairing can be reviewed. Application updates retain the pairing. Restoring an entire ledger with **Replace all** or changing devices requires pairing again. Pairing state is excluded from backups. Disconnect each phone separately to stop sharing. Disconnecting cannot remove data already imported on another phone.

The bundled QR encoder and decoder are from qr 0.7.3. See QR-LICENSE.txt for the MIT license.

## Scan a receipt

Open a new transaction and select Scan receipt. Use the camera or choose an image. English text recognition runs locally. Review the draft, including the total, date, store and expense category. Correct any mistakes and select Save. An unclear date leaves the form date in place. Only an explicitly labeled total is suggested. A previously used expense category can be suggested for a matching description. Recurring and duplicate entries still need review.

The app does not retain photos or the full recognized text. A camera or gallery may keep separate copies under the device's own settings. If recognition fails, try a clear upright crop in good lighting or use manual entry. The first online setup includes approximately 7 MB of local scanner resources. Modern browsers with WebAssembly and image decoding support are required for scanning.

The bundled scanner uses unmodified tesseract.js-core 6.1.2 (LSTM JavaScript loader and WebAssembly) and the English model from tessdata_fast revision 88169441a5a6de8aa40939d709b3db1ab4270774. See OCR-LICENSE.txt for the Apache 2.0 license.

## Offline use

In Settings, check for offline readiness after the first connected visit. Use the browser's install or home screen command when supported. Installation is optional. Test reopening offline before relying on it. An offline copy cannot receive updates until reconnected. Close all app windows after a connected visit to let a waiting update activate.

## Daily use and privacy

In Activity, use Search & dates for a day, Monday-based week, calendar month, year or inclusive custom period. Totals exclude pending and future records. Save commits each form locally. Close only after confirmation. Unsaved drafts are temporary.

New installations start empty. Before entering data, use Settings → Enable encryption to protect the ledger and recovery copy. Otherwise the database is readable. Use a strong unique passphrase and keep it separately. There is no reset. Close other tabs before enabling protection. Previous unencrypted copies may remain recoverable. Use device encryption and a screen lock. Automatic locking defaults to five minutes and is checked on return from sleep. Lock manually before leaving the device. Browser timers may be suspended. Each tab unlocks independently.

## Bank shortcuts

Select Banks while viewing a month. Save a display name and an official public HTTPS link. Check the visible destination each time, especially after restoring a backup. Never store credentials, private account URLs, access codes or session links. Only use a bank address you verified independently. The app cannot authenticate a bank website.

Tapping a saved shortcut opens that address through the system browser or an associated app when supported. Switch back to enter transactions manually. The current view stays in place while the ledger remains open and unlocked. A reload or automatic lock can reset the view. Bank access may require internet. Shortcuts are stored with local preferences and included in full backups and readable JSON. Typed CSV excludes them. Merge keeps local shortcuts. Replacement restores the file's preferences. Older full backups have no shortcuts.

The ledger requests static assets only. Opening a shortcut explicitly visits the chosen destination without attaching ledger data or a referrer. The destination receives ordinary connection information and may use its own cookies. Hosting providers see ordinary connection metadata such as IP addresses, request times, paths and browser details. Use a dedicated HTTPS origin under trusted control. The database name includes the app path, but all scripts on the same origin can access storage. Avoid untrusted extensions, keyboards and shared browser profiles. Compromised code or a compromised device can read unlocked data. Sharing requires a manual QR exchange.

## Data & Backups

1. In Settings, request persistent storage if available. Browser storage can still be lost through device loss, eviction, private browsing or clearing site data.
2. Choose Create encrypted backup. Enter and confirm a separate password. Check the downloaded file actually exists. Use the device file manager to copy it to a private external drive or another chosen location. Keep multiple generations and at least one off-device. A generation timestamp cannot prove a successful save.
3. Reminders appear in the app, weekly by default. Monthly means 30 days. Changes count saved revisions since generation. Counts include stored overrides, plan versions and projects. Automatic entries are reconstructed from schedules.
4. To replace a device, browser or hosting address, back up both sides first. Install on the destination and enable device encryption there. Select Restore from backup, unlock the file and review the date and counts. Choose Replace all and explicitly confirm for full recovery. Compare totals, project order and historical entries before retiring the old copy. Changing origin or app path normally opens an empty ledger.
5. Merge is additive for related snapshots. It skips identical IDs and rejects conflicting versions. It keeps current settings. Distinct IDs are distinct records. Merging an older file can reintroduce deleted items. Review recovery copy opens the most recent local undo point. Editing, removal or another restore can overwrite it. It is no substitute for a separate backup.

Readable JSON includes preferences. Typed CSV and legacy version 1 JSON include ledger data and display settings only. Use Import data for these files. Never put exports in the website or repository. CSV fields following the table name use a v: prefix followed by a JSON value. Amounts are integer hundredths.

## Independent recovery format

A .ledger file is UTF-8 JSON with format ledger-backup-1 and standard base64 fields salt, iv and body. Derive a 256-bit AES key from the exact UTF-8 password using PBKDF2 with SHA-256, 600000 iterations and the file's 16-byte salt. Decrypt body using AES-GCM with the 12-byte iv, UTF-8 format string as additional authenticated data and the final 16 bytes as authentication tag. Reject authentication failures. The plaintext is UTF-8 JSON with format ledger-snapshot-1, UTC date, schema, revision, data and prefs. The payload includes the prior backup status. Device unlock keys are excluded.

## Hosting and updates

Keep a private archive of this release and the recovery instructions alongside separate encrypted backups. Serve all runtime files together at one stable HTTPS path with an index document and standard MIME types. Any static host works. For provider shutdown, use a cached installation to generate a backup while offline or restore a prior file on a replacement host. A trusted loopback static server can also run the extracted files. Direct file opening is unsupported.

Before updates, test a restore and make a fresh backup. Deploy all assets together, bump the worker cache version and app version, then reopen online and check Settings. The worker retires only its own old caches. IndexedDB version 2 wraps version 1 records in an upgrade transaction. Close other windows if blocked. On failure retain the browser profile, retry with a compatible version and avoid clearing storage. Future migrations must preserve records and abort on validation failures. Do not downgrade a live database. Recover to a separate origin from a tested compatible backup.

Large ledgers require free space and memory for a complete snapshot, encryption and recovery copy. The validator allows up to 500000 records per table. Check capacity periodically, verify restores and retain compatible versions. No browser or free hosting service guarantees permanent availability.

## Testing cash flow and QR sync

Run `node --test tests/cash-flow.test.mjs tests/sync.test.mjs` with Node.js 22.12 or later. These tests use synthetic ledgers and the bundled QR encoder and decoder. No package installation or connection to an existing ledger is needed.
