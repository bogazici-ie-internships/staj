# Publishing and Maintenance Guide

This file is for **risky operations**: term rollover, form-key rotation,
publishing the results list. Day-to-day content edits only need QUICKSTART.md.

> The site itself and the Apps Script submission portal are **coupled**. The
> smallest mismatch between the two **closes the submission form.** Most of
> this file exists because of that.

---

## 1. How publishing works

Every push to `main` runs `.github/workflows/deploy.yml`, which calls the shared workflow `checks.yml`
(UPDATE-07). Pull requests to `main` call the same file without publishing (`ci.yml`, with a dummy form key and
no secrets). Change a step in `checks.yml` only. Nothing is published unless every job passes:

- **static** (once, in parallel with the rest): `validate_workflow_actions.py` (action majors and this workflow
  layout), `validate_campaign_contract.py --settings settings.yml` (plus `--grader` when `../Grader` exists),
  `astro check`, unit tests, copy lint, token check.
- **build** (once): on deploy, the `FORM_KEY` repo secret (fallback `PORTAL_TOKEN`) is written into
  `settings.yml › form_key` (`scripts/ci_form_key.py`; it stops on an empty key). Then `npm run build` with
  `UMAMI_WEBSITE_ID` → `dist/`, the fake-portal guard and the search-index check.
- **e2e** (four machines, after build): each runs a quarter of the Playwright tests on that same `dist/` (pages,
  URL parity, Teslim flow and contract, search, axe).
- **deploy** (`deploy.yml` only): publishes that `dist/` to GitHub Pages.

The footer's "Son güncelleme" is the build date (Türkiye time), set automatically.

Live URL: <https://bogazici-ie-internships.github.io/staj/>

### Three behaviors worth knowing

- **The build fails if neither `FORM_KEY` nor `PORTAL_TOKEN` is defined.**
  `deploy.yml` reads `secrets.FORM_KEY` and falls back to the legacy
  `PORTAL_TOKEN` secret. Create `FORM_KEY` (same value) before removing the
  fallback from `deploy.yml`.
- **The build fails if `settings.yml` has no `form_key` field.** If you
  rename the field, update the regex in `scripts/ci_form_key.py` too — otherwise the
  build stops there (it will not silently publish with an empty key).
- **The footer date is automatic** (`src/lib/build-info.ts`); nothing to edit.
- **A failing test blocks the publish.** The live site stays on the previous version; fix and push again.
- **CI runs contract validation without `--code`.** That means the
  `settings.yml` ↔ `Code.gs` comparison is **not** done in CI (`Code.gs` is
  gitignored, so it isn't on the runner). That comparison is done **locally,
  by hand** — see section 3.
- **CI also tries `--grader ../Grader/config/campaign.yaml`.** On the normal
  Website-only checkout that file is absent and the step prints a skip note.
  In a monorepo / local tree, the same command enforces the Website↔Grader
  field mapping automatically.

---

## 2. What the "contract" is

**9 fields** must match exactly between the site, Apps Script, and
`Grader/config/campaign.yaml`. The browser sends a `GET` to the portal every
time the Submission page opens and compares the returned values against the
values embedded in the page (`sameContract()`). On a mismatch the form closes
and the student sees "Teslim dönemi yapılandırması doğrulanamadı" ("Could not
verify submission term configuration").

| `settings.yml` → `donem.` | `Code.gs` → `CONFIG.` | `Grader/campaign.yaml` | Example |
|---|---|---|---|
| `contract_version` | `CONTRACT_VERSION` | `contract_version` | `1` |
| `campaign_id` | `CAMPAIGN_ID` | `campaign_id` | `2027-winter` |
| `etiket` | `CURRENT_TERM` | `term` | `2027 Kış` |
| `year_done` | `YEAR_DONE` | `year_done` | `2027` |
| `semester` | `SEMESTER` | `semester` | `Winter` |
| `staj_baslangic` | `INTERNSHIP_START` | `internship_start` | `2026-12-12` |
| `staj_bitis` | `INTERNSHIP_END` | `internship_end` | `2027-01-22` |
| `teslim_kilit` | `DEADLINE` | `deadline` | `2027-02-12 10:00` |
| `gec_teslim_gun` | `LATE_GRACE_DAYS` | `grace_days` | `5` |

`teslim_kilit` / `deadline` is a naive local wall clock in **Europe/Istanbul**
(UTC+3, no DST). Code.gs appends `+03:00` when computing late days.

Before a term rollover, run the triple check locally:

```bash
python3 scripts/validate_campaign_contract.py --settings settings.yml \
  --code _maintainer/Code.gs --grader ../Grader/config/campaign.yaml
```

**Fields NOT part of the contract** (free to change): `etiket_en` is only
the on-screen English term name; it doesn't need to match anything on the
server. `takvim`, `iletisim`, and `baglantilar` are also outside the
contract.

### Format rules the validator enforces

`scripts/validate_campaign_contract.py` rejects:

- `contract_version` **other than 1**. To bump it, also update the constant
  on line 105 of the validator.
- `campaign_id` that doesn't match the lowercase-letters + digits + hyphens
  pattern (`2027-winter` ✓).
- `semester` other than `Summer` or `Winter`.
- `staj_baslangic` / `staj_bitis` not in `YYYY-MM-DD` format.
- `teslim_kilit` not in `YYYY-MM-DD HH:MM` format (the timezone on both
  sides is fixed at **+03:00**).
- `gec_teslim_gun` that is negative.

---

## 3. Term rollover (HIGH-RISK OPERATION)

When moving to a new term, the site and Apps Script must be updated
**together**. The form stays closed for whatever time elapses in between —
this is by design (closing beats accepting bad data), but keeping that
window short is up to you.

### Timing, first

Do the rollover **after the previous term's late-submission window has
fully closed**. Doing it early cuts off students who still have a
late-submission grace period. The window ends at: `teslim_kilit` +
`gec_teslim_gun` days.

### Steps

1. **Update the `donem:` block in `settings.yml`** — the 9 contract fields
   plus `etiket_en`. Don't push yet.

2. **Update the `takvim:` block** for the new academic calendar. The strip needs
   nothing: it shows 1 January – 31 December of `year_done`. The winter period
   starts in the December before, so the strip shows its January part; the list below it
   has the full dates. In that December the “Bugün” mark is off the strip.

   The bar's geometry and month labels are computed by `src/lib/calendar.ts` — not
   hand-tuned. Calendar rows outside this range don't show up at all.
   Check the Home page with `npm run dev` after changing.

   Tests after a rollover:
   - Unit tests either use their own fixed fixtures (`calendar.test.ts` keeps a frozen copy
     of a calendar; `contract.test.ts`, `phase.test.ts` and others carry their own dates)
     or, like `settings.test.ts`, derive from `settings.yml`. The e2e suite derives its
     dates and the term name from `settings.yml`. So both must pass unchanged: run
     `npm run test:unit` and `npm run test:e2e`. A test that still names the old term is
     a bug in that test; fix the test, not the data.
   - `tests/baseline/contract-golden.json` stays frozen. `tests/e2e/contract.spec.ts` maps
     the campaign id and the term name to placeholders on both sides.
   - Files that follow the deadline but are not derived from `settings.yml` (both are tracked):
     `tests/states/states.ts › CLOCK`, the clock of the local review builds (its `STATES` list
     also drives the e2e test `tests/e2e/teslim-states.spec.ts`), and
     `scripts/review-settings/*.yml` (copy the new `settings.yml` into each and re-apply
     the one change its header names). Re-record the local visual baselines
     (`npm run test:visual -- -u`).

   The open internship periods ("Kış Stajı", "Yaz Stajı") are not typed anywhere:
   `src/lib/calendar-windows.ts` derives them as the gaps between the `kapali` terms
   inside the calendar year, and the current campaign's gap takes `donem.staj_baslangic` /
   `staj_bitis`. A gap cut off by the calendar's edge is left out unless it is the
   campaign's. The days after the last
   term, whose dates are not in `settings.yml` yet, are marked as the next period
   ("tarihi açıklanacak") by themselves. The sentence above the months ("Şu an staj yapılabilir …") follows from the same dates.

3. **Update the `CONFIG` block in `Code.gs`** with the same values (locally first; it is
   pasted into the editor in step 5). Whenever the local `Code.gs` changed beyond `CONFIG`
   since the last deploy (as it did for the Devlet Katkısı step), the WHOLE file is pasted,
   not only `CONFIG`: see "FILE_MAP, situation cards (Saturday, reimbursement) and the Geri
   Ödeme sheet" below for why.

   Update the Grader's configuration in the same pass. The Grader is the third holder of the
   contract and checks the campaign stamped into each portal ZIP; its steps for a new term are
   in the Grader's own README, "New term" (the optional test submission of step 7 can serve
   its check).

4. **Validate the contract locally** — CI doesn't do this, this step can't
   be skipped:

   ```bash
   python3 scripts/validate_campaign_contract.py --settings settings.yml \
     --code _maintainer/Code.gs --grader ../Grader/config/campaign.yaml
   ```

   Expected output: `campaign contract valid: v1 <campaign_id> (code+grader)`
   On a mismatch it lists exactly which field(s) don't match and exits `1`.
   If `Code.gs` changed beyond `CONFIG`, also run the checks in "If Code.gs changes" (§6).

5. **Paste `Code.gs` into the Apps Script editor, set up the term, and deploy a NEW
   VERSION.** First keep a copy of the currently deployed `Code.gs` (for a rollback, §6a).
   - Paste and save.
   - **Run `setupTerm` once:** select it in the editor's function list, then Run. Under the
     script lock it finds or creates the term folder with its `Teslim Listesi — <term>`, and
     the `Geri Ödeme` folder with `Geri Ödeme — <term>` (header, formats, a warning-only
     protection), and logs their names and row counts (Executions log). The first
     submissions of the term then create nothing, and two first submissions arriving together
     cannot create two term folders. It is safe to run again. If the editor asks for a
     permission, accept it (as for `authorizeUrlFetch`, §4a).
   - Deploy: `Deploy → Manage deployments → Edit → Version: New version`. Saving in the
     editor does not update the `/exec` URL. The deployment **URL must not change**; if it
     does, also update `portal_url` in `settings.yml`.

   **Order: Code.gs first (this step), then the site (step 6).** This is safe because the
   rollover runs after the late window: the live site is in its closed phase and does no
   contract check, so nothing reaches the new portal until the new site is published. Outside
   a rollover (one campaign, a Code.gs change only), a briefly mismatched pair affects only
   reimbursement submissions, in two ways: a site that sends the Devlet Katkısı details in
   front of a portal without them holds every reimbursement submission back
   (`flow.errRefundUnavailable` in `src/i18n/ui.ts`), and an older site in front of this
   Code.gs gets `Devlet katkısı: bilgiler eksik.` for a reimbursement submission. A third:
   a site that offers "Yabancı uyrukluyum" in front of a Code.gs without `isYkn_` refuses a
   Yabancı Kimlik No that does not meet the T.C. check digits (`refund_tc`), so the student
   is told to check a correct number. Hence Code.gs first, then the site, every time either
   changes. Other submissions are not affected.

6. **Push the `settings.yml` change.** Build + publish takes ~1-2 minutes.

7. **Verify:** open the Submission page (hard-refresh — `Cmd/Ctrl+Shift+R`).
   - The submit button should go from "Checking server…" to "Submit".
   - No red warning banner at the top.
   - The countdown should reflect the new deadline.
   - Do the same check on `/en/teslim/`.
   - Optional: one test submission (with the reimbursement card on, to see the Geri Ödeme row),
     then delete its ZIP, its `Teslim Listesi` row and its Geri Ödeme row (`design/RELEASE.md` §5).

### FILE_MAP, situation cards (Saturday, reimbursement) and the Geri Ödeme sheet

The situation cards on the Submission form send `flags.saturday` /
`flags.reimbursement`. Code.gs must have `FILE_MAP.ek1` (`ek1.pdf`) and the
checks that make the flagged files required; the tracking sheet has an `EK-1`
column (after `Ödeme (Dekont/Bordro)`). **Saving in the editor is not enough**:
deploy a new version, or the old portal rejects the `ek1` field.

With `flags.reimbursement` on, the site also sends a `refund` block: the details
of the government contribution (Law 3308) table, entered in the form's
"Devlet Katkısı" step. Code.gs checks it with the same rules as the site
(`validateRefund_`; `tests/unit/code-gs-refund.test.ts` runs the site's vectors against it
locally) before any file is decoded, and refuses with one fixed "Devlet katkısı: …" message
per rule. With the flag off, `refund` is ignored. A valid block becomes one row of a
separate **"Geri Ödeme — <CURRENT_TERM>"** sheet:
- **Where:** in a folder named `Geri Ödeme` directly under the root folder
  (`CONFIG.FOLDER_ID`), next to the term folders, **not inside** the term folder:
  the Grader reads the term folder, and T.C. Kimlik No /
  IBAN must not travel with it. Sharing is inherited from the root folder (the
  TAs). Script Properties keep the ids: `refundFolderId` (the folder) and
  `refundSheetId:<CAMPAIGN_ID>` (the sheet). `setupTerm` creates both (step 5).
- **Columns:** A–Q follow columns B–R of the official template (same order, same
  header texts). N–Q (minimum wage and the three formula columns) stay empty here:
  the template computes them. R is an empty separator; S–W are internal (submission time,
  late days, Submission ID, e-mail, ZIP) for matching with "Teslim Listesi" and spotting
  resubmissions. Dates are `dd.mm.yyyy` dates; the ID columns (C, D, I, J, K and
  the Submission ID) and the company name (H) are plain text, so leading zeros and all
  26 SGK digits stay.
- **Copying into the official template:** `A2:Q<last>` pastes at B6, values only. If the
  template's rows already hold the minimum wage and the formulas in O–R, copy only
  `A2:M<last>` (the filled columns) instead, so the empty N–Q cells do not overwrite them.
  - **Format the ID columns as text first.** Otherwise the paste turns digit strings into
    numbers: a 26-digit SGK number keeps only 15 significant digits and a VKN loses a
    leading zero, and "values only" does not prevent it. The template's
    columns D, E, J, K and L (from here: C T.C. Kimlik No, D Öğrenci No, I VKN, J SGK,
    K IBAN) must be Text before the paste: Excel: Format Cells → Text; Google Sheets:
    Format → Number → Plain text.
  - Excel: Paste Special → Values. Google Sheets: `Cmd/Ctrl+Shift+V`. Another safe way:
    open the template in Google Sheets, format and paste there, then download it as .xlsx.
  - After the first paste of a term, check one row with a 26-digit SGK number and, if there
    is one, a VKN with a leading zero.
  - **Column C holds a Yabancı Kimlik No for a foreign national.** The form asks for the
    nationality first; a foreign national enters the Yabancı Kimlik No (11 digits starting
    with 99) and it lands in the same column C. The portal accepts a valid T.C. Kimlik No or
    any 99 number of 11 digits (the T.C. check digits are not required of it), so a 99
    number there is a foreign national's, and a mistyped one is caught only by reading it.
  - Free text is kept from looking like a formula (a company name starting with `=`, `+`,
    `-` or `@` is refused; such a start is dropped from the name in column B), but pasting
    values is the safe habit for any sheet that holds student input.
- **The sheet is portal-owned** and carries a warning-only protection: copy from it; do not
  insert, delete or move columns, and never delete or move row 1. Row 1 is checked on every
  reimbursement write (not cached):
  - a header cell renamed in place is repaired, with an info e-mail, but only when nothing
    else changed: at least half of the header texts still in their own cells, none in
    another column, and the last data row still holding its Submission ID in U and its ZIP
    link in W;
  - anything else (a column inserted, deleted or moved inside A–W, W included, a deleted
    header row, a blank row inserted above it) makes the portal stop writing to this sheet:
    reimbursement rows go to the **yedek sheet** (next bullet) and the TAs get an urgent
    e-mail (§7). The rows already in the sheet are never changed by the portal.
  - A column added after W does not matter. A note typed inside A–W directly under the
    last row only makes the next row go below it.
- **The yedek sheet** ("Geri Ödeme — <CURRENT_TERM> (yedek)", in the same `Geri Ödeme`
  folder) is created only when it is first needed: when the main sheet refuses a row because
  of its own state (row 1 as above, or the sheet found in the trash or deleted and no new one
  could be opened or created). It has the same columns, formats and protection, and the row
  is written to it exactly as to the main sheet, under the same lock and with the same
  rollback. The student's submission is accepted as usual (receipt, ZIP, tracking row), and
  the TAs get one urgent e-mail an hour while it lasts (§7: what to do). Only when the yedek
  sheet cannot take the row either, on the retry as well (it cannot be created, its own row 1
  was changed, or Google has a temporary error on it, after which the student can try again),
  is the submission refused, as described in §7. A temporary Google error on the main
  sheet (a lock timeout, a quota, a Sheets or Drive error while the sheet itself is fine) never
  uses the yedek sheet: the portal retries once and otherwise refuses the submission, so the
  student can try again.
- **Consistency:** the Geri Ödeme row and the tracking row are written under the same lock,
  refund row first, each new row right under the last row with a Submission ID. If the
  tracking row fails, the refund row of that attempt is deleted again, but only if that row
  still holds its Submission ID; a refund write that fails half-way is undone the same way
  before the retry. If a delete fails or the row has moved, an alert e-mail names the
  Submission ID (a duplicate row is then possible; delete one).
- **Moved to the trash:** the portal checks about once an hour whether the cached sheet (or
  its folder) is in the trash. Then it starts a new sheet (in a new `Geri Ödeme` folder if
  the folder is in the trash) and e-mails the TAs (§7). The cached sheet is given up only when
  Drive answers that it is in the trash or cannot be found: a temporary Google error never
  starts a second sheet.
- `refund` never enters the ZIP, `_submission.json`, the Grader or the Data
  Store. The tracking sheet (`TRACK_HEADER`) does not change. The success
  response carries `refundSaved: true` when a row was written, and also
  `refundFallback: true` when that row went to the yedek sheet (the site shows the
  usual confirmation either way).
- **Why the WHOLE Code.gs:** `doGet` answers `features: { refund: 1 }` (outside the
  contract), and the site holds a reimbursement submission back when the portal does not say
  so. A portal with only its `CONFIG` updated therefore cannot silently drop the refund
  details; it blocks reimbursement submissions instead. Deploy order: step 5.

### What happens automatically after rollover

No manual work needed for these (`setupTerm`, step 5, creates them in advance; without it
the first submission creates them):

- **New Drive folder:** the portal writes submissions into a subfolder
  named `CURRENT_TERM`; creates it if missing. The previous term's folder is
  left untouched.
- **New tracking sheet:** created in that folder as
  `Teslim Listesi — <CURRENT_TERM>`.
- **New Geri Ödeme sheet:** created as `Geri Ödeme — <CURRENT_TERM>` in the
  `Geri Ödeme` folder under the root folder (not in the term folder); without `setupTerm`,
  by the first submission that has the reimbursement card on. The previous term's Geri
  Ödeme sheet is left untouched. The term's yedek sheet is not created in advance: only a
  main sheet that refuses rows creates it (above).
- **Browser cache:** since the contract cache key includes `campaign_id`,
  the old cache is automatically invalidated when the term changes.

---

## 4. Form key (`form_key` / `FORM_KEY`)

**This value is not secret.** It's plainly visible in the published HTML;
anyone who "View Source"s the Submission page can read it. It is *not*
authentication — it's a rotatable friction layer in front of the portal
endpoint, meant to filter out crude traffic, nothing more.

The real controls are server-side, in `Code.gs`: student email domain check
(`@std.bogazici.edu.tr`), student-ID format, PDF signature-byte validation,
per-file/total size caps, request deduplication (`DEDUP_SEC`), and a volume
alert email (there is **no** sliding-window rate limit).

> The only reason it's kept as a repo secret is so it can be changed without
> a commit. Calling it a "secret" is misleading — don't rely on it to relax
> any server-side control.

### If you need to change it

1. Change `CONFIG.FORM_KEY` in `Code.gs`, **deploy as a new version**.
2. GitHub → repo → Settings → Secrets and variables → Actions → update the
   `FORM_KEY` secret with the same value.
3. Push an empty commit to `main`, or run the workflow manually via
   `workflow_dispatch`, so the site republishes with the new key.

Submissions get a "Geçersiz form anahtarı." ("Invalid form key.") error
during the gap between the two, so do this during a quiet hour.

---

## 4a. reCAPTCHA v3 (invisible)

No checkbox. On submit the browser asks Google for a score (0–1); the portal
rejects scores below `RECAPTCHA_MIN_SCORE` (default 0.5) once
`RECAPTCHA_SECRET` is set in Apps Script Script properties. Until that
property exists, verification is skipped so the live form stays open.

### Register the site (once)

1. Create an empty Google Cloud project (no billing card needed for classic v3):
   <https://console.cloud.google.com/projectcreate>
   Name e.g. `boun-ie-staj-teslim`. Skip the rest of Cloud setup.
2. Open <https://www.google.com/recaptcha/admin/create>
3. Select that project. Choose **reCAPTCHA v3** (score-based), **not**
   Enterprise and **not** the v2 checkbox.
4. Domains (one per line):
   - `bogazici-ie-internships.github.io`
   - `localhost` (for `npm run dev`)
5. You get two values:
   - **Site key** — public; `settings.yml` → `baglantilar.recaptcha_site_key`
   - **Secret key** — Apps Script property `RECAPTCHA_SECRET` only.
     Never commit it, never put it in HTML.

### Go live (quiet hour, this order)

1. Paste the **site key** into `settings.yml` and push `main`. The teslim
   page will load the v3 script; students still see no extra box.
2. In the Apps Script editor, paste `Code.gs`, run `authorizeUrlFetch`
   once, and accept the external-request permission.
3. Script properties: add `RECAPTCHA_SECRET` = the secret key.
4. **Deploy → Manage deployments → Edit → Version: New version.**
   URL must not change.

If you reverse steps 1 and 4 while the secret is already set, every
submission fails with "Robot doğrulaması başarısız" until the site catches up.

### Local preview

`npm run dev` and `npm run build:review` use the in-browser fake portal and skip reCAPTCHA, so nothing local
ever reaches the live portal. A production build (`npm run build`) loads the v3 script when
`recaptcha_site_key` is set.

Do not put a test **secret** on the production portal.

---

## 5. Publishing the results list

The Sonuçlar page looks student numbers up in
`public/internships/All_Internships.pdf`, Data Store's "All Internships"
report, and links to it. The one way to publish it is
`npm run results:publish` on an up-to-date `main`, then `git push origin main`
(QUICKSTART.md, "Publish the results list"); the manual alternative is to copy
the PDF there, commit and push.

- The file is public on the site and stays in the repository's history.
  Removing it later from history would need a rewrite of `main`, which is
  not done here; publish only the final list.
- The build reads the records from the PDF (`src/lib/results-parse.mjs`) into
  `/internships/results.json`, which exists only in the build output; never
  commit it. The reader is strict: if the report's layout changes, the build
  stops and the live site stays as it was. `results:publish` runs the same
  reader, so this shows up before the commit.
- The date on the page is the one printed in the list. The file's commit time
  only versions the links (`?v=`), so the workflows check out the full history
  (`fetch-depth: 0`).
- At the term rollover nothing changes here: publish the report again when
  the new results are in.

---

## 6. Low-risk changes

These don't need a special sequence; editing `settings.yml` and pushing is
enough:

- **Contact info:** the `iletisim:` block. Keep the assistant list
  alphabetical.
- **Links:** `baglantilar.bolum_sitesi`.
- **Results remark:** `sonuclar.not` / `not_en` (one line under the results file; both or neither).
- **Results timing:** `sonuclar.ilan_gun` (on average within this many days after the deadline; Home, the receipt,
  Sonuçlar and SSS show it).
- **Calendar rows:** `takvim:` — `tarih:` for a single day, `baslangic:` /
  `bitis:` for a range. Also fill in the English counterparts (`*_en`).
- **Page text:** the YAML files under `src/content/` (see QUICKSTART.md); each text is a `{ tr, en }` pair.
- **Announcement:** `settings.yml › duyuru` (QUICKSTART.md).

Styles and scripts are fingerprinted by the build, so there is no cache-busting to do.

### Review pages and visual baselines (local)

Generated, not committed (UPDATE-07): `npm run states` (every Teslim state, with the review builds running),
`npm run receipts` (sample receipt PDFs), `npm run test:visual` (local screenshots). Linux baselines: Actions →
"Görsel temel görüntüler (Linux)" → Run workflow (tick "yeniden kaydet" to re-record) → download the artifact.

### If Code.gs changes

Code.gs is not in the repo, so the tests read a snapshot of what the site depends on (its error messages and
`DEDUP_SEC`). After changing Code.gs: `node scripts/baseline/code_gs_snapshot.mjs`, give any new message a text in
`src/content/pages/teslim.yaml › serverErrors`, and commit both. `npm run test:unit` fails locally until you do.

The Devlet Katkısı rules exist twice and must stay mirrored: `validateRefund_` and the Geri Ödeme writer in Code.gs,
and `src/lib/submission/contract.ts` (`refundPayloadError`, `REFUND_ERRORS`, `REFUND_LIMITS`) with the shared vectors
in `tests/unit/refund-vectors.ts`. Change both sides in the same pass, then run
`npx vitest run tests/unit/code-gs-refund.test.ts` locally before pasting Code.gs. CI skips that file's Code.gs
parts (Code.gs is not on the runner), so a local run is the only check that the two sides agree.

Then paste the whole file, run `setupTerm` if the term's folders or sheets are new, and deploy a new version (§3,
step 5). Keep a copy of the version you replace (§6a).

---

## 6a. Rolling back

`main` is two commits: the old MkDocs site (tagged `pre-redesign`) and the new site on top. Every change is folded
into the new-site commit (CLAUDE.md, "How a change goes live"), and the `main` before each fold is kept on a local
`backup/prev-main` branch on the machine that folded it. Only `main` may deploy to Pages (environment rule), so a
rollback is always a push to `main`:

- **Undo the last change:** fold the tree of `backup/prev-main` again, the same way.

  ```bash
  git fetch origin
  OLD=$(git rev-parse origin/main^)    # the old-site commit
  NEW=$(git commit-tree backup/prev-main^{tree} -p "$OLD" -m "New site: Astro redesign of the compulsory internship guide")
  git push --force-with-lease=main:$(git rev-parse origin/main) origin "$NEW":main
  ```

- **Back to the old site:** revert the new-site commit. It is an ordinary commit, not a merge, so there is no `-m 1`:

  ```bash
  git revert <new-site commit>   # push → the MkDocs site is rebuilt and published
  ```

  The revert also restores the previous workflow, so the old site builds the way it used to.

Expect about 5–10 minutes from push to the restored site being live. Smoke test: `design/RELEASE.md` §3.

**The portal is part of a rollback when the change touched it.** Never roll Code.gs back on its own while a site that
offers "Yabancı uyrukluyum" is live: a Yabancı Kimlik No that does not meet the T.C. check digits would pass the
site and be refused by the older portal. If the change you undo included a term rollover
or a Code.gs change, the restored site expects the previous portal: paste the previous Code.gs (the copy kept in
§3 step 5) into the editor and deploy it as a new version, and restore `Grader/config/campaign.yaml` (and any other
Grader config file changed in the same pass) to the previous term. Then run the step-4 validation of §3. Until site,
Code.gs and Grader agree again, the submission form stays closed. Rows already in a Geri Ödeme sheet stay where they
are; the previous Code.gs simply no longer writes there.

---

## 7. Troubleshooting

**"Teslim dönemi yapılandırması doğrulanamadı" ("Could not verify submission
term configuration")**
There's a contract mismatch between the site and `Code.gs`. Run the
validation from section 3, step 4, locally; it will say which field doesn't
match. Most common cause: `Code.gs` was edited but **not deployed as a new
version**.

**"Teslim sunucusuna ulaşılamadı" ("Could not reach the submission
server")**
The portal isn't responding to the `GET` request. In Apps Script →
Deployments, verify the `/exec` URL is live and matches `portal_url` in
`settings.yml`.

**Received a "[Staj Portalı] Yüksek gönderim hacmi" ("High submission
volume") alert email**
This is **not a block**. Rate limits were deliberately removed; no student
is ever turned away for volume. The email only reports that the
`ALERT_THRESHOLD_HOUR` threshold (default **50**) was crossed in the last hour,
and it's sent at most once per hour.

If it's deadline day, this is normal — no action needed. If it's an
unexpected time, check the Drive folder and the tracking list, look at
traffic in Apps Script → Executions; if it's abuse, rotate `FORM_KEY` and
deploy a new version (section 4).

> **Note:** blocking controls are `DEDUP_SEC` (a second submission from the
> same email within 3 seconds) and, once `RECAPTCHA_SECRET` is set, the
> reCAPTCHA check. Volume itself never rejects a student. The portal's
> remaining ceiling is Google's Apps Script quotas — these can't be raised
> from `CONFIG`.

**I manually moved/deleted the folder or tracking sheet in Drive**
The portal caches the term folder's and tracking sheet's IDs in
`ScriptProperties` (to avoid a by-name search on every submission — a speed
optimization). If an ID becomes invalid, the code catches it, clears the
cached value, and falls back to searching — i.e., it self-heals. If you
still see odd behavior, deleting the `folderId:<campaign_id>` and
`sheetId:<campaign_id>` entries under Apps Script → Project Settings →
Script properties is enough; they're rediscovered on the next submission.

The Geri Ödeme folder and sheet are cached the same way (`refundFolderId`,
`refundSheetId:<campaign_id>`), but the portal replaces the sheet's id only
when Drive answers that the file is in the trash or cannot be found (see
"Geri Ödeme tablosu değişti" below), and only once a new sheet is in place;
any other error is retried and never starts a second sheet. The yedek sheet
is never cached: the portal looks it up by name in the `Geri Ödeme` folder.
**Do not delete `refundSheetId:<campaign_id>` after renaming or moving the
sheet:** the lookup that follows searches the `Geri Ödeme` folder by the
original name, does not find the sheet, and starts a second, empty one.
Rename or move it back first.

The one exception: if reimbursement submissions keep failing with the
rollback text, Apps Script → Executions shows "Geri Ödeme tablosu Drive'da
denetlenemedi" on each of them, and the sheet is really gone (deleted for
good, not in Drive → Trash), Drive is answering with a wording the portal
does not read as "not found". Then delete `refundSheetId:<campaign_id>`;
the next reimbursement submission starts a new sheet.

**I manually edited the tracking sheet's header row**
Header validation runs at most once per hour per sheet
(`HEADER_CHECK_SEC`), not on every submission. A manually broken header is
caught within an hour at the latest (the result of the last check is kept
in the script cache, which the editor cannot clear). You shouldn't be
hand-editing headers in the first place (see section 8). The Geri Ödeme
sheet's row 1 is checked on every reimbursement write instead (next entry).

**E-mail "ACİL: Geri Ödeme tablosu satır alamıyor — satırlar yedek tabloya yazılıyor"**
The main Geri Ödeme sheet refuses rows because of its own state: its row 1
is no longer the header (a column inserted, deleted or moved inside A–W, row
1 deleted or a blank row inserted above it), or it was found in the trash or
deleted and no new sheet could be opened or created. The e-mail says which,
and links both sheets. Nothing reaches the students: their reimbursement
submissions are accepted with the usual confirmation, and each row is
written to "Geri Ödeme — <term> (yedek)" in the same folder. Those rows
exist nowhere else. To do:
1. Fix the main sheet. Row 1: File → Version history → restore the version
   from before the change, or put the columns and row 1 back as in §3 (A–W,
   `REFUND_HEADER`). In the trash: restore it from Drive → Trash (Drive
   empties the trash after 30 days); if it cannot be restored, the portal
   starts a new one at the next reimbursement submission once Drive works
   again, and sends "Geri Ödeme tablosu değişti" (below). The next
   reimbursement submission writes to the main sheet again.
2. Move the yedek rows: copy A–W from row 2 to the last row of the yedek
   sheet, paste them under the main sheet's last row as values only
   (`Cmd/Ctrl+Shift+V`), and renumber column A (Sıra No) to continue the
   main sheet's numbers.
3. Check that every moved Submission ID is in the main sheet, then delete
   those rows from the yedek sheet. Leave the yedek sheet with its row 1
   only; do not delete, rename or trash it.

The e-mail comes at most once an hour while the main sheet refuses rows.
For each row in between, Apps Script → Executions has a log line "Geri
Ödeme satırı yedek tabloya yazıldı" with its Submission ID.

**E-mail "ACİL: Geri Ödeme tablosunun başlık satırı bozulmuş"**
A reimbursement submission was refused: the main Geri Ödeme sheet's row 1
is no longer its header (as above) **and the yedek sheet could not take the
row either**, on the retry as well. The e-mail is sent only for a refused
submission, never for one whose retry succeeded. The yedek sheet could not
be created or its own row 1 was changed (then every reimbursement
submission is refused until a sheet is fixed), or Google had a temporary
error on it (the student can try again; once the yedek sheet works, the
next rows go there and the e-mail above follows). The
portal changes nothing in either sheet, and other submissions go on. The
student sees the site's rollback text
(`src/content/pages/teslim.yaml › serverErrors.rollback`): "Gönderim
tamamlanamadı; oluşturulan geçici dosya geri alındı ve kayıt yapılmadı.
Yeniden deneyiniz. …" ("The submission could not be completed; the temporary
file was removed and nothing was recorded. Try again. …"). Fix the main
sheet as in step 1 of the entry above (and the yedek sheet's row 1 the same
way, if it was changed). The next reimbursement submission checks again.
Ask the students who were refused in between to submit again (their ZIPs
were moved to the trash, nothing was recorded). `setupTerm` (§3 step 5) also
sends this e-mail, and stops, when it finds the main sheet's row 1 changed;
it never uses the yedek sheet.

No e-mail comes in two cases:
- The main sheet is in the trash or deleted, Drive cannot create a new one,
  and the yedek sheet cannot take the row either. Reimbursement submissions
  are then refused with the same rollback text until Drive works again (or
  the yedek sheet's row 1 is fixed); Apps Script → Executions shows "Yerine
  yeni Geri Ödeme tablosu açılamadı" on each of them.
- The first attempt hit the changed row 1 and the yedek sheet failed, and the
  retry then failed on a temporary error before it reached the Geri Ödeme
  sheet (for example a lock wait or a Drive read). The student gets the same
  rollback text; the next refused submission sends the e-mail. Executions
  shows the row-1 refusal on that submission's first-attempt log line.

**E-mail "Geri Ödeme tablosu başlığı otomatik onarıldı"**
Information only: a header cell of the Geri Ödeme sheet had been renamed in
place and was written back; the rows were not affected.

**E-mail "Geri Ödeme tablosu değişti"**
The cached Geri Ödeme sheet, or its folder, was found in the trash (checked
about once an hour) or deleted, so the portal started a new sheet and now
writes there; the e-mail links it. Restore the old sheet from Drive → Trash
(Drive empties the trash after 30 days) and paste its rows (values only)
under the rows of the new one. Rows written into the old sheet during the
last hour are only there. If the yedek sheet took rows in between (the
urgent e-mail above), move those as well.

**E-mail "Geri Ödeme tablosunda fazladan bir satır kalmış olabilir"** or
**"Geri Ödeme satırı doğrulanmalı"**
One submission could not be recorded cleanly: a rollback row could not be
deleted, or the final write to the sheets failed. The e-mail names the
Submission ID. Compare that ID in the Geri Ödeme sheet (and the yedek sheet,
if there is one) and in "Teslim Listesi": delete a Geri Ödeme row that has no
tracking row, delete one of two identical rows, and ask the student by e-mail
for the details if the row is missing. At most one such e-mail is sent per 10
minutes; for the others, search Apps Script → Executions for the log lines
"Geri Ödeme satırı geri alınamadı" (a rollback row) or "Geri Ödeme satırı
doğrulanmalı" (a failed final write), which name each Submission ID.

**A student sees "Devlet katkısı bilgileri şu anda gönderilemiyor"** or
**"The government contribution details cannot be submitted at the moment"**
(`flow.errRefundUnavailable` in `src/i18n/ui.ts`)
The portal does not announce `features.refund`: an older Code.gs, or one
with only its `CONFIG` updated, is deployed. The site holds every
reimbursement submission back. Paste the WHOLE local Code.gs and deploy a new
version (§3, step 5); other submissions are not affected meanwhile.

**A student can't submit**
The "Gönderemiyorsanız" ("If you can't submit") section on the Submission
page is the first line of help. If that doesn't resolve it, documents can
be accepted by email before the deadline — log the time received, to keep
late-submission rules from kicking in.

---

## 8. Do not

- **Do not commit `Code.gs`.** `.gitignore` blocks it; the real values
  should only live in the Apps Script editor and locally.
- **Do not hand-fill and push the `form_key` field in `settings.yml`.** It
  must stay empty; CI fills it in.
- **Do not bump `contract_version`** without also updating the validator.
- **Do not rename the tracking sheet's (`Teslim Listesi — …`) column
  headers.** If the portal sees a header mismatch on a sheet that already
  has data, it refuses to write and the submission fails.
- **Do not insert, delete or move columns in `Geri Ödeme — …`, and never
  delete or move its row 1.** Either sends every reimbursement row to the
  yedek sheet until it is fixed, and stops reimbursement submissions if the
  yedek sheet cannot take them either (§7). Do not type inside A–W below the
  data either.
- **Do not delete, rename or trash `Geri Ödeme — … (yedek)`**, and do not
  change its columns or row 1. Its rows exist nowhere else until they are
  moved into the main sheet (§7); afterwards leave it with its row 1 only.
- **Do not rename, move, archive or trash the Geri Ödeme sheet or folder**
  until the term's late window has closed, and never move the sheet into a
  term folder (the Grader reads those). Do not share the `Geri Ödeme` folder
  beyond the TAs: it holds T.C. Kimlik No and IBAN.
- **Do not run a term rollover while the late-submission window is still
  open.**
