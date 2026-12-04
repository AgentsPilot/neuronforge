# Business OS Issue Report: Acknowledgement Email Template

> **Last Updated**: 2026-12-04

**Created by:** BA
**Status:** ✅ Approved by Barak 2026-12-04 as drafted (OQ-B11), with the recommended choices: W-1 no name, W-2 no submission time, W-3 keep the support address line
**Parent requirement:** [BUSINESS_OS_ISSUE_REPORTING_REQUIREMENT.md](/docs/requirements/BUSINESS_OS_ISSUE_REPORTING_REQUIREMENT.md), §6 and slice 1.4

## Overview

This is the fixed text of the "We got it" email that slice 1.4 sends after a Business OS user submits "Report an issue". It goes only to the signed-in account's own email address, in the account's language (Hebrew or English), with platform branding and with `replyTo` set to the support address, so a customer's reply reaches the support mailbox (OQ-S10). Under OQ-B11 the BA drafts the wording in both languages and Barak approves it before slice 1.4 ships. Nothing in this email is written by the agent; it is a fixed template with placeholders.

---

## 1. Placeholders

| Placeholder | Value | Source and handling |
|---|---|---|
| `{reference}` | The report reference, format `R-XXXXXXXX` | The stored `issue_reports` reference. The only variable allowed in the subject (§6, CR-7). In Hebrew it is isolated as left-to-right text (`<bdi>` in HTML, FSI/PDI in the plain-text part; the precedent is `exportRequestedEmail.ts`, SA CR-4) |
| `{supportEmail}` | The support address shown as "write to us" | Resolved on the server with `resolveSupportEmail` (the `support_email` setting; §6 names `supportContact.ts`, whose header makes that setting the source for every use). HTML-escaped and isolated as left-to-right in Hebrew. Depends on open choice W-3 |

**Not used:**
- **Name.** §6 allows no name, and the existing account emails (deletion, data export) name nobody. See open choice W-1.
- **Time of submission (`{submittedAt}`).** §6 does not list it. See open choice W-2.
- **The customer's message.** It is not echoed back. It would put owner text in the email for no gain, and the reference is enough to find it.

---

## 2. English

**Subject**

```text
We got your report – {reference}
```

**Preheader** (optional)

```text
Your reference number is {reference}. Reply to this email to add details.
```

**Body**

```text
Hello,

Thank you for your report. We have received it, and its reference number is:

{reference}

What happens next: our team will review your report. If we need more information, we will contact you at this email address.

Want to add something? Simply reply to this email. Your reply goes straight to our support team. You can also write to us at {supportEmail}.

Please keep the reference number and mention it whenever you contact us about this report. It helps us find it.
```

**Sign-off**

```text
Thanks,
The support team
```

---

## 3. Hebrew

Right-to-left. `{reference}` and `{supportEmail}` are the only left-to-right content, each isolated as described in §1.

**Subject** (נושא)

```text
קיבלנו את הדיווח שלך – {reference}
```

**Preheader** (optional, טקסט מקדים)

```text
מספר הדיווח שלך: {reference}. אפשר להשיב למייל הזה כדי להוסיף פרטים.
```

**Body** (גוף ההודעה)

```text
שלום,

תודה על הדיווח. קיבלנו אותו, ומספר הדיווח הוא:

{reference}

מה הלאה: הצוות שלנו יבדוק את הדיווח. אם נצטרך פרטים נוספים, ניצור קשר בכתובת המייל הזו.

רוצים להוסיף משהו? אפשר פשוט להשיב למייל הזה, והתשובה תגיע ישירות לצוות התמיכה שלנו. אפשר גם לכתוב לנו לכתובת {supportEmail}.

כדאי לשמור את מספר הדיווח ולציין אותו בכל פנייה אלינו בנושא, כדי שנוכל למצוא אותו.
```

**Sign-off** (חתימה)

```text
תודה,
צוות התמיכה
```

**Hebrew wording notes**
- Gender-neutral throughout: no verb or adjective addressed to "you" in the singular. "Want to add" uses the plural "רוצים", the same choice as the existing account emails ("כתבו לנו"); the rest is impersonal ("אפשר", "כדאי") or speaks as "we".
- "מייל" rather than "דוא״ל", matching the existing Business OS emails.
- No English inside a sentence. The brand name is not in the body; the platform branding header already shows it.

---

## 4. Rules Applied

| Line | Rule | How it is met |
|---|---|---|
| Subject | §6 "the subject carries only the reference"; CR-7 / SR-9 (the transport logs subjects) | Fixed text plus `{reference}`; no message, name, category or address |
| Whole email | §6 language and direction; CR-13 translated | Hebrew and English, the same content in each; Hebrew right-to-left with the reference isolated |
| Whole email | §6 / CR-17 platform branding, no `ownerUserId` | Body is written as the platform's support team, not as the business; no brand name needed in the text |
| "Thank you for your report… reference number is" | §6 "Received" message; §6 "one reference number" | One reference, on its own line so it is easy to copy |
| "What happens next: our team will review…" | §6 and CR-13 "never promise a date, a fix, a refund, a credit, compensation or that a feature will be built"; R-7 | Says what happens (a review) with no timing, no outcome and no category ("bug", "fix", "soon" all avoided). The conditional "if we need more information" commits to nothing |
| "Simply reply to this email…" | §6 / OQ-S10 reply path: `replyTo` = support address | The reply is the way to add more information, as §6 asks |
| "Add details" (not "attach a screenshot") | OQ-S2 / R-8: a mailbox copy outlives the §4.5 retention and screenshots may show client data | The email does not invite screenshots by reply; the in-app screenshot is M2 |
| "write to us at {supportEmail}" | §6 "the write-to-us address shown in the text" | Placeholder only, resolved on the server (subject to W-3) |
| "Please keep the reference number…" | §6 "one reference number" | Asks the customer to keep it, with a reason that promises nothing |
| No internal detail | §6 "no GitHub or ClickUp links, no severity, no internal names" | None present; the sign-off is a team, not a person |
| Fixed text | §6 "templates are fixed text, written and approved by Barak"; OQ-B11 | This document is the approval copy |
| Not sent to phone-only accounts | §6 / OQ-S10 | No text needed: the email is skipped |

---

## 5. Open Wording Choices for Barak

| # | Choice | Options | BA recommendation |
|---|---|---|---|
| **W-1** | Greeting | (a) "Hello," / "שלום," with no name. (b) Use the account's first name when one is on record | **(a).** §6 does not allow a name, the existing account emails name nobody, and a profile name is owner-written text that would need escaping and a fallback in two languages for no real gain |
| **W-2** | Time of submission | (a) Leave it out. (b) Add "Sent on {date} at {time}" in the account's timezone, labelled "UTC" when none is set (the `exportRequestedEmail.ts` rule) | **(a).** The email arrives within minutes of submitting, the reference already identifies the report, and leaving it out keeps the email short and avoids the timezone label case |
| **W-3** | Showing the support address | (a) Keep "You can also write to us at {supportEmail}". (b) Drop it and rely on replying only | **(a).** Some mail apps or forwarded copies lose the Reply-To, and §6 already expects the "write to us" address in customer text. It costs one line |

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-04 | Created | BA draft of the slice 1.4 acknowledgement in English and Hebrew, under OQ-B11, for Barak's approval. Placeholders `{reference}` and `{supportEmail}`; no name and no submission time (W-1, W-2) |
| 2026-12-04 | Approved | Barak approved both languages as drafted, with W-1 (no name), W-2 (no time) and W-3 (keep the support address line) as recommended |
