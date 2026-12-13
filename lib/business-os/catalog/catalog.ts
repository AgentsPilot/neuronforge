/**
 * Business Catalog — semantic layer (hand-authored)
 *
 * This declares WHAT the platform may see and do. It is deliberately the only
 * hand-written half; the physical column truth is introspected into
 * `catalog.generated.ts`, and `index.ts` fails loudly when the two disagree.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THIS IS SHARED PLATFORM INFRASTRUCTURE, NOT CHAT CODE.
 *
 * Three consumers read from this one catalog:
 *
 *   1. The chat AI worker  — natural language → BizQL plan → compiler.
 *   2. The insight detectors (`lib/business-os/insight/detectors/`) — today each
 *      of ~29 detectors hand-writes its own Supabase query and its own
 *      `.eq('user_id', …)`. That is 29 chances to forget the only tenant
 *      boundary the product has.
 *   3. The automation kernel (`lib/business-os/insight/kernel/`) — a standing
 *      automation becomes a stored BizQL query plus an action, rather than a
 *      bespoke hand-written process.
 *
 * Because all three share this file, a fact is stated ONCE. "Which invoice
 * statuses count as unpaid" is currently written in at least three places
 * (CashArAgingDetector, semantic-schema.ts, and the v2 chat prompt) and they can
 * drift. Here it is `semanticTerms.open` on `invoices.status`, and everything
 * downstream inherits it.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * HOW TO ADD A CAPABILITY
 * Add a field, a derived field, a relation, or an action — never a code path.
 * If a new user scenario seems to need a new branch somewhere, the missing
 * generalisation is almost certainly one of those four things.
 */

import type { SemanticCatalog } from './catalog.schema';

export const SEMANTIC_CATALOG: SemanticCatalog = {
  // ===========================================================================
  // CONTACTS
  // ===========================================================================
  contacts: {
    meaning:
      'the people this business deals with — clients, leads, enquiries, customers, everyone ' +
      'on the list whether they have ever bought anything or not',
    table: 'crm_contacts',
    labels: {
      one: { en: 'contact', he: 'איש קשר', es: 'contacto' },
      many: { en: 'contacts', he: 'אנשי קשר', es: 'contactos' },
    },
    aliases: ['clients', 'customers', 'לקוחות', 'clientes'],
    userScope: { kind: 'column', column: 'user_id' },
    labelField: ['first_name', 'last_name'],
    displayFields: ['first_name', 'last_name', 'email', 'phone', 'stage'],
    searchableFields: ['first_name', 'last_name', 'email', 'phone'],
    defaultLimit: 50,
    maxLimit: 500,

    fields: {
      id: { column: 'id', type: 'uuid', labels: { en: 'ID', he: 'מזהה', es: 'ID' } },
      first_name: {
        column: 'first_name',
        type: 'string',
        labels: { en: 'first name', he: 'שם פרטי', es: 'nombre' },
        writable: true,
      },
      last_name: {
        column: 'last_name',
        type: 'string',
        labels: { en: 'last name', he: 'שם משפחה', es: 'apellido' },
        writable: true,
      },
      email: {
        column: 'email',
        type: 'string',
        format: 'email',
        labels: { en: 'email', he: 'אימייל', es: 'correo' },
        writable: true,
      },
      phone: {
        column: 'phone',
        type: 'string',
        format: 'phone',
        labels: { en: 'phone', he: 'טלפון', es: 'teléfono' },
        writable: true,
      },
      /**
       * NOT a fixed enum. The column comment says it references
       * `crm_pipeline_stages.stage_key` and is configured per user during
       * onboarding. Every prior registry hardcoded a list here and was wrong:
       * chat-v3 declared ['active','inactive','lead'] against a column that
       * isn't even called `status`. Resolve at runtime, per user.
       */
      stage: {
        column: 'stage',
        type: 'enum',
        format: 'enum',
        labels: { en: 'stage', he: 'שלב', es: 'etapa' },
        writable: true,
        enumSource: {
          table: 'crm_pipeline_stages',
          valueColumn: 'stage_key',
          scopedToUser: true,
          // One record per stage, so the user's own pipeline IS the vocabulary.
          // `stage_label` is what they see in their own language and `position`
          // orders the funnel, which together beat any classification we could
          // invent: for a tutor, stage `family_enrolled` is labelled "לקוח"
          // (client) at position 2, so "my clients" resolves correctly with no
          // synonym table, no translation, and nothing hardcoded per vertical.
          labelColumn: 'stage_label',
          orderColumn: 'position',
          /*
           * What each of this business's stages MEANS.
           *
           * This was left off with a note saying the column did not exist and
           * declaring it would fail every stage query. That is no longer true:
           * `stage_type` is present on `crm_pipeline_stages` and carries
           * `lead | prospect | client | past_client`, and the compiler has
           * supported `semanticColumn` all along.
           *
           * It is worth turning on because label and position alone cannot
           * answer "how many NEW LEADS this week". A lead is not a label — this
           * account calls its first stage `inquiry`, labelled "פנייה" — and it
           * is not a position either, since pipelines differ in length. It is a
           * KIND, and the business has already classified its own stages into
           * these four. Without this, "leads" has to be guessed from stage keys
           * per account, which is exactly the per-vertical hardcoding the rest
           * of this declaration avoids.
           */
          semanticColumn: 'stage_type',
        },
        /*
         * The four kinds a stage can be — the stable vocabulary above every
         * business's own naming.
         *
         * These values are CLASSIFIERS, not storage values. Unlike
         * `invoices.status`, where `unpaid: ['sent','overdue']` names the
         * statuses directly, a contact's stage is whatever this business called
         * it: `inquiry` here, labelled "פנייה". The compiler translates each
         * classifier into that user's own stage keys through `semanticColumn`,
         * so `{ $semantic: 'lead' }` means the same thing on every account and
         * matches nothing hardcoded.
         *
         * Declared even though the mapping is data-driven because the term has
         * to be a known word before it can be resolved — an undeclared one is
         * refused rather than guessed, which is what stops "leads" quietly
         * matching nobody.
         */
        semanticTerms: {
          lead: ['lead'],
          prospect: ['prospect'],
          client: ['client'],
          past_client: ['past_client'],
        },
      },
      tags: {
        column: 'tags',
        type: 'string[]',
        format: 'tags',
        labels: { en: 'tags', he: 'תגיות', es: 'etiquetas' },
        writable: true,
      },
      source: {
        column: 'source',
        type: 'string',
        labels: { en: 'source', he: 'מקור', es: 'origen' },
      },
      /**
       * Lead attribution, promoted from `source_metadata` by generated columns.
       *
       * Exposed as ordinary fields because that is all it takes: the compiler
       * has no JSONB path operator, and generated columns mean it does not need
       * one. "How many leads came from Instagram" now works through the existing
       * compute/group_by path with no new code — which is exactly the property
       * the catalog design is for.
       */
      referrer_domain: {
        column: 'referrer_domain',
        type: 'string',
        labels: { en: 'came from', he: 'הגיע מ', es: 'vino de' },
      },
      utm_source: {
        column: 'utm_source',
        type: 'string',
        labels: { en: 'campaign source', he: 'מקור קמפיין', es: 'fuente de campaña' },
      },
      utm_medium: {
        column: 'utm_medium',
        type: 'string',
        labels: { en: 'campaign medium', he: 'אמצעי קמפיין', es: 'medio de campaña' },
      },
      utm_campaign: {
        column: 'utm_campaign',
        type: 'string',
        labels: { en: 'campaign', he: 'קמפיין', es: 'campaña' },
      },
      notes: {
        column: 'notes',
        type: 'string',
        labels: { en: 'notes', he: 'הערות', es: 'notas' },
        writable: true,
      },
      created_at: {
        column: 'created_at',
        type: 'datetime',
        format: 'date',
        labels: { en: 'created', he: 'נוצר', es: 'creado' },
      },
      /**
       * When this contact ENTERED its current stage.
       *
       * The field that makes "stuck" answerable. `created_at` says when they
       * arrived and `updated_at` moves on any edit, so neither can tell a lead
       * that has sat in one stage for five weeks from one that moved yesterday
       * — which is the whole of what `conv_pipeline_stuck` reports.
       *
       * Null on a contact whose stage has never changed since it was created;
       * a reader falls back to `created_at` there, and `findGaps` does exactly
       * that with its `staleFrom ?? since` rule.
       */
      stage_entered_at: {
        column: 'stage_entered_at',
        type: 'datetime',
        format: 'date',
        labels: {
          en: 'entered stage at',
          he: 'מועד הכניסה לשלב',
          es: 'fecha de entrada en la etapa',
        },
      },
      /**
       * When the row last changed — ANY change, which is what limits it.
       *
       * A note typed on a long-dormant lead moves this, so it is not a measure
       * of engagement and must not be read as one. `stage_entered_at` above is
       * the pipeline fact, and `activities.activity_date` is the contact fact.
       */
      updated_at: {
        column: 'updated_at',
        type: 'datetime',
        format: 'date',
        labels: { en: 'updated at', he: 'תאריך עדכון', es: 'fecha de actualización' },
      },
    },

    relations: {
      /* What this client has actually paid, as rows rather than a total. */
      transactions: {
        target: 'transactions',
        cardinality: 'many',
        via: { column: 'contact_id', side: 'remote' },
        labels: { en: 'payments', he: 'תשלומים', es: 'pagos' },
      },
      bookings: {
        target: 'bookings',
        cardinality: 'many',
        via: { column: 'contact_id', side: 'remote' },
        labels: { en: 'bookings', he: 'פגישות', es: 'reservas' },
      },
      invoices: {
        target: 'invoices',
        cardinality: 'many',
        via: { column: 'contact_id', side: 'remote' },
        labels: { en: 'invoices', he: 'חשבוניות', es: 'facturas' },
      },
      /*
       * Without this, "who owes me money?" could only ever traverse invoices —
       * and a client paying a course in three instalments has no invoice at all.
       * Money owed reaches a contact by two routes now, and both have to be
       * walkable from here.
       */
      installments: {
        target: 'installments',
        cardinality: 'many',
        via: { column: 'contact_id', side: 'remote' },
        labels: { en: 'plan payments', he: 'תשלומים בתוכנית', es: 'pagos del plan' },
      },
      /**
       * The quotes this client has been sent.
       *
       * Missing, and the effect was a question that could not be asked from the
       * side it is naturally asked from: "לאילו לקוחות שלחתי הצעות" — which
       * CLIENTS did I send quotes to — has no route from contacts to quotes, so
       * the planner did the only thing left and listed the quotes, naming the
       * same person three times. The reverse hop existed all along.
       */
      proposals: {
        target: 'proposals',
        cardinality: 'many',
        via: { column: 'contact_id', side: 'remote' },
        labels: { en: 'quotes', he: 'הצעות מחיר', es: 'presupuestos' },
      },
    },

    /**
     * Derived fields are the generalisation device that removes the need for
     * scenario-specific code. `has_completed_intake` turns "contacts without an
     * intake form" — previously inexpressible at ANY layer — into an ordinary
     * boolean that every operator composes with.
     */
    derived: {
      has_completed_intake: {
        type: 'boolean',
        labels: {
          en: 'completed intake form',
          he: 'מילא טופס קליטה',
          es: 'completó el formulario de admisión',
        },
        expand: {
          relation: 'bookings',
          quantifier: 'any',
          where: [{ field: 'intake_completed_at', op: 'is_not_null' }],
        },
      },
      /**
       * Whether the intake form was ever SENT to this client.
       *
       * Distinct from `has_completed_intake`, and the distinction is the whole
       * point: one is waiting on the client, the other is waiting on the owner.
       * "Who never got the form" is the owner's own to-do list, and it was
       * inexpressible — the planner had to answer it with "never completed",
       * which counts every client who was asked and has not replied.
       */
      was_sent_intake: {
        type: 'boolean',
        labels: {
          en: 'was sent the intake form',
          he: 'נשלח אליו טופס קליטה',
          es: 'se le envió el formulario de admisión',
        },
        expand: {
          relation: 'bookings',
          quantifier: 'any',
          where: [{ field: 'intake_sent_at', op: 'is_not_null' }],
        },
      },
      has_bookings: {
        type: 'boolean',
        labels: { en: 'has bookings', he: 'יש פגישות', es: 'tiene reservas' },
        expand: { relation: 'bookings', quantifier: 'any' },
      },
      /**
       * Owes money by EITHER route.
       *
       * "Who owes me money?" planned `contacts WHERE ANY(invoices: unpaid)` —
       * the only route the catalog described — and answered "0 contacts" for a
       * business whose client was two ₪333 periods behind on a payment plan.
       * Nothing was wrong with the query; the question simply had a second
       * answer the planner could not see.
       *
       * A plan period is not an invoice: Stripe raises its own subscription
       * invoice and charges the saved card, so no `payment_invoices` row is
       * ever created. Both routes are real debt, and neither is a special case
       * of the other.
       *
       * Expressed as one boolean so the planner composes it like any other
       * field — `owes_money eq true`, negatable, combinable with a stage or a
       * date — instead of being taught which tables money hides in.
       */
      owes_money: {
        type: 'boolean',
        labels: {
          en: 'owes money',
          he: 'חייב כסף',
          es: 'debe dinero',
        },
        expand: [
          {
            relation: 'invoices',
            quantifier: 'any',
            where: [{ field: 'status', op: 'eq', value: { $semantic: 'unpaid' } }],
          },
          {
            relation: 'installments',
            quantifier: 'any',
            where: [{ field: 'status', op: 'eq', value: { $semantic: 'unpaid' } }],
          },
        ],
      },
    },

    actions: {
      create: {
        labels: { en: 'add contact', he: 'הוסף איש קשר', es: 'añadir contacto' },
        risk: 'create',
        requiresConfirmation: true,
        requiredFields: ['first_name'],
        optionalFields: ['last_name', 'email', 'phone', 'stage', 'tags', 'notes'],
      },
      update: {
        labels: { en: 'update contact', he: 'עדכן איש קשר', es: 'actualizar contacto' },
        risk: 'update',
        requiresConfirmation: false,
      },
      delete: {
        labels: { en: 'delete contact', he: 'מחק איש קשר', es: 'eliminar contacto' },
        risk: 'delete',
        requiresConfirmation: true,
        // Deliberately never bulk: deleting a contact cascades to its bookings.
        allowBulk: false,
      },
      /**
       * "What does Dana owe, and what has she paid?"
       *
       * ─────────────────────────────────────────────────────────────────────
       * The data behind a statement, for one client: the open invoices as a
       * list of items, the payments received, and totals for each — per
       * currency, because adding ILS to USD invents a number.
       *
       * A capability rather than four calls the caller stitches together,
       * because stitching requires knowing which statuses count as open, that
       * money reaches a contact through invoices AND transactions, and that the
       * currencies must stay apart. Each of those, got wrong, produces a
       * plausible-looking figure in an email chasing a client for money.
       *
       * `risk: 'read'` and no confirmation: it assembles and returns. Saying
       * anything to the client is a separate `send`, which keeps its own gate.
       * ─────────────────────────────────────────────────────────────────────
       */
      statement: {
        labels: {
          en: 'get what a client owes and has paid (open invoices and payments)',
          he: 'מה הלקוח חייב ומה שילם (חשבוניות פתוחות ותשלומים)',
          es: 'qué debe y qué ha pagado un cliente (facturas abiertas y pagos)',
        },
        risk: 'read',
        requiresConfirmation: false,
        // Returns a report about the contact; writes nothing to the row.
        writesRow: false,
      },
      /**
       * Outbound email to a contact.
       *
       * This is what completes "find everyone without an intake form and send it
       * to them". Bulk is permitted because that scenario is the whole point —
       * but capped at 100, confirmed every time, and never reversible, which is
       * why the fan-out executor layers idempotency and a daily quota on top.
       *
       * The body here is whatever the OWNER types, which makes this the widest
       * marketing path in the product. The cap is not what makes it safe: the
       * consent gate is. `ForEachExecutor` drops recipients with no recorded
       * opt-in before the preview, and `sendEmail` refuses them again at the
       * transport. Raising or lowering this number changes reach, not lawfulness.
       */
      /**
       * Send the booking invite — the SAME email the enquiry chaser sends.
       *
       * ───────────────────────────────────────────────────────────────────────
       * WHY THIS EXISTS BESIDE `send`, RATHER THAN BEING IT
       *
       * `send` composes a message out of whatever subject and body the caller
       * supplies, wrapped in branding. That is the right shape for "email this
       * client about X" and the wrong shape for a follow-up: there is nothing
       * to click. The booking URL, the greeting, the subject and the language
       * all live in `booking-invite`, the template `sendBookingLink` has been
       * using since it shipped, and rebuilding any of that from a caller's
       * strings is four chances to get it wrong — starting with a model
       * inventing a URL.
       *
       * So this one takes the LINE, not the letter. `personalLine` is a slot
       * the template already has, and the template keeps everything else.
       *
       * It exists because an automation agent cannot call a function: the plan
       * language reaches actions and nothing else. The capability was already
       * written; what was missing was a door onto it.
       * ───────────────────────────────────────────────────────────────────────
       */
      /*
       * File an enquiry that arrived as an email.
       *
       * ───────────────────────────────────────────────────────────────────────
       * THE DOOR THE MAILBOX CHANNEL SHOULD ALWAYS HAVE COME THROUGH.
       *
       * The mailbox agents called `crm.capture_enquiry` — the CRM plugin — to
       * file what they found. That worked, and it went around the front door:
       * the `business-os` plugin is the channel between the execution layer and
       * this business's data, and it is what carries tenant scoping through
       * `connection.user_id`. A second plugin reaching the same records is a
       * second answer to "who may touch this account".
       *
       * The logic is not duplicated. Both doors open onto the same
       * `captureEnquiryFromEmail`, which is Business OS code and always was —
       * the CRM plugin was only ever a delivery channel for it. So this is a
       * door, not a reimplementation, which is the fourth time this has been
       * the fix (see `contacts.invite`, `invoices.remind`, `proposals.remind`).
       *
       * `needsTarget: false` because there is no row yet: that is the point.
       * The enquiry is a message, and what it produces is the contact.
       * ───────────────────────────────────────────────────────────────────────
       */
      send_portal_door: {
        /*
         * THE DOOR LIST IS IN THE LABEL, AND IT HAS TO BE.
         *
         * `req=contact_id+door` told the planner that `door` is required and
         * nothing about it being a CLOSED list, because an action parameter is
         * not a catalog field and has nowhere to declare enum values. For as
         * long as the `a:` line was keys only that cost nothing — nobody found
         * this action. The moment labels were rendered, "שלח לטל עומר את טופס
         * הקליטה" planned it with `door: "טופס קליטה"`, free text where one of
         * seven tokens belongs.
         *
         * `COPY[data.door]` is undefined for an invented door, so nothing is
         * sent — but this action is `requiresConfirmation: false` at `send`
         * risk, which makes a plan nobody reviews the wrong place to discover
         * that. Naming the values is the smallest fix that uses a mechanism
         * already here rather than adding a schema member.
         *
         * `action-labels-reach-the-prompt.test.ts` asserts every door in
         * `portal-door.ts` appears here, so the list cannot drift from the type.
         */
        labels: {
          en:
            'send a client a link to do it themselves. door is one of: ' +
            'book, reschedule, cancel, pay, intake, quote, refund',
          he:
            'שליחת קישור ללקוח לביצוע עצמי. door הוא אחד מתוך: ' +
            'book, reschedule, cancel, pay, intake, quote, refund',
          es:
            'enviar al cliente un enlace para hacerlo por su cuenta. door es uno de: ' +
            'book, reschedule, cancel, pay, intake, quote, refund',
        },
        /*
         * ─────────────────────────────────────────────────────────────────────
         * `send`, AND THE ONLY SEND A MAILBOX AGENT HAS.
         *
         * What makes it safe is not the risk level — it is that this action
         * cannot carry a message. It takes a DOOR, from a closed list, and the
         * words come from a table in `portal-door.ts` with no free-text field.
         * The agent chooses where to point; it cannot choose what to say.
         *
         * A door is a page where the CLIENT decides: a booking link does not
         * book, a reschedule link does not reschedule, a refund form does not
         * refund. Misread the message and they get a door they do not walk
         * through — recoverable, and nothing was promised. An ANSWER — a price,
         * a time, an availability — stays a draft for the owner to send.
         * ─────────────────────────────────────────────────────────────────────
         */
        risk: 'send',
        /*
         * No confirmation, for the same reason `capture_enquiry` has none: a
         * mailbox agent runs on a schedule with nobody watching, and a prompt
         * nobody is there to answer is a feature that never runs.
         *
         * And no second switch either. Six of the nine catalogue agents
         * already email clients unprompted and none has one; the control they
         * share is install and pause. A door is the weakest send of the lot —
         * a link the client chooses whether to open — so gating it alone would
         * be an inconsistency dressed as caution. What keeps it safe is the
         * closed door list and the copy table, not permission.
         */
        requiresConfirmation: false,
        /* It writes no column of `crm_contacts`: it sends, logs, and records
           that the door went. */
        writesRow: false,
        needsTarget: false,
        /*
         * `door` is required and closed. Everything else is optional because
         * it can be resolved: the booking from the contact's most recent one,
         * the thread from nothing (a portal-raised request has no conversation).
         */
        requiredFields: ['contact_id', 'door'],
        optionalFields: ['booking_id', 'thread_id'],
      },

      capture_enquiry: {
        labels: {
          en: 'file an enquiry that arrived by email',
          he: 'תיוק פנייה שהתקבלה במייל',
          es: 'registrar una consulta recibida por correo',
        },
        /*
         * `write`, not `send`: it files a contact and an activity and sends
         * nobody anything. The unanswered-enquiry chaser is what writes to the
         * person, fifteen minutes later, and that is its own action.
         */
        risk: 'write',
        /*
         * No confirmation. A mailbox agent runs on a schedule with nobody
         * watching, and filing a lead is the least destructive thing the
         * platform does — the alternative is an enquiry nobody ever sees.
         */
        requiresConfirmation: false,
        /* The fields below are an email, not columns of `crm_contacts`. */
        writesRow: false,
        needsTarget: false,
        /*
         * Nothing required, deliberately.
         *
         * Outlook returns ONE body per message — `body` for text, `html` for
         * HTML, never both — so the plan passes both and one arrives as an
         * unresolved reference. Requiring either would refuse half the
         * messages; the handler reads what it was given and files nothing when
         * it cannot find an address verbatim, which is the safe outcome.
         */
        requiredFields: [],
        optionalFields: [],
      },

      /*
       * Tell the OWNER about a new enquiry the mailbox agent just filed.
       *
       * ───────────────────────────────────────────────────────────────────────
       * Learning Loop Phase A, A4. Website leads email the owner an alert; a
       * stranger's email, filed by the receptionist, did not. This is the door
       * the receptionist plans call right after they file one.
       *
       * `write`, not `send`: it reaches nobody but the owner (risk tier
       * "changes data, reaches nobody" on the client side). ALERT ONLY: it
       * asks no model and queues no invite, because the platform never writes
       * first to a stranger who emailed in (SA C-9, owner decision OQ-14).
       *
       * One alert per person: the handler claims it first, as a
       * `lead_alert_sent` activity, across every contact with the address.
       * ───────────────────────────────────────────────────────────────────────
       */
      alert_owner_of_enquiry: {
        labels: {
          en: 'tell the owner about a new email enquiry',
          he: 'התראה לעסק על פנייה חדשה במייל',
          es: 'avisar al dueño de una nueva consulta por email',
        },
        risk: 'write',
        /* No confirmation, for the reason `capture_enquiry` has none: a mailbox
           agent runs on a schedule with nobody there to answer a prompt. */
        requiresConfirmation: false,
        /* It writes no column of `crm_contacts`: it records the alert and sends
           one email to the owner's own address. */
        writesRow: false,
        needsTarget: false,
        /*
         * Optional, deliberately: a plan reference that did not resolve must
         * come back as a skip the run can read, never as a refused step that
         * marks the whole run failed.
         */
        requiredFields: [],
        optionalFields: ['contact_id'],
      },

      invite: {
        /*
         * THE WORD AN OWNER ACTUALLY USES IS "LINK".
         *
         * Measured 2026-12-10: "envía a Tal Omer un enlace para reservar" and
         * "send Tal Omer a link to book a time" both reached for a `links`
         * entity — the tracking-link table — and one of them invented a
         * relation `links.contact` to hang the client off. This action IS that
         * capability: it sends the booking-invite email, whose whole content is
         * a link to the owner's diary.
         *
         * Once the `a:` line started rendering labels, the label became the
         * thing the model matches on, and "invitación"/"הזמנה" is not what
         * anybody types. So the label now says both — the link and the invite.
         * Preferring to make the right door findable over adding a new one.
         */
        labels: {
          en: 'send a link to book a time: a booking invite',
          he: 'שליחת קישור לקביעת תור, הזמנה לקבוע פגישה',
          es: 'enviar un enlace para reservar: una invitación a reservar',
        },
        risk: 'send',
        requiresConfirmation: true,
        writesRow: false,
        /*
         * Nothing required. An invite with no opening line is exactly what the
         * chaser sends today — `personalLine` renders nothing when absent —
         * so the bare call is already a complete, reviewed email.
         */
        requiredFields: [],
        allowBulk: true,
        /*
         * Half of `send`'s hundred. This one writes to people who have not
         * answered, which is the kind of list that turns into a complaint
         * faster than a list of people who asked for something.
         */
        maxFanout: 50,
      },

      send: {
        labels: { en: 'send an email', he: 'שלח אימייל', es: 'enviar un correo' },
        risk: 'send',
        requiresConfirmation: true,
        // subject/body are the message, not columns of crm_contacts.
        writesRow: false,
        // What the USER must supply, not what the row holds.
        //
        // This said `['email']` — the contact's own address, which the executor
        // reads from the row and the user never types. Nothing asked for the
        // words, so "email Ofir" could reach the sender with no subject and no
        // body. A send's required fields are its message.
        requiredFields: ['subject', 'body'],
        allowBulk: true,
        maxFanout: 100,
      },
    },
  },

  // ===========================================================================
  // INVOICES
  // ===========================================================================
  invoices: {
    /*
     * The second clause is what makes "how much does he owe" answerable.
     *
     * `contacts.owes_money` carries the label "חייב כסף", so "who owes me money"
     * correctly finds the PEOPLE. The amount lives here, and nothing said so —
     * asked "כמה הוא חייב" the planner had no entity for a debt and reached for
     * transactions, which is money RECEIVED: the opposite of what was asked.
     */
    meaning:
      'money BILLED to clients — raised, whether or not it has been paid. ' +
      'The unpaid ones are ONE of the two things a client owes: the other is their unpaid ' +
      'plan payments (installments), which are never invoiced. "How much do they owe" is ' +
      'both totalled together — sum each and add them with {= s1.value + s2.value } — and ' +
      'a business that sells in instalments has nothing at all on this route.',
    table: 'payment_invoices',
    labels: {
      one: { en: 'invoice', he: 'חשבונית', es: 'factura' },
      many: { en: 'invoices', he: 'חשבוניות', es: 'facturas' },
    },
    aliases: ['bills', 'debt', 'owed', 'חשבונות', 'חוב', 'חובות', 'cuentas', 'deuda'],
    userScope: { kind: 'column', column: 'user_id' },
    labelField: 'invoice_number',
    // No `currency`: the amount is formatted with its own symbol, so a separate
    // "currency: ILS" line repeated it in the one form the reader cannot use.
    displayFields: ['invoice_number', 'amount', 'status', 'due_date'],
    displayRelations: ['contact'],
    searchableFields: ['invoice_number', 'client_name', 'client_email'],
    defaultLimit: 50,
    maxLimit: 500,

    fields: {
      id: { column: 'id', type: 'uuid', labels: { en: 'ID', he: 'מזהה', es: 'ID' } },
      invoice_number: {
        column: 'invoice_number',
        type: 'string',
        labels: { en: 'invoice number', he: 'מספר חשבונית', es: 'número de factura' },
      },
      // Writable so an invoice can be raised FOR someone. The compiler verifies
      // the referenced row belongs to the caller before any write — see
      // assertReferencesOwned in MutateExecutor.
      contact_id: {
        column: 'contact_id',
        type: 'uuid',
        labels: { en: 'contact', he: 'איש קשר', es: 'contacto' },
        writable: true,
        references: 'contacts',
      },
      amount: {
        column: 'amount',
        type: 'money',
        format: 'money',
        labels: { en: 'amount', he: 'סכום', es: 'importe' },
        writable: true,
      },
      /**
       * NO synonym list here, deliberately.
       *
       * A user says "500 shekels", not "500 ILS" — but mapping shekels→ILS,
       * dollars→USD, שקלים→ILS, dólares→USD by hand is an unbounded, per-language
       * table, which is exactly the pattern that made the previous three chat
       * versions unmaintainable. Publishing the allowed values is enough: an LLM
       * maps "shekels" to ILS without being told.
       *
       * Rule of thumb for this file: declare FACTS (what values exist, what they
       * mean as a business rule). Never declare VOCABULARY.
       */
      currency: {
        column: 'currency',
        type: 'enum',
        format: 'enum',
        labels: { en: 'currency', he: 'מטבע', es: 'moneda' },
        enumValues: ['USD', 'EUR', 'ILS', 'GBP'],
        // Writable for the same reason as on services: an amount without a
        // currency is not an amount. "invoice Ofir 300 shekels" needs both.
        writable: true,
      },
      /**
       * The single definition of "unpaid". Previously duplicated in
       * CashArAgingDetector, semantic-schema.ts and the v2 chat prompt — three
       * copies that could drift. The planner emits the semantic term (`open`)
       * and never the storage values, which is what makes Hebrew and Spanish
       * work without a single phrasing example.
       */
      /**
       * `semanticTerms` here holds exactly ONE entry, and that is the point.
       *
       * "unpaid" is a genuine BUSINESS RULE — that money owed to you means
       * `sent` OR `overdue`, and specifically NOT `draft` (never issued) or
       * `cancelled` — and it is not something a model should have to infer,
       * because guessing wrong silently changes who gets chased for money.
       *
       * Everything the model CAN infer is left to it. `paid`, `overdue`,
       * `draft` and `cancelled` are published as plain enum values, so no
       * entries are needed for "settled", "late", "outstanding", "owed" or their
       * Hebrew and Spanish equivalents. Adding those synonyms is what produced
       * 230 dead example strings in the previous version.
       */
      status: {
        column: 'status',
        type: 'enum',
        format: 'enum',
        labels: { en: 'status', he: 'סטטוס', es: 'estado' },
        writable: true,
        // `refunded` is a real, reachable status that was never declared: a
        // refunded invoice was invisible to any status filter and rendered its
        // raw value with no label.
        //
        // `partially_refunded` is the same omission one refund later, and it
        // was hidden by a second bug: two triggers raced and the invoice always
        // ended up reading `paid`, so the value never appeared in the data for
        // anyone to notice it was undeclared. 20261088 settled the race, and
        // this is the half that keeps the chat able to see the result.
        //
        // NOTE on `writable` above: the two refund values are DERIVED. 20260828d
        // puts it plainly — `refund_status` is the authoritative field and
        // `status` is a projection of it, so a direct write of either refund
        // value is undone the next time a refund event touches the row. They are
        // declared here to be read and filtered on, not to be set. The same has
        // been true of `refunded` since it was declared; there is no per-value
        // write restriction in the catalog to express it, so it is written down.
        enumValues: [
          'draft',
          'sent',
          'paid',
          'overdue',
          'cancelled',
          'refunded',
          'partially_refunded',
        ],
        enumLabels: {
          draft: { en: 'draft', he: 'טיוטה', es: 'borrador' },
          sent: { en: 'sent', he: 'נשלחה', es: 'enviada' },
          paid: { en: 'paid', he: 'שולמה', es: 'pagada' },
          overdue: { en: 'overdue', he: 'באיחור', es: 'vencida' },
          cancelled: { en: 'cancelled', he: 'בוטלה', es: 'anulada' },
          refunded: { en: 'refunded', he: 'הוחזרה', es: 'reembolsada' },
          partially_refunded: {
            en: 'partly refunded',
            he: 'הוחזרה חלקית',
            es: 'reembolsada en parte',
          },
        },
        semanticTerms: {
          // Deliberately excludes `refunded` AND `partially_refunded`: money
          // that was paid and returned is not money still owed, and the part of
          // it that was kept is not owed either.
          unpaid: ['sent', 'overdue'],
        },
        /*
         * Asked "how much money am I owed in total?", the planner summed every
         * invoice ever raised — paid, cancelled and refunded included — and
         * reported it as money owed. No literal was wrong, so nothing objected:
         * the filter was simply absent.
         *
         * These words are read by the validator only and never reach the prompt.
         * See `semanticTermCues` in catalog.schema.ts for why that distinction
         * matters.
         */
        semanticTermCues: {
          unpaid: [
            'owed', 'owe', 'owes', 'owing', 'outstanding',
            'חייב', 'חייבת', 'חייבים', 'חוב',
            'debe', 'deben', 'adeuda', 'pendiente de pago',
          ],
        },
      },
      due_date: {
        column: 'due_date',
        type: 'date',
        format: 'date',
        labels: { en: 'due date', he: 'תאריך תשלום', es: 'fecha de vencimiento' },
        writable: true,
      },
      sent_at: {
        column: 'sent_at',
        type: 'datetime',
        format: 'date',
        labels: { en: 'sent at', he: 'נשלח ב', es: 'enviado el' },
      },
      paid_at: {
        column: 'paid_at',
        type: 'datetime',
        format: 'date',
        labels: { en: 'paid at', he: 'שולם ב', es: 'pagado el' },
      },
      client_name: {
        column: 'client_name',
        type: 'string',
        labels: { en: 'client name', he: 'שם לקוח', es: 'nombre del cliente' },
      },
      client_email: {
        column: 'client_email',
        type: 'string',
        format: 'email',
        labels: { en: 'client email', he: 'אימייל לקוח', es: 'correo del cliente' },
      },
      notes: {
        column: 'notes',
        type: 'string',
        labels: { en: 'notes', he: 'הערות', es: 'notas' },
        writable: true,
      },
      created_at: {
        column: 'created_at',
        type: 'datetime',
        format: 'date',
        labels: { en: 'created', he: 'נוצר', es: 'creado' },
      },
      // What the invoice was raised for. Both columns existed and neither was
      // declared, so an invoice could not be tied to the work behind it.
      service_id: {
        column: 'service_id',
        type: 'uuid',
        labels: { en: 'service', he: 'שירות', es: 'servicio' },
        references: 'services',
      },
      booking_id: {
        column: 'booking_id',
        type: 'uuid',
        labels: { en: 'booking', he: 'פגישה', es: 'reserva' },
        references: 'bookings',
      },
      // Never exposed to the planner: private to the business owner.
      internal_notes: {
        column: 'internal_notes',
        type: 'string',
        labels: { en: 'internal notes', he: 'הערות פנימיות', es: 'notas internas' },
        readable: false,
      },
      /**
       * How much of this invoice has been given back.
       *
       * Declared because `invoices.status`'s `unpaid` term rests on it: that
       * term excludes `refunded` AND `partially_refunded`, on the reasoning
       * that "money that was paid and returned is not money still owed, and the
       * part of it that was kept is not owed either". A reader asking how much
       * is outstanding on a partly refunded invoice needs this figure to answer
       * at all.
       *
       * In the invoice's OWN `currency`, unlike a transaction's processor fee —
       * see the warning on `transactions.processor_fee`. NULL means nothing was
       * refunded or nothing was recorded; `transactions.refund_status` is the
       * field that tells those apart for a payment.
       */
      refunded_amount: {
        column: 'refunded_amount',
        type: 'number',
        format: 'money',
        labels: { en: 'refunded amount', he: 'סכום שהוחזר', es: 'importe reembolsado' },
      },
    },

    derived: {
      /*
       * Whether any money went back on this invoice.
       *
       * `refunded_amount` lives on the PAYMENT, not on the invoice, so "which
       * invoices were refunded" meant traversing to payments and knowing which
       * column carried it. Declared here, every operator composes with it for
       * free — "unpaid invoices that were never refunded" becomes an ordinary
       * two-predicate filter.
       *
       * `succeeded` only: an attempted refund that failed returned nothing, and
       * counting it would tell a business it had given money back when it had
       * not.
       */
      was_refunded: {
        type: 'boolean',
        labels: { en: 'was refunded', he: 'הוחזר', es: 'reembolsada' },
        expand: {
          relation: 'refunds',
          quantifier: 'any',
          where: [{ field: 'status', op: 'eq', value: 'succeeded' }],
        },
      },
    },

    relations: {
      refunds: {
        target: 'refunds',
        cardinality: 'many',
        via: { column: 'invoice_id', side: 'remote' },
        labels: { en: 'refunds', he: 'זיכויים', es: 'reembolsos' },
      },
      contact: {
        target: 'contacts',
        cardinality: 'one',
        via: { column: 'contact_id', side: 'local' },
        labels: { en: 'contact', he: 'איש קשר', es: 'contacto' },
      },
      service: {
        target: 'services',
        cardinality: 'one',
        via: { column: 'service_id', side: 'local' },
        labels: { en: 'service', he: 'שירות', es: 'servicio' },
      },
      booking: {
        target: 'bookings',
        cardinality: 'one',
        via: { column: 'booking_id', side: 'local' },
        labels: { en: 'booking', he: 'פגישה', es: 'reserva' },
      },
    },

    actions: {
      /**
       * Cancel an invoice: it stands as a record but stops being owed.
       *
       * Preferred over deleting — the client may already have it, and a
       * cancelled invoice they can look up explains itself where a missing one
       * does not. Refuses an invoice that has been paid: voiding one they have
       * settled leaves money received against a cancelled document.
       */
      void: {
        labels: { en: 'cancel an invoice', he: 'בטל חשבונית', es: 'anular una factura' },
        risk: 'update',
        requiresConfirmation: true,
      },
      /**
       * Remove it entirely. Voids at the processor first, or the hosted payment
       * page outlives the row and money can arrive for a document that is gone.
       */
      delete: {
        labels: { en: 'delete an invoice', he: 'מחק חשבונית', es: 'eliminar una factura' },
        risk: 'delete',
        requiresConfirmation: true,
      },
      create: {
        labels: { en: 'create invoice', he: 'צור חשבונית', es: 'crear factura' },
        risk: 'create',
        requiresConfirmation: true,
        requiredFields: ['amount'],
        // The number is generated from the user's own sequence, never asked for.
        handlerSupplies: ['invoice_number'],
        optionalFields: ['contact_id', 'due_date', 'currency', 'notes'],
      },
      mark_paid: {
        labels: { en: 'mark as paid', he: 'סמן כשולם', es: 'marcar como pagada' },
        risk: 'update',
        requiresConfirmation: true,
      },
      /**
       * Tell a client an invoice is LATE. Not the invoice again.
       *
       * ───────────────────────────────────────────────────────────────────────
       * `send` below is `InvoiceDeliveryService`: the invoice document, its PDF
       * attached, the first time it reaches the client. Called on one they
       * already hold it sends the same bill a second time with nothing
       * explaining why — which is precisely what an invoice-chasing automation
       * built on it would do, every week, to the same people.
       *
       * This is the chase. `generateChaseInvoiceEmail`, the exact message the
       * scheduled reminder and the insight queue already send, so the three
       * routes cannot read differently to a client depending on which one
       * reached them first. It re-checks the invoice is still unpaid at the
       * last moment, because between an agent finding a row and sending it the
       * client may simply have paid.
       *
       * It exists because an agent cannot call a function: the plan language
       * reaches actions and nothing else. The capability was already written;
       * what was missing was a door onto it. Third time — see `contacts.invite`
       * and `proposals.remind`.
       * ───────────────────────────────────────────────────────────────────────
       */
      remind: {
        labels: {
          en: 'chase an unpaid invoice',
          he: 'תזכורת על חשבונית שלא שולמה',
          es: 'reclamar una factura impagada',
        },
        risk: 'send',
        requiresConfirmation: true,
        writesRow: false,
        requiredFields: [],
      },

      send: {
        labels: { en: 'send invoice', he: 'שלח חשבונית', es: 'enviar factura' },
        risk: 'send',
        requiresConfirmation: true,
        /*
         * Bulk is permitted — capped, and never without an explicit preview.
         *
         * This comment used to say bulk send is "what powers 'chase everyone
         * who owes me money'". It is not, and believing that is how the
         * automation agent came to be built on this action: `send` delivers the
         * DOCUMENT. Chasing is `remind` above.
         */
        allowBulk: true,
        maxFanout: 100,
      },
    },
  },

  /**
   * CHECKOUTS NOBODY FINISHED.
   *
   * ─────────────────────────────────────────────────────────────────────────
   * Somebody picked a service and a time, reached the payment step, and left.
   * It is NOT a booking and must never be counted as one: no hour is held, no
   * money is owed, and the person has not agreed to anything. It is the record
   * of an intention that ran out.
   *
   * It is also not a CONTACT. An attempt carries an address and a name typed
   * into a form, and no `contact_id` — most of these people have never been in
   * the CRM and inviting them in for walking away would fill it with strangers.
   * That is why consent for them is keyed on the ADDRESS, which is how
   * `marketing_consent_state` has always keyed it.
   *
   * `status` carries the whole lifecycle and is the only filter that matters:
   * `started` is still in progress, `abandoned` is the subject, and
   * `converted` is somebody who came back and booked — written by
   * `convertAttempt` the moment the booking is made, which is what takes them
   * out of every list here without anything having to remember them.
   * ─────────────────────────────────────────────────────────────────────────
   */
  /**
   * ───────────────────────────────────────────────────────────────────────────
   * A CLIENT ASKING FOR THEIR MONEY BACK.
   *
   * A REQUEST, and never a refund. `amount_requested` is what was ASKED, typed
   * by the client into a form; what actually came back is `payment_refunds` and
   * nowhere else. A card can say "they asked for ₪5,000" beside "you returned
   * ₪6,750" only because the two are kept apart.
   *
   * Nothing here moves money and nothing here may be taught to.
   * `transactions.refund` is marked `movesMoney` and refused outright on any
   * automated path, so the agent that reads this table can recommend and cannot
   * act.
   *
   * IT NAMES A BOOKING, not a payment, because that is what the person asking
   * is thinking of — "the session I cancelled", never `a876d569`. The money
   * behind it is resolved when it matters.
   * ───────────────────────────────────────────────────────────────────────────
   */
  refund_requests: {
    meaning:
      'a client ASKING for money back, and the answer they are waiting for. Not a refund: ' +
      'the money that actually came back is `refunds`. Asked "how much have I refunded", ' +
      'these are never the answer — they are what somebody wants, not what was returned.',
    table: 'refund_requests',
    labels: {
      one: { en: 'refund request', he: 'בקשת החזר', es: 'solicitud de reembolso' },
      many: { en: 'refund requests', he: 'בקשות החזר', es: 'solicitudes de reembolso' },
    },
    aliases: ['refund asks', 'money back requests', 'בקשות החזר כספי', 'solicitudes de devolución'],
    userScope: { kind: 'column', column: 'user_id' },
    labelField: 'reason',
    displayFields: ['amount_requested', 'reason', 'status', 'created_at'],
    fields: {
      id: { column: 'id', type: 'uuid', labels: { en: 'ID', he: 'מזהה', es: 'ID' } },
      contact_id: {
        column: 'contact_id',
        type: 'uuid',
        labels: { en: 'client', he: 'לקוח', es: 'cliente' },
      },
      booking_id: {
        column: 'booking_id',
        type: 'uuid',
        labels: { en: 'booking', he: 'הזמנה', es: 'reserva' },
      },
      amount_requested: {
        column: 'amount_requested',
        type: 'number',
        labels: { en: 'amount asked for', he: 'הסכום שהתבקש', es: 'importe solicitado' },
      },
      currency: {
        column: 'currency',
        type: 'string',
        labels: { en: 'currency', he: 'מטבע', es: 'moneda' },
      },
      reason: {
        column: 'reason',
        type: 'string',
        labels: { en: 'reason', he: 'סיבה', es: 'motivo' },
      },
      note: {
        column: 'note',
        type: 'string',
        labels: { en: 'what they wrote', he: 'מה שהם כתבו', es: 'lo que escribieron' },
      },
      status: {
        column: 'status',
        type: 'string',
        labels: { en: 'status', he: 'סטטוס', es: 'estado' },
        /* The agent may only move it to `awaiting_owner`. The terminal answers
           — refunded, declined, handled — are a person's to give, and the
           action's field list is what keeps it that way. */
        writable: true,
      },
      source: {
        column: 'source',
        type: 'string',
        labels: { en: 'how it arrived', he: 'איך הגיעה', es: 'cómo llegó' },
      },
      recommendation: {
        column: 'recommendation',
        type: 'string',
        labels: { en: 'recommendation', he: 'המלצה', es: 'recomendación' },
        writable: true,
      },
      recommended_amount: {
        column: 'recommended_amount',
        type: 'number',
        labels: { en: 'recommended amount', he: 'הסכום המומלץ', es: 'importe recomendado' },
        writable: true,
      },
      reasoning: {
        column: 'reasoning',
        type: 'string',
        labels: { en: 'reasoning', he: 'הנימוק', es: 'razonamiento' },
        writable: true,
      },
      assessed_at: {
        column: 'assessed_at',
        type: 'datetime',
        labels: { en: 'assessed', he: 'נבחנה', es: 'evaluada' },
        /* Stamped when the agent has looked. Null means nothing has, which is
           what the card reads to decide between showing a recommendation and
           showing the request cold. */
        writable: true,
      },
      created_at: {
        column: 'created_at',
        type: 'datetime',
        format: 'date',
        labels: { en: 'asked', he: 'תאריך הבקשה', es: 'solicitada' },
      },
      /*
       * A reply to the CLIENT, written by the agent and sent by nobody. It
       * reaches them only through the owner's own reply box, with their eyes
       * on it and a second tap.
       */
      client_message_draft: {
        column: 'client_message_draft',
        type: 'string',
        labels: { en: 'draft reply', he: 'טיוטת תשובה', es: 'borrador de respuesta' },
        writable: true,
      },
      /*
       * WHICH payment this request is about.
       *
       * Written at two moments, and the earlier one is newer. The portal form
       * now lets the client name the charge they want back, so a booking paid
       * in stages arrives already answered; the approval path still writes it
       * afterwards as the record of which charge the money actually left.
       *
       * The agent reads it to cap its recommendation at that charge rather
       * than at the booking's total, and the Needs-you card reads it to say
       * which money is being asked for.
       */
      transaction_id: {
        column: 'transaction_id',
        type: 'uuid',
        labels: { en: 'payment', he: 'תשלום', es: 'pago' },
        writable: true,
        /* Declared because it is WRITABLE: without it the executor cannot check
           that the payment being pointed at belongs to the same business, and
           an agent could aim a request at another tenant's transaction. */
        references: 'transactions',
      },
    },
    actions: {
      update: {
        labels: {
          en: 'record what a refund request needs',
          he: 'רישום מה בקשת ההחזר צריכה',
          es: 'registrar lo que necesita una solicitud de reembolso',
        },
        /*
         * `write`, not `send` and emphatically not anything that moves money.
         * The only fields an agent may set are its own opinion and the status
         * that hands the request to the owner — see `allowedFields`.
         */
        risk: 'write',
        /*
         * No confirmation. The agent runs on a schedule with nobody watching,
         * and a prompt nobody answers is a feature that never runs. What makes
         * it safe is the field list, not a dialog.
         */
        requiresConfirmation: false,
        requiredFields: [],
        /*
         * ───────────────────────────────────────────────────────────────────
         * THE FIELD LIST IS THE SAFETY PROPERTY.
         *
         * An agent may write what it THINKS and may hand the request to the
         * owner. It may not touch `amount_requested` — that is the client's
         * own words about their own money and nothing may edit it — and it may
         * not reach a terminal status. `refunded`, `declined` and `handled` are
         * answers a PERSON gives; an agent writing one would close a request
         * nobody decided.
         * ───────────────────────────────────────────────────────────────────
         */
        optionalFields: [
          'recommendation',
          'recommended_amount',
          'reasoning',
          'client_message_draft',
          'transaction_id',
          'assessed_at',
          'status',
        ],
      },
    },
  },

  abandoned_bookings: {
    meaning:
      'CHECKOUTS NOBODY FINISHED — somebody chose a service and a time, reached the payment ' +
      'step, and left without paying. Not a booking: no hour is held and no money is owed. ' +
      'Asked "how many bookings do I have", these are never part of the answer. They are ' +
      'what "people who nearly booked" means, and the share falling on ONE service is the ' +
      'useful question: several on the same service is a broken page or a price nobody will ' +
      'pay, while the same number spread across six is ordinary.',
    table: 'abandoned_bookings',
    labels: {
      one: { en: 'abandoned checkout', he: 'הזמנה שלא הושלמה', es: 'reserva sin terminar' },
      many: { en: 'abandoned checkouts', he: 'הזמנות שלא הושלמו', es: 'reservas sin terminar' },
    },
    /* One flat list across the three languages, like every other entity. The
       planner matches needles against it and does not know about locales. */
    aliases: [
      'abandoned booking',
      'unfinished booking',
      'dropped checkout',
      'nearly booked',
      'הזמנה שננטשה',
      'כמעט הזמינו',
      'לא השלימו הזמנה',
      'reserva abandonada',
      'checkout abandonado',
    ],
    /* The only tenant boundary this product has: these tables are read with
       the service role, so RLS protects nothing. */
    userScope: { kind: 'column', column: 'user_id' },
    labelField: ['first_name', 'last_name'],
    displayFields: ['first_name', 'email', 'start_time', 'status'],
    defaultLimit: 50,
    fields: {
      id: { column: 'id', type: 'uuid', labels: { en: 'ID', he: 'מזהה', es: 'ID' } },
      first_name: {
        column: 'first_name',
        type: 'string',
        labels: { en: 'first name', he: 'שם פרטי', es: 'nombre' },
      },
      last_name: {
        column: 'last_name',
        type: 'string',
        labels: { en: 'last name', he: 'שם משפחה', es: 'apellido' },
      },
      email: {
        column: 'email',
        type: 'string',
        labels: { en: 'email', he: 'אימייל', es: 'correo' },
      },
      service_id: {
        column: 'service_id',
        type: 'uuid',
        labels: { en: 'service', he: 'שירות', es: 'servicio' },
      },
      start_time: {
        column: 'start_time',
        type: 'datetime',
        labels: { en: 'the time they chose', he: 'השעה שבחרו', es: 'la hora que eligieron' },
      },
      status: {
        column: 'status',
        type: 'enum',
        format: 'enum',
        labels: { en: 'status', he: 'סטטוס', es: 'estado' },
        enumValues: ['started', 'abandoned', 'converted'],
        enumLabels: {
          started: { en: 'still going', he: 'בתהליך', es: 'en curso' },
          abandoned: { en: 'abandoned', he: 'ננטשה', es: 'abandonada' },
          converted: { en: 'came back and booked', he: 'חזרו והזמינו', es: 'volvió y reservó' },
        },
      },
      /*
       * When the ONE automatic recovery was spent. The cron stamps it whether
       * or not the send landed — see `abandonedRecovery` — so an agent reading
       * "is not null" is asking "has the sweep finished with this one", which
       * is exactly the tail it is meant to work.
       */
      recovery_email_sent_at: {
        column: 'recovery_email_sent_at',
        type: 'datetime',
        labels: {
          en: 'recovery email sent',
          he: 'נשלח מייל שחזור',
          es: 'correo de recuperación enviado',
        },
      },
      created_at: {
        column: 'created_at',
        type: 'datetime',
        labels: { en: 'when they tried', he: 'מתי ניסו', es: 'cuándo lo intentaron' },
      },
    },
    relations: {
      service: {
        target: 'services',
        cardinality: 'one',
        via: { column: 'service_id', side: 'local' },
        labels: { en: 'service', he: 'שירות', es: 'servicio' },
      },
    },
    actions: {
      /**
       * Write to somebody who did not finish.
       *
       * The SAME email the twice-hourly sweep sends — one template, so a
       * client cannot tell which route reached them. Delegates to
       * `sendOneRecovery`, which re-reads the attempt and refuses one that has
       * since converted: between an agent finding a row and this running, they
       * may have come back and booked.
       *
       * Deliberately not bulk-capable. The chat has no business mailing a set
       * of people who walked away from a payment; an automation fans out from
       * its own plan, one row at a time, under the owner's stop rule.
       */
      remind: {
        labels: {
          en: 'write to someone who did not finish booking',
          he: 'פנייה למי שלא השלים הזמנה',
          es: 'escribir a quien no terminó la reserva',
        },
        risk: 'send',
        requiresConfirmation: true,
        writesRow: false,
        requiredFields: [],
      },
    },
  },

  /**
   * QUOTES — the seam between "interested" and "owes money".
   *
   * ─────────────────────────────────────────────────────────────────────────
   * A quoted service ends its client journey at a REQUEST. A proposal is what
   * the owner sends back, and what the client accepts; acceptance is what turns
   * it into an invoice or a payment plan.
   *
   * Until then it is deliberately NOT an invoice — an unaccepted offer is not
   * payable, and conflating the two would put speculative money into the
   * revenue figures. Which is exactly why the chat could not see a single quote
   * before this entry existed: "what am I waiting on", "how much is out in
   * quotes", "who never answered" and "why do people say no" had no entity to
   * resolve against, and the closest one — invoices — answers a different
   * question with a number that looks just as convincing.
   *
   * ONE TOTAL AND A DESCRIPTION. No line items: the platform does not hold what
   * the work cost, and modelling that is the first step toward becoming a
   * project-management tool.
   * ─────────────────────────────────────────────────────────────────────────
   */
  proposals: {
    meaning:
      'QUOTES sent to clients — a price offered for work, before anyone owes anything. ' +
      'Not revenue and not a debt: an open quote is money still in play. Accepting one is ' +
      'what creates the invoice or the payment plan, so "how much is out in quotes" and ' +
      '"how much did I bill" are different questions with different answers. ' +
      'A quote is REVISED by writing a new row: the old one becomes status superseded, so ' +
      'one negotiation is several rows. Counting or listing quotes means the CURRENT ' +
      'version of each — filter is_current_version true — unless the user asks for history. ' +
      'OPEN — "פתוחה", "עוד פתוחות", not yet answered — is the open term: draft, sent or ' +
      'viewed. An ACCEPTED quote is agreed work and is NOT an open quote; asked what is ' +
      'still open, answering with the accepted ones reports won work as pending. ' +
      'A quote EXISTS from the moment it is drafted and is SENT later, so "how many did ' +
      'I send" — "כמה שלחתי", "ששלחתי" — is was_sent true, never the number of quotes. ' +
      'The quote value is what was AGREED, never what is owed or what was collected: the ' +
      'money lives on its milestones (installments), one row per stage with its own ' +
      'status — so "how much is unpaid on accepted quotes" totals the unpaid ones and ' +
      '"how much have I been paid" totals the paid ones. Neither question sums this field.',
    table: 'proposals',
    /*
     * An old version is not a quote — it is a draft of one that is also here.
     *
     * "How many open quotes and what do they come to" answered "11, ₪75,850"
     * for a business with four live quotes worth ₪15,850, because four of those
     * rows were superseded versions of quotes it had already counted. Stating
     * the rule in `meaning` was not enough; the model has to remember to apply
     * it on every single question, and one miss is a wrong total presented as a
     * fact.
     *
     * So the exclusion is structural, and it is SAID — the answer line reads
     * "current versions only" — and it stands aside the moment the question
     * mentions status or the version itself, which is what keeps "show me the
     * history of that quote" working.
     */
    defaultScope: {
      unless: ['status', 'is_current_version'],
      where: [{ field: 'status', op: 'neq', value: 'superseded' }],
      labels: {
        en: 'current versions only',
        he: 'רק הגרסאות העדכניות',
        es: 'solo las versiones actuales',
      },
    },
    labels: {
      one: { en: 'quote', he: 'הצעת מחיר', es: 'presupuesto' },
      many: { en: 'quotes', he: 'הצעות מחיר', es: 'presupuestos' },
    },
    /*
     * Both names, because the product uses one and people use the other. The
     * table is `proposals`, the UI calls it a quote, and a Hebrew speaker says
     * "הצעה" more often than the full "הצעת מחיר".
     */
    aliases: [
      'proposals',
      'proposal',
      'estimates',
      'offers',
      'הצעות',
      'הצעה',
      'cotizaciones',
      'ofertas',
    ],
    userScope: { kind: 'column', column: 'user_id' },
    labelField: 'title',
    displayFields: ['title', 'total', 'status', 'valid_until'],
    displayRelations: ['contact'],
    searchableFields: ['title'],
    defaultLimit: 50,
    maxLimit: 500,

    fields: {
      id: { column: 'id', type: 'uuid', labels: { en: 'ID', he: 'מזהה', es: 'ID' } },
      title: {
        column: 'title',
        type: 'string',
        labels: { en: 'title', he: 'כותרת', es: 'título' },
        writable: true,
      },
      description: {
        column: 'description',
        type: 'string',
        labels: { en: 'description', he: 'תיאור', es: 'descripción' },
        writable: true,
      },
      // Writable so a quote can be raised FOR someone named in the request. The
      // executor checks the referenced row belongs to the caller before writing.
      contact_id: {
        column: 'contact_id',
        type: 'uuid',
        labels: { en: 'contact', he: 'איש קשר', es: 'contacto' },
        writable: true,
        references: 'contacts',
      },
      service_id: {
        column: 'service_id',
        type: 'uuid',
        labels: { en: 'service', he: 'שירות', es: 'servicio' },
        writable: true,
        references: 'services',
      },
      /**
       * The request this quote answers.
       *
       * Matching quotes to bookings by SERVICE attached every quote for a
       * service to every booking of it, so a second request from the same
       * client opened showing the first job already accepted.
       */
      /**
       * The request this quote answers.
       *
       * Writable, because the flow that matters is "the consultation is over,
       * send them a price": the quote belongs to that appointment, and one
       * raised from the chat with no booking loses the thread the drawer reads.
       * The executor checks the referenced booking belongs to the caller.
       */
      booking_id: {
        column: 'booking_id',
        type: 'uuid',
        labels: { en: 'booking', he: 'פגישה', es: 'reserva' },
        writable: true,
        references: 'bookings',
      },
      /**
       * What was AGREED, which is not what is owed.
       *
       * Labelled plainly "total" / "סכום", it read as the answer to "how much
       * is still unpaid on my accepted quotes" — and summing it gave ₪15,850,
       * the full value of four jobs, most of which had been collected. The
       * money still to come lives on the quote's milestones, one row per stage,
       * with its own status.
       *
       * Named for what it is, so the wrong sum stops looking like the right
       * one, and the meaning above points at where the outstanding figure
       * actually lives.
       */
      total: {
        column: 'total',
        type: 'money',
        format: 'money',
        labels: { en: 'quote value', he: 'סכום ההצעה', es: 'valor del presupuesto' },
        writable: true,
      },
      currency: {
        column: 'currency',
        type: 'enum',
        format: 'enum',
        labels: { en: 'currency', he: 'מטבע', es: 'moneda' },
        enumValues: ['USD', 'EUR', 'ILS', 'GBP'],
        writable: true,
      },
      /**
       * draft → sent → viewed → accepted | declined | expired | withdrawn | superseded
       *
       * `declined` is NOT terminal, and that is a business fact worth knowing:
       * most rejections are "too expensive", which the owner can answer with a
       * revision. `withdrawn` and `superseded` are the terminal ends.
       *
       * Two semantic terms, both genuine RULES rather than vocabulary:
       *
       *   open           what is still live — the owner's "what is out there".
       *                  Mirrors OPEN_PROPOSAL_STATUSES in ProposalRepository,
       *                  which is the same rule the drawer and the expiry sweep
       *                  use. A draft counts: it is work in progress, not lost.
       *   awaiting_reply what is with the CLIENT. A draft is with the owner, so
       *                  "who hasn't answered me" must exclude it — the
       *                  difference between chasing a client and chasing
       *                  yourself.
       */
      status: {
        column: 'status',
        type: 'enum',
        format: 'enum',
        labels: { en: 'status', he: 'סטטוס', es: 'estado' },
        enumValues: [
          'draft',
          'sent',
          'viewed',
          'accepted',
          'declined',
          'expired',
          'withdrawn',
          'superseded',
          'stopped',
        ],
        enumLabels: {
          draft: { en: 'draft', he: 'טיוטה', es: 'borrador' },
          /*
           * "sent, no answer yet" rather than "sent".
           *
           * A quote that was sent and then accepted is no longer in this
           * status, so labelling it plainly "sent" invites exactly the wrong
           * filter for "how many did I send" — which would answer zero for a
           * business whose quotes have all been answered. The fact people mean
           * by that question is `was_sent` below.
           */
          sent: { en: 'sent, no answer yet', he: 'נשלחה וממתינה לתשובה', es: 'enviado, sin respuesta' },
          viewed: { en: 'opened by the client', he: 'נצפתה', es: 'visto' },
          accepted: { en: 'accepted', he: 'אושרה', es: 'aceptado' },
          declined: { en: 'declined', he: 'נדחתה', es: 'rechazado' },
          expired: { en: 'expired', he: 'פגה', es: 'caducado' },
          withdrawn: { en: 'withdrawn', he: 'בוטלה', es: 'retirado' },
          superseded: { en: 'replaced by a newer version', he: 'הוחלפה בגרסה חדשה', es: 'reemplazado' },
          /*
           * "agreed, then stopped part-way" rather than "stopped".
           *
           * The word alone reads as an offer that never started. What makes this
           * status worth asking about is that the job WAS agreed and money moved
           * before it ended, which is the whole distinction from `withdrawn`.
           */
          stopped: {
            en: 'agreed, then stopped part-way',
            he: 'אושרה ונעצרה באמצע',
            es: 'aceptado y detenido a medio camino',
          },
        },
        /*
         * KEPT, on evidence rather than instinct.
         *
         * These were declared when the planner saw enum values as bare English
         * tokens, and once the Hebrew labels started rendering it looked as
         * though the terms might be competing with them — "פתוחות" was
         * resolving to `accepted` while the question `awaiting_reply` exists
         * for was answered correctly from a plain value.
         *
         * So they were removed and the same twenty Hebrew questions were run
         * again: the score went from 14/18 to 12/18, and "how many quotes does
         * David have" lost its client filter along the way. The terms are not
         * what is wrong. Restored, and the note left here so the next person
         * does not spend the same twenty calls proving it twice.
         */
        semanticTerms: {
          open: ['draft', 'sent', 'viewed'],
          awaiting_reply: ['sent', 'viewed'],
        },
      },
      /**
       * How long the price stands.
       *
       * Note that nothing SETS the `expired` status today — no sweep runs — so
       * "expired quotes" is answered by this date, not by that value:
       * `valid_until` before today AND status open. Filtering on the status
       * alone returns zero for a business with a stack of stale quotes, which
       * is the quietest kind of wrong answer.
       */
      /**
       * The proposal document the client reads before deciding.
       *
       * READ-ONLY here, and that is a deliberate refusal rather than an
       * oversight. A writable foreign key must declare what it references so
       * the executor can verify the caller owns the row being pointed at, and
       * `contact_documents` is not a catalog entity — the build rejects the
       * combination, which is exactly the guard working.
       *
       * A document is a file, not a sentence, so there is nothing for the
       * planner to fill this from anyway. The chat attaches one through the
       * attach endpoint, which carries the id in the step's `params` — outside
       * the writable-column mapping the planner can reach — and the handler
       * checks that the document belongs to this user AND to this client before
       * using it.
       */
      document_id: {
        column: 'document_id',
        type: 'uuid',
        labels: { en: 'document', he: 'מסמך', es: 'documento' },
      },
      /**
       * How acceptance turns into money.
       *
       * ─────────────────────────────────────────────────────────────────────
       * The one part of the quote builder that is not a number or a sentence,
       * and leaving it out meant a quote dictated into the chat was always a
       * single payment — so "send them a quote, 30% on signing, 40% mid-way,
       * 30% on completion" produced a demand for the whole amount at once.
       * That is not a smaller version of what was asked for; it is a different
       * agreement.
       *
       * Three shapes, and the handler validates against the SAME schema the
       * quote builder posts through, so a dictated split cannot be one the
       * form would have refused. A shape whose stages do not add up is a quote
       * that is agreed and then unbillable.
       * ─────────────────────────────────────────────────────────────────────
       */
      payment_shape: {
        column: 'payment_shape',
        type: 'json',
        labels: { en: 'how it is paid', he: 'אופן התשלום', es: 'forma de pago' },
        writable: true,
      },
      valid_until: {
        column: 'valid_until',
        type: 'date',
        format: 'date',
        labels: { en: 'valid until', he: 'בתוקף עד', es: 'válido hasta' },
        writable: true,
      },
      /**
       * Why the client said no — one of five, chosen from a list on the accept
       * page rather than typed, which is what makes "why do people say no" a
       * question with a real answer instead of a folder of free text.
       */
      decline_reason: {
        column: 'decline_reason',
        type: 'enum',
        format: 'enum',
        labels: { en: 'reason for declining', he: 'סיבת הדחייה', es: 'motivo del rechazo' },
        enumValues: ['too_expensive', 'timing', 'scope', 'chose_other', 'other'],
        enumLabels: {
          too_expensive: { en: 'too expensive', he: 'יקר מדי', es: 'demasiado caro' },
          timing: { en: 'wrong timing', he: 'לא מתאים בזמן', es: 'no es el momento' },
          scope: { en: 'wrong scope', he: 'לא מתאים בהיקף', es: 'alcance incorrecto' },
          chose_other: { en: 'chose someone else', he: 'בחר בספק אחר', es: 'eligió a otro' },
          other: { en: 'other', he: 'אחר', es: 'otro' },
        },
      },
      sent_at: {
        column: 'sent_at',
        type: 'datetime',
        format: 'date',
        labels: { en: 'sent at', he: 'נשלחה בתאריך', es: 'enviado el' },
      },
      /**
       * When the owner last pushed the expiry date out. An extension puts the
       * quote back in front of the client without re-sending it, so `sent_at`
       * keeps the original day — and anything measuring "how long has this
       * been with them" from `sent_at` alone wrote off an extended quote the
       * day it was reopened. The stalled-deals agent reads both.
       */
      extended_at: {
        column: 'extended_at',
        type: 'datetime',
        format: 'date',
        labels: { en: 'extended at', he: 'הוארכה בתאריך', es: 'extendido el' },
      },
      viewed_at: {
        column: 'viewed_at',
        type: 'datetime',
        format: 'date',
        labels: { en: 'opened at', he: 'נצפתה בתאריך', es: 'visto el' },
      },
      decided_at: {
        column: 'decided_at',
        type: 'datetime',
        format: 'date',
        labels: { en: 'answered at', he: 'הוכרעה בתאריך', es: 'respondido el' },
      },
      created_at: {
        column: 'created_at',
        type: 'datetime',
        format: 'date',
        labels: { en: 'created at', he: 'נוצרה בתאריך', es: 'creado el' },
      },
    },

    /**
     * Whether the quote ever actually left.
     *
     * ─────────────────────────────────────────────────────────────────────
     * Asked "כמה הצעות שלחתי" — how many quotes did I send — the chat answered
     * 11. Eleven is how many EXIST; eight had been sent, and three were drafts
     * that never went anywhere. Nothing in the query was wrong, and the number
     * was wrong.
     *
     * The trap is that both plausible plans fail: counting the entity gives
     * eleven, and filtering `status = sent` gives the ones sent AND still
     * unanswered, which for this business is zero. The fact people mean is
     * neither — it is `sent_at is not null`, a column whose name carries no
     * business word at all.
     *
     * So it is declared, and the planner composes it like any other boolean:
     * negatable, combinable with a date, usable in a count.
     * ─────────────────────────────────────────────────────────────────────
     */
    derived: {
      /**
       * The live version of a quote, as opposed to a superseded draft of it.
       *
       * ─────────────────────────────────────────────────────────────────────
       * A revision does not edit the quote — it writes a NEW row and retires
       * the old one, which is what makes the terms the client agreed to
       * un-rewritable. The cost is that one negotiation is several rows, and
       * asked to show the quotes that had been sent, the chat listed the same
       * job three times at three prices.
       *
       * `superseded` is set at the moment a replacement is sent, so it is the
       * exact marker: a row carrying it is an old version of a quote that still
       * exists elsewhere.
       * ─────────────────────────────────────────────────────────────────────
       */
      is_current_version: {
        type: 'boolean',
        labels: {
          en: 'is the current version',
          he: 'הגרסה העדכנית',
          es: 'es la versión actual',
        },
        expand: { quantifier: 'any', where: [{ field: 'status', op: 'neq', value: 'superseded' }] },
      },
      /**
       * A quote with money still to collect.
       *
       * The question that exposed the gap was "which of my live quotes still
       * have open milestones, and what do they come to" — a question about two
       * entities at once, which the grammar can only express by starting from
       * one of them. Declared here, it starts from the quote and every operator
       * composes with it: combine with `is_current_version`, count it, list it.
       *
       * `unpaid` is the same rule invoices and plan periods use — money owed
       * and still collectable, which excludes a cancelled stage.
       */
      has_open_payments: {
        type: 'boolean',
        labels: {
          en: 'has payments still to collect',
          he: 'יש חיובים שטרם נגבו',
          es: 'tiene cobros pendientes',
        },
        expand: {
          relation: 'milestones',
          quantifier: 'any',
          where: [{ field: 'status', op: 'in', value: { $semantic: 'unpaid' } }],
        },
      },
      was_sent: {
        type: 'boolean',
        /*
         * The Hebrew carries the ACTIVE form as well, because that is how the
         * question is asked.
         *
         * Measured: "how many quotes did I send" plans `was_sent eq true` in
         * English and no filter at all in Hebrew. The label was the passive
         * "נשלחה ללקוח" and the user says "שלחתי" — a different binyan, and the
         * model did not bridge it.
         */
        labels: {
          en: 'was sent to the client',
          he: 'נשלחה ללקוח (שלחתי)',
          es: 'fue enviado al cliente',
        },
        expand: { quantifier: 'any', where: [{ field: 'sent_at', op: 'is_not_null' }] },
      },
    },

    relations: {
      contact: {
        target: 'contacts',
        cardinality: 'one',
        via: { column: 'contact_id', side: 'local' },
        labels: { en: 'contact', he: 'איש קשר', es: 'contacto' },
      },
      service: {
        target: 'services',
        cardinality: 'one',
        via: { column: 'service_id', side: 'local' },
        labels: { en: 'service', he: 'שירות', es: 'servicio' },
      },
      booking: {
        target: 'bookings',
        cardinality: 'one',
        via: { column: 'booking_id', side: 'local' },
        labels: { en: 'request', he: 'בקשה', es: 'solicitud' },
      },
      /*
       * What acceptance PRODUCED. Declared so "which quotes turned into money"
       * is one hop rather than a guess, and so the answer can name the invoice.
       */
      invoice: {
        target: 'invoices',
        cardinality: 'one',
        via: { column: 'created_invoice_id', side: 'local' },
        labels: { en: 'invoice', he: 'חשבונית', es: 'factura' },
      },
      plan: {
        target: 'plans',
        cardinality: 'one',
        via: { column: 'created_plan_id', side: 'local' },
        labels: { en: 'payment plan', he: 'תוכנית תשלומים', es: 'plan de pagos' },
      },
      /* The stages a milestone quote was split into, once it was accepted. */
      milestones: {
        target: 'installments',
        cardinality: 'many',
        via: { column: 'proposal_id', side: 'remote' },
        labels: { en: 'milestones', he: 'אבני דרך', es: 'hitos' },
      },
    },

    actions: {
      /**
       * Draft a quote. Deliberately does NOT send it.
       *
       * Sending is a separate action because it is irreversible in the way that
       * matters: the number leaves the building and the client holds it. A
       * chat that drafts and sends in one breath removes the moment where the
       * owner reads back what they just dictated.
       */
      create: {
        labels: { en: 'draft a quote', he: 'הכן הצעת מחיר', es: 'crear un presupuesto' },
        risk: 'create',
        requiresConfirmation: true,
        requiredFields: ['contact_id', 'title', 'total'],
        /*
         * Status starts at draft, the currency falls back to the business's own,
         * and the payment shape defaults to a single payment. None of the three
         * is ever asked for — "how would you like to be paid" is a question for
         * the quote builder, not for someone dictating a price into a chat.
         */
        handlerSupplies: ['status', 'currency', 'payment_shape'],
        optionalFields: ['description', 'service_id', 'booking_id', 'valid_until', 'currency', 'payment_shape'],
      },
      /**
       * Draft it AND send it, in one instruction.
       *
       * ─────────────────────────────────────────────────────────────────────
       * The flow this exists for: the consultation just ended and the owner
       * says "send David a quote for 12,000 for the kitchen" instead of opening
       * the booking, opening the drawer and filling in the builder.
       *
       * It cannot be composed from the two actions beside it. A plan that
       * created the row in one step and sent it in the next would have to point
       * the second step at an id that does not exist until the first has run,
       * and `target.id` must be a literal row id — deliberately, because a
       * fabricated reference sails through confirmation and then acts on
       * something nobody was shown. So the two halves live in one handler.
       *
       * The moment where the owner reads back what they dictated is NOT lost:
       * this confirms like every other write, and the preview names the client,
       * the title and the amount before anything is created or sent.
       * ─────────────────────────────────────────────────────────────────────
       */
      create_and_send: {
        labels: {
          en: 'draft a quote and send it',
          he: 'הכן ושלח הצעת מחיר',
          es: 'crear y enviar un presupuesto',
        },
        risk: 'send',
        requiresConfirmation: true,
        // It makes the row, so there is nothing to point at.
        needsTarget: false,
        requiredFields: ['contact_id', 'title', 'total'],
        handlerSupplies: ['status', 'currency', 'payment_shape'],
        optionalFields: ['description', 'service_id', 'booking_id', 'valid_until', 'currency', 'payment_shape'],
      },
      /**
       * Send it, and freeze its terms.
       *
       * A conditional update from `draft`, so sending twice sends one email.
       * After this, edits create a new VERSION rather than changing what the
       * client was shown — the whole point of a quote is that the number does
       * not move after it leaves.
       */
      send: {
        labels: { en: 'send a quote', he: 'שלח הצעת מחיר', es: 'enviar un presupuesto' },
        risk: 'send',
        requiresConfirmation: true,
      },
      /**
       * Nudge a quote that is sitting unanswered.
       *
       * ───────────────────────────────────────────────────────────────────────
       * NOT `send`, and the difference is not cosmetic. `send` is the FIRST
       * send: it claims the quote from `draft`, retires the version it
       * replaces, freezes the terms and attaches the document. Called on a
       * quote the client already has, it returns `alreadySent` and does
       * nothing — so an automation built on it would chase nobody while
       * reporting success, which is the failure this codebase keeps finding.
       *
       * `sendQuoteReminder` is the other act: same quote, same terms, a short
       * note asking whether they need more time. It refuses unless the quote
       * is still `sent` or `viewed`, so an accepted or declined one is never
       * nudged.
       * ───────────────────────────────────────────────────────────────────────
       */
      remind: {
        labels: {
          en: 'nudge a quote',
          he: 'תזכורת על הצעת מחיר',
          es: 'recordar un presupuesto',
        },
        risk: 'send',
        requiresConfirmation: true,
        writesRow: false,
        requiredFields: [],
        /*
         * NOT `allowBulk`, and the reason is worth stating because it looks
         * like an oversight.
         *
         * `allowBulk` opens the BizQL `for_each` op, which is how the CHAT
         * fans a write out over a described set. Quotes are individually
         * priced, so `proposals-capability.test.ts` refuses that for every
         * action here — one number going to a list of people it was not
         * written for.
         *
         * The automation does not need it: a committed plan fans out in its own
         * `scatter_gather`, which calls this once per row with that row's id.
         * Each client gets a note about their own quote at their own price, and
         * the size of the run is bounded by the find's `limit`.
         */
      },
      /**
       * Take it off the table.
       *
       * Not a delete: the quote stands as a record of what was offered, and the
       * client may still have the email. What it stops is ACCEPTANCE — the
       * accept page only claims a proposal that is `sent` or `viewed` — so this
       * is the honest way to answer "cancel that quote, we agreed something
       * else".
       */
      withdraw: {
        labels: { en: 'withdraw a quote', he: 'בטל הצעת מחיר', es: 'retirar un presupuesto' },
        risk: 'update',
        requiresConfirmation: true,
      },
    },
  },

  /**
   * Money owed under a PAYMENT PLAN — one row per scheduled period.
   *
   * ─────────────────────────────────────────────────────────────────────────
   * The chat could not see this at all. "Who owes me money?" resolved against
   * `invoices` alone, so a business selling a ₪1,000 course as three monthly
   * payments — two still to come — was told "0 contacts". True about invoices,
   * and the wrong answer to the question that was asked.
   *
   * A plan period is NOT an invoice. Nothing is billed for it: Stripe raises
   * its own subscription invoice each period and charges the saved card, so
   * there is no `payment_invoices` row to find. The debt is real, and this
   * table is the only place it exists.
   *
   * `unpaid` means here what it means on an invoice — money owed to you — and
   * excludes `cancelled` for the same reason `draft` is excluded there: a
   * period that will never be charged is not owed.
   * ─────────────────────────────────────────────────────────────────────────
   */
  installments: {
    /* The second paragraph tells it from `transactions` — see the note on
       `transactions.meaning`. The first is unchanged: the owed-money route
       depends on it, and on `invoices.meaning` saying the same thing. */
    meaning:
      'money owed under a payment plan — one row per scheduled period, whether or not it ' +
      'has been collected. The OTHER half of what a client owes: nothing is invoiced for ' +
      'these, so an unpaid period appears on no invoice. "How much do they owe" sums the ' +
      'unpaid ones here AND the unpaid invoices, added together. ' +
      'ONE ROW IS ONE SCHEDULED PERIOD of one client\'s payment plan ' +
      '(`plan_subscriptions`), carrying the date it falls due — NOT a payment that arrived, ' +
      'which is `transactions`, and NOT the plan being sold, which is `plans`.',
    table: 'payment_plan_installments',
    /*
     * The Hebrew names both entities and one alias apart.
     *
     * `תשלום`/`תשלומים` is what a Hebrew speaker calls a PAYMENT, and it was
     * the label here as well as on `transactions` — so "כמה תשלומים יש לי"
     * named two different entities and was answered by whichever the model
     * picked. Measured, that was five failures in one sweep, in both
     * directions, and in production it is a silent wrong-entity answer with a
     * plausible number attached.
     *
     * The aliases had the same problem against `plans`: "payment plan" is the
     * OFFER (`plans`), not one scheduled row of it, and claiming it here made
     * "what is the total of my payment plans" resolve to installments.
     *
     * A collision test in __tests__ now fails if any label or alias is claimed
     * by two entities in the same language.
     */
    labels: {
      one: { en: 'installment', he: 'תשלום בתוכנית', es: 'cuota' },
      many: { en: 'installments', he: 'תשלומי תוכנית', es: 'cuotas' },
    },
    /*
     * "חיובים" and "milestones" — the two words this entity is actually called,
     * and neither was here.
     *
     * Asked "כמה חיובים נותרו ומה הסך הכולל" — how many charges are left and
     * what do they come to — the planner had no entity for a charge at all, so
     * it reached for the one noun it recognised in the sentence (הצעות) and
     * answered 11 charges of ₪30,000: the count of every quote row, and the
     * total of three drafts. Two confident numbers, neither of them about
     * charges.
     *
     * `milestone` is in the trigger's enum LABEL, which is where it belongs for
     * a reader — but entity choice is made from entity names, and a label does
     * not participate in that.
     */
    aliases: [
      'scheduled payments',
      'charges',
      'milestones',
      'תשלומים בתוכנית',
      'חיובים',
      'חיוב',
      'אבני דרך',
      'אבן דרך',
      'pagos programados',
      'cargos',
      'hitos',
    ],
    userScope: { kind: 'column', column: 'user_id' },
    labelField: 'installment_number',
    displayFields: ['installment_number', 'amount', 'due_date', 'status'],
    displayRelations: ['contact'],
    searchableFields: [],
    defaultLimit: 50,
    maxLimit: 500,

    fields: {
      id: { column: 'id', type: 'uuid', labels: { en: 'ID', he: 'מזהה', es: 'ID' } },
      contact_id: {
        column: 'contact_id',
        type: 'uuid',
        labels: { en: 'contact', he: 'איש קשר', es: 'contacto' },
        references: 'contacts',
      },
      installment_number: {
        column: 'installment_number',
        type: 'number',
        labels: { en: 'payment number', he: 'מספר תשלום', es: 'número de pago' },
      },
      amount: {
        column: 'amount',
        type: 'money',
        format: 'money',
        labels: { en: 'amount', he: 'סכום', es: 'importe' },
      },
      currency: {
        column: 'currency',
        type: 'enum',
        labels: { en: 'currency', he: 'מטבע', es: 'moneda' },
        enumValues: ['USD', 'EUR', 'ILS', 'GBP'],
      },
      due_date: {
        column: 'due_date',
        type: 'date',
        format: 'date',
        labels: { en: 'due date', he: 'תאריך תשלום', es: 'fecha de vencimiento' },
      },
      /**
       * Read-only, unlike `invoices.status`.
       *
       * A period is marked paid by the Stripe webhook when its subscription
       * invoice is paid, and cancelled when the schedule ends. Letting the chat
       * write it would let someone mark money collected that Stripe never took.
       */
      status: {
        column: 'status',
        type: 'enum',
        format: 'enum',
        labels: { en: 'status', he: 'סטטוס', es: 'estado' },
        enumValues: ['pending', 'paid', 'overdue', 'cancelled'],
        enumLabels: {
          pending: { en: 'pending', he: 'ממתין', es: 'pendiente' },
          paid: { en: 'paid', he: 'שולם', es: 'pagada' },
          overdue: { en: 'overdue', he: 'באיחור', es: 'vencida' },
          cancelled: { en: 'cancelled', he: 'בוטל', es: 'anulada' },
        },
        // The same business rule as on invoices: owed means not yet collected
        // and still collectable. `cancelled` is neither.
        semanticTerms: {
          unpaid: ['pending', 'overdue'],
        },
      },
      paid_at: {
        column: 'paid_at',
        type: 'datetime',
        format: 'date',
        labels: { en: 'paid at', he: 'שולם בתאריך', es: 'pagado el' },
      },
      /**
       * MILESTONES.
       *
       * A milestone quote is stored here, not in a table of its own: a period
       * already had an amount, a due date and a status, and what was missing
       * was a NAME for the stage and the ability to have no date until the work
       * is done.
       *
       * Undeclared, a milestone was indistinguishable from an instalment —
       * "which stages are still outstanding" listed periods by number, and the
       * ones waiting on the OWNER (nothing bills until they mark the stage
       * complete) looked identical to the ones waiting on the client's bank.
       */
      label: {
        column: 'label',
        type: 'string',
        labels: { en: 'stage', he: 'שלב', es: 'etapa' },
      },
      trigger: {
        column: 'trigger',
        type: 'enum',
        format: 'enum',
        labels: { en: 'billed by', he: 'מתי מחויב', es: 'facturado por' },
        enumValues: ['date', 'manual'],
        /*
         * The word "milestone" lives in the LABEL, not in a semantic term.
         *
         * A term mapping `milestone -> manual` would be a synonym with extra
         * steps, and this file's rule is to declare facts and let the model map
         * vocabulary from them. Saying what the value MEANS — billed when the
         * stage is done, which is precisely what a milestone is — does that
         * without spending a term, and it reads correctly on a result card too.
         */
        enumLabels: {
          date: { en: 'instalment, billed on its due date', he: 'תשלום בתאריך היעד', es: 'cuota, en su fecha' },
          manual: {
            en: 'milestone, billed when the stage is marked done',
            he: 'אבן דרך, מחויבת בסיום השלב',
            es: 'hito, se factura al completar la etapa',
          },
        },
      },
      completed_at: {
        column: 'completed_at',
        type: 'datetime',
        format: 'date',
        labels: { en: 'stage completed at', he: 'השלב הושלם בתאריך', es: 'etapa completada el' },
      },
      proposal_id: {
        column: 'proposal_id',
        type: 'uuid',
        labels: { en: 'quote', he: 'הצעת מחיר', es: 'presupuesto' },
        references: 'proposals',
      },
      /**
       * When the instalment row was created — not when it falls due.
       *
       * `due_date` is the date that matters to the client and to every chaser.
       * This one exists for windowing "plans started recently", which is what
       * `cash_revenue_at_risk` compares across periods, and confusing the two
       * dates would report a plan written in March against the month its first
       * period happens to land in.
       */
      created_at: {
        column: 'created_at',
        type: 'datetime',
        format: 'date',
        labels: { en: 'created', he: 'נוצר', es: 'creado' },
      },
      /**
       * The invoice raised for this period, where one was.
       *
       * Often absent and that is not a fault: Stripe raises its own
       * subscription invoice and charges the saved card, so a plan period
       * frequently has NO `payment_invoices` row at all. The `owes_money`
       * derived field on contacts exists for exactly this — "a client paying a
       * course in three instalments has no invoice", and asking only through
       * invoices answered "0 contacts" for a business whose client was two ₪333
       * periods behind.
       *
       * So null here means "no invoice of its own", never "nothing owed".
       */
      invoice_id: {
        column: 'invoice_id',
        type: 'uuid',
        labels: { en: 'invoice', he: 'חשבונית', es: 'factura' },
      },
      /**
       * The plan this period belongs to — the key that turns a list of periods
       * into a client's schedule.
       *
       * `ret_package_ending` needs it to see that the LAST period of a plan is
       * coming up, which is a fact about the plan and not about any one row.
       */
      payment_plan_id: {
        column: 'payment_plan_id',
        type: 'uuid',
        labels: { en: 'payment plan', he: 'תוכנית תשלום', es: 'plan de pago' },
      },
    },

    relations: {
      /**
       * WHOSE payment this is.
       *
       * ─────────────────────────────────────────────────────────────────────
       * This entity had no relations at all, and the effect was not a missing
       * convenience — it was three questions in a row answered with "I didn't
       * understand": "כמה תשלומים נשארו לדויד המלך" and both its rephrasings.
       *
       * The route from a CONTACT to their instalments has always existed
       * (`contacts.installments`), which is what makes "who owes me money"
       * work. The route back did not, so a question that starts from the person
       * and counts their payments could not be expressed at all. The planner
       * emitted the obvious plan, validation rejected it with "known relations:
       * proposal", and the repair round had nowhere to go.
       *
       * `displayRelations` on this entity has named `contact` all along, so the
       * client was silently missing from every instalment row as well — a
       * dangling reference reads as nothing rather than as an error.
       * ─────────────────────────────────────────────────────────────────────
       */
      contact: {
        target: 'contacts',
        cardinality: 'one',
        via: { column: 'contact_id', side: 'local' },
        labels: { en: 'contact', he: 'איש קשר', es: 'contacto' },
      },
      /* The offer this schedule was written from — 3 monthly payments of X. */
      plan: {
        target: 'plans',
        cardinality: 'one',
        via: { column: 'payment_plan_id', side: 'local' },
        labels: { en: 'payment plan', he: 'תוכנית תשלומים', es: 'plan de pagos' },
      },
      /* One client's sale under that offer. */
      subscription: {
        target: 'plan_subscriptions',
        cardinality: 'one',
        via: { column: 'subscription_id', side: 'local' },
        labels: { en: 'plan subscription', he: 'מנוי לתוכנית', es: 'suscripción al plan' },
      },
      /* The quote these stages were split out of. */
      proposal: {
        target: 'proposals',
        cardinality: 'one',
        via: { column: 'proposal_id', side: 'local' },
        labels: { en: 'quote', he: 'הצעת מחיר', es: 'presupuesto' },
      },
    },
  },

  // ===========================================================================
  // BOOKINGS
  // ===========================================================================
  bookings: {
    meaning: 'appointments in the diary; payment_amount is the booked value, which may never be paid',
    table: 'scheduling_bookings',
    labels: {
      one: { en: 'booking', he: 'פגישה', es: 'reserva' },
      many: { en: 'bookings', he: 'פגישות', es: 'reservas' },
    },
    /*
     * "הזמנות" — what a client BOOKS, and the word half of them use for it.
     *
     * Its absence did not read as a missing word; it read as a wrong answer.
     * Asked "הצג הזמנות שבוטלו" — show cancelled bookings — the planner could
     * not place the noun, reached for the one semantic term the status field
     * offers, and filtered on {"$semantic":"upcoming"}: two CONFIRMED bookings
     * returned under a heading asking for cancelled ones. The same sentence
     * with "פגישות" was correct, which is how a missing alias hides.
     */
    aliases: ['appointments', 'sessions', 'reservations', 'פגישות', 'תורים', 'הזמנות', 'citas'],
    userScope: { kind: 'column', column: 'user_id' },
    // A booking has no name, so its time is the only useful label. Combined with
    // the embedded contact the renderer produces "Ofir Omer (Aug 26, 1:00 PM)".
    labelField: 'start_time',
    displayFields: ['start_time', 'end_time', 'status', 'payment_status'],
    displayRelations: ['contact', 'service'],
    defaultLimit: 50,
    maxLimit: 500,

    fields: {
      id: { column: 'id', type: 'uuid', labels: { en: 'ID', he: 'מזהה', es: 'ID' } },
      // Writable so a booking can be made from the chat, and both declare what
      // they reference so every write is checked against rows this user owns —
      // a booking pointing at a stranger's contact would be a tenant leak
      // dressed as a foreign key.
      contact_id: {
        column: 'contact_id',
        type: 'uuid',
        labels: { en: 'contact', he: 'איש קשר', es: 'contacto' },
        writable: true,
        references: 'contacts',
      },
      service_id: {
        column: 'service_id',
        type: 'uuid',
        labels: { en: 'service', he: 'שירות', es: 'servicio' },
        writable: true,
        references: 'services',
      },
      start_time: {
        column: 'start_time',
        type: 'datetime',
        format: 'datetime',
        labels: { en: 'start time', he: 'שעת התחלה', es: 'hora de inicio' },
        writable: true,
      },
      end_time: {
        column: 'end_time',
        type: 'datetime',
        format: 'datetime',
        labels: { en: 'end time', he: 'שעת סיום', es: 'hora de fin' },
        writable: true,
      },
      status: {
        column: 'status',
        type: 'enum',
        format: 'enum',
        labels: { en: 'status', he: 'סטטוס', es: 'estado' },
        writable: true,
        enumValues: ['confirmed', 'cancelled', 'completed', 'no_show'],
        enumLabels: {
          confirmed: { en: 'confirmed', he: 'מאושרת', es: 'confirmada' },
          cancelled: { en: 'cancelled', he: 'בוטלה', es: 'cancelada' },
          completed: { en: 'completed', he: 'הושלמה', es: 'completada' },
          no_show: { en: 'no-show', he: 'לא הגיע', es: 'no se presentó' },
        },
        /*
         * "Done" and "missed" ARE self-describing — `completed` and `no_show`
         * say themselves, and no synonym entry earns its place.
         *
         * "Upcoming" is not, and the comment that used to stand here said it
         * was. It is not a synonym for a status at all: it is a rule spanning
         * status AND time, and published as neither, the planner filtered on
         * time alone. Asked "האם יש לי פגישות קרובות?" it answered "you have 3"
         * and listed one completed, one cancelled and one no-show — every one
         * of them in the future, none of them a meeting anyone was going to
         * attend. A day that does not exist.
         *
         * `SchedulingRepository.getUpcoming` has always paired `confirmed` with
         * a future date. That pairing simply was never published, so the model
         * had to infer it and inferred the easy half.
         *
         * Status only. The "in the future" half stays with the date filter,
         * which the planner already gets right from the relative anchors.
         */
        semanticTerms: {
          upcoming: ['confirmed'],
        },
      },
      /**
       * DID IT HAPPEN -- which `status` above no longer answers.
       *
       * ───────────────────────────────────────────────────────────────────────
       * THE DRIFT THIS SETTLES
       *
       * `status` holds the JOB: booked, called off, and -- historically --
       * `completed`. Outcomes moved to this column, and the writers moved with
       * them: `complete()` stopped writing `status: 'completed'` and
       * `markNoShow()` stopped writing `status` at all. So `status` still
       * CARRIES `completed` and `no_show` in its enum, 'completed' is still a
       * live value on old rows, and nothing writes either any more.
       *
       * Counting meetings that took place off `status = 'completed'` therefore
       * returns only history, and the figure quietly drains towards zero as the
       * old rows age out. Two detectors were measuring exactly that. The
       * question "how many appointments actually happened" is this column's.
       *
       * NO semantic term for it, deliberately. `happened -> held` is a lexical
       * restatement of a value the enum already publishes, which is the exact
       * shape `catalog-drift`'s synonym guard refuses -- and it is right to:
       * the planner can read `held` off `enumValues`. Code that needs the value
       * imports `MEETING_STATUS_HELD` from `bookingStatus.ts`, which is the one
       * definition.
       *
       * ───────────────────────────────────────────────────────────────────────
       * NULL IS A REAL VALUE AND IT IS THE COMMON ONE
       *
       * 70 of 176 live rows are unmarked, against 82 held. It means "nobody has
       * said yet", NOT "it did not happen" -- owners quote from the van and
       * rarely tick an appointment afterwards. A filter that treats absence as
       * a no reports most of a working diary as missed.
       *
       * Unmarked is deliberately NOT a semantic term: a term expands to a list
       * of values and null is not one, so it would have to be written
       * `is_null`, which is what it is.
       *
       * ───────────────────────────────────────────────────────────────────────
       * `moved` IS NOT HERE, AND THAT IS THE COLUMN'S OWN RULE
       *
       * `MEETING_STATUSES` has a fourth value, `moved`, for a superseded
       * attempt. It lives on `scheduling_meetings` only -- this table's check
       * constraint is verified live as `NULL OR held | no_show | cancelled` --
       * because a booking shows its CURRENT appointment and that is never a
       * superseded one. Declaring it here would publish a value the database
       * refuses.
       *
       * Read-only: `held` and `no_show` are written by `complete()` and
       * `markNoShow()`, which do the rest of the work the outcome implies
       * (replacement charges, make-up sessions). A bare write from the chat
       * would record the outcome and skip all of it.
       * ───────────────────────────────────────────────────────────────────────
       */
      meeting_status: {
        column: 'meeting_status',
        type: 'enum',
        format: 'enum',
        labels: { en: 'outcome', he: 'תוצאת הפגישה', es: 'resultado' },
        enumValues: ['held', 'no_show', 'cancelled'],
        enumLabels: {
          held: { en: 'took place', he: 'התקיימה', es: 'se realizó' },
          no_show: { en: 'did not turn up', he: 'לא הגיע', es: 'no se presentó' },
          cancelled: { en: 'called off', he: 'בוטלה', es: 'cancelada' },
        },
      },
      payment_status: {
        column: 'payment_status',
        type: 'enum',
        format: 'enum',
        labels: { en: 'payment status', he: 'סטטוס תשלום', es: 'estado de pago' },
        enumValues: ['pending', 'paid', 'refunded'],
        enumLabels: {
          pending: { en: 'pending', he: 'ממתין', es: 'pendiente' },
          paid: { en: 'paid', he: 'שולם', es: 'pagado' },
          refunded: { en: 'refunded', he: 'הוחזר', es: 'reembolsado' },
        },
      },
      /**
       * The column that makes `contacts.has_completed_intake` possible.
       * NOTE: the booking's client_* columns that older migrations created were
       * dropped by 20260810_remove_client_fields_and_total_amount.sql — client
       * identity now lives on the linked contact. Introspection caught that;
       * reading the migrations alone would not have.
       */
      intake_completed_at: {
        column: 'intake_completed_at',
        type: 'datetime',
        format: 'date',
        labels: { en: 'intake completed at', he: 'טופס קליטה הושלם', es: 'admisión completada' },
      },
      /**
       * When the form was ASKED FOR, which is a different fact from when it
       * came back — and the one that was missing.
       *
       * "האם יש איש קשר עם טופס קליטה שלא נשלח?" — is there a client whose
       * intake form was never sent — had nothing to resolve against: the
       * catalog declared only `intake_completed_at`, so the closest expressible
       * question was "never COMPLETED", which is a different set. The chat
       * answered "3 contacts" and listed every contact it had, and the number
       * was right only because nothing had been sent to anyone.
       */
      intake_sent_at: {
        column: 'intake_sent_at',
        type: 'datetime',
        format: 'date',
        labels: { en: 'intake form sent at', he: 'טופס קליטה נשלח', es: 'admisión enviada' },
      },
      /**
       * What the client actually wrote, for the booking being discussed.
       *
       * ───────────────────────────────────────────────────────────────────────
       * DELIBERATELY ABSENT FROM `displayFields`.
       *
       * A form is a dozen questions. Listing five bookings would print sixty
       * lines of somebody's medical history to answer "what's on this week".
       * So it is fetched only when a step SELECTS it — "what did they put on
       * their form?" — and `renderRow` shows selected fields alongside the
       * display ones for exactly this case.
       *
       * READ-ONLY, AND THE ONLY SENSIBLE SETTING. These are the client's words,
       * submitted through their own link; nothing reached through the chat has
       * any business rewriting them.
       *
       * It cannot be FILTERED on, only shown: the compiler has no jsonb path
       * predicates, so "who mentioned an injury" is still unanswerable. The
       * answers are also free text, where an equality test would miss "bad
       * knee" for "knee injury" — a search problem, not a query one.
       * ───────────────────────────────────────────────────────────────────────
       */
      intake_responses: {
        column: 'intake_responses',
        type: 'json',
        format: 'intake',
        labels: { en: 'intake answers', he: 'תשובות טופס קליטה', es: 'respuestas de admisión' },
      },
      notes: {
        column: 'notes',
        type: 'string',
        labels: { en: 'notes', he: 'הערות', es: 'notas' },
        // Writable so "book Ofir at 3, he's bringing the documents" keeps the
        // second half. `internal_notes` stays read-only — it is the owner's own
        // margin, not something a booking request should reach.
        writable: true,
      },
      payment_amount: {
        column: 'payment_amount',
        type: 'number',
        format: 'money',
        labels: { en: 'amount', he: 'סכום', es: 'importe' },
      },
      invoice_id: {
        column: 'invoice_id',
        type: 'uuid',
        labels: { en: 'invoice', he: 'חשבונית', es: 'factura' },
        references: 'invoices',
      },
      created_at: {
        column: 'created_at',
        type: 'datetime',
        format: 'date',
        labels: { en: 'created', he: 'נוצר', es: 'creado' },
      },
      internal_notes: {
        column: 'internal_notes',
        type: 'string',
        labels: { en: 'internal notes', he: 'הערות פנימיות', es: 'notas internas' },
        readable: false,
      },
      /**
       * HOW THE BOOKING GOT HERE.
       *
       * Live spread, measured 2026-12-04: manual 96, website 48, proposal 17,
       * quote_request 14, chat 1. `manual` is the one that matters most — it is
       * the owner typing a booking in themselves, which is the work the platform
       * exists to remove, and `toil_manual_booking_entry` measures it.
       *
       * No semantic term for "came in by itself", deliberately: the catalog is
       * at its declared term budget and `enumValues` below already lets a
       * reader name the four that are not `manual`. A term would also hide the
       * distinction between a quote request and a straight website booking,
       * which are different funnels.
       */
      booking_source: {
        column: 'booking_source',
        type: 'enum',
        format: 'enum',
        labels: { en: 'booking source', he: 'מקור ההזמנה', es: 'origen de la reserva' },
        enumValues: ['manual', 'website', 'proposal', 'quote_request', 'chat'],
        enumLabels: {
          manual: { en: 'entered by hand', he: 'הוזן ידנית', es: 'introducida a mano' },
          website: { en: 'the website', he: 'האתר', es: 'el sitio web' },
          proposal: { en: 'an accepted quote', he: 'הצעת מחיר שאושרה', es: 'un presupuesto aceptado' },
          quote_request: { en: 'a quote request', he: 'בקשת הצעת מחיר', es: 'una solicitud de presupuesto' },
          chat: { en: 'the assistant', he: 'העוזר', es: 'el asistente' },
        },
      },
      /**
       * WHY IT WAS CALLED OFF, AS A CODE.
       *
       * ─────────────────────────────────────────────────────────────────────
       * NO `enumValues`, AND THAT IS THE DOMAIN'S OWN DECISION, NOT AN OMISSION.
       *
       * `cancellationReasons.ts` says it outright: "There is deliberately no
       * ALL_CANCEL_REASONS. One was written and nothing used it. Each surface
       * validates against the list it OFFERS — the client page against
       * `CLIENT_CANCEL_REASONS`, the owner dialog against
       * `OWNER_CANCEL_REASONS` — which is strictly better: a union would have
       * let the client page accept `owner_double_booked`, a code it never
       * showed."
       *
       * Publishing a union here would recreate exactly that union, and the
       * catalog is not the place to overrule a module's own reasoning. A reader
       * filters on a code it was given; it does not enumerate them.
       *
       * There is a second reason. `equivalentReason` folds codes that mean the
       * same thing, and a flat list of values would invite counting them apart
       * — which is the bug `conv_decline_reason` had to fix for its own field:
       * two spellings of one objection split a real pattern in half and the
       * detector reported neither.
       *
       * 17 distinct codes are in live use across 49 of 176 bookings.
       * ─────────────────────────────────────────────────────────────────────
       */
      cancel_reason: {
        column: 'cancel_reason',
        type: 'string',
        labels: {
          en: 'cancellation reason (code)',
          he: 'סיבת ביטול (קוד)',
          es: 'motivo de cancelación (código)',
        },
      },
      /**
       * WHY IT WAS CALLED OFF, IN THE OWNER'S OWN WORDS. A different column and
       * a different thing from `cancel_reason` above — not a duplicate of it.
       *
       * Free prose, often Hebrew, sometimes two words: live values include
       * "Cancelled by client", a full sentence about a client who cancels a lot,
       * and "gg". 12 of 176 rows have one, and 10 of those also carry a code.
       *
       * So: quotable, never groupable. Counting these would produce one group
       * per sentence, and averaging or ranking them is meaningless. The code
       * above is the field to reason over; this is the field to show.
       */
      cancellation_reason: {
        column: 'cancellation_reason',
        type: 'string',
        labels: {
          en: 'cancellation reason (text)',
          he: 'סיבת ביטול (טקסט)',
          es: 'motivo de cancelación (texto)',
        },
      },
      /**
       * WHOSE DOING IT WAS — and not inferable from the reason code.
       *
       * `CANCELLED_BY` in `cancellationReasons.ts` is the canonical list, and
       * `system` is not decoration: a booking called off by an automated rule is
       * neither the client's choice nor the owner's. Live: owner 44, client 5,
       * system 0.
       *
       * The reason codes carry `client_` and `owner_` prefixes and they answer a
       * DIFFERENT question — `client_no_show` with `cancelled_by: 'owner'` is
       * the ordinary case, because the owner is the one who marked it. Reading
       * whose doing it was off the prefix is the mistake this column exists to
       * prevent.
       */
      cancelled_by: {
        column: 'cancelled_by',
        type: 'enum',
        format: 'enum',
        labels: { en: 'cancelled by', he: 'בוטל על ידי', es: 'cancelado por' },
        enumValues: ['client', 'owner', 'system'],
        enumLabels: {
          client: { en: 'the client', he: 'הלקוח', es: 'el cliente' },
          owner: { en: 'you', he: 'אתה', es: 'tú' },
          system: { en: 'an automation', he: 'אוטומציה', es: 'una automatización' },
        },
      },
      /**
       * ⚠️ WHAT CURRENCY `payment_amount` IS IN — AND IT IS EMPTY EVERYWHERE.
       *
       * 0 of 176 rows populated, measured 2026-12-04. Declared because the
       * money detectors read it and MUST read it: a figure that does not carry
       * its currency is the INV-8 defect, and asking for it is how they
       * discover they cannot label the number.
       *
       * So null here means "not recorded", never "the default currency". A
       * reader with a null falls back to labelling the sum with
       * `business_profiles.currency`, which CLAUDE.md calls a LABEL and not a
       * constraint — and must never sum two bookings whose currencies are both
       * unknown as though they matched.
       */
      payment_currency: {
        column: 'payment_currency',
        type: 'string',
        labels: { en: 'payment currency', he: 'מטבע התשלום', es: 'moneda del pago' },
      },
      /**
       * The instalment plan this booking is paid through, where it is.
       *
       * 36 of 176 rows. It matters to "is this work billed": a booking on a plan
       * has no invoice of its own and is NOT unbilled — which is the hop
       * `cash_work_unbilled` has to make, and the shape of the bug
       * `refundableBookings.ts` records, where money reached a booking by the
       * invoice rather than the booking id and a read of one route reported
       * "no payment".
       *
       * Not writable, so no `references`: that field is what makes a WRITABLE
       * foreign key safe, and declaring it on a read-only column would suggest
       * a write path that does not exist.
       */
      payment_plan_id: {
        column: 'payment_plan_id',
        type: 'uuid',
        labels: { en: 'payment plan', he: 'תוכנית תשלום', es: 'plan de pago' },
      },
      /**
       * When the row last changed — which is the only date a cancellation has.
       *
       * Nothing stamps a `cancelled_at`, so every detector that windows
       * cancellations windows on this. It is a weaker fact than it looks: any
       * edit moves it, so a booking cancelled in March and annotated in
       * November reads as a November cancellation. The detectors that use it
       * say so at their call sites, and that is the honest state of it.
       */
      updated_at: {
        column: 'updated_at',
        type: 'datetime',
        format: 'date',
        labels: { en: 'updated at', he: 'תאריך עדכון', es: 'fecha de actualización' },
      },
    },

    relations: {
      contact: {
        target: 'contacts',
        cardinality: 'one',
        via: { column: 'contact_id', side: 'local' },
        labels: { en: 'contact', he: 'איש קשר', es: 'contacto' },
      },
      invoice: {
        target: 'invoices',
        cardinality: 'one',
        via: { column: 'invoice_id', side: 'local' },
        labels: { en: 'invoice', he: 'חשבונית', es: 'factura' },
      },
      service: {
        target: 'services',
        cardinality: 'one',
        via: { column: 'service_id', side: 'local' },
        labels: { en: 'service', he: 'שירות', es: 'servicio' },
      },
    },

    actions: {
      /**
       * How much of this booking's money could still be returned.
       *
       * ───────────────────────────────────────────────────────────────────────
       * A READ, AND THE ONLY ANSWER ANYONE SHOULD USE.
       *
       * `refundableBookingsFor` is what the client's own portal lists and what
       * the owner's refund dialog agrees with, so an agent reading the same
       * function can never tell the owner a different story about the same
       * money.
       *
       * IT EXISTS BECAUSE THE OBVIOUS QUERY IS WRONG. The refund agent used to
       * ask for payments `where booking_id = <booking>`, which is how a website
       * sale is stored — but an invoiced sale puts the booking on the INVOICE
       * and the transaction carries only `invoice_id`. One hop away, and
       * invisible. `refundableBookings.ts` names this exactly: "Matching only
       * `booking_id` is the bug `resolveRefundTargets` documents: it reported
       * 'no payment'." It did it again here, on a booking whose
       * `payment_status` was `paid`, and the agent told the owner in writing
       * that nothing had been paid.
       *
       * BizQL cannot express that hop — it is a join through a second table —
       * so no filter on `find_transactions` can fix it. This is the hop, behind
       * one reviewed function.
       * ───────────────────────────────────────────────────────────────────────
       */
      refundable: {
        labels: {
          en: 'check what is still refundable',
          he: 'בדיקת מה ניתן עוד להחזיר',
          es: 'comprobar qué queda por reembolsar',
        },
        /* It reads. It writes nothing and sends nothing. */
        risk: 'read',
        requiresConfirmation: false,
        writesRow: false,
        needsTarget: false,
        /*
         * Scoped by the CLIENT, because that is the one query the underlying
         * function makes. `booking_id` narrows the answer to one booking.
         *
         * `transaction_id` narrows it one level further, to the single charge
         * the client named on their request, and the action RESOLVES it rather
         * than leaving the caller to search.
         *
         * ───────────────────────────────────────────────────────────────────
         * WHY IT IS RESOLVED HERE AND NOT IN THE PROMPT.
         *
         * The refund agent was first told to find the chosen `transactionId`
         * among the booking's `paymentRows` and treat that row's figure as the
         * ceiling. Every fact it needed was in front of it, and it did not:
         * it read the booking's own `refundable` — $80, prominent, with "never
         * recommend more" printed beside it — and reported "$40, within the
         * $80 still refundable" about a charge holding $40. Correct by luck,
         * because the client had asked for exactly $40.
         *
         * A model asked to pick one row out of an array and then reason
         * against it, while a contradicting figure sits higher up the same
         * prompt, will sometimes take the wrong one. So the pick happens in
         * code and the prompt is handed a single number.
         * ───────────────────────────────────────────────────────────────────
         */
        requiredFields: ['contact_id'],
        optionalFields: ['booking_id', 'transaction_id'],
      },

      /**
       * Remove a booking as if it never happened — for one entered by mistake.
       *
       * `cancel` is the usual verb and keeps the record. This refuses outright
       * if the booking has been paid for, and takes its unpaid invoices with it:
       * `payment_invoices.booking_id` is ON DELETE SET NULL, so an invoice left
       * behind becomes an orphan that is still owed and no longer traceable.
       */
      delete: {
        labels: { en: 'delete a booking', he: 'מחק פגישה', es: 'eliminar una reserva' },
        risk: 'delete',
        requiresConfirmation: true,
      },
      /** Ask the client to fill in the intake form for their appointment. */
      /*
       * Send the confirmation again.
       *
       * "She says she never got it" — previously only reachable from the
       * bookings screen, so the commonest reason a client misses an appointment
       * had no capability behind it.
       *
       * No invoice goes with it. A resend is about the appointment, not about
       * asking for money again; attaching a payment link to a booking already
       * paid for is how a client ends up paying twice.
       */
      resend_confirmation: {
        labels: {
          en: 'send the booking confirmation again',
          he: 'שלח שוב את אישור הפגישה',
          es: 'reenviar la confirmación de la reserva',
        },
        risk: 'send',
        requiresConfirmation: true,
        writesRow: false,
      },
      send_intake: {
        labels: {
          en: 'ask the client for their intake form',
          he: 'בקש מהלקוח למלא טופס קליטה',
          es: 'pedir al cliente el formulario de admisión',
        },
        risk: 'send',
        requiresConfirmation: true,
        writesRow: false,
      },
      cancel: {
        labels: { en: 'cancel booking', he: 'בטל פגישה', es: 'cancelar reserva' },
        risk: 'update',
        requiresConfirmation: true,
      },
      complete: {
        labels: { en: 'mark completed', he: 'סמן כהושלם', es: 'marcar completada' },
        risk: 'update',
        requiresConfirmation: false,
      },
      // A no-show is a status and nothing more — the appointment happened, in
      // the sense that the slot was used up. The route does exactly this and no
      // calendar or email work, so the chat can too.
      no_show: {
        labels: { en: 'mark as no-show', he: 'סמן כלא הגיע', es: 'marcar como ausente' },
        risk: 'update',
        requiresConfirmation: true,
      },
      // Moving an appointment: new time, calendar updated, client told.
      reschedule: {
        labels: { en: 'reschedule', he: 'שנה מועד', es: 'reprogramar' },
        risk: 'update',
        requiresConfirmation: true,
        /*
         * The new START only. The end follows it.
         *
         * "Move it to 11" is a whole instruction about an appointment whose
         * length is already recorded, and requiring `end_time` turned it into a
         * question — "when does it finish?" — asked of someone looking at a card
         * that reads 10:00 to 10:15.
         *
         * Not dropped, just not demanded: `rescheduleBooking` loads the booking
         * before it does anything, so an omitted end preserves the existing
         * duration, and a stated one still changes it. A required field the
         * system can read for itself is a question that should never be asked.
         */
        requiredFields: ['start_time'],
        optionalFields: ['end_time'],
      },
      // Booking from the chat only became honest once the side effects moved
      // into BookingLifecycleService. Declared against the repository it would
      // have written a row that is absent from the calendar, possibly
      // double-booked, and unknown to the client expected to attend.
      /**
       * ───────────────────────────────────────────────────────────────────
       * WHO, AND WHAT. THE WHEN IS OURS TO WORK OUT.
       *
       * `start_time` and `end_time` were required, and that was the wrong
       * question to put to a planner. It has not seen the diary, so being
       * asked for an hour it cannot know leaves it two choices: refuse, or
       * invent. The golden set measured both — a plan with no write step at
       * all, and a plan carrying the literal string `"<start_time>"` into a
       * date field.
       *
       * The handler finds the hour instead, from `bookableSlots` — the same
       * function the public booking page uses — and picks the one that
       * strands the least of the diary. A service that needs no hour (a
       * course, a product, a business with no availability set) is booked
       * without one, which `createBooking` has always supported.
       *
       * They remain OPTIONAL rather than being removed: "book Tal at four"
       * is a perfectly ordinary instruction, and an hour the owner named
       * must be honoured rather than improved upon.
       *
       * NO CONFIRMATION, on the owner's instruction: they ask, it books, the
       * client is emailed and the platform's normal job carries on. What the
       * flag bought was a preview, and what replaces it is the sentence the
       * booking comes back with — which hour was chosen and why. The two
       * things the agent may NOT decide are which client and which service,
       * and those are refused rather than guessed when a name is ambiguous.
       * ───────────────────────────────────────────────────────────────────
       */
      create: {
        labels: { en: 'book appointment', he: 'קבע פגישה', es: 'reservar cita' },
        risk: 'create',
        requiresConfirmation: false,
        requiredFields: ['contact_id', 'service_id'],
        optionalFields: ['start_time', 'end_time', 'notes'],
      },
    },
  },

  // ===========================================================================
  // TASKS
  // ===========================================================================
  tasks: {
    meaning:
      "the business's own to-do list — reminders, follow-ups, things to do, work the owner " +
      'set for themselves rather than anything a client sees',
    table: 'crm_tasks',
    labels: {
      one: { en: 'task', he: 'משימה', es: 'tarea' },
      many: { en: 'tasks', he: 'משימות', es: 'tareas' },
    },
    aliases: ['todos', 'reminders', 'משימות', 'tareas'],
    userScope: { kind: 'column', column: 'user_id' },
    labelField: 'title',
    displayFields: ['title', 'status', 'priority', 'due_date'],
    displayRelations: ['contact'],
    searchableFields: ['title', 'description'],
    defaultLimit: 50,
    maxLimit: 500,

    fields: {
      id: { column: 'id', type: 'uuid', labels: { en: 'ID', he: 'מזהה', es: 'ID' } },
      // Writable so a task can be attached to a person. Ownership of the
      // referenced row is verified before the write — see MutateExecutor.
      contact_id: {
        column: 'contact_id',
        type: 'uuid',
        labels: { en: 'contact', he: 'איש קשר', es: 'contacto' },
        writable: true,
        references: 'contacts',
      },
      title: {
        column: 'title',
        type: 'string',
        labels: { en: 'title', he: 'כותרת', es: 'título' },
        writable: true,
      },
      description: {
        column: 'description',
        type: 'string',
        labels: { en: 'description', he: 'תיאור', es: 'descripción' },
        writable: true,
      },
      // A genuine Postgres enum type, not a CHECK constraint — PostgREST reports
      // it as 'public.task_priority'. Values come from the type definition.
      priority: {
        column: 'priority',
        type: 'enum',
        format: 'enum',
        labels: { en: 'priority', he: 'עדיפות', es: 'prioridad' },
        writable: true,
        enumValues: ['low', 'medium', 'high', 'urgent'],
        enumLabels: {
          low: { en: 'low', he: 'נמוכה', es: 'baja' },
          medium: { en: 'medium', he: 'בינונית', es: 'media' },
          high: { en: 'high', he: 'גבוהה', es: 'alta' },
          urgent: { en: 'urgent', he: 'דחופה', es: 'urgente' },
        },
      },
      status: {
        column: 'status',
        type: 'enum',
        format: 'enum',
        labels: { en: 'status', he: 'סטטוס', es: 'estado' },
        writable: true,
        enumValues: ['pending', 'in_progress', 'completed', 'cancelled'],
        enumLabels: {
          pending: { en: 'pending', he: 'ממתינה', es: 'pendiente' },
          in_progress: { en: 'in progress', he: 'בתהליך', es: 'en curso' },
          completed: { en: 'completed', he: 'הושלמה', es: 'completada' },
          cancelled: { en: 'cancelled', he: 'בוטלה', es: 'cancelada' },
        },
        // A business rule, not a synonym: "open" work is anything not finished
        // and not abandoned, which no single stored value expresses.
        semanticTerms: {
          open: ['pending', 'in_progress'],
        },
      },
      due_date: {
        column: 'due_date',
        type: 'datetime',
        format: 'date',
        labels: { en: 'due date', he: 'תאריך יעד', es: 'fecha límite' },
        writable: true,
      },
      completed_at: {
        column: 'completed_at',
        type: 'datetime',
        format: 'date',
        labels: { en: 'completed at', he: 'הושלם ב', es: 'completada el' },
      },
      tags: {
        column: 'tags',
        type: 'string[]',
        format: 'tags',
        labels: { en: 'tags', he: 'תגיות', es: 'etiquetas' },
        writable: true,
      },
      created_at: {
        column: 'created_at',
        type: 'datetime',
        format: 'date',
        labels: { en: 'created', he: 'נוצר', es: 'creado' },
      },
    },

    relations: {
      contact: {
        target: 'contacts',
        cardinality: 'one',
        via: { column: 'contact_id', side: 'local' },
        labels: { en: 'contact', he: 'איש קשר', es: 'contacto' },
      },
    },

    actions: {
      create: {
        labels: { en: 'add task', he: 'הוסף משימה', es: 'añadir tarea' },
        risk: 'create',
        // Creates confirm, like every other create here. "הוסף משימה למשה" wrote a
        // task titled "new task" and reported it done — the user never saw what
        // was about to be written, and a create is only cheap to undo if you know
        // it happened. The card now shows the actual values, which is what makes
        // one extra tap worth something.
        requiresConfirmation: true,
        requiredFields: ['title'],
        optionalFields: ['description', 'priority', 'due_date', 'contact_id', 'tags'],
      },
      update: {
        labels: { en: 'update task', he: 'עדכן משימה', es: 'actualizar tarea' },
        risk: 'update',
        requiresConfirmation: false,
      },
      delete: {
        labels: { en: 'delete task', he: 'מחק משימה', es: 'eliminar tarea' },
        risk: 'delete',
        requiresConfirmation: true,
        allowBulk: false,
      },
    },
  },

  // ===========================================================================
  // SERVICES
  // ===========================================================================
  services: {
    meaning:
      'what this business SELLS — its treatments, sessions, classes, packages; the menu of ' +
      'offers, not any individual booking or payment of one',
    table: 'scheduling_services',
    labels: {
      one: { en: 'service', he: 'שירות', es: 'servicio' },
      many: { en: 'services', he: 'שירותים', es: 'servicios' },
    },
    aliases: ['offerings', 'treatments', 'שירותים', 'טיפולים'],
    userScope: { kind: 'column', column: 'user_id' },
    labelField: 'service_name',
    displayFields: ['service_name', 'duration_minutes', 'price', 'currency', 'status'],
    searchableFields: ['service_name', 'description'],
    defaultLimit: 50,
    maxLimit: 200,

    fields: {
      id: { column: 'id', type: 'uuid', labels: { en: 'ID', he: 'מזהה', es: 'ID' } },
      service_name: {
        column: 'service_name',
        type: 'string',
        labels: { en: 'name', he: 'שם', es: 'nombre' },
        writable: true,
      },
      description: {
        column: 'description',
        type: 'string',
        labels: { en: 'description', he: 'תיאור', es: 'descripción' },
        writable: true,
      },
      duration_minutes: {
        column: 'duration_minutes',
        type: 'number',
        labels: { en: 'duration (min)', he: 'משך (דקות)', es: 'duración (min)' },
        writable: true,
      },
      price: {
        column: 'price',
        type: 'money',
        format: 'money',
        labels: { en: 'price', he: 'מחיר', es: 'precio' },
        writable: true,
      },
      currency: {
        column: 'currency',
        type: 'enum',
        format: 'enum',
        labels: { en: 'currency', he: 'מטבע', es: 'moneda' },
        // Writable: a price is meaningless without it, and "250 ILS" failed
        // outright while the service itself was creatable.
        writable: true,
        enumValues: ['USD', 'EUR', 'ILS', 'GBP'],
      },
      status: {
        column: 'status',
        type: 'enum',
        format: 'enum',
        labels: { en: 'status', he: 'סטטוס', es: 'estado' },
        writable: true,
        enumValues: ['draft', 'active', 'inactive'],
        enumLabels: {
          draft: { en: 'draft', he: 'טיוטה', es: 'borrador' },
          active: { en: 'active', he: 'פעיל', es: 'activo' },
          inactive: { en: 'inactive', he: 'לא פעיל', es: 'inactivo' },
        },
      },
      is_active: {
        column: 'is_active',
        type: 'boolean',
        format: 'boolean',
        labels: { en: 'visible to clients', he: 'גלוי ללקוחות', es: 'visible' },
        writable: true,
      },
      created_at: {
        column: 'created_at',
        type: 'datetime',
        format: 'date',
        labels: { en: 'created', he: 'נוצר', es: 'creado' },
      },
      /**
       * HOW THIS SERVICE IS PAID FOR — at the point of booking, or on an
       * invoice afterwards.
       *
       * The distinction that decides whether an unpaid booking is a problem.
       * An `invoice` service with nothing collected yet is the ordinary case
       * and must never be chased; an `online` one that was not paid is a
       * booking that got past the checkout, which is a real finding and what
       * `cash_booking_unpaid` is for.
       *
       * Live: online 15, invoice 15, NULL 14 — so a third of services have
       * never been told, and null means "not configured", not "invoice". A
       * reader must not infer the safer-sounding branch from an absence; the
       * detector pairs it with whether a charge was actually raised, so that
       * neither fact alone decides.
       */
      collection: {
        column: 'collection',
        type: 'enum',
        format: 'enum',
        labels: { en: 'how it is paid for', he: 'אופן התשלום', es: 'forma de pago' },
        enumValues: ['online', 'invoice'],
        enumLabels: {
          online: { en: 'paid when booking', he: 'שולם בהזמנה', es: 'pagado al reservar' },
          invoice: { en: 'invoiced afterwards', he: 'חשבונית בהמשך', es: 'facturado después' },
        },
      },
    },

    derived: {
      /*
       * A service nobody has ever booked.
       *
       * The question behind "what am I offering that isn't working" — and it is
       * an ABSENCE, which is the one thing PostgREST cannot express and the
       * reason the compiler's `none` quantifier exists. Without it a caller has
       * to fetch every service, fetch every booking, and diff them.
       *
       * Named for bookings rather than sales on purpose: a booking is not
       * revenue, and calling this `never_sold` would quietly answer a different
       * question for any service that is booked and billed separately.
       */
      never_booked: {
        type: 'boolean',
        labels: { en: 'never booked', he: 'לא הוזמן מעולם', es: 'nunca reservado' },
        expand: { relation: 'bookings', quantifier: 'none' },
      },
    },

    relations: {
      /* Money earned by this service — the other half of "what is working". */
      transactions: {
        target: 'transactions',
        cardinality: 'many',
        via: { column: 'service_id', side: 'remote' },
        labels: { en: 'payments', he: 'תשלומים', es: 'pagos' },
      },
      bookings: {
        target: 'bookings',
        cardinality: 'many',
        via: { column: 'service_id', side: 'remote' },
        labels: { en: 'bookings', he: 'פגישות', es: 'reservas' },
      },
    },

    actions: {
      /**
       * Remove a service outright.
       *
       * `deactivate` is the usual verb and the reversible one — it stops new
       * bookings while leaving the history readable. This is for a service
       * created by mistake. Past bookings keep their `service_id`, so deleting
       * one a client has booked leaves those rows pointing at nothing.
       */
      delete: {
        labels: { en: 'delete a service', he: 'מחק שירות', es: 'eliminar un servicio' },
        risk: 'delete',
        requiresConfirmation: true,
      },
      /**
       * Make a draft service bookable.
       *
       * `create` deliberately starts a service as a draft, so without this the
       * chat could invent a service it had no way to open for bookings — the
       * user had to finish the job by hand. The repository refuses to publish
       * anything that is not a draft, so a live service cannot be republished
       * into a different state by accident.
       */
      publish: {
        labels: { en: 'publish a draft service', he: 'פרסם שירות', es: 'publicar un servicio' },
        risk: 'update',
        requiresConfirmation: true,
      },
      create: {
        labels: { en: 'add service', he: 'הוסף שירות', es: 'añadir servicio' },
        risk: 'create',
        requiresConfirmation: true,
        // duration is NOT NULL in the database, so asking for it up front is
        // better than failing after the user thinks the service was created.
        requiredFields: ['service_name', 'duration_minutes'],
        optionalFields: ['description', 'price', 'currency'],
      },
      update: {
        labels: { en: 'update service', he: 'עדכן שירות', es: 'actualizar servicio' },
        risk: 'update',
        requiresConfirmation: false,
      },
      deactivate: {
        labels: { en: 'hide service', he: 'הסתר שירות', es: 'ocultar servicio' },
        risk: 'update',
        requiresConfirmation: true,
      },
    },
  },


  // ===========================================================================
  // PAYMENT PLANS  (the offer: "3 x 500 monthly")
  // ===========================================================================
  /*
   * A plan a business OFFERS, not one a client is on.
   *
   * Separate from `plan_subscriptions` because they answer different questions
   * and get confused constantly: this is the shape of the deal — three payments
   * of 500, monthly — and exists once per service. Who is actually paying it,
   * and how far through, is the subscription.
   */
  plans: {
    /*
     * ONE ROW IS AN OFFER, AND THE MEANING LINE NOW SAYS SO.
     *
     * Measured 2026-12-10: "what is the total of my payment plans?" answered
     * $90.00, which is `sum(installment_amount)` over `plan_subscriptions` —
     * the per-period figure of the three clients who happen to be on a plan,
     * not the value of anything this business sells. The Hebrew and Spanish
     * forms of the same question went the same way, and the reverse direction
     * ("כמה תשלומי תוכנית יש לי?") was refused by the answer/step count check.
     *
     * Neither line was wrong; neither said what ONE ROW IS, or what totalling
     * it gives, and those are the two things that tell these two entities
     * apart. So both now say both, and each names the other.
     */
    meaning:
      'a payment plan this business OFFERS for sale — its price, how many instalments and ' +
      'how often. ONE ROW IS ONE OFFER, like an entry in a price list: nobody is on it and ' +
      'no money has ever been charged through it. "My payment plans" and "the total of my ' +
      'payment plans" are this entity and its total_amount. WHO IS ACTUALLY ON a plan is ' +
      '`plan_subscriptions`, and the individual scheduled charges are `installments`; ' +
      'totalling either of those answers a different question with a smaller number.',
    table: 'payment_plans',
    labels: {
      one: { en: 'payment plan', he: 'תוכנית תשלומים', es: 'plan de pagos' },
      many: { en: 'payment plans', he: 'תוכניות תשלומים', es: 'planes de pago' },
    },
    aliases: ['instalment plans', 'installment plans', 'תוכניות תשלום', 'planes'],
    userScope: { kind: 'column', column: 'user_id' },
    labelField: 'name',
    displayFields: ['name', 'total_amount', 'installment_count', 'installment_frequency'],
    defaultLimit: 50,
    maxLimit: 200,

    fields: {
      id: { column: 'id', type: 'uuid', labels: { en: 'ID', he: 'מזהה', es: 'ID' } },
      name: { column: 'name', type: 'string', labels: { en: 'name', he: 'שם', es: 'nombre' } },
      description: {
        column: 'description',
        type: 'string',
        labels: { en: 'description', he: 'תיאור', es: 'descripción' },
      },
      service_id: {
        column: 'service_id',
        type: 'uuid',
        labels: { en: 'service', he: 'שירות', es: 'servicio' },
        references: 'services',
      },
      total_amount: {
        column: 'total_amount',
        type: 'money',
        format: 'money',
        labels: { en: 'total', he: 'סה"כ', es: 'total' },
      },
      installment_amount: {
        column: 'installment_amount',
        type: 'money',
        format: 'money',
        labels: { en: 'per payment', he: 'לתשלום', es: 'por cuota' },
      },
      installment_count: {
        column: 'installment_count',
        type: 'number',
        labels: { en: 'payments', he: 'מספר תשלומים', es: 'número de cuotas' },
      },
      installment_frequency: {
        column: 'installment_frequency',
        type: 'string',
        labels: { en: 'frequency', he: 'תדירות', es: 'frecuencia' },
      },
      currency: {
        column: 'currency',
        type: 'enum',
        format: 'enum',
        labels: { en: 'currency', he: 'מטבע', es: 'moneda' },
        enumValues: ['USD', 'EUR', 'ILS', 'GBP'],
      },
      is_active: {
        column: 'is_active',
        type: 'boolean',
        labels: { en: 'offered', he: 'פעילה', es: 'ofrecido' },
      },
      created_at: {
        column: 'created_at',
        type: 'datetime',
        format: 'datetime',
        labels: { en: 'created', he: 'נוצרה', es: 'creado' },
      },
    },

    relations: {
      service: {
        target: 'services',
        cardinality: 'one',
        via: { column: 'service_id', side: 'local' },
        labels: { en: 'service', he: 'שירות', es: 'servicio' },
      },
    },
  },

  // ===========================================================================
  // PLAN SUBSCRIPTIONS  (a client actually paying one)
  // ===========================================================================
  /*
   * One client, part-way through a plan.
   *
   * The operational half: who is on a plan, how many periods they have paid,
   * when the next charge is, and whether the last one failed. Without it "whose
   * card is failing" and "who still owes on their plan" were unanswerable —
   * only the individual instalments were visible, which shows the payments but
   * not the arrangement they belong to.
   */
  plan_subscriptions: {
    /* One row is one CLIENT on a plan. See the note on `plans.meaning` for the
       measurement that made both lines say what a row is. */
    meaning:
      'ONE CLIENT enrolled on a payment plan this business offers (`plans`) — the live ' +
      'arrangement, never the offer. ONE ROW IS ONE CLIENT ON A PLAN: how far through they ' +
      'are, when the next charge falls due, whose card last failed. A business with two ' +
      'offers and ten clients has 2 `plans` and 10 rows here. Totalling this does NOT total ' +
      'the plans the business sells — "the total of my payment plans" is `plans.total_amount` ' +
      '— and the individual scheduled charges are `installments`. NEVER ADD A TOTAL OF THIS ' +
      'TO A TOTAL OF `plans`: one is a price list and the other is a set of clients, so their ' +
      'sum is not a figure about anything.',
    table: 'payment_plan_subscriptions',
    labels: {
      one: { en: 'plan subscription', he: 'מנוי לתוכנית תשלומים', es: 'suscripción a plan' },
      many: { en: 'plan subscriptions', he: 'מנויים לתוכניות תשלומים', es: 'suscripciones a planes' },
    },
    aliases: ['clients on plans', 'active plans', 'מנויים', 'suscripciones'],
    userScope: { kind: 'column', column: 'user_id' },
    /*
     * There is no name on this table, and that is honest rather than an
     * oversight: a subscription is identified by WHO is on it, and the client's
     * name lives on `contacts`. `status` is the least-bad single column — it is
     * what distinguishes one row from another at a glance — and
     * `displayRelations` brings the client through wherever a row is shown.
     */
    labelField: 'status',
    displayFields: ['status', 'installment_amount', 'periods_paid', 'next_charge_at'],
    displayRelations: ['contact'],
    defaultLimit: 50,
    maxLimit: 200,

    fields: {
      id: { column: 'id', type: 'uuid', labels: { en: 'ID', he: 'מזהה', es: 'ID' } },
      contact_id: {
        column: 'contact_id',
        type: 'uuid',
        labels: { en: 'client', he: 'לקוח', es: 'cliente' },
        references: 'contacts',
      },
      payment_plan_id: {
        column: 'payment_plan_id',
        type: 'uuid',
        labels: { en: 'plan', he: 'תוכנית', es: 'plan' },
        references: 'plans',
      },
      status: {
        column: 'status',
        type: 'enum',
        format: 'enum',
        labels: { en: 'status', he: 'סטטוס', es: 'estado' },
        enumValues: ['active', 'completed', 'cancelled', 'past_due', 'paused'],
      },
      installment_amount: {
        column: 'installment_amount',
        type: 'money',
        format: 'money',
        labels: { en: 'per payment', he: 'לתשלום', es: 'por cuota' },
      },
      installment_count: {
        column: 'installment_count',
        type: 'number',
        labels: { en: 'payments', he: 'מספר תשלומים', es: 'número de cuotas' },
      },
      /* How far through they are — the number a client actually asks about. */
      periods_paid: {
        column: 'periods_paid',
        type: 'number',
        labels: { en: 'paid so far', he: 'שולמו עד כה', es: 'pagadas hasta ahora' },
      },
      currency: {
        column: 'currency',
        type: 'enum',
        format: 'enum',
        labels: { en: 'currency', he: 'מטבע', es: 'moneda' },
        enumValues: ['USD', 'EUR', 'ILS', 'GBP'],
      },
      next_charge_at: {
        column: 'next_charge_at',
        type: 'datetime',
        format: 'datetime',
        labels: { en: 'next charge', he: 'החיוב הבא', es: 'próximo cargo' },
      },
      /* Why the last attempt failed — the reason a plan quietly stops paying. */
      last_failure_code: {
        column: 'last_failure_code',
        type: 'string',
        labels: { en: 'last failure', he: 'כשל אחרון', es: 'último fallo' },
      },
      last_failure_at: {
        column: 'last_failure_at',
        type: 'datetime',
        format: 'datetime',
        labels: { en: 'failed on', he: 'תאריך הכשל', es: 'fecha del fallo' },
      },
      card_brand: {
        column: 'card_brand',
        type: 'string',
        labels: { en: 'card', he: 'כרטיס', es: 'tarjeta' },
      },
      card_last4: {
        column: 'card_last4',
        type: 'string',
        labels: { en: 'card ending', he: 'ספרות אחרונות', es: 'últimos dígitos' },
      },
      created_at: {
        column: 'created_at',
        type: 'datetime',
        format: 'datetime',
        labels: { en: 'started', he: 'התחיל', es: 'iniciado' },
      },
      cancelled_at: {
        column: 'cancelled_at',
        type: 'datetime',
        format: 'datetime',
        labels: { en: 'cancelled', he: 'בוטל', es: 'cancelado' },
      },
    },

    relations: {
      contact: {
        target: 'contacts',
        cardinality: 'one',
        via: { column: 'contact_id', side: 'local' },
        labels: { en: 'client', he: 'לקוח', es: 'cliente' },
      },
      plan: {
        target: 'plans',
        cardinality: 'one',
        via: { column: 'payment_plan_id', side: 'local' },
        labels: { en: 'plan', he: 'תוכנית', es: 'plan' },
      },
    },

    actions: {
      /*
       * Stop the remaining charges.
       *
       * Cancels the Stripe subscription so nothing further is taken. It does
       * NOT refund what has already been collected: `cancelPlan` can do that,
       * and deliberately is not exposed here — giving money back is a separate
       * decision with its own capability (`transactions.refund`), and folding
       * it into "cancel" would let one sentence both stop a plan and move money
       * out of the business.
       */
      cancel: {
        labels: {
          en: 'stop the remaining payments on a plan',
          he: 'עצור את יתרת התשלומים בתוכנית',
          es: 'detener los pagos restantes de un plan',
        },
        risk: 'delete',
        requiresConfirmation: true,
        writesRow: false,
        optionalFields: ['reason'],
      },
    },
  },
  // ===========================================================================
  // REFUNDS  (read-only: money going back out is recorded by Stripe, not chat)
  // ===========================================================================
  /*
   * Money returned to a client, as its own thing.
   *
   * ─────────────────────────────────────────────────────────────────────────
   * WHY THIS IS NOT JUST A FIELD ON A PAYMENT
   *
   * `transactions` carries `refunded_amount` and `refunded_at`, which is enough
   * to ask whether a payment was refunded. It is NOT enough to ask what was
   * refunded in a PERIOD, and the difference is not academic: aggregating
   * `refunded_amount` dates every refund by when the original payment was
   * taken, so a March payment refunded in August lands in March.
   *
   * The ledger export already knew this and filters refunds on `succeeded_at`
   * — "the period a refund belongs to is the one the money actually left in".
   * Without this entity the chat and the ledger answer "how much did I refund
   * in August" differently, and neither says so.
   *
   * A refund can also exist without a usable parent row and carries its own
   * reason, its own fee treatment and its own failure state, none of which fit
   * on the payment it reverses.
   * ─────────────────────────────────────────────────────────────────────────
   */
  refunds: {
    meaning:
      'money RETURNED to a client — dated by when it actually settled, not by when the original payment was taken',
    table: 'payment_refunds',
    labels: {
      one: { en: 'refund', he: 'זיכוי', es: 'reembolso' },
      many: { en: 'refunds', he: 'זיכויים', es: 'reembolsos' },
    },
    aliases: ['money back', 'credits', 'החזרים', 'זיכויים', 'devoluciones'],
    userScope: { kind: 'column', column: 'user_id' },
    labelField: 'reason',
    displayFields: ['amount', 'currency', 'status', 'succeeded_at'],
    displayRelations: ['transaction'],
    defaultLimit: 50,
    maxLimit: 500,

    fields: {
      id: { column: 'id', type: 'uuid', labels: { en: 'ID', he: 'מזהה', es: 'ID' } },
      transaction_id: {
        column: 'transaction_id',
        type: 'uuid',
        labels: { en: 'payment', he: 'תשלום', es: 'pago' },
        references: 'transactions',
      },
      invoice_id: {
        column: 'invoice_id',
        type: 'uuid',
        labels: { en: 'invoice', he: 'חשבונית', es: 'factura' },
        references: 'invoices',
      },
      amount: {
        column: 'amount',
        type: 'money',
        format: 'money',
        labels: { en: 'amount', he: 'סכום', es: 'importe' },
      },
      currency: {
        column: 'currency',
        type: 'enum',
        format: 'enum',
        labels: { en: 'currency', he: 'מטבע', es: 'moneda' },
        enumValues: ['USD', 'EUR', 'ILS', 'GBP'],
      },
      status: {
        column: 'status',
        type: 'enum',
        format: 'enum',
        labels: { en: 'status', he: 'סטטוס', es: 'estado' },
        enumValues: ['pending', 'succeeded', 'failed', 'cancelled'],
        enumLabels: {
          pending: { en: 'pending', he: 'ממתין', es: 'pendiente' },
          succeeded: { en: 'succeeded', he: 'הושלם', es: 'completado' },
          failed: { en: 'failed', he: 'נכשל', es: 'fallido' },
          cancelled: { en: 'cancelled', he: 'בוטל', es: 'cancelado' },
        },
      },
      reason: {
        column: 'reason',
        type: 'string',
        labels: { en: 'reason', he: 'סיבה', es: 'motivo' },
      },
      /*
       * The date that matters.
       *
       * `created_at` is when the refund was ATTEMPTED; `succeeded_at` is when
       * the money left. They differ whenever a refund succeeded after a retry,
       * and every period question should be asked against this one.
       */
      succeeded_at: {
        column: 'succeeded_at',
        type: 'datetime',
        format: 'datetime',
        labels: { en: 'refunded on', he: 'תאריך הזיכוי', es: 'fecha del reembolso' },
      },
      created_at: {
        column: 'created_at',
        type: 'datetime',
        format: 'datetime',
        labels: { en: 'requested on', he: 'תאריך הבקשה', es: 'fecha de solicitud' },
      },
      /*
       * What the processor did NOT give back.
       *
       * Usually zero: Stripe keeps its fee on a refunded payment, which is what
       * makes a full refund cost the business money rather than being neutral.
       */
      fee_returned: {
        column: 'fee_returned',
        type: 'money',
        format: 'money',
        labels: { en: 'fee returned', he: 'עמלה שהוחזרה', es: 'comisión devuelta' },
      },
      refund_fee: {
        column: 'refund_fee',
        type: 'money',
        format: 'money',
        labels: { en: 'refund fee', he: 'עמלת זיכוי', es: 'comisión del reembolso' },
      },
      failure_message: {
        column: 'failure_message',
        type: 'string',
        labels: { en: 'failure reason', he: 'סיבת הכשל', es: 'motivo del fallo' },
      },
    },

    relations: {
      transaction: {
        target: 'transactions',
        cardinality: 'one',
        via: { column: 'transaction_id', side: 'local' },
        labels: { en: 'payment', he: 'תשלום', es: 'pago' },
      },
      invoice: {
        target: 'invoices',
        cardinality: 'one',
        via: { column: 'invoice_id', side: 'local' },
        labels: { en: 'invoice', he: 'חשבונית', es: 'factura' },
      },
    },
  },

  // ===========================================================================
  // TRANSACTIONS  (read-only: money movement is recorded by Stripe, not chat)
  // ===========================================================================
  transactions: {
    /*
     * A PAYMENT THAT ARRIVED, versus an INSTALMENT THAT IS DUE.
     *
     * Measured 2026-12-10: "כמה תשלומים יש לי?" was planned as a count of
     * `transactions` under a sentence counting `installments`, and refused by
     * the answer/step check — in both directions across the sweep. The Hebrew
     * labels were separated already; what was missing was the DISTINCTION, so
     * both meaning lines now carry it: money that moved, against a date money
     * is expected on.
     */
    meaning:
      'money that actually MOVED — ONE ROW IS ONE payment received or refund returned, on ' +
      'the date it happened. A "payment" in the sense of money that ARRIVED. Not ' +
      '`installments`, which are the scheduled periods of a payment plan and are mostly ' +
      'money that has NOT moved yet; counting or totalling one in place of the other is a ' +
      'confident wrong figure.',
    table: 'payment_transactions',
    labels: {
      one: { en: 'payment', he: 'תשלום', es: 'pago' },
      many: { en: 'payments', he: 'תשלומים', es: 'pagos' },
    },
    aliases: ['payments', 'income', 'תשלומים', 'הכנסות', 'pagos'],
    userScope: { kind: 'column', column: 'user_id' },
    labelField: 'description',
    displayFields: ['amount', 'currency', 'status', 'paid_at'],
    displayRelations: ['contact'],
    defaultLimit: 50,
    maxLimit: 500,

    fields: {
      id: { column: 'id', type: 'uuid', labels: { en: 'ID', he: 'מזהה', es: 'ID' } },
      contact_id: {
        column: 'contact_id',
        type: 'uuid',
        labels: { en: 'contact', he: 'איש קשר', es: 'contacto' },
        writable: true,
        references: 'contacts',
      },
      invoice_id: { column: 'invoice_id', type: 'uuid', labels: { en: 'invoice', he: 'חשבונית', es: 'factura' } },
      /**
       * What THIS payment was charged. Correct on a row; ambiguous in a total.
       *
       * The column holds the original charge and does not move when money is
       * refunded. Showing it on a row is right — a payments report lists what
       * was taken, with refunds beside it. SUMMING it is the trap: the total
       * means either what was billed or what was kept, and on this account
       * those are 731.33 and 208.33, because 523 went back and two payments
       * were refunded in full.
       *
       * Making `amount` itself net fixed the totals and broke the rows — one
       * word meaning gross in a listing and net in a sum. So it means one thing
       * everywhere, and the two totals are named separately below.
       */
      amount: {
        column: 'amount',
        // Summing this is ambiguous — see `aggregateInstead`.
        aggregateInstead: ['charged_amount', 'net_amount'],
        writable: true,
        type: 'money',
        format: 'money',
        labels: { en: 'amount', he: 'סכום', es: 'importe' },
      },
      currency: {
        column: 'currency',
        writable: true,
        type: 'enum',
        format: 'enum',
        labels: { en: 'currency', he: 'מטבע', es: 'moneda' },
        enumValues: ['USD', 'EUR', 'ILS', 'GBP'],
      },
      status: {
        column: 'status',
        type: 'enum',
        format: 'enum',
        labels: { en: 'status', he: 'סטטוס', es: 'estado' },
        enumValues: ['pending', 'succeeded', 'failed', 'refunded'],
        enumLabels: {
          pending: { en: 'pending', he: 'ממתין', es: 'pendiente' },
          succeeded: { en: 'succeeded', he: 'הצליח', es: 'completado' },
          failed: { en: 'failed', he: 'נכשל', es: 'fallido' },
          refunded: { en: 'refunded', he: 'הוחזר', es: 'reembolsado' },
        },
      },
      description: {
        column: 'description',
        writable: true,
        type: 'string',
        labels: { en: 'description', he: 'תיאור', es: 'descripción' },
      },
      /**
       * What actually went back to the client.
       *
       * NOT the same number as `amount` on a refunded row: a partial refund
       * leaves `amount` at the original charge. Summing `amount where status =
       * refunded` therefore overstates refunds by whatever was kept, which is
       * why "how much have I refunded" needs this column and not that one.
       */
      refunded_amount: {
        column: 'refunded_amount',
        type: 'number',
        format: 'money',
        labels: { en: 'refunded amount', he: 'סכום שהוחזר', es: 'importe devuelto' },
      },
      /**
       * The ORIGINAL charge, before any refund.
       *
       * The honest answer to "how much did I bill", and the wrong answer to
       * "how much did I earn". Named so that asking for it is a decision.
       */
      /**
       * What was KEPT — the charge less anything refunded.
       *
       * The answer to "how much did I earn". A refund does not reduce the
       * charge, so a revenue total that sums charges reports money already
       * given back, and counts a fully refunded payment at full value.
       */
      net_amount: {
        column: 'amount',
        minus: 'refunded_amount',
        type: 'number',
        format: 'money',
        labels: { en: 'net revenue', he: 'הכנסה נטו', es: 'ingresos netos' },
      },
      charged_amount: {
        column: 'amount',
        type: 'number',
        format: 'money',
        labels: { en: 'amount charged', he: 'סכום שחויב', es: 'importe cobrado' },
      },
      refunded_at: {
        column: 'refunded_at',
        type: 'datetime',
        format: 'date',
        labels: { en: 'refunded at', he: 'הוחזר ב', es: 'devuelto el' },
      },
      refund_reason: {
        column: 'refund_reason',
        type: 'string',
        labels: { en: 'refund reason', he: 'סיבת ההחזר', es: 'motivo de la devolución' },
      },
      // Connects money to the work it paid for. Without these there is no path
      // from a payment to the service behind it, so "how much did I refund for
      // X" had nothing to travel.
      service_id: {
        column: 'service_id',
        type: 'uuid',
        labels: { en: 'service', he: 'שירות', es: 'servicio' },
        references: 'services',
      },
      booking_id: {
        column: 'booking_id',
        type: 'uuid',
        labels: { en: 'booking', he: 'פגישה', es: 'reserva' },
        references: 'bookings',
      },
      paid_at: {
        column: 'paid_at',
        type: 'datetime',
        format: 'date',
        labels: { en: 'paid at', he: 'שולם ב', es: 'pagado el' },
      },
      created_at: {
        column: 'created_at',
        type: 'datetime',
        format: 'date',
        labels: { en: 'created', he: 'נוצר', es: 'creado' },
      },
      /**
       * ⚠️ WHAT THE PROCESSOR TOOK — AND IT IS NOT NECESSARILY IN `currency`.
       *
       * ─────────────────────────────────────────────────────────────────────
       * DO NOT SUBTRACT THIS FROM `amount`. It is the obvious thing to do and
       * it is wrong on a third of the live rows.
       *
       * The fee carries its OWN currency, `fee_currency` below, and measured
       * 2026-12-04: of 141 transactions with a fee, 56 are in the same currency
       * as the transaction and 45 are a USD FEE AGAINST AN ILS AMOUNT. Stripe
       * charges in its own settlement currency. `amount - processor_fee` on
       * those 45 rows subtracts dollars from shekels and reports the result as
       * money — the INV-8 defect, with live data behind it rather than a
       * hypothesis.
       *
       * `net_amount` is already declared on this entity and is what Stripe
       * itself reports as having reached the balance. Use it. There is no case
       * where this field needs subtracting by hand.
       *
       * For totals, group by `fee_currency` and never by `currency`. Both
       * places that do this today get it right and are worth copying:
       * `finance/takings.ts` keys its fee lines on the fee currency, and
       * `cash_refund_pattern` groups by it and counts an unreadable fee
       * separately rather than as zero.
       *
       * NULL means the fee is not yet known, never that it was nothing. 40 of
       * 181 rows. Treating null as 0 overstates what the business kept.
       * ─────────────────────────────────────────────────────────────────────
       */
      processor_fee: {
        column: 'processor_fee',
        type: 'number',
        format: 'money',
        labels: { en: 'processor fee', he: 'עמלת סליקה', es: 'comisión del procesador' },
      },
      /**
       * The currency `processor_fee` is in — which is a different question from
       * the currency the client paid in. See the warning above; 101 of 181 rows
       * carry one, and on 45 of those it disagrees with `currency`.
       */
      fee_currency: {
        column: 'fee_currency',
        type: 'string',
        labels: { en: 'fee currency', he: 'מטבע העמלה', es: 'moneda de la comisión' },
      },
      /**
       * HOW MUCH OF IT CAME BACK, as a state rather than a sum.
       *
       * Live: none 100, full 32, partial 9. `refunded_amount` carries how much,
       * and the two must agree — a `partial` with a null amount is a row
       * nothing can report, so a reader checks this and then reads the figure.
       *
       * Note what `partial` means for "money still owed": `invoices.status`'s
       * own `unpaid` term deliberately excludes both refunded states, because
       * "money that was paid and returned is not money still owed, and the part
       * of it that was kept is not owed either".
       */
      refund_status: {
        column: 'refund_status',
        type: 'enum',
        format: 'enum',
        labels: { en: 'refund status', he: 'סטטוס ההחזר', es: 'estado del reembolso' },
        enumValues: ['none', 'full', 'partial'],
        enumLabels: {
          none: { en: 'nothing refunded', he: 'לא הוחזר דבר', es: 'sin reembolso' },
          full: { en: 'fully refunded', he: 'הוחזר במלואו', es: 'reembolsado por completo' },
          partial: { en: 'partly refunded', he: 'הוחזר חלקית', es: 'reembolsado en parte' },
        },
      },
      /**
       * What the processor and our own writers attached to the payment.
       *
       * Shapeless by nature, so it is quotable and never groupable: there is no
       * guarantee any two rows carry the same keys. `pricing_discount_abuse`
       * reads a discount out of it, which is the one established use.
       *
       * A reader must not treat a missing key as a zero or a no — an absent
       * `discount` means nobody recorded one, which is not the same as a
       * payment that was charged at full price.
       */
      metadata: {
        column: 'metadata',
        type: 'json',
        labels: { en: 'metadata', he: 'מטא־דאטה', es: 'metadatos' },
      },
    },

    derived: {
      /*
       * Whether this payment was given back, from the refund rows themselves.
       *
       * `refunded_amount` on this row answers "how much", but it is maintained
       * by the refund flow — a refund that settled without that write leaves a
       * payment that looks untouched. The refund rows are the record of what
       * actually happened, so the boolean is derived from them.
       */
      was_refunded: {
        type: 'boolean',
        labels: { en: 'was refunded', he: 'הוחזר', es: 'reembolsado' },
        expand: {
          relation: 'refunds',
          quantifier: 'any',
          where: [{ field: 'status', op: 'eq', value: 'succeeded' }],
        },
      },
    },

    relations: {
      refunds: {
        target: 'refunds',
        cardinality: 'many',
        via: { column: 'transaction_id', side: 'remote' },
        labels: { en: 'refunds', he: 'זיכויים', es: 'reembolsos' },
      },
      contact: {
        target: 'contacts',
        cardinality: 'one',
        via: { column: 'contact_id', side: 'local' },
        labels: { en: 'contact', he: 'איש קשר', es: 'contacto' },
      },
      // Money to the work it paid for. The foreign keys were always there; not
      // declaring them meant a payment could not be traced to a service, so
      // every "revenue/refunds for X" question was unanswerable regardless of
      // how it was phrased.
      service: {
        target: 'services',
        cardinality: 'one',
        via: { column: 'service_id', side: 'local' },
        labels: { en: 'service', he: 'שירות', es: 'servicio' },
      },
      booking: {
        target: 'bookings',
        cardinality: 'one',
        via: { column: 'booking_id', side: 'local' },
        labels: { en: 'booking', he: 'פגישה', es: 'reserva' },
      },
      invoice: {
        target: 'invoices',
        cardinality: 'one',
        via: { column: 'invoice_id', side: 'local' },
        labels: { en: 'invoice', he: 'חשבונית', es: 'factura' },
      },
    },

    // No actions on purpose. Money movement is recorded by Stripe webhooks and
    // by the payments UI; letting the chat write here would create records that
    // do not correspond to anything that actually happened.
    actions: {
      /**
       * Correct a recorded payment — a mistyped amount, a missing description.
       *
       * `amount` is deliberately NOT offered: changing what a payment was worth
       * after the fact rewrites the business's revenue history and desynchronises
       * it from the processor. A wrong amount is refunded and re-recorded, not
       * edited.
       */
      update: {
        labels: { en: 'correct a payment record', he: 'תקן רישום תשלום', es: 'corregir un pago' },
        risk: 'update',
        requiresConfirmation: true,
        optionalFields: ['description', 'contact_id'],
      },
      /**
       * Record money that arrived outside the system.
       *
       * Cash, a bank transfer, a card machine. `invoices.mark_paid` covers money
       * against an invoice; this is the payment that has no invoice behind it,
       * and without it such income is invisible to every revenue question.
       *
       * `status` defaults to succeeded in the handler: a payment somebody is
       * telling us about has, by definition, already happened.
       */
      create: {
        labels: { en: 'record a payment', he: 'רשום תשלום', es: 'registrar un pago' },
        risk: 'create',
        requiresConfirmation: true,
        requiredFields: ['amount'],
        optionalFields: ['contact_id', 'description', 'currency'],
      },
      /**
       * Give money back.
       *
       * The only action in this catalog that moves funds OUT, which is why it
       * leans entirely on the existing RefundService rather than touching a
       * repository: that service already resolves which processor account the
       * payment landed in, caps the amount at what remains unrefunded, and is
       * idempotent per client request so a repeated confirmation cannot become
       * a second refund.
       *
       * Never bulk. Every other risky action here is capped and fanned out;
       * refunds go one at a time, deliberately.
       */
      refund: {
        labels: { en: 'refund a payment', he: 'החזר תשלום', es: 'reembolsar un pago' },
        risk: 'delete',
        requiresConfirmation: true,
        /* The only action in this catalog that takes money OUT. `risk: 'delete'`
           says it is destructive and `requiresConfirmation` says a person should
           answer for it, but neither is read on the agent path — see the field's
           note in catalog.schema.ts. This one is. */
        movesMoney: true,
        writesRow: false,
        optionalFields: ['amount', 'reason'],
      },
    },

  },

  // ===========================================================================
  // ACTIVITIES — the timeline of what happened with a client
  // ===========================================================================
  activities: {
    meaning:
      'the diary of what has HAPPENED — a log the system writes as things occur (a payment ' +
      'arrived, an invoice went out, a booking moved), so "what happened this week" and ' +
      '"recent activity" are answered from here',
    table: 'crm_activities',
    /* `many.en` was "activity", so every generated probe read "how many
       activity do I have?" — ungrammatical, and the sweep excluded this entity
       rather than ask it. The Hebrew and Spanish plurals were right all along. */
    labels: {
      one: { en: 'activity', he: 'פעילות', es: 'actividad' },
      many: { en: 'activities', he: 'פעילויות', es: 'actividades' },
    },
    aliases: ['notes', 'history', 'פעילויות', 'היסטוריה'],
    userScope: { kind: 'column', column: 'user_id' },
    labelField: 'title',
    displayFields: ['title', 'activity_type', 'activity_date'],
    displayRelations: ['contact'],
    searchableFields: ['title', 'description'],
    defaultLimit: 50,
    maxLimit: 500,

    fields: {
      id: { column: 'id', type: 'uuid', labels: { en: 'ID', he: 'מזהה', es: 'ID' } },
      contact_id: {
        column: 'contact_id',
        type: 'uuid',
        labels: { en: 'contact', he: 'איש קשר', es: 'contacto' },
        writable: true,
        references: 'contacts',
      },
      title: {
        column: 'title',
        type: 'string',
        labels: { en: 'what happened', he: 'מה קרה', es: 'qué pasó' },
        writable: true,
      },
      description: {
        column: 'description',
        type: 'string',
        labels: { en: 'details', he: 'פרטים', es: 'detalles' },
        writable: true,
      },
      /*
       * The mail CONVERSATION this activity is about.
       *
       * Readable as well as writable, because both halves are needed: the
       * agent writes it when it files a reply, and the "needs you" card reads
       * it back to open that conversation and to answer INSIDE it.
       *
       * `string`, matching the column, which is `text` rather than `uuid` on
       * purpose — the id belongs to the mail provider and its shape is theirs
       * (Gmail hex, Graph base64url). `source_entity_id` was the obvious home
       * and could not hold either; see the migration for the full reason.
       */
      source_thread_id: {
        column: 'source_thread_id',
        type: 'string',
        labels: { en: 'mail thread', he: 'שרשור מייל', es: 'hilo de correo' },
        writable: true,
      },
      /*
       * The reply the AGENT proposed, and which draft object it became.
       *
       * Both exist so the card can finish the job it starts: show the draft,
       * let the owner fix a word, send it as a threaded reply, and then remove
       * the draft behind it. Without the id that draft stays in the mailbox
       * looking unsent, and sending it by hand delivers the same answer twice.
       */
      draft_body: {
        column: 'draft_body',
        type: 'string',
        labels: { en: 'drafted reply', he: 'טיוטת תשובה', es: 'borrador de respuesta' },
        writable: true,
      },
      source_draft_id: {
        column: 'source_draft_id',
        type: 'string',
        labels: { en: 'draft', he: 'טיוטה', es: 'borrador' },
        writable: true,
      },
      /*
       * The CLIENT'S OWN MESSAGE, as the agent fetched it (20261158).
       *
       * Its own column because `description` is split on its first blank line
       * into a quote and the agent's note, and a whole email has blank lines.
       * The write path cleans it (`lib/business-os/mail/clientMessage.ts`):
       * quoted thread and signature removed, capped. ClickUp 1gaepaw148e.
       */
      client_message: {
        column: 'client_message',
        type: 'string',
        labels: { en: 'client message', he: 'הודעת הלקוח', es: 'mensaje del cliente' },
        writable: true,
      },
      activity_type: {
        column: 'activity_type',
        type: 'enum',
        format: 'enum',
        labels: { en: 'type', he: 'סוג', es: 'tipo' },
        /*
         * Six were declared and nine more were already in the data.
         *
         * Everything the system logs about itself — a payment arriving, an
         * invoice going out, a refund, a booking moving — was undeclared, so a
         * filter on any of them matched nothing and the answer was a confident
         * `0`. Only the half a human types by hand was visible to the chat.
         *
         * Taken from the rows themselves, not from a check constraint: this
         * column has none, which is exactly why it drifted. The drift test
         * added alongside this is what stops it happening again.
         */
        enumValues: [
          'note',
          'email',
          'call',
          'meeting',
          'booking',
          'payment',
          'payment_received',
          'invoice_sent',
          'refund_issued',
          'booking_rescheduled',
          'booking_confirmation_sent',
          'intake_form_sent',
          'contact_updated',
          'document_uploaded',
          'task_completed',
          /*
           * The quote events. Written by the send service and by the client's
           * own accept page, and declared nowhere until now — so "what happened
           * this week" silently omitted every quote a business sent, and a
           * filter for them returned zero with no error. Same class as the nine
           * `payment_*` values this list was missing before.
           */
          'proposal_sent',
          'proposal_accepted',
          'proposal_declined',
        ],
        enumLabels: {
          note: { en: 'note', he: 'הערה', es: 'nota' },
          email: { en: 'email', he: 'אימייל', es: 'correo' },
          call: { en: 'call', he: 'שיחה', es: 'llamada' },
          meeting: { en: 'meeting', he: 'פגישה', es: 'reunión' },
          booking: { en: 'booking', he: 'הזמנה', es: 'reserva' },
          payment: { en: 'payment', he: 'תשלום', es: 'pago' },
          payment_received: { en: 'payment received', he: 'תשלום התקבל', es: 'pago recibido' },
          invoice_sent: { en: 'invoice sent', he: 'חשבונית נשלחה', es: 'factura enviada' },
          refund_issued: { en: 'refund issued', he: 'הוחזר תשלום', es: 'reembolso emitido' },
          booking_rescheduled: { en: 'booking rescheduled', he: 'פגישה נדחתה', es: 'reserva reprogramada' },
          booking_confirmation_sent: { en: 'booking confirmation sent', he: 'אישור פגישה נשלח', es: 'confirmación enviada' },
          intake_form_sent: { en: 'intake form sent', he: 'טופס קליטה נשלח', es: 'formulario enviado' },
          contact_updated: { en: 'contact updated', he: 'איש קשר עודכן', es: 'contacto actualizado' },
          document_uploaded: { en: 'document uploaded', he: 'מסמך הועלה', es: 'documento subido' },
          task_completed: { en: 'task completed', he: 'משימה הושלמה', es: 'tarea completada' },
          proposal_sent: { en: 'quote sent', he: 'הצעת מחיר נשלחה', es: 'presupuesto enviado' },
          proposal_accepted: { en: 'quote accepted', he: 'הצעת מחיר אושרה', es: 'presupuesto aceptado' },
          proposal_declined: { en: 'quote declined', he: 'הצעת מחיר נדחתה', es: 'presupuesto rechazado' },
        },
        writable: true,
      },
      activity_date: {
        column: 'activity_date',
        type: 'datetime',
        format: 'datetime',
        labels: { en: 'when', he: 'מתי', es: 'cuándo' },
        writable: true,
      },
      auto_logged: {
        column: 'auto_logged',
        type: 'boolean',
        format: 'boolean',
        labels: { en: 'logged automatically', he: 'נרשם אוטומטית', es: 'registrado automáticamente' },
      },
    },

    relations: {
      contact: {
        target: 'contacts',
        cardinality: 'one',
        via: { column: 'contact_id', side: 'local' },
        labels: { en: 'contact', he: 'איש קשר', es: 'contacto' },
      },
    },

    actions: {
      // "log that I called Moshe about the quote" — the single most ordinary
      // thing to say to a CRM, and until now the chat could only READ the
      // timeline it was meant to help keep.
      //
      // A pure data write with no outbound side effect, which is why it can be
      // declared straight against the repository: nothing leaves the building,
      // and a wrong note is visible and editable by the person who wrote it.
      create: {
        labels: { en: 'log an activity', he: 'רשום פעילות', es: 'registrar actividad' },
        risk: 'create',
        requiresConfirmation: true,
        // `contact_id` is REQUIRED, not optional — crm_activities.contact_id is
        // NOT NULL. Declared optional, "log that I made a call" planned fine and
        // then died at the insert. An activity with nobody attached is also not
        // much use: the whole point is that it appears on someone's timeline.
        //
        // Required here means the chat ASKS who, which is the right outcome for
        // a sentence that genuinely did not say.
        requiredFields: ['title', 'contact_id'],
        // Defaults to 'note' — most logged activity is a note.
        handlerSupplies: ['activity_type'],
        optionalFields: [
          'description',
          'activity_type',
          'activity_date',
          /* So an agent filing a reply can say which conversation it was,
             what it proposed saying, and which draft that became. */
          'source_thread_id',
          'draft_body',
          'source_draft_id',
          /* What the client actually wrote, verbatim from their mailbox. */
          'client_message',
        ],
      },
    },
  },

  // ===========================================================================
  // INSIGHTS — what the advisor has found
  // ===========================================================================
  // 47 physical columns; only the ones an owner would ask about are exposed.
  // Detector internals (baselines, thresholds, correlation ids) are noise here.
  insights: {
    meaning:
      'what the system has NOTICED about the business and flagged — leaks, gaps, ' +
      'opportunities, warnings; findings it raised on its own rather than anything the ' +
      'owner recorded',
    table: 'insights',
    labels: {
      one: { en: 'insight', he: 'תובנה', es: 'hallazgo' },
      many: { en: 'insights', he: 'תובנות', es: 'hallazgos' },
    },
    userScope: { kind: 'column', column: 'user_id' },
    labelField: 'title',
    displayFields: ['title', 'severity', 'category', 'estimated_impact_usd', 'status'],
    searchableFields: ['title', 'description', 'recommendation'],
    // The same finding is re-inserted on every detection run, so collapse to one
    // row per detector. Without this, "what's urgent?" answers with one issue
    // repeated twenty times.
    dedupeBy: 'detector_id',
    defaultLimit: 20,
    maxLimit: 200,

    fields: {
      id: { column: 'id', type: 'uuid', labels: { en: 'ID', he: 'מזהה', es: 'ID' } },
      // The stable identity of a finding, across detection runs.
      detector_id: {
        column: 'detector_id',
        type: 'string',
        labels: { en: 'finding', he: 'ממצא', es: 'hallazgo' },
      },
      title: {
        column: 'title',
        type: 'string',
        labels: { en: 'title', he: 'כותרת', es: 'título' },
      },
      description: {
        column: 'description',
        type: 'string',
        labels: { en: 'what we noticed', he: 'מה שמנו לב', es: 'qué notamos' },
      },
      recommendation: {
        column: 'recommendation',
        type: 'string',
        labels: { en: 'suggested action', he: 'פעולה מומלצת', es: 'acción sugerida' },
      },
      category: {
        column: 'category',
        type: 'enum',
        format: 'enum',
        labels: { en: 'area', he: 'תחום', es: 'área' },
        enumValues: [
          'acquisition', 'conversion', 'sales', 'cash_flow',
          'retention', 'operations', 'pricing',
        ],
      },
      severity: {
        column: 'severity',
        type: 'enum',
        format: 'enum',
        labels: { en: 'severity', he: 'חומרה', es: 'gravedad' },
        enumValues: ['low', 'medium', 'high', 'critical'],
        // A business rule: "needs attention" is high OR critical, which no
        // single stored value expresses.
        semanticTerms: { urgent: ['high', 'critical'] },
      },
      status: {
        column: 'status',
        type: 'enum',
        format: 'enum',
        labels: { en: 'status', he: 'סטטוס', es: 'estado' },
        enumValues: ['new', 'viewed', 'snoozed', 'dismissed', 'acted', 'automated'],
        // "Still open" means not yet dealt with, in any of its forms.
        semanticTerms: { open: ['new', 'viewed'] },
      },
      estimated_impact_usd: {
        column: 'estimated_impact_usd',
        type: 'money',
        format: 'money',
        labels: { en: 'estimated impact', he: 'השפעה משוערת', es: 'impacto estimado' },
      },
      detected_at: {
        column: 'detected_at',
        type: 'datetime',
        format: 'date',
        labels: { en: 'found', he: 'זוהה', es: 'detectado' },
      },
    },
  },

  // ===========================================================================
  // WEBSITE
  // ===========================================================================
  pages: {
    meaning:
      "the pages of this business's website — the landing page, the home page, whatever a " +
      'visitor actually lands on',
    table: 'website_pages',
    labels: {
      one: { en: 'page', he: 'עמוד', es: 'página' },
      many: { en: 'pages', he: 'עמודים', es: 'páginas' },
    },
    /*
     * "דף נחיתה" — a landing page — is a page, and nothing said so.
     *
     * Asked "הצג דף נחיתה" the planner could not place the noun and answered
     * "אין משימה בשם 'דף נחיתה'": no TASK by that name. True, irrelevant, and
     * confident. The same failure as bookings missing "הזמנות" — an unplaced
     * noun does not produce "I don't know that word", it produces a fluent
     * answer about the wrong thing.
     */
    aliases: [
      'website',
      'site',
      'landing page',
      'landing pages',
      'אתר',
      'עמודים',
      'דף נחיתה',
      'דפי נחיתה',
      'sitio',
      'página de destino',
    ],
    userScope: { kind: 'column', column: 'user_id' },
    labelField: 'title',
    displayFields: ['title', 'slug', 'published', 'page_type'],
    defaultLimit: 50,
    maxLimit: 200,

    fields: {
      id: { column: 'id', type: 'uuid', labels: { en: 'ID', he: 'מזהה', es: 'ID' } },
      title: {
        column: 'title',
        type: 'string',
        labels: { en: 'title', he: 'כותרת', es: 'título' },
        writable: true,
      },
      slug: { column: 'slug', type: 'string', labels: { en: 'address', he: 'כתובת', es: 'dirección' } },
      page_type: {
        column: 'page_type',
        type: 'enum',
        labels: { en: 'type', he: 'סוג', es: 'tipo' },
        /*
         * Declared, so "show my landing page" can become a FILTER rather than a
         * guess. Left as an undeclared string, the planner had no way to know
         * `landing` was a value it could match on — the distinction existed in
         * the data and nowhere the planner could see it.
         *
         * Both values are taken from the code that writes them; there is no
         * check constraint to read them from.
         */
        enumValues: ['landing', 'homepage'],
        enumLabels: {
          landing: { en: 'landing page', he: 'דף נחיתה', es: 'página de destino' },
          homepage: { en: 'homepage', he: 'דף הבית', es: 'página de inicio' },
        },
      },
      published: {
        column: 'published',
        type: 'boolean',
        format: 'boolean',
        labels: { en: 'live', he: 'פורסם', es: 'publicada' },
      },
      published_at: {
        column: 'published_at',
        type: 'datetime',
        format: 'date',
        labels: { en: 'published', he: 'פורסם ב', es: 'publicada el' },
      },
      /**
       * Which site this page belongs to. See `page_views.subdomain`: a business
       * may publish more than one, and a figure that ignores it adds two sites
       * together.
       *
       * `status` is deliberately NOT declared. `website_pages` stores whether a
       * page is live TWICE — `status` text and `published` boolean — and on
       * every live row they agree (7 draft/false, 7 live/true, measured
       * 2026-12-04). `published` is the one this catalog publishes, so a reader
       * has one way to ask and not two that could drift.
       */
      subdomain: {
        column: 'subdomain',
        type: 'string',
        labels: { en: 'subdomain', he: 'תת־דומיין', es: 'subdominio' },
      },
    },

    relations: {
      views: {
        target: 'page_views',
        cardinality: 'many',
        via: { column: 'page_id', side: 'remote' },
        labels: { en: 'visits', he: 'צפיות', es: 'visitas' },
      },
    },
    actions: {
      /**
       * Rename a page, or change its address.
       *
       * `create` is deliberately absent: an empty page is not something anyone
       * wants, and building one is the website generator's job, not a sentence.
       */
      /*
       * A new page, with the blocks a page is expected to have.
       *
       * The only CRUD verb this entity was missing: it could be renamed,
       * published, unpublished and deleted, but not made — so "build me a
       * landing page for the new workshop" had no capability behind it and
       * creating one meant leaving the chat.
       *
       * A homepage is created with the standard section set, exactly as the
       * website API does, because a page row with no blocks is not a page: it
       * publishes as an empty screen.
       */
      create: {
        labels: {
          en: 'create a page',
          he: 'צור עמוד חדש',
          es: 'crear una página',
        },
        risk: 'create',
        requiresConfirmation: true,
        writesRow: false,
        /*
         * A title is the one thing that cannot be derived — the slug is built
         * from it and the type defaults to a landing page.
         *
         * `description` is what the page is SELLING, and it is the difference
         * between a landing page and a second homepage: the generator writes
         * every section about it, taking only the voice and the trade from the
         * business profile. Optional, because "build me a landing page for the
         * summer course" is already a subject.
         */
        requiredFields: ['title'],
        optionalFields: [
          'description',
          'page_type',
          'slug',
          'template_id',
          'website_language',
        ],
      },
      update: {
        labels: { en: 'rename a page', he: 'שנה שם עמוד', es: 'renombrar una página' },
        risk: 'update',
        requiresConfirmation: true,
        optionalFields: ['title'],
      },
      /** Remove a page and everything on it. */
      delete: {
        labels: { en: 'delete a page', he: 'מחק עמוד', es: 'eliminar una página' },
        risk: 'delete',
        requiresConfirmation: true,
      },
      /**
       * Put the site on the web.
       *
       * Refuses a page with no address and a page with nothing enabled on it —
       * both would go live and be worse than not publishing, invisibly. See
       * WebsitePublishService.
       */
      /**
       * ONE PAGE, not the site — which is what the handler does and what the
       * label said the opposite of.
       *
       * `publishPage({ pageId })` has always published a single page. The label
       * read "put the WEBSITE live", so "תפרסם את דף הנחיתה" — publish the
       * landing page — matched nothing here and landed on `update`, whose label
       * ("rename a page") was the only one that mentioned a page at all. The
       * chat then offered to RENAME the page the user asked to publish, and the
       * only thing standing between that and the data was the confirmation
       * card.
       */
      publish: {
        labels: { en: 'publish a page', he: 'פרסם עמוד', es: 'publicar una página' },
        risk: 'update',
        requiresConfirmation: true,
      },
      /** Take it off the web. The content stays; only its visibility changes. */
      unpublish: {
        labels: {
          en: 'unpublish a page',
          he: 'הסר עמוד מהפרסום',
          es: 'retirar una página',
        },
        risk: 'update',
        requiresConfirmation: true,
      },
    },

  },

  page_views: {
    meaning:
      'individual visits to a website page — one row per view, so traffic, visits and "how ' +
      'many people saw it" are counted here',
    table: 'website_page_views',
    labels: {
      one: { en: 'visit', he: 'צפייה', es: 'visita' },
      many: { en: 'visits', he: 'צפיות', es: 'visitas' },
    },
    userScope: { kind: 'column', column: 'user_id' },
    labelField: 'viewed_at',
    displayFields: ['viewed_at', 'device_type', 'country_code'],
    defaultLimit: 100,
    maxLimit: 1000,

    fields: {
      id: { column: 'id', type: 'uuid', labels: { en: 'ID', he: 'מזהה', es: 'ID' } },
      page_id: { column: 'page_id', type: 'uuid', labels: { en: 'page', he: 'עמוד', es: 'página' } },
      viewed_at: {
        column: 'viewed_at',
        type: 'datetime',
        format: 'datetime',
        labels: { en: 'when', he: 'מתי', es: 'cuándo' },
      },
      referer: {
        column: 'referer',
        type: 'string',
        labels: { en: 'came from', he: 'הגיע מ', es: 'vino de' },
      },
      device_type: {
        column: 'device_type',
        type: 'string',
        labels: { en: 'device', he: 'מכשיר', es: 'dispositivo' },
      },
      country_code: {
        column: 'country_code',
        type: 'string',
        labels: { en: 'country', he: 'מדינה', es: 'país' },
      },
      // ip_hash and user_agent are deliberately NOT exposed: they identify a
      // visitor, and nothing an owner asks needs them.
      /**
       * ⚠️ WAS IT THE OWNER LOOKING AT THEIR OWN SITE?
       *
       * The single most important field here, and the easiest to forget. An
       * owner checking their page all week is not traffic, and a visitor count
       * that includes them tells a business its site is working when nobody
       * else has been.
       *
       * EXCLUDE `true` from every count of people. `BaseDetector`'s
       * `resolveUniqueVisitors` is the one implementation that gets this right,
       * and its own comment is the reason to use it rather than re-deriving a
       * count here: "Two implementations of 'how many people visited' drift,
       * and the drift shows up as two insights disagreeing about the same
       * traffic."
       */
      is_owner_view: {
        column: 'is_owner_view',
        type: 'boolean',
        labels: { en: 'the owner viewing', he: 'צפייה של הבעלים', es: 'visita del propietario' },
      },
      /**
       * WHO the view was, as far as the site could tell — not a person.
       *
       * One PERSON is `session_id` where there is one and `ip_hash` otherwise,
       * and a view with neither counts as its own anonymous visitor rather than
       * being dropped. That three-way rule is what `resolveUniqueVisitors`
       * implements; counting distinct `session_id` alone silently discards
       * every view that has none.
       */
      session_id: {
        column: 'session_id',
        type: 'string',
        labels: { en: 'session', he: 'מפגש', es: 'sesión' },
      },
      /** The fallback identity: a HASH, never an address. See `session_id`. */
      ip_hash: {
        column: 'ip_hash',
        type: 'string',
        labels: { en: 'visitor key', he: 'מזהה מבקר', es: 'clave de visitante' },
      },
      /**
       * Which site the view was of.
       *
       * A business can have more than one published subdomain, and a traffic
       * comparison that ignores this adds two sites together. `acq_traffic_drop`
       * windows on it for that reason.
       */
      subdomain: {
        column: 'subdomain',
        type: 'string',
        labels: { en: 'subdomain', he: 'תת־דומיין', es: 'subdominio' },
      },
      /**
       * When the ROW was written, which is not quite when the page was seen.
       *
       * `viewed_at` is the event and is the field to window on. This exists
       * because two detectors range on it, and they are the ones to correct
       * rather than this field to hide — a view recorded late would be counted
       * into the wrong day.
       */
      created_at: {
        column: 'created_at',
        type: 'datetime',
        format: 'date',
        labels: { en: 'created', he: 'נוצר', es: 'creado' },
      },
    },
  },

  // ===========================================================================
  // LEAD CAPTURE LINKS
  // ===========================================================================
  links: {
    meaning:
      'the short tracking links this business shares — one row per link, carrying its ' +
      'running click total',
    table: 'smart_links',
    labels: {
      one: { en: 'link', he: 'קישור', es: 'enlace' },
      many: { en: 'links', he: 'קישורים', es: 'enlaces' },
    },
    aliases: ['tracking links', 'קישורים', 'enlaces'],
    userScope: { kind: 'column', column: 'user_id' },
    labelField: 'name',
    displayFields: ['name', 'click_count', 'conversion_count', 'campaign'],
    searchableFields: ['name', 'campaign'],
    defaultLimit: 50,
    maxLimit: 200,

    fields: {
      id: { column: 'id', type: 'uuid', labels: { en: 'ID', he: 'מזהה', es: 'ID' } },
      name: {
        column: 'name',
        type: 'string',
        labels: { en: 'name', he: 'שם', es: 'nombre' },
        writable: true,
      },
      destination_url: {
        column: 'destination_url',
        type: 'string',
        format: 'url',
        labels: { en: 'points to', he: 'מפנה אל', es: 'destino' },
        writable: true,
      },
      code: { column: 'code', type: 'string', labels: { en: 'code', he: 'קוד', es: 'código' } },
      campaign: {
        column: 'campaign',
        type: 'string',
        writable: true,
        labels: { en: 'campaign', he: 'קמפיין', es: 'campaña' },
      },
      source: {
        column: 'source',
        type: 'string',
        writable: true,
        labels: { en: 'channel', he: 'ערוץ', es: 'canal' },
      },
      click_count: {
        column: 'click_count',
        type: 'number',
        labels: { en: 'clicks', he: 'קליקים', es: 'clics' },
      },
      conversion_count: {
        column: 'conversion_count',
        type: 'number',
        labels: { en: 'signups', he: 'הרשמות', es: 'registros' },
      },
      is_active: {
        column: 'is_active',
        type: 'boolean',
        format: 'boolean',
        labels: { en: 'active', he: 'פעיל', es: 'activo' },
      },
      created_at: {
        column: 'created_at',
        type: 'datetime',
        format: 'date',
        labels: { en: 'created', he: 'נוצר', es: 'creado' },
      },
      /**
       * What the link points AT, as a kind rather than a URL.
       *
       * `web_link_dead_destination` needs it because what counts as broken
       * depends on the kind: an internal destination that no longer exists is
       * dead, while an external one can only be reported as unreachable.
       * `destination_url` carries the address itself.
       */
      destination_type: {
        column: 'destination_type',
        type: 'string',
        labels: { en: 'destination type', he: 'סוג היעד', es: 'tipo de destino' },
      },
    },
    actions: {
      /**
       * "Make me a link for the Instagram campaign."
       *
       * `code` is neither writable nor required: the short code is generated,
       * because one that collided with an existing link would quietly send
       * people to somebody else's destination.
       */
      create: {
        labels: { en: 'create a tracking link', he: 'צור קישור מעקב', es: 'crear un enlace' },
        risk: 'create',
        requiresConfirmation: true,
        requiredFields: ['destination_url'],
        // The short code is generated with a collision retry by the repository.
        handlerSupplies: ['code'],
        optionalFields: ['name', 'campaign', 'source'],
      },
      update: {
        labels: { en: 'update a link', he: 'עדכן קישור', es: 'actualizar un enlace' },
        risk: 'update',
        requiresConfirmation: true,
        optionalFields: ['name', 'campaign', 'source', 'destination_url'],
      },
      /**
       * Turns the link OFF rather than deleting it.
       *
       * A shared link is out in the world — on a card, in a post, in somebody's
       * messages. Deleting the row makes every one of those a dead end and takes
       * the click history with it, which is the record of whether the campaign
       * worked at all.
       */
      deactivate: {
        labels: { en: 'turn off a link', he: 'כבה קישור', es: 'desactivar un enlace' },
        risk: 'update',
        requiresConfirmation: true,
      },
    },

  },

  /**
   * Individual clicks on a smart link.
   *
   * THE FIRST RELATION-SCOPED ENTITY. `smart_link_clicks` has no `user_id` — a
   * click belongs to a link, and only the link knows whose it is. The compiler
   * reaches ownership through an INNER join on `link`; see `userScopeEmbed`.
   *
   * `links.click_count` is a running total kept on the link itself. This entity
   * is the individual events behind it, which is what makes "clicks last week"
   * or "clicks by country" answerable at all.
   */
  link_clicks: {
    table: 'smart_link_clicks',
    meaning: 'individual click events on a smart link — one row per click, unlike links.click_count which is the running total',
    labels: {
      one: { en: 'click', he: 'קליק', es: 'clic' },
      many: { en: 'clicks', he: 'קליקים', es: 'clics' },
    },
    userScope: { kind: 'relation', relation: 'link' },
    // A click has no name of its own; when it happened is what identifies it.
    labelField: 'clicked_at',
    displayFields: ['clicked_at', 'device_type', 'country_code', 'converted'],
    displayRelations: ['link'],
    defaultLimit: 50,
    maxLimit: 500,

    fields: {
      id: { column: 'id', type: 'uuid', labels: { en: 'ID', he: 'מזהה', es: 'ID' } },
      link_id: { column: 'smart_link_id', type: 'uuid', labels: { en: 'link', he: 'קישור', es: 'enlace' }, references: 'links' },
      clicked_at: {
        column: 'clicked_at',
        type: 'datetime',
        format: 'datetime',
        labels: { en: 'clicked at', he: 'זמן קליק', es: 'hora del clic' },
      },
      device_type: {
        column: 'device_type',
        type: 'string',
        labels: { en: 'device', he: 'מכשיר', es: 'dispositivo' },
      },
      country_code: {
        column: 'country_code',
        type: 'string',
        labels: { en: 'country', he: 'מדינה', es: 'país' },
      },
      referer: {
        column: 'referer',
        type: 'string',
        labels: { en: 'came from', he: 'הגיע מ', es: 'procedencia' },
      },
      converted: {
        column: 'converted',
        type: 'boolean',
        format: 'boolean',
        labels: { en: 'converted', he: 'הומר', es: 'convertido' },
      },
      converted_at: {
        column: 'converted_at',
        type: 'datetime',
        format: 'datetime',
        labels: { en: 'converted at', he: 'זמן המרה', es: 'hora de conversión' },
      },
    },

    relations: {
      link: { target: 'links', cardinality: 'one', via: { column: 'smart_link_id', side: 'local' }, labels: { en: 'link', he: 'קישור', es: 'enlace' } },
    },
  },

  /**
   * The business itself — and the working hours clients can book into.
   *
   * ONE row per user, so nothing here takes a target: there is only ever the
   * caller's own profile to act on.
   *
   * `scheduling_availability` is a JSON map of weekday → time ranges, and it is
   * deliberately NOT exposed as a field. A json column renders as
   * "[object Object]", and no planner should be authoring that shape by hand — a
   * fabricated key would silently close a day the business is open. The typed
   * actions below are the only way in: they read the map, edit one day, and
   * write it back whole.
   */
  business_profile: {
    table: 'business_profiles',
    meaning: 'this business itself — its name, its trade, and the weekly hours clients can book',
    /*
     * One row of configuration, not a collection. Reading it returns a company
     * name and a vertical, which answers nothing anyone asks — while looking
     * like an answer. Everything worth knowing here comes from the actions.
     */
    queryable: false,
    labels: {
      one: { en: 'business profile', he: 'פרופיל העסק', es: 'perfil del negocio' },
      many: { en: 'business profile', he: 'פרופיל העסק', es: 'perfil del negocio' },
    },
    /*
     * Nobody calls this their "business profile" — they call it their hours,
     * their availability, their schedule. The formal label is the one word a
     * user will never type, so without these the entity is unreachable by the
     * questions it exists to answer.
     */
    aliases: [
      // Matching is substring-based, so short stems beat exact phrases: "open
      // hours" never appears inside "how many hours are still open", while
      // "hours" does. Over-matching only widens the catalog that gets shown —
      // it costs tokens, never correctness — so the stem is the safer choice.
      'availability',
      'hours',
      'slots',
      'free time',
      'schedule',
      'זמינות',
      'שעות',
      'פנוי',
      'לוח זמנים',
      'disponibilidad',
      'horas',
      'horario',
    ],
    userScope: { kind: 'column', column: 'user_id' },
    labelField: 'company_name',
    displayFields: ['company_name', 'vertical'],
    defaultLimit: 1,
    maxLimit: 1,

    fields: {
      id: { column: 'id', type: 'uuid', labels: { en: 'ID', he: 'מזהה', es: 'ID' } },
      company_name: {
        column: 'company_name',
        type: 'string',
        labels: { en: 'business name', he: 'שם העסק', es: 'nombre del negocio' },
      },
      vertical: {
        column: 'vertical',
        type: 'string',
        labels: { en: 'trade', he: 'תחום', es: 'sector' },
      },
      /*
       * ─────────────────────────────────────────────────────────────────────
       * NO SETTINGS FIELDS HERE, BECAUSE THIS ENTITY CANNOT BE READ.
       *
       * Nine were added on 2026-12-04 — the six operational permissions,
       * `payment_reminder_enabled`, `automations_declined` and
       * `payment_overdue_reminder_days` — so two detectors could read them
       * through BizQL. They are gone, and the reason is narrower than it first
       * looked.
       *
       * `business_profile` is declared `queryable: false`, and `validatePlan`
       * refuses a `find` or `compute` on it outright: "holds one row of
       * configuration and cannot be read with find. Everything it knows is
       * exposed as an action." So a declared field here is a field the query
       * layer has promised never to serve.
       *
       * THE DETECTORS NONETHELESS WORKED, and that is the part worth noticing.
       * `validatePlan` is the PLANNER's gate; the compiler does not enforce
       * `queryable`, so `detectorRows({ entity: 'business_profile' })` compiled
       * and ran, and the insight dry run was identical. It worked by relying on
       * two layers disagreeing about whether this entity may be read — which is
       * a latent inconsistency, not a permission.
       *
       * What it did NOT do is reach the planner's prompt: `catalogPrompt` prints
       * `f: (not queryable — one configuration row; use the actions below)` for
       * such an entity and lists no fields at all. That suppression is
       * deliberate and its own comment explains it. So these nine were
       * invisible to the model and bought the chat nothing.
       *
       * Both detectors read the profile through
       * `businessProfileRepository.findByUserId` now, which selects `*` scoped
       * to the owner: a repository read of configuration, CLAUDE.md rule 1, and
       * better than the raw `.from('business_profiles')` either of them started
       * with.
       *
       * THE RULE: before declaring a field, check the entity's `queryable`. If
       * it is false, nothing can legitimately read the field, and the only
       * thing a declaration adds is a read path that two layers disagree about.
       * ─────────────────────────────────────────────────────────────────────
       */
    },

    actions: {
      /**
       * "Send my accountant last quarter's ledger."
       *
       * ───────────────────────────────────────────────────────────────────────
       * The ledger is a REPORT, not a row: it is assembled from payments,
       * refunds and invoices over a period, with tax and fee splits and
       * per-currency totals. It had exactly one way out of the platform — an
       * authenticated browser download from the export modal — so nothing on the
       * server could ask for it and no automation could be built on it.
       *
       * It lives on `business_profile` rather than on a `reports` entity of its
       * own because every entity in this catalog must name a real table that the
       * physical schema validates against, and a derived report has no table;
       * declaring one would fail the catalog build at import. `business_profile`
       * is the singleton that already carries the actions which are ABOUT the
       * business rather than about a row — which is exactly what a ledger is.
       *
       * `risk: 'read'` and no confirmation: this only produces the report.
       * Emailing it is a separate, confirmed `contacts.send` step, so the
       * dangerous half stays behind the gate that already guards sends rather
       * than being smuggled in behind a read.
       *
       * The parameters mirror the export modal one-for-one, so the chat, the
       * kernel and the download produce the same file from the same request.
       * `period` accepts the modal's presets plus `last_quarter` and
       * `last_year`, which are what an accountant actually asks for; supplying
       * `from`/`to` instead is the modal's "custom".
       * ───────────────────────────────────────────────────────────────────────
       */
      export_ledger: {
        labels: {
          en: 'export the ledger for a period (for the accountant)',
          he: 'הפקת דוח הנהלת חשבונות לתקופה (לרואה החשבון)',
          es: 'exportar el libro mayor de un período (para el contador)',
        },
        risk: 'read',
        requiresConfirmation: false,
        // Parameters, not columns of business_profiles.
        writesRow: false,
        // One profile per user: there is nothing to point at.
        needsTarget: false,
        /*
         * Nothing is required.
         *
         * "Export the ledger" with no period is a complete request — it means
         * the current month, which is what the modal opens on. Demanding a
         * period would turn the commonest phrasing into a clarifying question.
         */
        optionalFields: [
          'period',
          'from',
          'to',
          'format',
          'include_payments',
          'include_refunds',
          'include_invoices',
          'include_fees',
          'include_tax',
          'include_references',
          // What to hand back beyond the totals: the ledger rows themselves, and
          // the rendered file as base64 — the latter drops straight into an
          // email attachment, which is what makes "send the accountant the
          // ledger" composable without a download nobody server-side can fetch.
          'include_rows',
          'include_file',
        ],
      },
      /**
       * "Change Tuesday to 9-2 only."
       *
       * Replaces one weekday's hours and leaves the rest of the week alone.
       * Whole-day replacement rather than appending a range, because that is
       * what the sentence means: naming the hours a day HAS is a statement about
       * the whole day, not an addition to it.
       */
      set_availability: {
        labels: {
          en: 'set the working hours for one weekday',
          he: 'קבע שעות עבודה ליום בשבוע',
          es: 'fijar el horario de un día de la semana',
        },
        risk: 'update',
        requiresConfirmation: true,
        writesRow: false,
        // One profile per user: there is nothing to point at.
        needsTarget: false,
        requiredFields: ['day', 'start', 'end'],
      },
      /**
       * "I don't work Fridays any more." Empties one day, which is what closed
       * means.
       *
       * The label says "stop working on a day" rather than "close a day":
       * offered the terser wording the planner reached for `set_availability`
       * with 00:00–00:00 instead, which is not a working day at all.
       */
      clear_availability: {
        labels: {
          en: 'stop working on a day (close it entirely)',
          he: 'הפסק לעבוד ביום מסוים (סגור אותו)',
          es: 'dejar de trabajar un día (cerrarlo)',
        },
        risk: 'update',
        requiresConfirmation: true,
        writesRow: false,
        // One profile per user: there is nothing to point at.
        needsTarget: false,
        requiredFields: ['day'],
      },
      /**
       * "How much of Wednesday is still free?"
       *
       * READS. Availability was write-only: the owner could set their hours and
       * close a day, and could not ask what was left of one. Asked "מה הזמינות
       * שלי ביום רביעי?" the planner did the only thing the catalog allowed and
       * listed BOOKINGS — two of them, one completed and one cancelled, neither
       * of which says whether Wednesday is free. Pressed for hours it answered
       * "0 שעות פתוחות היום": the wrong day, and a number nothing could supply.
       *
       * Working hours minus what is actually booked. `service` is optional and
       * changes the question from "how long" to "how many": free minutes are one
       * answer, appointments that still fit are another, and only the caller
       * knows which was meant.
       *
       * No confirmation and no risk — it changes nothing.
       */
      open_time: {
        labels: {
          // Worded with the words people use. "free" alone lost every English
          // phrasing built on "open" — "how many hours are still open on
          // Wednesday" read as a field lookup on the profile, which has three
          // columns and cannot answer anything.
          en: 'how many hours or slots are still open / free / available on a given day',
          he: 'כמה שעות או פגישות פנויות/פתוחות נשארו ביום מסוים',
          es: 'cuántas horas o huecos quedan libres / disponibles en un día',
        },
        risk: 'read',
        requiresConfirmation: false,
        writesRow: false,
        // One profile per user: there is nothing to point at.
        needsTarget: false,
        requiredFields: ['date'],
        optionalFields: ['service'],
        /*
         * Named in the same shape the handler returns, so a placeholder maps
         * straight onto a property with nothing in between to drift.
         */
        returns: {
          date: { labels: { en: 'date', he: 'תאריך', es: 'fecha' }, format: 'date' },
          weekday: { labels: { en: 'weekday', he: 'יום בשבוע', es: 'día' } },
          isWorkingDay: { labels: { en: 'is a working day', he: 'יום עבודה', es: 'día laborable' } },
          freeMinutes: { labels: { en: 'free minutes', he: 'דקות פנויות', es: 'minutos libres' } },
          bookedMinutes: { labels: { en: 'booked minutes', he: 'דקות תפוסות', es: 'minutos ocupados' } },
          slots: { labels: { en: 'appointments that still fit', he: 'פגישות שעוד נכנסות', es: 'citas que caben' } },
        },
      },
    },
  },

  /**
   * The sections a website page is built from — what an owner means by "my
   * about section".
   *
   * RELATION-SCOPED, like link_clicks: `website_blocks` carries no `user_id`,
   * and only its page knows whose it is.
   *
   * `content` is deliberately not a writable field. It is a JSON object whose
   * shape depends on the section type — an FAQ holds its questions in there —
   * and a planner writing it wholesale would erase everything it did not think
   * to mention. WebsiteSectionService merges named keys instead.
   */
  sections: {
    table: 'website_blocks',
    meaning: 'the sections that make up a website page, in the order they appear',
    labels: {
      one: { en: 'section', he: 'מקטע', es: 'sección' },
      many: { en: 'sections', he: 'מקטעים', es: 'secciones' },
    },
    aliases: ['blocks', 'מקטעים', 'בלוקים', 'secciones'],
    userScope: { kind: 'relation', relation: 'page' },
    labelField: 'block_type',
    displayFields: ['block_type', 'position', 'enabled'],
    searchableFields: ['block_type'],
    defaultLimit: 50,
    maxLimit: 100,

    fields: {
      id: { column: 'id', type: 'uuid', labels: { en: 'ID', he: 'מזהה', es: 'ID' } },
      page_id: { column: 'page_id', type: 'uuid', labels: { en: 'page', he: 'עמוד', es: 'página' }, references: 'pages' },
      block_type: {
        column: 'block_type',
        type: 'enum',
        format: 'enum',
        labels: { en: 'section', he: 'סוג מקטע', es: 'sección' },
        // Declared so the planner emits the STORED token.
        //
        // Left as a free string, "hide the FAQ section" produced
        // block_type = "FAQ" — which matches nothing, because the value on the
        // row is `faq`. The section would simply not be found, and the user
        // would be told they have no FAQ while looking at one.
        enumValues: [
          'header',
          'hero',
          'about',
          'services',
          'process',
          'testimonials',
          'faq',
          'cta',
          'contact_form',
          'booking_widget',
          'footer',
          'features',
          'pricing',
        ],
        enumLabels: {
          header: { en: 'header', he: 'כותרת עליונה', es: 'encabezado' },
          hero: { en: 'hero banner', he: 'באנר ראשי', es: 'banner principal' },
          features: { en: 'features', he: 'תכונות', es: 'características' },
          pricing: { en: 'pricing', he: 'מחירים', es: 'precios' },
          about: { en: 'about', he: 'אודות', es: 'sobre nosotros' },
          services: { en: 'services', he: 'שירותים', es: 'servicios' },
          process: { en: 'how it works', he: 'איך זה עובד', es: 'cómo funciona' },
          testimonials: { en: 'testimonials', he: 'המלצות', es: 'testimonios' },
          faq: { en: 'FAQ', he: 'שאלות נפוצות', es: 'preguntas frecuentes' },
          cta: { en: 'call to action', he: 'קריאה לפעולה', es: 'llamada a la acción' },
          contact_form: { en: 'contact form', he: 'טופס יצירת קשר', es: 'formulario de contacto' },
          booking_widget: { en: 'booking widget', he: 'קביעת פגישה', es: 'reservas' },
          footer: { en: 'footer', he: 'כותרת תחתונה', es: 'pie de página' },
        },
      },
      position: {
        column: 'position',
        type: 'number',
        labels: { en: 'order on the page', he: 'סדר בעמוד', es: 'orden en la página' },
      },
      enabled: {
        column: 'enabled',
        type: 'boolean',
        format: 'boolean',
        labels: { en: 'shown', he: 'מוצג', es: 'visible' },
      },
      /**
       * What the block actually holds — the text, the fields, the button.
       *
       * Shapeless by block type, so quotable and never groupable: a heading's
       * content and a booking widget's share no keys. `web_incomplete_content`
       * reads it to tell a block that EXISTS from one that has been filled in,
       * which is a distinction `enabled` cannot make — an empty enabled block
       * is a live page with a gap in it.
       */
      content: {
        column: 'content',
        type: 'json',
        labels: { en: 'content', he: 'תוכן', es: 'contenido' },
      },
    },

    relations: {
      page: {
        target: 'pages',
        cardinality: 'one',
        via: { column: 'page_id', side: 'local' },
        labels: { en: 'page', he: 'עמוד', es: 'página' },
      },
    },

    actions: {
      /**
       * "Rewrite the about section's text."
       *
       * ONE named field. The generator returns a string, so a whole-section
       * rewrite would write that string over an object and take an FAQ's
       * questions with it. Refuses a field the section does not have, rather
       * than adding a key the renderer ignores and reporting success.
       */
      regenerate: {
        labels: {
          en: 'rewrite part of a section with AI',
          he: 'שכתב חלק ממקטע באמצעות AI',
          es: 'reescribir parte de una sección con IA',
        },
        risk: 'update',
        requiresConfirmation: true,
        writesRow: false,
        requiredFields: ['field'],
      },
      /**
       * Add a section to a page.
       *
       * Appended at the end: "add a testimonials section" says nothing about
       * where, and inserting it mid-page would silently shift everything below.
       */
      add: {
        labels: { en: 'add a section to a page', he: 'הוסף מקטע לעמוד', es: 'añadir una sección' },
        risk: 'create',
        requiresConfirmation: true,
        writesRow: false,
        /*
         * There is no section to point at — this one MAKES it. Every sibling
         * here acts on a row and calls `requireTargetId`; `add` alone takes
         * `_q` and reads only `data`, so demanding a target asked the planner
         * to describe something that does not exist yet. It answered by
         * inventing filters ("block_type = testimonials"), failed validation
         * twice, and "תוסיף לדף הנחיתה סקשן של המלצות" spent both repair rounds
         * before giving up. The page it belongs to travels in `page_id`, which
         * is already required.
         */
        needsTarget: false,
        requiredFields: ['page_id', 'block_type'],
        optionalFields: ['heading', 'text'],
      },
      /**
       * Remove a section and its words for good. `hide` is the reversible
       * option and the one to prefer.
       */
      delete: {
        labels: { en: 'delete a section', he: 'מחק מקטע', es: 'eliminar una sección' },
        risk: 'delete',
        requiresConfirmation: true,
        writesRow: false,
      },
      /**
       * Move a section up or down. Relative rather than an absolute position,
       * because that is how people say it and it needs no knowledge of the
       * current numbering.
       */
      move: {
        labels: { en: 'move a section up or down', he: 'הזז מקטע', es: 'mover una sección' },
        risk: 'update',
        requiresConfirmation: true,
        writesRow: false,
        requiredFields: ['direction'],
      },
      /**
       * "Change the about section to say …"
       *
       * Heading and body are named separately rather than as raw JSON, and the
       * service decides which key each one lands in by looking at the section —
       * a hero calls its heading `headline`, an about calls it `title`.
       */
      set_content: {
        labels: {
          en: "change a section's wording",
          he: 'שנה את התוכן של מקטע',
          es: 'cambiar el texto de una sección',
        },
        risk: 'update',
        requiresConfirmation: true,
        writesRow: false,
        optionalFields: ['heading', 'text'],
      },
      /** "Take the FAQ off the site for now." Reversible, and the words survive. */
      hide: {
        labels: {
          en: 'hide a section from the site',
          he: 'הסתר מקטע מהאתר',
          es: 'ocultar una sección del sitio',
        },
        risk: 'update',
        requiresConfirmation: true,
        writesRow: false,
      },
      /** Put a hidden section back. */
      show: {
        labels: {
          en: 'show a hidden section again',
          he: 'הצג מקטע מוסתר',
          es: 'mostrar una sección oculta',
        },
        risk: 'update',
        requiresConfirmation: true,
        writesRow: false,
      },
    },
  },

  /**
   * The stages a contact moves through, as THIS business defines them.
   *
   * Already read at query time — `contacts.stage` declares this table as its
   * `enumSource`, which is how "my leads" resolves correctly for a tutor whose
   * stages are inquiry/family_enrolled and a consultant whose stages are
   * closed_won/active_project. Exposing it as an entity makes the vocabulary
   * itself visible and editable rather than only implied.
   */
  pipeline_stages: {
    table: 'crm_pipeline_stages',
    meaning: 'the stages this business moves contacts through, in order',
    labels: {
      one: { en: 'pipeline stage', he: 'שלב בתהליך', es: 'etapa' },
      many: { en: 'pipeline stages', he: 'שלבים בתהליך', es: 'etapas' },
    },
    userScope: { kind: 'column', column: 'user_id' },
    labelField: 'stage_label',
    displayFields: ['stage_label', 'position', 'stage_type'],
    searchableFields: ['stage_label'],
    defaultLimit: 50,
    maxLimit: 100,

    fields: {
      id: { column: 'id', type: 'uuid', labels: { en: 'ID', he: 'מזהה', es: 'ID' } },
      stage_key: {
        column: 'stage_key',
        type: 'string',
        labels: { en: 'key', he: 'מזהה', es: 'clave' },
        writable: true,
      },
      stage_label: {
        column: 'stage_label',
        type: 'string',
        labels: { en: 'name', he: 'שם', es: 'nombre' },
        writable: true,
      },
      stage_type: {
        column: 'stage_type',
        type: 'string',
        labels: { en: 'kind', he: 'סוג', es: 'tipo' },
        writable: true,
      },
      position: {
        column: 'position',
        type: 'number',
        labels: { en: 'order', he: 'סדר', es: 'orden' },
        writable: true,
      },
    },

    actions: {
      /**
       * Add a stage to the pipeline.
       *
       * `stage_type` classifies it into the stable vocabulary the semantic layer
       * reasons about — lead, prospect, client and so on — which is what lets
       * "my leads" keep working after a business invents a stage of its own.
       */
      create: {
        labels: { en: 'add a pipeline stage', he: 'הוסף שלב', es: 'añadir una etapa' },
        risk: 'create',
        requiresConfirmation: true,
        requiredFields: ['stage_label'],
        // The business vertical and the ordering come from the account, and the
        // key is derived from the label — none is a question worth asking.
        handlerSupplies: ['vertical', 'stage_key', 'position'],
        optionalFields: ['stage_type', 'position'],
      },
    },
  },

  // ===========================================================================
  // CHANNEL REACH — what the outside world saw
  // ===========================================================================
  /**
   * Daily per-platform reach, synced from the connected marketing accounts.
   *
   * One row per platform per day, so every question about it is an aggregate:
   * summing `reach` over a month is the answer to "how many people saw me on
   * Facebook", and the row for a single day rarely means anything on its own.
   */
  channel_metrics: {
    table: 'channel_metrics_daily',
    meaning: 'daily reach and engagement per connected platform — one row per platform per day, so totals need summing over a period',
    labels: {
      one: { en: 'channel day', he: 'יום ערוץ', es: 'día de canal' },
      many: { en: 'channel metrics', he: 'נתוני ערוצים', es: 'métricas de canal' },
    },
    userScope: { kind: 'column', column: 'user_id' },
    labelField: 'platform',
    displayFields: ['platform', 'metric_date', 'reach', 'impressions', 'engagements'],
    searchableFields: ['platform'],
    defaultLimit: 50,
    maxLimit: 500,

    fields: {
      id: { column: 'id', type: 'uuid', labels: { en: 'ID', he: 'מזהה', es: 'ID' } },
      platform: {
        column: 'platform',
        type: 'string',
        labels: { en: 'platform', he: 'פלטפורמה', es: 'plataforma' },
      },
      metric_date: {
        column: 'metric_date',
        type: 'date',
        format: 'date',
        labels: { en: 'date', he: 'תאריך', es: 'fecha' },
      },
      reach: {
        column: 'reach',
        type: 'number',
        labels: { en: 'people reached', he: 'אנשים שנחשפו', es: 'personas alcanzadas' },
      },
      impressions: {
        column: 'impressions',
        type: 'number',
        labels: { en: 'impressions', he: 'חשיפות', es: 'impresiones' },
      },
      engagements: {
        column: 'engagements',
        type: 'number',
        labels: { en: 'engagements', he: 'אינטראקציות', es: 'interacciones' },
      },
      profile_views: {
        column: 'profile_views',
        type: 'number',
        labels: { en: 'profile views', he: 'צפיות בפרופיל', es: 'vistas del perfil' },
      },
      website_clicks: {
        column: 'website_clicks',
        type: 'number',
        labels: { en: 'website clicks', he: 'קליקים לאתר', es: 'clics al sitio' },
      },
      followers_count: {
        column: 'followers_count',
        type: 'number',
        labels: { en: 'followers', he: 'עוקבים', es: 'seguidores' },
      },
      visitors: {
        column: 'visitors',
        type: 'number',
        labels: { en: 'visitors', he: 'מבקרים', es: 'visitantes' },
      },
    },
  },

  /**
   * Which marketing accounts are connected, and whether they are still syncing.
   *
   * `account_token` is DELIBERATELY NOT DECLARED. It is an OAuth credential, and
   * the compiler can only select fields the catalog names — so leaving it out
   * makes it unreachable by any question, phrased any way, rather than relying on
   * a `readable: false` flag somebody might later flip. The safest field is the
   * one that was never declared.
   *
   * No relation to `channel_metrics`: they line up on `platform` + `account_id`,
   * which is not a foreign key, and PostgREST cannot embed across one. Both are
   * scoped by `user_id` and filterable by platform, which answers the questions
   * people actually ask of them.
   */
  channel_connections: {
    table: 'channel_connections',
    meaning: 'the marketing accounts connected to this business, and the health of their data sync',
    /*
     * THE HEBREW NAME HAD TO STOP BEING A WORD FOR "BILLS".
     *
     * Measured 2026-12-10, twice: "הצג לי את החשבונות מחוברים שלי" planned
     * `find:invoices` and listed Tal Omer's unpaid bills, and "כמה חשבונות
     * מחוברים היו לי בחודש שעבר?" answered "2" from invoices under a sentence
     * about connected accounts. `חשבונות` is both "accounts" and "bills", and
     * `invoices` claims it as an alias — correctly, it IS what a Hebrew speaker
     * calls a bill.
     *
     * Entity choice is made from the header line, which renders the ENGLISH
     * labels plus the aliases. So for a Hebrew reader this entity's line read
     * "connected account/connected accounts" and carried no Hebrew at all,
     * while `invoices` carried `חשבונות`, `חוב` and `חובות`. There was only one
     * Hebrew candidate in the prompt and it was the wrong one. (`מחובר` even
     * contains `חוב`, so the singular collided too.)
     *
     * So the label is now built on `ערוץ` — channel — which no other entity
     * claims, and the words an owner would actually type are declared as
     * ALIASES, where the header line will show them. `חשבונות מחוברים` is
     * strictly more specific than `חשבונות`, so it never steals a question
     * about bills.
     */
    labels: {
      one: { en: 'connected account', he: 'ערוץ שיווק מחובר', es: 'cuenta conectada' },
      many: { en: 'connected accounts', he: 'ערוצי שיווק מחוברים', es: 'cuentas conectadas' },
    },
    aliases: ['חשבונות מחוברים', 'חשבון מחובר', 'ערוצים מחוברים'],
    userScope: { kind: 'column', column: 'user_id' },
    labelField: 'account_name',
    displayFields: ['account_name', 'platform', 'last_synced_at', 'insights_enabled'],
    searchableFields: ['account_name', 'platform'],
    defaultLimit: 50,
    maxLimit: 100,

    fields: {
      id: { column: 'id', type: 'uuid', labels: { en: 'ID', he: 'מזהה', es: 'ID' } },
      account_name: {
        column: 'account_name',
        type: 'string',
        labels: { en: 'account', he: 'חשבון', es: 'cuenta' },
      },
      platform: {
        column: 'platform',
        type: 'string',
        labels: { en: 'platform', he: 'פלטפורמה', es: 'plataforma' },
      },
      insights_enabled: {
        column: 'insights_enabled',
        type: 'boolean',
        format: 'boolean',
        labels: { en: 'insights on', he: 'תובנות פעילות', es: 'informes activos' },
      },
      connected_at: {
        column: 'connected_at',
        type: 'datetime',
        format: 'date',
        labels: { en: 'connected', he: 'חובר', es: 'conectado' },
      },
      last_synced_at: {
        column: 'last_synced_at',
        type: 'datetime',
        format: 'datetime',
        labels: { en: 'last synced', he: 'סנכרון אחרון', es: 'última sincronización' },
      },
      last_sync_error: {
        column: 'last_sync_error',
        type: 'string',
        labels: { en: 'sync error', he: 'שגיאת סנכרון', es: 'error de sincronización' },
      },
    },
    actions: {
      /**
       * Disconnect an account and delete the history that came with it.
       *
       * Not reversible: the stored metrics go too, because leaving them would
       * mean numbers on the dashboard from an account the owner can no longer
       * reach a reconnect button for. Deliberately at delete risk.
       */
      disconnect: {
        labels: {
          en: 'disconnect an account and delete its data',
          he: 'נתק חשבון ומחק את הנתונים שלו',
          es: 'desconectar una cuenta y borrar sus datos',
        },
        risk: 'delete',
        requiresConfirmation: true,
        writesRow: false,
      },
      /**
       * "Refresh my Facebook numbers."
       *
       * Pulls fresh metrics for EVERY connected account, not one — the sync
       * service works per user, and refreshing a single channel while leaving
       * the others stale would make the totals beside them disagree.
       *
       * No target for the same reason.
       */
      sync: {
        labels: {
          en: 'refresh the numbers from connected accounts',
          he: 'רענן נתונים מהחשבונות המחוברים',
          es: 'actualizar los datos de las cuentas conectadas',
        },
        risk: 'update',
        requiresConfirmation: false,
        writesRow: false,
        needsTarget: false,
      },
    },

  },

  // ===========================================================================
  // AUTOMATIONS — the agents the owner built, and whether they are working
  // ===========================================================================


  // ===========================================================================
  // EMAIL DELIVERY
  // ===========================================================================
  emails: {
    meaning:
      'the messages this business has sent to its clients, and what became of them — ' +
      'delivered, opened, bounced',
    table: 'email_sends',
    labels: {
      one: { en: 'email', he: 'אימייל', es: 'correo' },
      many: { en: 'emails', he: 'אימיילים', es: 'correos' },
    },
    userScope: { kind: 'column', column: 'user_id' },
    labelField: 'subject',
    displayFields: ['subject', 'to_email', 'status', 'sent_at'],
    displayRelations: ['contact'],
    searchableFields: ['subject', 'to_email'],
    defaultLimit: 50,
    maxLimit: 500,

    fields: {
      id: { column: 'id', type: 'uuid', labels: { en: 'ID', he: 'מזהה', es: 'ID' } },
      contact_id: { column: 'contact_id', type: 'uuid', labels: { en: 'contact', he: 'איש קשר', es: 'contacto' } },
      subject: {
        column: 'subject',
        type: 'string',
        labels: { en: 'subject', he: 'נושא', es: 'asunto' },
      },
      to_email: {
        column: 'to_email',
        type: 'string',
        format: 'email',
        labels: { en: 'sent to', he: 'נשלח אל', es: 'enviado a' },
      },
      status: {
        column: 'status',
        type: 'string',
        labels: { en: 'status', he: 'סטטוס', es: 'estado' },
      },
      sent_at: {
        column: 'sent_at',
        type: 'datetime',
        format: 'datetime',
        labels: { en: 'sent', he: 'נשלח', es: 'enviado' },
      },
      delivered_at: {
        column: 'delivered_at',
        type: 'datetime',
        format: 'datetime',
        labels: { en: 'delivered', he: 'נמסר', es: 'entregado' },
      },
      /*
       * `opened_at`, `open_count` and `click_count` are NOT exposed, and that is
       * deliberate.
       *
       * Open and click tracking are off: both require a CNAME for a tracking
       * subdomain, a 1x1 pixel in every email and every link rewritten to
       * redirect through the provider, and that was weighed and declined for
       * mail sent on behalf of small businesses to their own clients. So those
       * three columns are structurally null on every row.
       *
       * Exposing them let the chat answer "how many of my emails were opened?"
       * with a confident, well-formatted 0 — which is worse than not answering,
       * because a zero reads as a measurement. Absent from the catalogue, the
       * planner cannot build that query and says so instead.
       *
       * Re-add all three in the same commit as any decision to enable tracking.
       */
      // body_html is not exposed: it is large, and no question needs the markup.
    },

    relations: {
      contact: {
        target: 'contacts',
        cardinality: 'one',
        via: { column: 'contact_id', side: 'local' },
        labels: { en: 'contact', he: 'איש קשר', es: 'contacto' },
      },
    },
  },
};
