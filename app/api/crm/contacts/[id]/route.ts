/**
 * GET /api/crm/contacts/[id]
 * PUT /api/crm/contacts/[id]
 * DELETE /api/crm/contacts/[id]
 * Individual contact operations
 */

import { NextRequest, NextResponse } from 'next/server';
import { getUser } from '@/lib/auth';
import { createLogger } from '@/lib/logger';
import { AuditTrailService } from '@/lib/services/AuditTrailService';
import { crmContactRepository, type CRMContactUpdate } from '@/lib/repositories/CRMContactRepository';
import { generateDiff } from '@/lib/audit/diff';
import { z } from 'zod';
import { blankAsAbsent, emptiableEmail } from '@/lib/validation/blankFields';
import { crmActivityRepository } from '@/lib/repositories/CRMActivityRepository';
import { activitySentence, activityFieldName, activityRecord } from '@/lib/business-os/activityText';
import { supabaseServer } from '@/lib/supabaseServer';
import { deleteContact, ContactHoldsMoneyError } from '@/lib/services/ContactLifecycleService';

const logger = createLogger({ module: 'CRMContactAPI' });
const auditTrail = AuditTrailService.getInstance();

// Validation schema
// Note: stage accepts any string since stages are dynamic from crm_pipeline_stages table
const updateContactSchema = z.object({
  first_name: z.string().optional(),
  last_name: z.string().optional(),
  /**
   * An empty string is "no email", and must be accepted.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * `z.string().email()` REJECTS `''`, and the drawer sends every field on every
   * save — so a contact with no email address could not be saved AT ALL. The
   * whole PUT came back `400 Invalid input`, and the phone number, the stage and
   * the notes went with it.
   *
   * It hit exactly the contacts most likely to need editing: a lead captured
   * from a booking or a call has a phone number and no email. The owner typed a
   * phone number, pressed save, was told "Invalid input" — about a field they
   * had not touched — and the number was gone on reopen.
   *
   * `emptiableEmail` rather than `blankAsAbsent`, because on an UPDATE an empty
   * box is also how an owner removes an address they no longer have. Blank as
   * absent would leave the old one in place and say nothing.
   * ───────────────────────────────────────────────────────────────────────────
   */
  email: emptiableEmail().optional(),
  phone: z.string().optional(),
  /*
   * Blank means "not set", not "too short".
   *
   * The drawer seeds `source: contact.source || ''`, so every contact without a
   * source posted an empty string against `.min(1)` and failed the same way the
   * email did. `stage` carries the same rule and the same risk.
   */
  stage: blankAsAbsent(z.string().min(1).max(50).optional()),
  source: blankAsAbsent(z.string().min(1).max(50).optional()),
  tags: z.array(z.string()).optional(),
  custom_fields: z.record(z.any()).optional(),
  /**
   * "Deactivate this contact", from the drawer.
   *
   * NOT a column. `crm_contacts` has no `is_active`, and nothing else in the
   * product has ever read one — this field was declared nowhere, so Zod stripped
   * it, the repository ran `.update({})`, PostgREST matched zero rows and
   * `.single()` turned that into a 500. The button had never once worked.
   *
   * What deactivating a contact MEANS is already modelled: the pipeline carries
   * a stage typed `past_client` or `archived`, and moving them there is the
   * business's own way of saying the relationship is over. So this is read as an
   * intent and resolved into a stage below, rather than being given a column of
   * its own that every contact query would then have to learn to filter.
   *
   * `true` is the same intent in reverse, and it is one the drawer could not
   * express: the footer offered Deactivate to everybody, including people who
   * were already deactivated, and pressing it moved them to the stage they were
   * standing in. There was no way back short of picking a stage by hand.
   */
  is_active: z.boolean().optional()
});

export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  const requestLogger = logger.child({ correlationId });

  try {
    // 1. Authenticate
    const user = await getUser();
    if (!user) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized' },
        { status: 401 }
      );
    }

    const { id } = params;
    requestLogger.info({ userId: user.id, contactId: id }, 'Getting CRM contact');

    // 2. Get contact
    const result = await crmContactRepository.findById(id, user.id);

    if (result.error) {
      requestLogger.error({ err: result.error, contactId: id, userId: user.id }, 'Failed to get contact');
      return NextResponse.json(
        { success: false, error: 'Contact not found' },
        { status: 404 }
      );
    }

    // 3. Return success
    return NextResponse.json({
      success: true,
      contact: result.data
    });

  } catch (error) {
    requestLogger.error({ err: error }, 'Request failed');
    return NextResponse.json(
      {
        success: false,
        error: 'Internal server error',
        details: process.env.NODE_ENV === 'development' ? (error as Error).message : undefined
      },
      { status: 500 }
    );
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  const requestLogger = logger.child({ correlationId });

  try {
    // 1. Authenticate
    const user = await getUser();
    if (!user) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized' },
        { status: 401 }
      );
    }

    // 2. Validate input
    const { id } = params;
    const body = await request.json();
    const validated = updateContactSchema.parse(body);

    requestLogger.info({ userId: user.id, contactId: id }, 'Updating CRM contact');

    /*
     * Resolve "deactivate" into the stage that means it.
     *
     * By TYPE, never by key: pipelines are generated per business during
     * onboarding, so the stage is called `inactive` for one and `closed_lost`
     * or something Hebrew for the next. `past_client` first — the relationship
     * ended — then `archived`, and the earliest of either by position.
     */
    const { is_active, ...fields } = validated;
    const updates: CRMContactUpdate = { ...fields };

    if (is_active !== undefined) {
      /*
       * Both directions resolve by TYPE, for the same reason: the stage that
       * means "no longer a client" and the stage that means "a client again"
       * are named differently in every pipeline.
       *
       * Reactivating targets the business's PRIMARY CLIENT stage — someone
       * brought back is a client again, not a lead to be qualified from the
       * start. Falling back to the earliest stage that is not retired keeps a
       * pipeline without that flag working.
       */
      const { data: allStages } = await supabaseServer
        .from('crm_pipeline_stages')
        .select('stage_key, stage_type, position, is_primary_client_stage')
        .eq('user_id', user.id)
        .order('position', { ascending: true });

      const retired = allStages?.filter(s =>
        s.stage_type === 'past_client' || s.stage_type === 'archived'
      );

      const target = is_active === false
        ? (retired?.find(stage => stage.stage_type === 'past_client') ??
           retired?.find(stage => stage.stage_type === 'archived'))
        : (allStages?.find(stage => stage.is_primary_client_stage) ??
           allStages?.find(stage =>
             stage.stage_type !== 'past_client' && stage.stage_type !== 'archived'
           ));

      if (!target) {
        // Said plainly rather than failed: a business whose pipeline has no
        // closing stage has nowhere to put this person, and that is a thing to
        // fix in the pipeline, not an error in the request.
        // Which stage is missing depends on the direction, and so does what
        // the owner has to go and add.
        requestLogger.warn(
          { userId: user.id, contactId: id, isActive: is_active },
          'No stage to resolve this activation change into'
        );
        return NextResponse.json(
          {
            success: false,
            error: is_active === false
              ? 'Your pipeline has no stage for past clients. Add one, then try again.'
              : 'Your pipeline has no active stage to move this contact back into. Add one, then try again.',
          },
          { status: 400 }
        );
      }

      updates.stage = target.stage_key;
    }

    /*
     * Nothing to write is a BAD REQUEST, not a 500.
     *
     * An empty update matches no rows, and `.single()` reports that as
     * PGRST116 — which is how a field the schema quietly dropped surfaced as
     * "Failed to update contact" with a stack trace instead of "you sent me
     * nothing".
     */
    if (Object.keys(updates).length === 0) {
      return NextResponse.json(
        { success: false, error: 'Nothing to update' },
        { status: 400 }
      );
    }

    // 3. Update contact. The previous row is read first so the audit entry can
    // say what the value changed FROM — passing the request payload alone
    // records only where a field landed, which is the less useful half.
    const before = await crmContactRepository.findById(id, user.id);

    /*
     * ONE ADDRESS, ONE CONTACT — on edit as well as on create.
     *
     * POST refused a duplicate address, PUT did not: a contact created with a
     * typo could be edited onto another contact's address from the drawer, and
     * the two then shared one inbox, one booking match and one chase.
     *
     * Only when the address CHANGES. The drawer sends every field on every
     * save, so checking any address present would lock a contact that is
     * already a duplicate out of every later save, a phone fix included. A
     * change in case only (`Roni@` to `roni@`) finds this same contact, which
     * is why the match is compared by id.
     */
    const nextEmail = typeof updates.email === 'string' ? updates.email.trim() : '';
    const prevEmail = (before.data?.email ?? '').trim();
    if (nextEmail && nextEmail.toLowerCase() !== prevEmail.toLowerCase()) {
      const existing = await crmContactRepository.findByEmail(nextEmail, user.id);
      if (existing.data && existing.data.id !== id) {
        requestLogger.info({ userId: user.id, contactId: id }, 'Duplicate contact email on update');
        return NextResponse.json(
          {
            success: false,
            error: 'duplicate_email',
            existingContact: {
              id: existing.data.id,
              first_name: existing.data.first_name,
              last_name: existing.data.last_name,
              email: existing.data.email,
            },
          },
          { status: 409 }
        );
      }
    }

    const result = await crmContactRepository.update(id, user.id, updates);

    if (result.error) {
      requestLogger.error({ err: result.error, contactId: id, userId: user.id }, 'Failed to update contact');
      return NextResponse.json(
        { success: false, error: 'Failed to update contact' },
        { status: 500 }
      );
    }

    // 4. Audit log (non-blocking)
    auditTrail
      .log({
        action: 'CRM_CONTACT_UPDATED',
        userId: user.id,
        entityType: 'crm_contact',
        entityId: id,
        resourceName: `${result.data!.first_name || ''} ${result.data!.last_name || ''}`.trim() || result.data!.email || 'Contact',
        // A real before/after diff where the previous row could be read; the
        // submitted values alone when it could not.
        // updated_at moves on every write, so it would appear in every entry
        // and say nothing.
        changes: (before.data
          ? generateDiff(before.data, result.data!, { ignoreFields: ['updated_at'] })
          : updates) ?? undefined,
        request
      })
      .catch(err => requestLogger.error({ err }, 'Audit failed'));

    /*
     * The change, on the contact's own timeline.
     *
     * The audit trail already recorded a before/after diff, but the audit trail
     * is a compliance log nobody opens day to day — so an owner asking "when did
     * this number change, and what was it?" had nowhere to look. The same diff
     * belongs where they are already standing.
     *
     * Only fields a person would recognise, and only when something actually
     * changed: a save that altered nothing writes no row, or the timeline fills
     * with entries recording that somebody pressed Save.
     */
    const { data: ownerProfile } = await supabaseServer
      .from('business_profiles')
      .select('language')
      .eq('user_id', user.id)
      .maybeSingle();
    const ownerLocale = ownerProfile?.language || 'en';

    if (before.data && result.data) {
      const diff = generateDiff(before.data, result.data, { ignoreFields: ['updated_at'] });
      const VISIBLE_FIELDS = ['first_name', 'last_name', 'email', 'phone', 'stage', 'source', 'company', 'notes'];
      const shown = Object.entries(diff || {}).filter(([field]) => VISIBLE_FIELDS.includes(field));

      if (shown.length > 0) {
        const isStageMove = shown.some(([field]) => field === 'stage');
        const fieldList = shown
          .map(([field]) => activityFieldName(field, ownerLocale))
          .join(', ');

        crmActivityRepository.create({
          user_id: user.id,
          contact_id: id,
          // `stage` moving is its own event — it is the one field that means
          // something changed about the relationship, not about the record.
          activity_type: isStageMove ? 'stage_changed' : 'contact_updated',
          // Written in the business's language now; the diff rides along in
          // `description` so the row can open to show what each value was
          // before. The sentence lives in `title`, which is NOT NULL.
          title: activitySentence(
            isStageMove ? 'stage_changed' : 'contact_updated',
            { fields: fieldList },
            ownerLocale
          ),
          description: JSON.stringify({
            kind: 'contact_updated',
            changes: Object.fromEntries(shown),
          }),
          auto_logged: true,
          source_capability: 'crm',
          source_entity_id: id,
        }).catch(err => requestLogger.warn({ err }, 'Contact-change activity logging failed (non-blocking)'));
      }
    }

    // 5. Return success
    requestLogger.info({ contactId: id, userId: user.id }, 'Contact updated successfully');
    return NextResponse.json({
      success: true,
      contact: result.data
    });

  } catch (error) {
    if (error instanceof z.ZodError) {
      requestLogger.warn({ err: error }, 'Validation error');
      return NextResponse.json(
        {
          success: false,
          error: 'Invalid input',
          details: process.env.NODE_ENV === 'development' ? error.errors : undefined
        },
        { status: 400 }
      );
    }

    requestLogger.error({ err: error }, 'Request failed');
    return NextResponse.json(
      {
        success: false,
        error: 'Internal server error',
        details: process.env.NODE_ENV === 'development' ? (error as Error).message : undefined
      },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  const requestLogger = logger.child({ correlationId });

  try {
    // 1. Authenticate
    const user = await getUser();
    if (!user) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized' },
        { status: 401 }
      );
    }

    const { id } = params;
    requestLogger.info({ userId: user.id, contactId: id }, 'Deleting CRM contact');

    // 2. Get contact first for audit log
    const contact = await crmContactRepository.findById(id, user.id);

    /*
     * 3. Delete the contact AND the bookings that stand in its way.
     *
     * This was `crmContactRepository.delete`, and it returned 500 for anybody
     * who had ever booked: a NOT NULL `contact_id` on `scheduling_bookings`
     * against a foreign key that sets it NULL. `ContactLifecycleService` owns
     * the whole move now — see its header for the two migrations that
     * disagreed — and refuses outright when the client has been paid.
     */
    const result = await deleteContact({
      contactId: id,
      userId: user.id,
      sender: 'owner',
      request,
      logger: requestLogger,
    });

    /*
     * Money is a refusal, not a failure. 409 with the reason, so the drawer can
     * say what is holding it instead of "Failed to delete contact" — which is
     * what it said for weeks while the real answer was sitting in the server
     * log.
     */
    if (result.error instanceof ContactHoldsMoneyError) {
      requestLogger.info(
        { contactId: id, userId: user.id, held: result.error.heldAmount },
        'Contact delete refused: payments recorded'
      );
      return NextResponse.json(
        {
          success: false,
          code: 'contact_holds_money',
          error: result.error.message,
          held: result.error.heldAmount,
          bookingCount: result.error.bookingCount,
          invoiceNumbers: result.error.invoiceNumbers,
        },
        { status: 409 }
      );
    }

    if (result.error) {
      requestLogger.error({ err: result.error, contactId: id, userId: user.id }, 'Failed to delete contact');
      return NextResponse.json(
        {
          success: false,
          error: 'Failed to delete contact',
          details: process.env.NODE_ENV === 'development' ? result.error.message : undefined,
        },
        { status: 500 }
      );
    }

    // 4. Audit log (non-blocking)
    if (contact.data) {
      auditTrail
        .log({
          action: 'CRM_CONTACT_DELETED',
          userId: user.id,
          entityType: 'crm_contact',
          entityId: id,
          resourceName: `${contact.data.first_name || ''} ${contact.data.last_name || ''}`.trim() || contact.data.email || 'Contact',
          request
        })
        .catch(err => requestLogger.error({ err }, 'Audit failed'));
    }

    // 5. Return success
    requestLogger.info({ contactId: id, userId: user.id }, 'Contact deleted successfully');
    return NextResponse.json({
      success: true,
      message: 'Contact deleted'
    });

  } catch (error) {
    requestLogger.error({ err: error }, 'Request failed');
    return NextResponse.json(
      {
        success: false,
        error: 'Internal server error',
        details: process.env.NODE_ENV === 'development' ? (error as Error).message : undefined
      },
      { status: 500 }
    );
  }
}
