# Workplan: recordEmailSend Log Redaction

> **Last Updated**: 2026-11-28

**Developer:** Dev
**Branch:** `fix/record-email-send-log-redaction`
**Requirement:** follow-up named in [PROD_1_S3_3C_ALLOWLIST_BLOCK_ALERT_REQUIREMENT.md](/docs/requirements/PROD_1_S3_3C_ALLOWLIST_BLOCK_ALERT_REQUIREMENT.md) § Out of scope; scope approved directly by Barak
**Status:** Code Complete

## Overview

`lib/notifications/recordEmailSend.ts` records a CRM email send into `email_sends`. Three of its log lines carried the client's address and/or the subject. The subject is composed for the client and can carry their name and booking details, so both are personal data, and neither is on the logger's redaction list. This fix removes them from every log line and logs non-personal context instead (`contactId`, `bookingId`, `kind`, `sent`, `provider`, `hasRecipient`). What is stored in `email_sends` does not change.

### What was found about the error path

- `emailSendRepository.create` never throws. It catches the Supabase error, logs it, and returns `{ data: null, error }`. So the `catch` in `recordEmailSend` was effectively unreachable, and a failed write was logged as "Email logged to email_sends".
- The real leak was the repository's own `logger.error({ err: error })`, which runs in production. A NOT NULL violation on `to_email` / `subject` / `body_html` or a CHECK violation on `status` puts "Failing row contains (...)" in the PostgrestError's `details`, carrying the whole row. Pino emits every own field of `err`, and `details` is not redacted.
- The `resolveMeetingId` warn logs `{ err, bookingId }`, where `err` is whatever `listAttempts` throws: a SELECT error on meeting ids, times and statuses. A read error carries no "Failing row" values. Nothing personal; left as is.

## Changes

| File | Action | Change |
|------|--------|--------|
| `lib/notifications/recordEmailSend.ts` | modify | Skip line logs `kind`, `bookingId`, `hasRecipient`. Success line logs `contactId`, `kind`, `sent`, `provider`. The returned repository error is now read and logged as a warn. Both warn paths log `dbError: { code, message }` only, via the shared `safeDbError` (SA F-2, F-3) |
| `lib/repositories/EmailAutomationRepository.ts` | modify | `EmailSendRepository.create` logs `safeDbError(error)` (code and message, the existing helper in `BusinessOsInviteRepository`) and returns an `Error` rebuilt from it, so no caller can log `details` |
| `lib/notifications/__tests__/recordEmailSend.test.ts` | modify | Shared logger mock; five cases proving the skip, success, returned-failure and thrown-failure paths log neither the address, the subject nor "Failing row", and that the stored row still carries both |
| `lib/repositories/__tests__/EmailSendRepository.create.test.ts` | create | The insert-failure log and returned error carry only code and message |

No `console.*` in either source file.

## Not in this change

Other `EmailAutomationRepository` methods still log the raw `err` (e.g. sequence steps and campaigns, whose rows carry subject and body). Flagged for a later slice.

## SA Review Notes

**Code Review by SA — 2026-11-29**
**Status:** APPROVED WITH CHANGES (two Low changes, F-2 and F-3; no re-review needed once they are made and the two suites pass)

Reviewed against the working-tree diff, not the summary. Both changed suites pass locally (25/25).

### Code Review Comments

| # | Where | Finding | Priority | Action |
|---|---|---|---|---|
| F-1 | `recordEmailSend.ts`, `EmailAutomationRepository.ts` `EmailSendRepository.create` | **Nothing personal reaches any log level.** The skip, success, returned-failure and thrown-failure lines log only ids, `kind`, `sent`, `provider` and `hasRecipient`. The Postgres `message` is safe to keep on this table: for constraint violations (23502, 23503, 23505, 23514) and 22001 it names only the column, constraint or relation. Row values go in `details` (both "Failing row contains" and "Key (col)=(val)"), and that field is dropped. The messages that do carry a value (22P02 invalid input or enum, 22007/22008 datetime, 22003 numeric) can only come from typed columns. On `email_sends` those hold ids, timestamps and flags, while the address, subject and body are `TEXT`, so no cast can fail on them. The table's one trigger, `log_email_activity`, has no `RAISE`. PostgREST's own `PGRST*` messages name columns or tables, not values. Remaining risk: this holds for this table's current shape. A future `RAISE` that interpolates row values would break it. | — | None. Verified |
| F-2 | `recordEmailSend.ts` `safeErrorSummary` | **Use the shared helper instead of a copy.** The comment says the copy is kept local so it "does not pull a second repository into every sender". This change makes that untrue: `EmailAutomationRepository`, which this file already imports, now imports `BusinessOsInviteRepository`, so every sender already loads it. A same-shaped copy with a different fallback message ("Unknown error" vs "Unknown database error") is the kind of drift rule 7 exists to stop. Import `safeDbError` from `@/lib/repositories/BusinessOsInviteRepository` (four repositories already do), delete the local function, and remove the "Mirrors … kept local" sentence. Keep the rest of the privacy comment. | Low | Dev. ✅ Fixed by Dev: local `safeErrorSummary` deleted, `safeDbError` imported from `@/lib/repositories/BusinessOsInviteRepository`, the "kept local" sentence removed; the privacy comment now sits on `recordEmailSend` |
| F-3 | `recordEmailSend.ts`, both warn lines | **Log key.** Both lines log the projection under `error:`. The established key for this projection is `dbError` (`BusinessOsInviteRepository`, and now `EmailSendRepository.create`). The logging guide reserves `{ err }` for real error objects. Rename it to `dbError` and update the two expectations in `recordEmailSend.test.ts`. | Low | Dev. ✅ Fixed by Dev: both warn lines log `dbError`; the two test expectations updated |
| F-4 | `recordEmailSend.ts` reading `writeError` | **Correct and non-blocking.** `create` never throws and returns `{ data: null, error }`, so the old code logged every failed write as a success. The new branch logs at warn and returns. It cannot throw. The `catch` stays as a backstop. A failed write now logs twice: error in the repository and warn here. Each layer logs its own view, so this is acceptable. | — | None |
| F-5 | `EmailSendRepository.create` scope extension | **Right-sized, and needed.** That `logger.error({ err })` was the actual production leak on this path. The returned `Error` is rebuilt from code and message, so no caller can log `details` again. This copies `toError` in `BusinessOsInviteRepository`, which is module-private, so an inline copy is acceptable for now. The raw stack of a DB error is no longer logged, which costs nothing for a PostgREST error. | — | None |
| F-6 | The other 23 raw-`err` sites in `EmailAutomationRepository.ts` | **Leaving them for a later slice is acceptable** because the approved goal was this send path. The follow-up must be tracked, not just written here, and it has an order. **First** are the two other *writes* to `email_sends`: `recordDeliveryEvent` ("Failed to record an email delivery event") and `updateStatus` ("Failed to update email send status"). A CHECK violation on `status` in either puts the whole row, address, subject and body included, into `details`. That is the same leak on the same table. **Second** are the sequence, step, campaign and enrollment writes, whose rows hold business-authored subject and body templates. **Last** are the read sites ("Failed to find/list …"). A read error carries no row values, so they are hygiene only. | Medium (follow-up) | TL: file it as a tracked issue |
| F-7 | Line endings, logging | All four code files are fully CRLF in the working copy (`core.autocrlf=true`; the blobs stay LF), and the diff has no whole-file churn. No `console.*` in either source file. Pino only. | — | None |
| F-8 | Rules 1, 4, 6 | No direct Supabase access outside the repository. `create` is an intentional service-role insert, unchanged by this diff, with `user_id` supplied by the caller as before. No `any`. The `as Record<string, unknown>` narrowing and the `Error & { code?: string }` shape follow the existing helper. | — | None |
| F-9 | Two local guard failures | **The claim is right: both are pre-existing and Windows-only.** `aCancelledMeetingSaysWhetherItWasSent` reads none of the changed files and fails on `/…,\n\s*…/` against CRLF text. `bookingMailLandsOnTheJourney` › "every kind … has a label" *does* read `recordEmailSend.ts`. It ends the `EmailKind` union at `'\n\n'`, which never occurs in a CRLF file, so the slice runs on to the end of the file. Its slice logic was replayed on both versions of the file. With LF, as on CI, HEAD and this change both give 18 kinds. With CRLF, HEAD already over-reads to 29, picking up `resend`/`sent`/`failed`. This change adds `object`/`string` from the new helper, making 32. So CI is unaffected. F-2 removes the extra two locally anyway. | — | None |

### Optimisation Suggestions
- `safeDbError` and `toError` live in `BusinessOsInviteRepository`, which is an odd place for helpers every repository needs. A later slice could move them to a small shared module under `lib/repositories/` and re-export them from the old location, and the F-6 follow-up would then reuse `toError` rather than copying it again. This is not for this change.

### Code Approved for QA: Yes, once F-2 and F-3 are made

## QA Testing Report

**QA — 2026-11-29**
**Verdict:** PASS WITH NOTES (no bugs; the notes are the two known Windows-only guard failures and the F-6 follow-up, which is already tracked)
**Test mode:** full
**Strategy used:** A (Jest unit tests with a mocked logger and a mocked `supabaseServer`), plus mutation checks, the no-network leak check, a scoped typecheck and a lint. This is a server-side logging change, so there is no UI or route to drive by hand.
**Focus:** security (personal data in logs), api
**Skipped:** `npm run build`. Two server modules changed, with no route, page or config change, and the full typecheck below covers the compile risk. No browser check, because nothing in the UI changed.
**Input source:** prompt keywords and QA judgment

### Test Coverage

| Check | Tested? | Result | Notes |
|---|---|---|---|
| Happy path: a send is recorded with `to_email` and `subject` intact | ✅ | Pass | "but the row it stores still carries both" asserts both on the `create` payload |
| Happy path logs no address or subject | ✅ | Pass | All four log levels are serialised and checked for the address, the subject and "Failing row" |
| No contact (skip path) logs nothing personal | ✅ | Pass | Logs `kind`, `hasRecipient` |
| Repository returns an error: logs only code and message, and no longer logs "Email logged" | ✅ | Pass | `dbError: { code, message }` |
| Repository throws an error carrying the row: logs only code and message | ✅ | Pass | The call still resolves (non-blocking) |
| `EmailSendRepository.create` failure: log and returned error carry no `details` | ✅ | Pass | New suite, 3/3 |
| Mutation checks (each change undone in turn, run, then reverted) | ✅ | Pass, 9/9 caught | See the table below |
| Files restored after the mutations | ✅ | Pass | The SHA-256 of both source files and of the whole `git diff` match the values taken before the mutations |
| Dependent suites (every test that imports `recordEmailSend` or `EmailAutomationRepository`) | ✅ | Pass, 9 of 11 suites | 11 suites, 181/183 tests. The 2 failing tests are the known CRLF guards, below |
| The two known CRLF guard failures are the same on HEAD | ✅ | Pass | See the guard comparison below |
| No-network leak check (`scripts/find-test-leaks.mjs`), each changed suite on its own | ✅ | Pass | "No refused connections" for both |
| Scoped typecheck | ✅ | Pass | Full `tsc --noEmit` with an 8 GB heap ran to the end: exit 2, 1853 errors (the known baseline), no OOM or heap message, and 0 errors in any touched file. The only TS1xxx codes are 2 x TS1501 elsewhere, and semantic errors are reported, so the semantic pass ran |
| ESLint on the 4 touched code files | ✅ | Pass | 0 errors, 2 `no-explicit-any` warnings at `EmailAutomationRepository.ts` lines 14 and 45. Both lines are older than this change |
| No `console.*` | ✅ | Pass | None in either source file |

### Mutation checks

Each row re-introduces one leak in the working copy, runs the matching suite, and restores Dev's file from a backup.

| # | Mutation | Caught by |
|---|---|---|
| M1 | Skip line logs `toEmail`, `subject` again | "a skipped send (no contact) logs neither…" |
| M2 | Success line logs `subject` again | "a recorded send logs neither…" |
| M2b | Success line logs `toEmail` again | "a recorded send logs neither…" |
| M3 | Returned-error warn logs the raw `writeError` | "a write the repository reports as failed…" |
| M4 | Catch warn logs `err` and `subject` again | "a thrown error carrying the row…" |
| M4b | Catch warn logs the raw `err` only | "a thrown error carrying the row…" |
| M5 | The returned `writeError` is ignored again, so a failure is logged as a success | "a write the repository reports as failed…" |
| M6 | The repository logs `err: error` again | "logs only the code and message" (repo suite) |
| M7 | The repository returns the raw error again | "returns an error rebuilt from the code and message…" (repo suite) |

### The two known guard failures (Windows CRLF only)

To compare without switching branches or stashing, every input file of both guards (the guard tests, `BookingEmailService.ts`, `recordEmailSend.ts`, `lib/email/templates/translations.ts`, the three dictionaries, the outcome and meeting-cancel routes, `CRMContactDrawerV2.tsx`, `tests/helpers/dictionarySource.ts`) was copied into three scratchpad mirrors. Each mirror was run with Jest:

| Mirror | `aCancelledMeetingSaysWhetherItWasSent` | `bookingMailLandsOnTheJourney` |
|---|---|---|
| This change, LF (as CI checks it out) | PASS | PASS (19/19 across both) |
| HEAD, LF | PASS | PASS (19/19) |
| HEAD, CRLF | FAIL: "the session outcome keeps the answer…" | FAIL: "every kind … has a label", `he` missing `resend` x3, `sent`, `failed` |
| This change, CRLF (the worktree itself) | FAIL: same test | FAIL: same test, same missing list |

The failures are the same test and the same output on HEAD, so this change adds no new failure. With LF, as on CI, both guards pass on this change.

### Issues Found

#### Bugs (must fix before commit)
None.

#### Performance Issues (should fix)
None.

#### Edge Cases (nice to fix)
1. **Other raw-`err` sites in `EmailAutomationRepository.ts`.** This is SA's F-6 and is outside this change. The first to fix are `recordDeliveryEvent` and `updateStatus`, the other two writes to `email_sends`, because they can carry the same "Failing row" leak. Owner: TL, as a tracked follow-up.
2. **The failure is now logged twice.** A failed insert logs at error in the repository and at warn in `recordEmailSend`. SA accepted this (F-4), and neither line carries personal data.

### Test Outputs / Logs

```text
Changed + dependent suites (worktree, CRLF):
Test Suites: 2 failed, 9 passed, 11 total
Tests:       2 failed, 181 passed, 183 total
  (failures: aCancelledMeetingSaysWhetherItWasSent › the session outcome keeps the answer…,
             bookingMailLandsOnTheJourney › every kind a sender declares has a label…)

recordEmailSend.test.ts            Tests: 22 passed, 22 total   — No refused connections
EmailSendRepository.create.test.ts Tests:  3 passed,  3 total   — No refused connections

tsc --noEmit (full, 8 GB heap): exit 2, 1853 errors, 0 in touched files, no OOM
```

### Final Status
- [x] All acceptance criteria pass, ready for commit
- [ ] Issues found, Dev must address before commit

## Commit Info

| Field | Value |
|---|---|
| Branch | `fix/record-email-send-log-redaction` |
| Commit | `c0fe0263` fix(email): keep recipient address and subject out of send-log logs |
| PR | [#708](https://github.com/AgentsPilot/neuronforge/pull/708) |
| Committed by | RM, 2026-11-29 |

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-11-28 | Created | Workplan written; code complete |
| 2026-11-29 | SA F-2, F-3 fixed | Shared `safeDbError` replaces the local copy; warn lines log under `dbError` |
| 2026-11-29 | QA report | PASS WITH NOTES: no bugs; 9/9 mutations caught; the CRLF guard failures are the same on HEAD |
| 2026-11-29 | Commit info | Committed as `c0fe0263`; PR #708 opened |
