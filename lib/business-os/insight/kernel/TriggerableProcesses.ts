/**
 * Triggerable Processes Registry
 *
 * Maps insight detectors to kernel processes they can trigger.
 * The kernel defines the actual process steps - Insight just triggers.
 *
 * @see docs/INSIGHT_SYSTEM_PLAN.md Section 5
 */

import type { Guardrail, ParameterDefinition } from '../detectors/types';
import { COMMON_GUARDRAILS } from '../detectors/types';
import type { JobId } from '@/lib/business-os/jobs/jobs';

// ===========================
// Types
// ===========================

export interface TriggerableProcess {
  /** Unique process ID */
  processId: string;

  /** Human-readable name */
  processName: string;

  /** Description of what this process does */
  description: string;

  /** Can this become a standing automation? */
  eligibleForAutomation: boolean;

  /** Parameters owner can customize */
  ownerParameters: ParameterDefinition[];

  /** Guardrails to apply */
  guardrails: Guardrail[];

  /** Entity type this process operates on */
  entityType: string;

  /** Action verb for UI (e.g., "Chase", "Send", "Draft") */
  actionVerb: string;

  /** Estimated time saved per execution (minutes) */
  estimatedTimeSavedMinutes: number;

  /**
   * The job this process does when it sends (Learning Loop Phase A slice 4).
   *
   * ───────────────────────────────────────────────────────────────────────────
   *   a JobId       every detector routed here asks for that one job.
   *   'by_detector' the process serves several jobs and `jobByDetector` says
   *                 which (SA ruling W-Q3). Only `send_followup_nudge`: a new
   *                 enquiry, a client to rebook, a client to win back and an
   *                 abandoned checkout are four jobs with four other senders.
   *   'none'        the process sends nothing to a client
   *                 (`draft_reply_templates`, refused by the enqueuer anyway).
   *
   * Required, so a new process has to answer. The advisor card asks
   * `jobForProcess` and then the resolver; it offers no send where a chaser or
   * an agent owns the job (J-R6).
   * ───────────────────────────────────────────────────────────────────────────
   */
  jobId: JobId | 'by_detector' | 'none';

  /**
   * Per detector, for a process whose `jobId` is `'by_detector'`.
   *
   * The J-R9 guard holds its keys EQUAL to the `DETECTOR_TO_PROCESS` keys
   * routed to the process, both ways, so the two cannot drift. Kept beside the
   * process rather than replacing `DETECTOR_TO_PROCESS`, which keeps its
   * `Record<string, string>` shape because the browser reads it.
   */
  jobByDetector?: Readonly<Record<string, JobId>>;
}

// ===========================
// Process Registry
// ===========================

/**
 * Registry of processes that can be triggered by insights
 */
export const TRIGGERABLE_PROCESSES: Record<string, TriggerableProcess> = {
  chase_overdue_invoices: {
    processId: 'chase_overdue_invoices',
    processName: 'Chase Overdue Invoices',
    description: 'Send payment reminder emails to clients with overdue invoices',
    eligibleForAutomation: true,
    ownerParameters: [
      {
        id: 'days_threshold',
        label: 'Days Overdue',
        type: 'number',
        default: 7,
        min: 1,
        max: 90,
      },
      {
        id: 'tone',
        label: 'Email Tone',
        type: 'select',
        default: 'professional',
        options: [
          { value: 'friendly', label: 'Friendly' },
          { value: 'professional', label: 'Professional' },
          { value: 'firm', label: 'Firm' },
        ],
      },
      {
        id: 'include_payment_link',
        label: 'Include Payment Link',
        type: 'boolean',
        default: true,
      },
    ],
    guardrails: [
      COMMON_GUARDRAILS.max_1_per_invoice_per_7d,
      COMMON_GUARDRAILS.max_20_per_run,
      COMMON_GUARDRAILS.quiet_hours,
    ],
    entityType: 'invoice',
    actionVerb: 'Chase',
    estimatedTimeSavedMinutes: 15,
    jobId: 'invoice_chase',
  },

  send_reminder_sequence: {
    processId: 'send_reminder_sequence',
    processName: 'Send Booking Reminders',
    description: 'Send appointment reminder emails/SMS before bookings',
    eligibleForAutomation: true,
    ownerParameters: [
      {
        id: 'hours_before',
        label: 'Hours Before Booking',
        type: 'number',
        default: 24,
        min: 1,
        max: 72,
      },
      {
        id: 'channel',
        label: 'Reminder Channel',
        type: 'select',
        default: 'email',
        options: [
          { value: 'email', label: 'Email' },
          { value: 'sms', label: 'SMS' },
          { value: 'both', label: 'Both' },
        ],
      },
    ],
    guardrails: [
      COMMON_GUARDRAILS.max_2_per_booking,
      COMMON_GUARDRAILS.quiet_hours,
    ],
    entityType: 'booking',
    actionVerb: 'Remind',
    estimatedTimeSavedMinutes: 5,
    jobId: 'booking_reminder',
  },

  send_followup_nudge: {
    processId: 'send_followup_nudge',
    processName: 'Follow Up on Stalled Enquiries',
    description: 'Send follow-up emails to leads who haven\'t received a response',
    eligibleForAutomation: true,
    ownerParameters: [
      {
        id: 'delay_hours',
        label: 'Delay After Enquiry',
        type: 'number',
        default: 48,
        min: 24,
        max: 168,
      },
      {
        id: 'tone',
        label: 'Email Tone',
        type: 'select',
        default: 'friendly',
        options: [
          { value: 'friendly', label: 'Friendly' },
          { value: 'professional', label: 'Professional' },
        ],
      },
    ],
    guardrails: [COMMON_GUARDRAILS.max_1_per_contact_per_48h],
    entityType: 'enquiry',
    actionVerb: 'Follow up',
    estimatedTimeSavedMinutes: 10,
    jobId: 'by_detector',
    /*
     * One nudge, four jobs (SA ruling W-Q3). Each line names the job whose
     * other senders this detector's people already have:
     *
     *   lead_enquiry       an enquiry nobody answered: `reply_to_enquiries`,
     *                      `follow_up_new_enquiries`
     *   client_rebook      someone seen recently with no next step, or who
     *                      booked the entry service and bought nothing more:
     *                      `rebook_quiet_clients`
     *   client_win_back    a lapsed client: `win_back_quiet_clients`
     *   abandoned_checkout someone who left at the payment step:
     *                      `abandoned_recovery`, `recover_abandoned_checkouts`
     *
     * `conv_service_rate_drop` is the one no agent names. Its people booked
     * the entry service and paid for nothing after, which is the rebook job's
     * population (seen recently, no next step), not a stranger's enquiry.
     */
    jobByDetector: {
      crm_cold_leads: 'lead_enquiry',
      conv_pipeline_stuck: 'client_rebook',
      conv_no_next_step: 'client_rebook',
      conv_stage_dropoff: 'client_rebook',
      conv_service_rate_drop: 'client_rebook',
      ret_repeat_booking_low: 'client_win_back',
      crm_engagement_decay: 'client_win_back',
      pricing_intro_offer_stuck: 'client_win_back',
      conv_abandoned_bookings: 'abandoned_checkout',
    },
  },

  draft_reply_templates: {
    processId: 'draft_reply_templates',
    processName: 'Draft Reply Templates',
    description: 'Generate reply templates for common enquiry types',
    eligibleForAutomation: false, // Advisory only
    ownerParameters: [
      {
        id: 'template_count',
        label: 'Number of Templates',
        type: 'number',
        default: 3,
        min: 1,
        max: 5,
      },
    ],
    guardrails: [],
    entityType: 'template',
    actionVerb: 'Draft',
    estimatedTimeSavedMinutes: 30,
    /* Suggestions for the owner; nothing reaches a client. */
    jobId: 'none',
  },
};

/**
 * Maps detector IDs to their paired process
 */
export const DETECTOR_TO_PROCESS: Record<string, string> = {
  cash_ar_overdue: 'chase_overdue_invoices',
  ret_no_show_spike: 'send_reminder_sequence',
  /*
   * `sales_stalled` and `sales_reply_slow` are deliberately absent.
   *
   * Both dropped their `pairedProcessId` — the first because its process was
   * never built, the second because `draft_reply_templates` sends nothing and
   * the enqueuer refuses it. This map is read by the browser through
   * `getProcessForDetector`, so an entry here renders a button the server then
   * answers 400 to.
   *
   * The parity test only catches a CONTRADICTION (a detector with a process
   * that disagrees with the map), not a map entry for a detector that has since
   * dropped its process — which is how these two survived.
   */
  // ops_utilization_low has no paired process (advisory only)

  /*
   * The MVP0 detectors, each pointed at a process that EXISTS.
   *
   * This map and each detector's own `pairedProcessId` are two statements of
   * the same fact, and they disagree: twenty detectors name a process that was
   * never built (`pipeline_nudge_sequence`, `task_reminder`, `add_cta_block`),
   * and this map covers only four. `KernelTrigger` fails a run it cannot find a
   * process for, and `getProcessForDetector` returns null for everything absent
   * here — so between them most "handle it for me" and "put it on autopilot"
   * paths are dead. Reconciling the two is its own piece of work; these entries
   * at least do not add to the pile.
   */
  /*
   * Detectors whose invented process was replaced by the real one that does
   * the same job — see each detector's own `pairedProcessId`. The parity test
   * in kernel/__tests__ keeps this map and those declarations in step.
   */
  crm_cold_leads: 'send_followup_nudge',
  conv_pipeline_stuck: 'send_followup_nudge',
  ret_repeat_booking_low: 'send_followup_nudge',
  crm_engagement_decay: 'send_followup_nudge',
  pricing_intro_offer_stuck: 'send_followup_nudge',
  cash_ar_aging: 'chase_overdue_invoices',
  ret_cancellation_spike: 'send_reminder_sequence',

  cash_booking_unpaid: 'chase_overdue_invoices',
  cash_revenue_at_risk: 'chase_overdue_invoices',
  conv_no_next_step: 'send_followup_nudge',
  conv_stage_dropoff: 'send_followup_nudge',
  conv_service_rate_drop: 'send_followup_nudge',
  /* The browser-side copy of the pairing above. `recover_abandoned_checkouts`
     is the agent; the card keeps the concentration finding, which is the half
     no automation can act on. */
  conv_abandoned_bookings: 'send_followup_nudge',
};

/**
 * Get the triggerable process for a detector
 */
/**
 * The process an INSIGHT can run, from the process id the insight already
 * carries.
 *
 * Preferred over `getProcessForDetector` wherever the caller holds an insight.
 * `paired_process_id` is written onto the row from the detector's own
 * definition at detection time, so it is the detector speaking directly —
 * whereas the detector-id lookup goes through a second, hand-maintained map
 * that can only ever agree or be wrong.
 */
export function getProcess(processId: string | null | undefined): TriggerableProcess | null {
  if (!processId) return null;
  return TRIGGERABLE_PROCESSES[processId] || null;
}

/**
 * The process a DETECTOR can run, by detector id.
 *
 * Still needed, and the map with it: the dashboard asks this question in the
 * browser, where the detector classes cannot be imported — they pull in a
 * Supabase client and the baseline calculator. A static map is the only form
 * that question can take on the client.
 *
 * `kernel/__tests__/detectorProcessParity.test.ts` holds the map to the
 * detectors so the two cannot drift apart quietly.
 */
export function getProcessForDetector(detectorId: string): TriggerableProcess | null {
  const processId = DETECTOR_TO_PROCESS[detectorId];
  if (!processId) return null;
  return TRIGGERABLE_PROCESSES[processId] || null;
}

/**
 * The job an advisor card would be doing if it sent, or null.
 *
 * Null when the insight carries no process, the process sends nothing, or the
 * process serves several jobs and this detector is not routed to it. Null is
 * the honest answer there: no job means no owner to defer to, and the card
 * behaves as it did before jobs existed. Browser-safe: pure lookups.
 */
export function jobForProcess(
  processId: string | null | undefined,
  detectorId: string | null | undefined
): JobId | null {
  const process = getProcess(processId);
  if (!process) return null;
  if (process.jobId === 'none') return null;
  if (process.jobId === 'by_detector') {
    return (detectorId && process.jobByDetector?.[detectorId]) || null;
  }
  return process.jobId;
}

/**
 * Get all triggerable processes
 */
export function getAllProcesses(): TriggerableProcess[] {
  return Object.values(TRIGGERABLE_PROCESSES);
}

/**
 * Get processes eligible for automation
 */
export function getAutomatableProcesses(): TriggerableProcess[] {
  return Object.values(TRIGGERABLE_PROCESSES).filter((p) => p.eligibleForAutomation);
}
