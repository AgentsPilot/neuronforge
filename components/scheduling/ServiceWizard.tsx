'use client';

/**
 * One service, as four questions.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THIS REPLACES
 *
 * A single panel that asked everything at once and then had to decide what each
 * field meant while half of them were unanswered. On a service the onboarding
 * chat had created — a name, a length, no price — it said four contradicting
 * things at the same time: "No price set yet" under the chips, "Free" beside
 * the payment plan, "Nothing is collected" in the summary, and a lit "They pay
 * by card" chip. Every one of them was produced by the same cause.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHERE THE RULES LIVE, WHICH IS NOT HERE
 *
 *   `serviceWizard`         the order, the branch, and what each step answers
 *   `serviceShapeFields`    what a shape means on the row
 *   `serviceRequirements`   what a shape asks of the business, in order
 *   `publishBlockers`       what would stop THIS row going live, from the
 *                           stored row, naming only what the server refuses
 *
 * This composes them. The one thing it decides is which screen is on top, and
 * even that is `serviceWizard`'s answer.
 *
 * @module components/scheduling
 */

import React, { useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Loader2, X } from 'lucide-react';

import {
  ClientRail,
  WizardStepper,
  WizardStyles,
  type RailStop,
  type StepFace,
} from '@/components/scheduling/ServiceWizardChrome';
import {
  StepCost,
  StepMoney,
  StepPublish,
  StepWhat,
  type GateItem,
} from '@/components/scheduling/ServiceWizardSteps';
import { useLanguage } from '@/lib/business-os/LanguageContext';
import {
  costShapeOf,
  nextStep,
  openingStep,
  previousStep,
  stepAnswered,
  stepsFor,
  type WizardStep,
  type WizardValues,
} from '@/lib/business-os/serviceWizard';

/*
 * The four dashes, as keys rather than as words.
 *
 * The number travels WITH the name in the dictionary value, so a language can
 * put it where that language puts it, and nothing here has to know.
 */
const LABEL_KEYS: Record<WizardStep, string> = {
  what: 'scheduling.wizard.step.what',
  cost: 'scheduling.wizard.step.cost',
  money: 'scheduling.wizard.step.money',
  publish: 'scheduling.wizard.step.publish',
};

export interface ServiceWizardProps {
  values: WizardValues;
  onChange: (next: WizardValues) => void;

  /** A service being created asks the same questions; only the verbs differ. */
  isNew: boolean;
  /** Published services are edited, not published again. */
  isDraft: boolean;
  saving: boolean;
  /**
   * The publish request is in flight.
   *
   * Separate from `saving`, which is the row write. Publishing is the slower of
   * the two — it reaches the gate, the row and the website — and showing the
   * save spinner for it would be the wrong claim about which thing is
   * happening.
   */
  publishing: boolean;
  /**
   * Does this row differ from what was loaded?
   *
   * The panel this replaces disabled Save on exactly this, and the reason is
   * worth keeping: pressing it again re-sent identical values and re-raised the
   * publish prompt, so an owner was asked to publish a second time for a write
   * that changed nothing. A new service is always dirty — it has never been
   * saved at all.
   */
  dirty: boolean;

  currencySymbol: string;
  currencyCode: string;

  /** Facts about the BUSINESS, which a service cannot know about itself. */
  /* Accepted and no longer read: step 3 stopped asking for the setting up, and
     step 4 answers the same question from `blockers`, which is the publish
     gate itself. Kept on the contract so the one caller does not have to
     change, and so the pair cannot drift apart. */
  invoiceReady: boolean;
  processorReady: boolean;
  hoursReady: boolean;
  onFixInvoice?: () => void;
  onConnectProcessor?: () => void;
  onFixHours?: () => void;

  /**
   * What the publish gate would refuse, from the STORED row.
   *
   * Passed in rather than derived here: `publishBlockers` reads what the server
   * holds, and a copy computed from the form would refuse a state that is not
   * the one being published.
   */
  blockers: Array<'hours' | 'invoice' | 'processor'>;
  /** True where the row cannot be sold at all — no time held, no money taken. */
  nothingToSell: boolean;

  onSave: () => void;
  onPublish?: () => void;
  onClose: () => void;
  /**
   * Where Back goes from the FIRST step, when there is somewhere to go.
   *
   * A new service started from "What are you selling?" has a screen before
   * step 1, and Back there was disabled, so the only way to choose a different
   * kind of service was to close and start again. Absent everywhere else
   * (editing, a service the chat started), and Back on step 1 stays disabled
   * exactly as before. Additive only: no step, branch or rule changes.
   */
  onBackFromFirstStep?: () => void;
}

export function ServiceWizard({
  values,
  onChange,
  isNew,
  isDraft,
  saving,
  publishing,
  dirty,
  currencySymbol,
  currencyCode,
  invoiceReady,
  processorReady,
  hoursReady,
  onFixInvoice,
  onConnectProcessor,
  onFixHours,
  blockers,
  nothingToSell,
  onSave,
  onPublish,
  onClose,
  onBackFromFirstStep,
}: ServiceWizardProps) {
  const { t } = useLanguage();

  /*
   * Where it opens.
   *
   * A new service starts at the beginning. An existing one opens on its first
   * UNANSWERED step — which for every service the chat wrote is "what it
   * costs", the one question nobody has answered, rather than a name that is
   * already correct.
   *
   * Read once, on mount: re-deriving it would move the screen under the owner
   * as they answer.
   */
  const [step, setStep] = useState<WizardStep>(() => (isNew ? 'what' : openingStep(values)));

  const steps = stepsFor(values);
  const shape = costShapeOf(values);

  const faces: StepFace[] = steps.map(id => ({
    id,
    label: t(LABEL_KEYS[id]),
    answered: stepAnswered(id, values),
  }));

  /*
   * The journey, told as the client walks it.
   *
   * Each stop is claimed only once its answer exists. The `caveat` state is the
   * one sentence this product has to get right and keeps getting wrong: a card
   * service with no processor is INVOICED, the booking still happens, and
   * nobody is turned away.
   */
  const stops: RailStop[] = useMemo(() => {
    const list: RailStop[] = [];
    const named = values.name.trim() || t('scheduling.wizard.rail.thisService');

    list.push({
      state: values.name.trim() ? 'done' : 'waiting',
      title: values.name.trim()
        ? t('scheduling.wizard.rail.picks', { name: named })
        : t('scheduling.wizard.rail.picksList'),
    });

    if (values.is_scheduled) {
      list.push({
        state: values.duration.trim() ? 'done' : 'waiting',
        title: values.duration.trim()
          ? t('scheduling.wizard.rail.choosesSlot', { n: values.duration.trim() })
          : t('scheduling.wizard.rail.choosesTime'),
        note: hoursReady ? undefined : t('scheduling.wizard.rail.needsHours'),
      });
    }

    if (shape === 'free') {
      list.push({
        state: 'done',
        title: t('scheduling.wizard.rail.paysNothing'),
        note: t('scheduling.wizard.rail.nothingCollected'),
      });
    } else if (shape === 'quoted') {
      list.push({
        state: 'done',
        title: t('scheduling.wizard.rail.asksQuote'),
        note: t('scheduling.wizard.rail.asksQuoteNote'),
      });
    } else if (shape === 'priced') {
      list.push({
        state: 'done',
        title: t('scheduling.wizard.rail.sees', { amount: currencySymbol + values.price.trim() }),
        note: t('scheduling.wizard.rail.beforeBook'),
      });

      if (values.collection === 'online') {
        list.push(
          processorReady
            ? {
                state: 'done',
                title: t('scheduling.wizard.rail.paysCard'),
                note: t('scheduling.wizard.rail.paysCardNote'),
              }
            : {
                state: 'caveat',
                title: t('scheduling.wizard.rail.invoicedForNow'),
                note: t('scheduling.wizard.rail.invoicedForNowNote'),
              }
        );
      } else if (values.collection === 'invoice') {
        list.push({
          state: 'done',
          title: t('scheduling.wizard.rail.getsInvoice'),
          note: t('scheduling.wizard.rail.getsInvoiceNote'),
        });
      } else {
        list.push({
          state: 'waiting',
          title: t('scheduling.wizard.rail.paysBy'),
          note: t('scheduling.wizard.rail.nextQuestion'),
        });
      }
    } else {
      list.push({
        state: 'waiting',
        title: t('scheduling.wizard.rail.paysOrNot'),
        note: t('scheduling.wizard.rail.answerNext'),
      });
    }

    list.push({
      state: 'done',
      title: t('scheduling.wizard.rail.confirmation'),
      note: values.is_scheduled ? t('scheduling.wizard.rail.confirmationNote') : undefined,
    });

    return list;
  }, [values, shape, currencySymbol, processorReady, hoursReady, t]);

  const railSummary = [
    values.duration.trim() ? t('scheduling.wizard.minShort', { n: values.duration.trim() }) : null,
    shape === 'priced'
      ? currencySymbol + values.price.trim()
      : shape === 'free'
        ? t('scheduling.wizard.free')
        : shape === 'quoted'
          ? t('scheduling.wizard.quoted')
          : null,
  ]
    .filter(Boolean)
    .join(' · ') || t('scheduling.wizard.notAnsweredYet');

  /*
   * Step 4's list IS the gate.
   *
   * Built from `blockers`, which `publishBlockers` produced from the stored row
   * and which names only what the publish route refuses on its own. The
   * processor is listed and marked `optional` deliberately: `isBlockingGap`
   * keeps it non-blocking because a card service with no Stripe is invoiced and
   * goes on trading.
   */
  const gate: GateItem[] = useMemo(() => {
    const items: GateItem[] = [];

    items.push({
      state: values.name.trim() && (!values.is_scheduled || values.duration.trim()) ? 'done' : 'now',
      title: values.is_scheduled
        ? t('scheduling.wizard.gate.nameAndLength')
        : t('scheduling.wizard.gate.nameOnly'),
      note:
        values.name.trim() && (!values.is_scheduled || values.duration.trim())
          ? [
              values.name.trim(),
              values.is_scheduled
                ? t('scheduling.wizard.minutesLong', { n: values.duration.trim() })
                : null,
            ]
              .filter(Boolean)
              .join(', ')
          : t('scheduling.wizard.gate.nameTodo'),
    });

    if (values.is_scheduled) {
      items.push({
        state: blockers.includes('hours') ? 'now' : 'done',
        title: t('scheduling.wizard.gate.hours'),
        note: blockers.includes('hours')
          ? t('scheduling.wizard.gate.hoursTodo')
          : t('scheduling.wizard.gate.hoursDone'),
        action: blockers.includes('hours')
          ? { label: t('scheduling.wizard.gate.hoursAction'), onPress: onFixHours }
          : undefined,
      });
    }

    if (shape === 'priced' || shape === 'quoted') {
      items.push({
        state: blockers.includes('invoice') ? 'now' : 'done',
        title: t('scheduling.wizard.gate.invoice'),
        note: blockers.includes('invoice')
          ? t('scheduling.wizard.gate.invoiceTodo')
          : t('scheduling.wizard.gate.invoiceDone'),
        action: blockers.includes('invoice')
          ? { label: t('scheduling.wizard.gate.invoiceAction'), onPress: onFixInvoice }
          : undefined,
      });
    }

    if (shape === 'priced' && values.collection === 'online') {
      items.push({
        state: processorReady ? 'done' : 'optional',
        title: t('scheduling.wizard.gate.card'),
        note: processorReady
          ? t('scheduling.wizard.gate.cardDone')
          : t('scheduling.wizard.gate.cardTodo'),
        action: processorReady
          ? undefined
          : { label: t('scheduling.wizard.gate.cardAction'), onPress: onConnectProcessor },
      });
    }

    return items;
  }, [values, shape, blockers, processorReady, onFixHours, onFixInvoice, onConnectProcessor, t]);

  const back = previousStep(step, values);
  const forward = nextStep(step, values);
  const canGoOn = stepAnswered(step, values);

  const title =
    values.name.trim() ||
    (isNew ? t('scheduling.wizard.newService') : t('scheduling.wizard.thisService'));
  const subtitle = [
    values.is_scheduled && values.duration.trim()
      ? t('scheduling.wizard.minuteAppointment', { n: values.duration.trim() })
      : null,
    shape === 'priced' && values.price.trim() ? currencySymbol + values.price.trim() : null,
    shape === 'free'
      ? t('scheduling.wizard.free')
      : shape === 'quoted'
        ? t('scheduling.wizard.pricedPerJob')
        : null,
    isDraft ? t('scheduling.wizard.draft') : t('scheduling.wizard.live'),
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="sw">
      <WizardStyles />

      <div className="sw-head">
        <div className="sw-head-text">
          <p className="sw-head-title">{title}</p>
          <p className="sw-head-note">{subtitle}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('scheduling.wizard.close')}
          className="sw-quiet"
        >
          <X width={18} height={18} aria-hidden="true" />
        </button>
      </div>

      <WizardStepper steps={faces} current={step} />

      <div className="sw-body">
        <div className="sw-main">
          {step === 'what' && <StepWhat values={values} onChange={onChange} />}

          {step === 'cost' && (
            <StepCost
              values={values}
              onChange={onChange}
              currencySymbol={currencySymbol}
              currencyCode={currencyCode}
            />
          )}

          {step === 'money' && (
            <StepMoney
              values={values}
              onChange={onChange}
              /* No `facts`: the setting-up rows moved to step 4, which builds
                 them from the publish gate rather than from these flags. */
              currencySymbol={currencySymbol}
            />
          )}

          {step === 'publish' && <StepPublish items={gate} />}

          {/*
            The one shape the publish route refuses outright: no time held and
            no money taken, so there is nothing for a client to book. Said here
            rather than met as a refusal after pressing Publish.
          */}
          {nothingToSell && (
            <div className="sw-need sw-need-now">
              <span className="sw-need-text">
                <span className="sw-need-title">{t('scheduling.wizard.nothing.title')}</span>
                <span className="sw-need-note">{t('scheduling.wizard.nothing.note')}</span>
              </span>
            </div>
          )}
        </div>

        <ClientRail stops={stops} summary={railSummary} />
      </div>

      <div className="sw-foot">
        <button
          type="button"
          onClick={() => (back ? setStep(back) : onBackFromFirstStep?.())}
          disabled={!back && !onBackFromFirstStep}
          className="sw-quiet"
        >
          <ArrowLeft width={15} height={15} aria-hidden="true" /> {t('scheduling.wizard.back')}
        </button>

        <div className="sw-foot-side">
          {forward ? (
            <>
              <span className="sw-note">{t('scheduling.wizard.autosave')}</span>
              <button
                type="button"
                onClick={() => {
                  /* Only when something changed. Continue moves the screen
                     whatever happens; a save that re-sends identical values
                     would also re-raise the publish prompt. */
                  if (dirty) onSave();
                  setStep(forward);
                }}
                disabled={!canGoOn || saving}
                className="sw-primary"
              >
                {saving ? (
                  <Loader2 width={15} height={15} className="animate-spin" aria-hidden="true" />
                ) : null}
                {t('scheduling.wizard.continue')}
                <ArrowRight width={15} height={15} aria-hidden="true" />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={onSave}
                disabled={saving || !dirty}
                title={!dirty ? t('scheduling.wizard.nothingChanged') : undefined}
                className="sw-quiet"
              >
                {isDraft
                  ? t('scheduling.wizard.keepDraft')
                  : t('scheduling.wizard.saveChanges')}
              </button>

              {/*
                Publishing stays the server's decision. The button is disabled
                only where the gate has already said no, and it names the
                reason rather than failing on the press.
              */}
              {isDraft && onPublish && (
                <button
                  type="button"
                  onClick={onPublish}
                  disabled={publishing || saving || blockers.length > 0 || nothingToSell}
                  /* `aria-busy` as well as the spinner: a screen reader has no
                     way to see a turning icon. */
                  aria-busy={publishing || undefined}
                  className="sw-primary"
                >
                  {publishing ? (
                    <Loader2 width={15} height={15} className="animate-spin" aria-hidden="true" />
                  ) : (
                    <Check width={15} height={15} aria-hidden="true" />
                  )}
                  {/*
                    The word changes too. A spinner alone says "something is
                    happening"; publishing reaches the gate, the row and the
                    website, so it is worth saying WHICH something — and a
                    button that looks identical mid-flight is the one people
                    press twice.
                  */}
                  {publishing
                    ? t('scheduling.wizard.publishing')
                    : t('scheduling.wizard.publishAction')}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
