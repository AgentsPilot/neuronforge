# Maintenance Notice Emails

> **Last Updated**: 2026-12-13

## Overview

The two emails owners get before a planned maintenance window, each in English and Hebrew: the **advance notice** (at least 3 days before) and the **reminder** (1 hour before). They implement [MAINTENANCE_MODE_REQUIREMENT.md](/docs/requirements/MAINTENANCE_MODE_REQUIREMENT.md) §5 and decisions Q1, Q4 and Q6. The window itself is run with [MAINTENANCE_WINDOW_RUNBOOK.md](/docs/runbooks/MAINTENANCE_WINDOW_RUNBOOK.md).

Nothing here is sent automatically. **Barak approves every send.**

---

## 1. When to send

| Window | Advance notice | Reminder |
|---|---|---|
| Planned, over 15 minutes | At least 3 days before | 1 hour before the start |
| Planned, 15 minutes or less | Not required | Not required |
| Emergency | None | None |

Windows run at night, US Eastern (Q4).

---

## 2. How to send

1. Copy the template in the owner's language. An owner whose preferred language is Hebrew gets the Hebrew one; everyone else gets English.
2. Fill in every `{FIELD}` (section 3). Search the draft for `{` before sending: none may be left.
3. Barak reads the filled draft and approves it.
4. Send from the support address. Put the support address in **To** and the owners in **Bcc**, so no owner sees another owner's address.
5. Note in the window's notes who approved it and when it went out.

---

## 3. Fill-in fields

| Field | What goes in | Example |
|---|---|---|
| `{DATE}` | The date the window starts, in the recipient's time zone, weekday included | Tuesday, 15 December 2026 / יום שלישי, 15 בדצמבר 2026 |
| `{START_TIME}` | Start time | 11:00 PM |
| `{END_TIME}` | Planned end time | 12:00 AM |
| `{TIME_ZONE}` | The zone those times are in. Use the recipient's zone: US Eastern for US owners, Israel time for Israeli owners | US Eastern time |
| `{DURATION}` | Expected length, rounded up | 1 hour |

Give the end time you expect to beat, not the best case: an early finish is fine, a late one breaks a promise.

---

## 4. Advance notice (at least 3 days before)

### 4.1 English

**Subject:** Scheduled maintenance: AgentsPilot on {DATE}

```text
Hi,

We're doing scheduled maintenance on AgentsPilot on {DATE}, from {START_TIME} to {END_TIME} ({TIME_ZONE}). It should take about {DURATION}.

During that time:
- Your AgentsPilot dashboard will be unavailable. If you open it, you'll see a "We'll be back soon" page.
- Your customers are not affected. They can still book, pay, and open your website, invoices and links.
- Bookings and payments made during that time are recorded as usual.

What to do: please save any open work before {START_TIME}. If you have the dashboard open when maintenance starts, changes you haven't saved may not go through.

Questions? Just reply to this email.

Thanks,
The AgentsPilot team
```

### 4.2 Hebrew

**נושא:** תחזוקה מתוכננת ב-AgentsPilot ב-{DATE}

```text
שלום,

ב-{DATE}, בין {START_TIME} ל-{END_TIME} ({TIME_ZONE}), נבצע תחזוקה מתוכננת ב-AgentsPilot. משך התחזוקה הצפוי: כ-{DURATION}.

בזמן התחזוקה:
- לוח הבקרה של AgentsPilot לא יהיה זמין. אם תפתחו אותו, יופיע עמוד תחזוקה באנגלית.
- הלקוחות שלכם לא יושפעו. הם עדיין יוכלו לקבוע תורים, לשלם ולפתוח את האתר, החשבוניות והקישורים שלכם.
- תורים ותשלומים שיתקבלו בזמן הזה יירשמו כרגיל.

מה צריך לעשות: שמרו כל עבודה פתוחה לפני {START_TIME}. אם לוח הבקרה יהיה פתוח אצלכם כשהתחזוקה מתחילה, שינויים שעדיין לא נשמרו עלולים ללכת לאיבוד.

שאלות? אפשר פשוט להשיב למייל הזה.

תודה,
צוות AgentsPilot
```

---

## 5. Reminder (1 hour before)

### 5.1 English

**Subject:** Reminder: AgentsPilot maintenance starts in 1 hour

```text
Hi,

A reminder: AgentsPilot maintenance starts in about 1 hour, at {START_TIME} ({TIME_ZONE}), and should take about {DURATION}.

Please save any open work before then. Your dashboard will be unavailable until we finish. Your customers can still book, pay, and open your website, invoices and links.

Thanks,
The AgentsPilot team
```

### 5.2 Hebrew

**נושא:** תזכורת: התחזוקה ב-AgentsPilot מתחילה בעוד שעה

```text
שלום,

תזכורת: התחזוקה ב-AgentsPilot מתחילה בעוד כשעה, ב-{START_TIME} ({TIME_ZONE}), ותימשך כ-{DURATION}.

שמרו כל עבודה פתוחה לפני כן. לוח הבקרה לא יהיה זמין עד שנסיים. הלקוחות שלכם עדיין יוכלו לקבוע תורים, לשלם ולפתוח את האתר, החשבוניות והקישורים שלכם.

תודה,
צוות AgentsPilot
```

---

## 6. Keeping the copy true

Each sentence above rests on a rule in the requirement. If one of these changes, change the emails in the same PR.

| Sentence | Rests on |
|---|---|
| The dashboard shows a "We'll be back soon" page, in English | §4 R-4 and Q8: owner pages get the maintenance page, English only for now |
| Customers can still book, pay and open links | §3 and §4 R-3: customer surfaces are exempt |
| Bookings and payments are recorded as usual | §3: customer API calls and inbound webhooks are not gated |
| Unsaved changes may not go through | §3: an owner API call with a session gets 503 during the window |

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-13 | Created | MM-2: advance notice and 1-hour reminder in English and Hebrew, fill-in fields, how to send (Barak approves each, Bcc owners), and the requirement rule behind each sentence |
