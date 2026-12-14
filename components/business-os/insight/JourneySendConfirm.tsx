'use client';

/**
 * The owner sees the booking-link email, and who it goes to, before anything is
 * sent (customer journey card, 2026-12 redesign).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NO NEW SEND PATH. Confirm posts to the same per-contact route the Needs-you
 * card uses (`/api/crm/contacts/[id]/send-booking-link`), one person at a time.
 * That route owns every refusal: no email address, a booking journey that
 * cannot run, the one-invitation claim, the pre-send gate. This component only
 * shows what will go and reports what each press came back with.
 *
 * THE PREVIEW IS THE SEND'S OWN WORDING. Read from `emailTranslations
 * .bookingInvite`, the dictionary `generateBookingInviteEmail` renders from, so
 * the preview and the email cannot drift apart. The business name is filled in
 * by the server at send time; the preview marks where it goes.
 *
 * Someone who already has the invitation gets the ONE reminder (decided by
 * default, 2026-12-13); the route's claim refuses a second one, and that comes
 * back as "already sent", never as a second email.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { useEffect, useRef, useState } from 'react';
import { useLanguage } from '@/lib/business-os/LanguageContext';
import { emailTranslations } from '@/lib/email/templates/translations';
import { createLogger } from '@/lib/logger';

const logger = createLogger({ module: 'JourneySendConfirm' });

export interface JourneyRecipient {
  id: string;
  name: string;
  /** Already invited since entering the stage: this press sends the one reminder. */
  reminder: boolean;
}

type RowResult = 'sent' | 'already' | 'refused' | 'failed';

interface JourneySendConfirmProps {
  recipients: JourneyRecipient[];
  /** Close without sending. */
  onCancel: () => void;
  /** At least one press went through; the caller re-reads the dashboard. */
  onDone: () => void;
}

type EmailLocale = 'en' | 'es' | 'he';

export function JourneySendConfirm({ recipients, onCancel, onDone }: JourneySendConfirmProps) {
  const { t, language, isRTL } = useLanguage();
  const [sending, setSending] = useState(false);
  /* Focus moves into the preview when it opens, so a keyboard or screen-reader
     user lands on what is about to be sent rather than behind it. */
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    panelRef.current?.focus();
  }, []);
  const [results, setResults] = useState<Record<string, { result: RowResult; detail?: string }>>({});
  const finished = !sending && Object.keys(results).length === recipients.length && recipients.length > 0;

  const locale: EmailLocale = language === 'he' || language === 'es' ? language : 'en';
  const copy = emailTranslations.bookingInvite;
  const firstName = (recipients[0]?.name || '').trim().split(/\s+/)[0] || '';
  const greeting = firstName ? copy.greeting[locale].replace('{name}', firstName) : copy.greetingNoName[locale];
  const anyReminder = recipients.some(r => r.reminder);
  const subject = copy.subjectBook[locale].replace('{business}', t('jcard.send.businessName'));

  const send = async () => {
    setSending(true);
    let anySent = false;
    /* One at a time: the route's claim is per contact, and a burst of parallel
       presses is exactly what the claim exists to absorb, not to invite. */
    for (const person of recipients) {
      try {
        const response = await fetch(`/api/crm/contacts/${person.id}/send-booking-link`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(person.reminder ? { reminder: true } : {}),
        });
        const body = (await response.json().catch(() => ({}))) as {
          success?: boolean;
          alreadySent?: boolean;
          reason?: string;
          detail?: string;
        };
        const result: RowResult = body.success
          ? body.alreadySent
            ? 'already'
            : 'sent'
          : response.ok
            ? 'refused'
            : 'failed';
        if (result === 'sent') anySent = true;
        setResults(prev => ({ ...prev, [person.id]: { result, detail: body.reason } }));
      } catch (err) {
        logger.error({ err }, 'Journey card send failed');
        setResults(prev => ({ ...prev, [person.id]: { result: 'failed' } }));
      }
    }
    setSending(false);
    if (anySent) onDone();
  };

  const font = isRTL ? '"Heebo", system-ui, sans-serif' : '"Inter", system-ui, sans-serif';
  const resultText = (person: JourneyRecipient): string => {
    const row = results[person.id];
    if (!row) return person.reminder ? t('jcard.send.row.reminder') : t('jcard.send.row.invite');
    if (row.result === 'sent') return t('jcard.send.result.sent');
    if (row.result === 'already') return t('jcard.send.result.already');
    if (row.result === 'refused') {
      const reasonKey = `jcard.send.reason.${row.detail ?? 'other'}`;
      const reason = t(reasonKey);
      return reason === reasonKey ? t('jcard.send.reason.other') : reason;
    }
    return t('jcard.send.result.failed');
  };

  return (
    <div
      ref={panelRef}
      tabIndex={-1}
      role="dialog"
      aria-label={t('jcard.send.title')}
      style={{
        outline: 'none',
        direction: isRTL ? 'rtl' : 'ltr',
        marginTop: '12px',
        background: 'var(--v2-surface)',
        border: '1px solid var(--v2-border)',
        borderRadius: '14px',
        padding: '16px 18px',
        display: 'flex',
        flexDirection: 'column',
        gap: '12px',
        fontFamily: font,
        color: 'var(--v2-text-primary)',
      }}
    >
      <div style={{ fontSize: '16px', fontWeight: 600 }}>{t('jcard.send.title')}</div>

      {/* The email, as it will read. */}
      <div
        style={{
          background: 'var(--v2-bg)',
          border: '1px solid var(--v2-border)',
          borderRadius: '10px',
          padding: '12px 14px',
          fontSize: '13.5px',
          lineHeight: 1.55,
          display: 'flex',
          flexDirection: 'column',
          gap: '6px',
        }}
      >
        <div style={{ color: 'var(--v2-text-secondary)', fontSize: '12.5px' }}>
          {t('jcard.send.subject')}: <bdi>{subject}</bdi>
        </div>
        <div>{greeting}</div>
        <div>{copy.leadInBook[locale]}</div>
        <div>
          <span
            style={{
              display: 'inline-block',
              padding: '4px 12px',
              borderRadius: '8px',
              background: 'var(--v2-primary)',
              color: '#fff',
              fontSize: '13px',
              fontWeight: 600,
            }}
          >
            {copy.ctaBook[locale]}
          </span>
        </div>
        <div style={{ color: 'var(--v2-text-secondary)', fontSize: '12.5px' }}>{copy.signOff[locale]}</div>
        {anyReminder && (
          <div style={{ color: 'var(--v2-text-secondary)', fontSize: '12.5px', borderTop: '1px solid var(--v2-border)', paddingTop: '6px' }}>
            {t('jcard.send.reminderNote')} <q>{copy.reminderPrefix[locale]}</q>
          </div>
        )}
      </div>

      {/* Who it goes to, and what came back. */}
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '13px' }}>
        {recipients.map(person => (
          <li key={person.id} style={{ display: 'flex', justifyContent: 'space-between', gap: '10px' }}>
            <bdi>{person.name || t('jcard.people.noName')}</bdi>
            <span style={{ color: 'var(--v2-text-secondary)' }}>{resultText(person)}</span>
          </li>
        ))}
      </ul>

      {/* The consequence, above the button. */}
      {!finished && (
        <div style={{ fontSize: '13px', color: 'var(--v2-text-secondary)' }}>
          {recipients.length === 1
            ? t('jcard.send.consequence.one')
            : t('jcard.send.consequence.other', { n: recipients.length })}
        </div>
      )}

      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
        {!finished && (
          <button
            type="button"
            onClick={() => void send()}
            disabled={sending}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg ap-primary-lift transition-all hover:brightness-110 active:scale-[0.97] disabled:opacity-60"
            style={{ background: 'var(--v2-primary)', color: '#fff', minHeight: '44px' }}
          >
            {sending ? t('jcard.send.sending') : t('jcard.send.confirm')}
          </button>
        )}
        <button
          type="button"
          onClick={onCancel}
          disabled={sending}
          className="inline-flex items-center px-4 py-2 text-sm font-medium rounded-lg"
          style={{ background: 'transparent', color: 'var(--v2-text-secondary)', border: '1px solid var(--v2-border)', minHeight: '44px' }}
        >
          {finished ? t('jcard.send.close') : t('jcard.send.cancel')}
        </button>
      </div>
    </div>
  );
}
