/**
 * Data export classification (DE-2; BUSINESS_OS_DATA_EXPORT_DE2_WORKPLAN.md §8;
 * requirement BUSINESS_OS_DATA_EXPORT_REQUIREMENT.md §0.3.6, FR-E17…FR-E19).
 *
 * THIS is the CI enforcement of the required `export` field. Jest is
 * transpile-only and no type gate covers lib/business-os/purge/descriptors.ts
 * (SA DE-2 review, SA-Q1 declined), so a descriptor without `export` is caught
 * here at runtime, not by `tsc`.
 *
 * Every rule is a pure function (lib/business-os/data-export/classification.ts)
 * run twice: once over the real descriptors, once over a planted bad input
 * (the negative control), so an assertion that cannot fail is visible.
 *
 * DE-7 (BUSINESS_OS_DATA_EXPORT_DE7_WORKPLAN.md §5, §8 D-1…D-4, D-14, D-17;
 * SA review DE-7 C-7): the table flag is now false (no table is planned).
 * Every negative control that planted on `smart_links` "because it is still
 * planned" moved to `website_page_views` (excluded, visitor tracking) and
 * keeps its asserted message. The DE-7 block is appended at the end.
 */

import fs from 'fs';
import path from 'path';

// sections.ts imports the repositories; only its registry is read here.
jest.mock('@/lib/repositories/UserProfileRepository', () => ({ userProfileRepository: {} }));
jest.mock('@/lib/repositories/BusinessDataExportRepository', () => ({ businessDataExportRepository: {} }));

import { PURGE_DESCRIPTORS, STORAGE_DESCRIPTORS } from '@/lib/business-os/purge/descriptors';
import type { PurgeDescriptor } from '@/lib/business-os/purge/types';
import { EXPORT_SECTIONS } from '@/lib/business-os/data-export/sections';
import { NON_TABLE_SECTIONS } from '@/lib/business-os/data-export/classificationTypes';
import {
  DENY_EXCEPTIONS,
  ExportClassificationError,
  exportClassificationOf,
  exportColumnDrift,
  exportColumnsMissing,
  exportColumnsOf,
  exportDescriptorOfSection,
  isDeniedColumn,
  matchesSecretDeny,
  rowFilterInList,
  rowFilterNullabilityProblems,
  SECRET_COLUMN_DENY_EXACT,
  SECRET_COLUMN_DENY_PATTERNS,
  sectionRegistryProblems,
  staleDenyExceptions,
  storageExportProblems,
  tableExportProblems,
  // DE-7: the parent-scoped read's CI and request-time rules.
  viaParentOf,
  viaParentProblems,
} from '@/lib/business-os/data-export/classification';

/**
 * DE-4 U-2 fixture (SA-Q10): the live columns of the eight client_records
 * tables, verbatim and in live order from the T-0 Q1 output (DE-4 workplan
 * §10.1, prod, 2026-10-15). JSON, not .ts: every .ts under __tests__ is a
 * suite. A migration adding a column to one of these tables adds it here AND
 * classifies it in its descriptor. `is_nullable` is carried for the rowFilter
 * column only (SA C-6).
 */
import DE4_LIVE_FIXTURE from './fixtures/de4-live-columns.json';
// DE-5 (SA C-4): the catalog's `type: 'money'` fields feed the currency-pairing
// completeness check. catalog.ts imports types only, so nothing else loads.
import { SEMANTIC_CATALOG } from '@/lib/business-os/catalog/catalog';

type LiveColumn = { table_name: string; column_name: string; is_nullable?: string };
const DE4_LIVE_COLUMN_COUNTS: Record<string, number> = DE4_LIVE_FIXTURE.counts;
const DE4_NULLABILITY: Record<string, string> = DE4_LIVE_FIXTURE.is_nullable;
const DE4_LIVE_COLUMNS: LiveColumn[] = Object.entries(DE4_LIVE_FIXTURE.tables as Record<string, string[]>).flatMap(
  ([table_name, columns]) =>
    columns.map((column_name) => {
      const nullable = DE4_NULLABILITY[`${table_name}.${column_name}`];
      return nullable ? { table_name, column_name, is_nullable: nullable } : { table_name, column_name };
    })
);

/**
 * `planned` expires. DE-7 flipped the table flag to false (every table is now
 * include or exclude, and T-1 runs with it, so a planned table fails CI);
 * DE-8b flips the files flag. Two flags because files arrive after DE-7
 * (SA-Q2). DE-7: was `true`.
 */
const PLANNED_TABLES_ALLOWED = false;
// DE-8b (T-1): was `true`. Both file buckets are classified now.
const PLANNED_FILES_ALLOWED = false;

const REPO = path.join(__dirname, '..', '..', '..', '..');
const PURGE_DIR = path.join(REPO, 'lib', 'business-os', 'purge');

const tableProblems = (ds: readonly { table: string; export?: unknown }[], plannedAllowed = PLANNED_TABLES_ALLOWED) =>
  ds.flatMap((d) => tableExportProblems(d, { plannedAllowed }));
const bucketProblems = (ds: readonly { bucket: string; export?: unknown }[], plannedAllowed = PLANNED_FILES_ALLOWED) =>
  ds.flatMap((d) => storageExportProblems(d, { plannedAllowed }));

const byTable = new Map(PURGE_DESCRIPTORS.map((d) => [d.table, d] as const));
/** A real descriptor with its `export` replaced, for negative controls. */
const withExport = (table: string, value: unknown) => ({ ...byTable.get(table)!, export: value });
const sectionIds = EXPORT_SECTIONS.map((s) => s.id);

describe('T-1 every descriptor carries a valid export classification', () => {
  it('every table descriptor (non-vacuous)', () => {
    expect(PURGE_DESCRIPTORS.length).toBeGreaterThan(150);
    expect(tableProblems(PURGE_DESCRIPTORS)).toEqual([]);
  });

  it('every storage descriptor (non-vacuous)', () => {
    expect(STORAGE_DESCRIPTORS.length).toBeGreaterThanOrEqual(3);
    expect(bucketProblems(STORAGE_DESCRIPTORS)).toEqual([]);
  });

  it('negative controls: no export, an unknown kind, a bucket shaped like a table', () => {
    const { export: _dropped, ...noExport } = byTable.get('crm_tasks')!;
    void _dropped;
    expect(tableProblems([noExport])).toEqual(['crm_tasks: no export classification']);
    expect(tableProblems([withExport('crm_tasks', { kind: 'maybe' })])).toEqual(['crm_tasks: unknown export kind "maybe"']);
    expect(
      bucketProblems([{ bucket: 'x', export: { kind: 'include', folder: 'f', columns: ['id'] } }])
    ).toEqual(['x: a bucket has no columns or section']);
    expect(bucketProblems([{ bucket: 'x' }])).toEqual(['x: no export classification']);
    expect(bucketProblems([{ bucket: 'x', export: { kind: 'include', folder: ' ' } }])).toEqual(['x: include without a folder']);
  });
});

describe('T-2 an exclude carries a reason', () => {
  it('negative control: a blank reason is flagged, for tables and buckets', () => {
    expect(tableProblems([withExport('email_sends', { kind: 'exclude', reason: '  ' })])).toEqual([
      'email_sends: exclude without a reason',
    ]);
    expect(bucketProblems([{ bucket: 'x', export: { kind: 'exclude', reason: '' } }])).toEqual(['x: exclude without a reason']);
  });
});

describe('T-3 an include lists explicit, well-formed columns', () => {
  // DE-6 (SA-Q1 (2)): an include without rowKey must list `id`, so each
  // malformed plant now sits next to a well-formed `id`; otherwise the new
  // rule would add a second problem and hide which rule each case pins.
  it.each([
    [[], 'profiles: include needs a non-empty column list'],
    [['id', '*'], 'profiles: malformed column "*"'],
    [['id', 'a, b'], 'profiles: malformed column "a, b"'],
    [['id', 'id'], 'profiles: duplicate column id'],
    [['id', 'Id'], 'profiles: malformed column "Id"'],
  ])('negative control: %j is flagged', (columns, problem) => {
    expect(tableProblems([withExport('profiles', { kind: 'include', section: 'user_profile', columns })])).toEqual([problem]);
  });

  it('negative control: an include with no section is flagged', () => {
    expect(tableProblems([withExport('profiles', { kind: 'include', columns: ['id'] })])).toEqual([
      'profiles: include without a section',
    ]);
  });
});

describe('T-4 no secret column is ever in an include list', () => {
  it('the real include lists pass the deny list', () => {
    for (const d of PURGE_DESCRIPTORS) {
      if (d.export.kind !== 'include') continue;
      expect(d.export.columns.filter((c) => isDeniedColumn(d.table, c))).toEqual([]);
    }
  });

  it.each(['access_token', 'stripe_secret_key', 'credentials', 'provider_cost_usd', 'refresh_token', 'password_hash', 'total_cost_usd'])(
    'negative control: a planted %s is flagged',
    (column) => {
      const planted = withExport('profiles', { kind: 'include', section: 'user_profile', columns: ['id', column] });
      expect(tableProblems([planted])).toEqual([`profiles: column ${column} is on the secret deny list`]);
    }
  );

  // DE-4 (user 2026-10-15): driven through stage_key, was plugin_key. The
  // plugin_connections.plugin_key exception left with the connected-apps section.
  it('stage_key passes only through its reviewed exception', () => {
    expect(isDeniedColumn('crm_pipeline_stages', 'stage_key')).toBe(false);
    expect(isDeniedColumn('crm_pipeline_stages', 'stage_key', {})).toBe(true);
    expect(isDeniedColumn('some_other_table', 'stage_key')).toBe(true);
    // DE-4 (user 2026-10-15): plugin_connections.plugin_key removed; it is denied again.
    expect(isDeniedColumn('plugin_connections', 'plugin_key')).toBe(true);
    expect(Object.keys(DENY_EXCEPTIONS)).toEqual(['crm_pipeline_stages.stage_key']);
  });

  it('no exception is stale, and a stale one is flagged (negative control)', () => {
    expect(staleDenyExceptions()).toEqual([]);
    expect(
      staleDenyExceptions(PURGE_DESCRIPTORS, { ...DENY_EXCEPTIONS, 'profiles.dedupe_key': 'not a real included column' })
    ).toEqual(['profiles.dedupe_key']);
    // An exception for a column that is included but not denied is stale too.
    expect(staleDenyExceptions(PURGE_DESCRIPTORS, { 'profiles.full_name': 'not a deny hit' })).toEqual(['profiles.full_name']);
  });
});

describe('T-5 excludedColumns: disjoint from columns, each with a reason', () => {
  it('negative controls: an overlap and an empty reason are flagged', () => {
    const planted = withExport('profiles', {
      kind: 'include',
      section: 'user_profile',
      columns: ['id', 'full_name'],
      excludedColumns: { full_name: 'overlap', plan: ' ' },
    });
    expect(tableProblems([planted])).toEqual([
      'profiles: full_name is both included and excluded',
      'profiles: excluded column plan has no reason',
    ]);
  });
});

describe('T-6 the section registry and the descriptors agree (SA-Q8)', () => {
  it('real registry: each include names a section, each table section has exactly one include', () => {
    // DE-4: + the eight client_records sections. DE-4 (user 2026-10-15):
    // plugin_connections removed, so the registry is 2 + 8, was 3 + 8.
    // DE-3: + the four account sections from tables, after user_profile (6 + 8).
    // DE-5: + payment_account, payment_providers after business_addresses, and
    // the eight client-money sections after time_off (8 + 16).
    expect(sectionIds).toEqual([
      'account_identity', 'user_profile', 'preferences', 'notification_settings', 'business_profile', 'business_addresses',
      'payment_account', 'payment_providers',
      'pipeline_stages', 'clients', 'client_activities', 'client_tasks', 'client_documents', 'services', 'bookings', 'time_off',
      'quotes', 'invoices', 'payments', 'refunds', 'payment_plans', 'client_payment_plans', 'installments', 'client_payment_methods',
      // DE-6: the ten intake, email marketing and consent sections (8 + 26).
      'intake_settings', 'intake_forms', 'email_campaigns', 'email_sequences', 'email_sequence_steps',
      'email_sequence_enrollments', 'newsletter_subscribers', 'consent_records', 'consent_settings', 'email_unsubscribes',
      // DE-7: the five content sections (8 + 26 + 5).
      'website_content', 'website_pages', 'website_blocks', 'smart_links', 'images',
      // Issue reporting 1.1a: the problem reports, an account section, last (8 + 26 + 5 + 1).
      'issue_reports',
    ]);
    expect(sectionRegistryProblems(PURGE_DESCRIPTORS, sectionIds, NON_TABLE_SECTIONS)).toEqual([]);
  });

  it('negative control: a section with no descriptor', () => {
    const withoutProfileInclude = PURGE_DESCRIPTORS.map((d) =>
      d.table === 'profiles' ? { ...d, export: { kind: 'exclude' as const, reason: 'x' } } : d
    );
    expect(sectionRegistryProblems(withoutProfileInclude, sectionIds, NON_TABLE_SECTIONS)).toEqual([
      'user_profile: expected exactly one include descriptor, found 0',
    ]);
  });

  // DE-4: the planted table was business_profiles (then planned, DE-3), was
  // crm_tasks. DE-3 (T-8): business_profiles now backs business_profile, so
  // the plant moves to proposals (still planned, DE-5).
  // DE-5 (T-9): proposals now backs quotes, so the plant moves to
  // lead_responses (still planned, DE-6).
  // DE-6 (T-9): lead_responses is now excluded, so the plant moves to
  // smart_links (still planned, DE-7).
  // DE-7 (C-7): smart_links now backs its own section, so the plant moves to
  // website_page_views (excluded, visitor tracking: never a section).
  it('negative control: a descriptor naming an unknown section', () => {
    const unknown = PURGE_DESCRIPTORS.map((d) =>
      d.table === 'website_page_views' ? ({ ...d, export: { kind: 'include', section: 'client_records', columns: ['id'] } } as unknown as PurgeDescriptor) : d
    );
    expect(sectionRegistryProblems(unknown, sectionIds, NON_TABLE_SECTIONS)).toEqual([
      'website_page_views: names unknown section client_records',
    ]);
  });

  // DE-5 (T-9): planted on lead_responses (still planned, DE-6), was proposals.
  // DE-6 (T-9): planted on smart_links (still planned, DE-7), was lead_responses.
  // DE-7 (C-7): planted on website_page_views (excluded), was smart_links.
  it('negative control: two descriptors on one section, and an include on a non-table section', () => {
    const two = PURGE_DESCRIPTORS.map((d) =>
      d.table === 'website_page_views' ? { ...d, export: { kind: 'include' as const, section: 'user_profile' as const, columns: ['id'] } } : d
    );
    expect(sectionRegistryProblems(two, sectionIds, NON_TABLE_SECTIONS)).toEqual([
      'user_profile: expected exactly one include descriptor, found 2 (website_page_views, profiles)',
    ]);
    const onIdentity = PURGE_DESCRIPTORS.map((d) =>
      d.table === 'website_page_views' ? { ...d, export: { kind: 'include' as const, section: 'account_identity' as const, columns: ['id'] } } : d
    );
    expect(sectionRegistryProblems(onIdentity, sectionIds, NON_TABLE_SECTIONS)).toEqual([
      'account_identity: a non-table section has include descriptors (website_page_views)',
    ]);
  });

  // DE-3 X-5: a registered DE-3 section whose descriptor is gone is reported.
  it('negative control (DE-3): the business_profile section without its descriptor', () => {
    const replanned = PURGE_DESCRIPTORS.map((d) =>
      d.table === 'business_profiles' ? { ...d, export: { kind: 'planned' as const, slice: 'DE-3' as const } } : d
    );
    expect(sectionRegistryProblems(replanned, sectionIds, NON_TABLE_SECTIONS)).toEqual([
      'business_profile: expected exactly one include descriptor, found 0',
    ]);
  });

  it('negative control: a non-table section that is no longer registered', () => {
    // DE-4: the registry minus account_identity, was ['user_profile', 'plugin_connections'];
    // DE-4 (user 2026-10-15): plugin_connections is no longer in the registry.
    const withoutIdentity = sectionIds.filter((id) => id !== 'account_identity');
    expect(sectionRegistryProblems(PURGE_DESCRIPTORS, withoutIdentity, NON_TABLE_SECTIONS)).toEqual([
      'account_identity: listed as a non-table section but not registered',
    ]);
  });
});

describe('T-7 planned expires (DE-7 for tables, DE-8b for files)', () => {
  // DE-7 (§5, C-7): was "planned rows name a known slice". No table is planned now.
  // DE-8a: 156 with business_os_data_exports (exclude, the export itself).
  // Finance 4b.1 on top: 157 with business_os_boost_reversal_events (exclude, billing).
  // Finance 8.1 on top (MR-1): 158 with business_os_finance_snapshots (exclude, platform data).
  // DE-10b.1 on top: 159 with business_os_deletion_receipts (exclude, platform data).
  // +2 scheduling (2026-10-21): abandoned_bookings and scheduling_meetings, both
  // exclude — a section of their own is a DE-4 follow-up, see descriptors.ts.
  // DL-1a on top: 162 with business_os_account_closures (exclude, the deletion request itself).
  // MX-1a on top: 164 with the two export history tables (exclude, the export history itself).
  // +2 quote children (2026-11-11): 166 = 38 include + 0 planned + 128 exclude.
  // +refund_requests (2026-11-13): 167 = 38 include + 0 planned + 129 exclude.
  // +crm_client_standing (2026-11-18, derived): 168 = 38 include + 0 planned + 130 exclude.
  // MX-7: -1 (business_os_data_exports dropped): 167 = 38 include + 0 planned + 129 exclude.
  // Issue reporting 1.1a (2026-11-27): +1 issue_reports, include (its own section, CR-19):
  //   168 = 39 include + 0 planned + 129 exclude.
  // Issue reporting 1.3a (2026-11-29): +1 issue_report_outbox, exclude (operator data: the delivery
  //   state of the support email): 169 = 39 include + 0 planned + 130 exclude.
  // Learning Loop Phase A 5a (2026-12-08): +1 client_send_decisions, exclude (activity: the pre-send
  //   gate record of each send to a client): 170 = 39 include + 0 planned + 131 exclude.
  // Learning Loop Phase B B-4 (2026-12-08): +1 advisor_quiet_state, exclude (activity: whether the
  //   advisor keeps quiet about one recommendation type): 171 = 39 include + 0 planned + 132 exclude.
  //   A client's refund request. Excluded as ACTIVITY: their words about their
  //   money, not the business's authored content. The refund itself lives in
  //   payment_refunds and is classified on its own terms.
  //   proposal_attachments and proposal_signatures, both excluded: the owner already holds
  //   the attached files, and a signature is evidence about a third party rather than the
  //   business's own authored content.
  it('no table descriptor is planned (non-vacuous: every one of the 171 is include or exclude)', () => {
    expect(PURGE_DESCRIPTORS).toHaveLength(171);
    expect(PURGE_DESCRIPTORS.filter((d) => d.export.kind === 'planned').map((d) => d.table)).toEqual([]);
    expect(PURGE_DESCRIPTORS.every((d) => d.export.kind === 'include' || d.export.kind === 'exclude')).toBe(true);
    expect(PLANNED_TABLES_ALLOWED).toBe(false);
  });

  // DE-7 (§5): was "with the table flag false, every planned table is reported
  // (the DE-7 flip will bite)". The flag is false by default now (T-1 runs with
  // it); this shows the flag is the only difference for a planted row.
  it('negative control: a planted planned row is reported with the flag false (the default) and accepted with it true', () => {
    const replanned = PURGE_DESCRIPTORS.map((d) =>
      d.table === 'website_page_views' ? { ...d, export: { kind: 'planned' as const, slice: 'DE-7' as const } } : d
    );
    expect(tableProblems(replanned)).toEqual([
      'website_page_views: still planned (DE-7); every table must be include or exclude by now',
    ]);
    expect(tableProblems(replanned, true)).toEqual([]);
  });

  // DE-8b (T-1): was "with the files flag false, every planned bucket is
  // reported (the DE-8b flip will bite)". The flip happened: no bucket is
  // planned and T-1 runs with the flag false.
  it('no bucket descriptor is planned (non-vacuous: every one is include or exclude)', () => {
    // MX-7 (S-1): four to three, the business-data-exports bucket is gone.
    expect(STORAGE_DESCRIPTORS.length).toBeGreaterThanOrEqual(3);
    expect(STORAGE_DESCRIPTORS.filter((s) => s.export.kind === 'planned').map((s) => s.bucket)).toEqual([]);
    expect(PLANNED_FILES_ALLOWED).toBe(false);
  });

  // MX-7 (D-3, SA-Q9, S-1): was "DE-8b (SA Q-17): the two file buckets are included
  // under their pinned zip folders". The ZIP and its "Your files" went in MX-3.1, so
  // both file buckets are excluded with the BQ-35 reason, and the business-data-exports
  // bucket is gone with its descriptor.
  it('files are not exported (BQ-35): the four buckets are all excluded, none is included', () => {
    const filesNotExported = {
      kind: 'exclude',
      reason: 'files are not exported; the owner downloads each one from its record (BQ-35)',
    };
    const byBucket = new Map(STORAGE_DESCRIPTORS.map((s) => [s.bucket, s.export] as const));
    // Issue reporting user side (F.5, SA Q-S7): the report screenshots, excluded with the BQ-35 reason.
    expect([...byBucket.keys()]).toEqual(['contact-documents', 'website-images', 'business-purge-snapshots', 'issue-report-screenshots']);
    expect(byBucket.get('issue-report-screenshots')).toEqual(filesNotExported);
    expect(byBucket.get('contact-documents')).toEqual(filesNotExported);
    expect(byBucket.get('website-images')).toEqual(filesNotExported);
    expect(byBucket.get('business-purge-snapshots')?.kind).toBe('exclude');
    expect(byBucket.has('business-data-exports')).toBe(false);
    expect(STORAGE_DESCRIPTORS.filter((s) => s.export.kind === 'include').map((s) => s.bucket)).toEqual([]);
  });

  // The negative control moved to an EXCLUDED bucket (no bucket is planned any more).
  it('negative control: a planted planned bucket is reported with the flag false (the default) and accepted with it true', () => {
    const replanned = STORAGE_DESCRIPTORS.map((s) =>
      s.bucket === 'business-purge-snapshots' ? { ...s, export: { kind: 'planned' as const, slice: 'DE-8b' as const } } : s
    );
    expect(bucketProblems(replanned)).toEqual(['business-purge-snapshots: still planned (DE-8b)']);
    expect(bucketProblems(replanned, true)).toEqual([]);
  });

  it('negative control: a table planned for a file slice, a bucket planned for a table slice', () => {
    expect(tableProblems([withExport('crm_tasks', { kind: 'planned', slice: 'DE-8b' })])).toEqual([
      'crm_tasks: planned for an unknown slice "DE-8b"',
    ]);
    expect(bucketProblems([{ bucket: 'x', export: { kind: 'planned', slice: 'DE-4' } }])).toEqual([
      'x: planned for an unknown slice "DE-4"',
    ]);
  });
});

describe('T-8 the ruled pins', () => {
  const AGENTS_REASON = 'not Business OS data (user 2026-10-14)';
  const CONNECTED_APPS_REASON =
    'user 2026-10-15: connected apps dropped from the export (business data only); see lawyer note §0.2 DX-1';

  /** The pinned classifications; a pure check so a flipped copy can be run through it. */
  const pinProblems = (ds: readonly PurgeDescriptor[]): string[] => {
    const get = (t: string) => ds.find((d) => d.table === t)?.export;
    const problems: string[] = [];
    for (const t of ['agents', 'agent_configurations']) {
      const e = get(t);
      if (!(e?.kind === 'exclude' && e.reason === AGENTS_REASON)) problems.push(`${t} must be excluded with the user's wording`);
    }
    const mustExclude = [
      'audit_trail', 'archived_records', 'audit_logs', 'email_sends', 'website_page_views', 'smart_link_clicks',
      'onboarding_conversations', 'user_subscriptions', 'credit_transactions', 'business_os_invites',
      'user_capabilities', 'user_capability_blocks', 'organizations', 'organization_members',
      ...ds.map((d) => d.table).filter((t) => t.startsWith('business_os_credit_') || t.startsWith('business_os_billing_')),
    ];
    for (const t of mustExclude) if (get(t)?.kind !== 'exclude') problems.push(`${t} must be excluded`);
    const profile = get('profiles');
    if (!(profile?.kind === 'include' && profile.section === 'user_profile')) problems.push('profiles must be include/user_profile');
    // DE-4 (user 2026-10-15): connected apps are excluded with the user's wording, was include/plugin_connections.
    const conn = get('plugin_connections');
    if (!(conn?.kind === 'exclude' && conn.reason === CONNECTED_APPS_REASON)) problems.push("plugin_connections must be excluded with the user's wording");
    return problems;
  };

  it('hold on the real descriptors (and the billing prefixes match real tables)', () => {
    expect(PURGE_DESCRIPTORS.filter((d) => d.table.startsWith('business_os_credit_')).length).toBeGreaterThanOrEqual(4);
    expect(PURGE_DESCRIPTORS.filter((d) => d.table.startsWith('business_os_billing_')).length).toBeGreaterThanOrEqual(2);
    expect(pinProblems(PURGE_DESCRIPTORS)).toEqual([]);
  });

  it('BC-1 / BC-2 user decisions (2026-10-15) carry their reason text', () => {
    expect(exportClassificationOf('user_capabilities')).toEqual({
      kind: 'exclude',
      reason: 'PLATFORM: module setup, not data the owner entered (user 2026-10-15)',
    });
    expect(exportClassificationOf('organizations')).toEqual({
      kind: 'exclude',
      reason: 'PLATFORM: agent-platform organisation record (user 2026-10-15)',
    });
  });

  it('negative control: flipping one pinned row in a copy fails the pin', () => {
    const flipped = PURGE_DESCRIPTORS.map((d) =>
      d.table === 'audit_trail' ? { ...d, export: { kind: 'planned' as const, slice: 'DE-7' as const } } : d
    );
    expect(pinProblems(flipped)).toEqual(['audit_trail must be excluded']);
    const reworded = PURGE_DESCRIPTORS.map((d) =>
      d.table === 'agents' ? { ...d, export: { kind: 'exclude' as const, reason: 'agents' } } : d
    );
    expect(pinProblems(reworded)).toEqual(["agents must be excluded with the user's wording"]);
    // DE-4 (user 2026-10-15): re-including connected apps, or rewording the reason, fails the pin.
    const reincluded = PURGE_DESCRIPTORS.map((d) =>
      d.table === 'plugin_connections'
        ? { ...d, export: { kind: 'include' as const, section: 'user_profile' as const, columns: ['plugin_name'] } }
        : d
    );
    expect(pinProblems(reincluded)).toEqual(["plugin_connections must be excluded with the user's wording"]);
    const connReworded = PURGE_DESCRIPTORS.map((d) =>
      d.table === 'plugin_connections' ? { ...d, export: { kind: 'exclude' as const, reason: 'connected apps' } } : d
    );
    expect(pinProblems(connReworded)).toEqual(["plugin_connections must be excluded with the user's wording"]);
  });
});

// DE-4 (user 2026-10-15): was "T-9 plugin_connections: tokens out, disconnected
// rows in, profile_data allow-listed (SA C-4)". The table is now excluded
// whole, so no column of it (token or not) can be selected.
describe('T-9 plugin_connections: excluded whole, never read by the export (user 2026-10-15)', () => {
  it('is exclude, and exportColumnsOf refuses it (not_included)', () => {
    expect(exportClassificationOf('plugin_connections')?.kind).toBe('exclude');
    expect(() => exportColumnsOf('plugin_connections')).toThrow(ExportClassificationError);
  });

  it('its notes no longer claim the export reads it', () => {
    const notes = byTable.get('plugin_connections')?.notes ?? '';
    expect(notes).not.toMatch(/ACCOUNT_PROFILE_KEYS/);
    expect(notes).toMatch(/never reads this table/);
  });

  it('no section of the registry is backed by it', () => {
    expect(sectionIds as string[]).not.toContain('plugin_connections');
  });
});

describe('T-10 exportColumnsOf fails closed', () => {
  it('returns the include columns in descriptor order', () => {
    // DE-4 (user 2026-10-15): profiles, was plugin_connections (now excluded).
    expect(exportColumnsOf('profiles')[0]).toBe('id');
    // DE-3: 15, was 17 (org_id and hourly_rate_usd moved to excludedColumns).
    expect(exportColumnsOf('profiles')).toHaveLength(15);
  });

  it.each([
    ['audit_logs', 'not_included'],
    // DE-4: was crm_contacts, now included. DE-3: was business_profiles, now
    // included; proposals is still planned (DE-5). DE-5 (T-9): proposals is
    // now included; lead_responses is still planned (DE-6). DE-6 (T-9):
    // lead_responses is now excluded (activity, BC-2); smart_links is still
    // planned (DE-7). DE-7 (C-7): smart_links is now included, so the case
    // moves to website_page_views ("classified exclude", visitor tracking).
    ['website_page_views', 'not_included'],
    ['lead_responses', 'not_included'],
    ['marketing_consent_state', 'not_included'],
    // DE-5: an excluded money table (activity, user BC-5).
    ['payment_events', 'not_included'],
    ['external_calendar_events', 'not_included'],
    // DE-4 (user 2026-10-15): connected apps left the export.
    ['plugin_connections', 'not_included'],
    ['no_such_table', 'unknown_table'],
  ])('throws for %s (%s)', (table, code) => {
    expect(() => exportColumnsOf(table)).toThrow(ExportClassificationError);
    try {
      exportColumnsOf(table);
    } catch (err) {
      expect((err as ExportClassificationError).code).toBe(code);
    }
  });

  it('throws for a deny-list column at request time, even if review missed it', () => {
    const planted = PURGE_DESCRIPTORS.map((d) =>
      d.table === 'profiles' ? { ...d, export: { kind: 'include' as const, section: 'user_profile' as const, columns: ['id', 'access_token'] } } : d
    );
    expect(() => exportColumnsOf('profiles', planted)).toThrow(/secret deny list/);
    // And a deny exception is honoured only through the map (DE-4 user 2026-10-15: stage_key, was plugin_key).
    expect(() => exportColumnsOf('crm_pipeline_stages', PURGE_DESCRIPTORS, {})).toThrow(/stage_key/);
  });

  it('throws for a malformed column', () => {
    const planted = PURGE_DESCRIPTORS.map((d) =>
      d.table === 'profiles' ? { ...d, export: { kind: 'include' as const, section: 'user_profile' as const, columns: ['*'] } } : d
    );
    expect(() => exportColumnsOf('profiles', planted)).toThrow(/malformed/);
  });
});

// ── DE-4 (BUSINESS_OS_DATA_EXPORT_DE4_WORKPLAN.md §3, §8; SA review DE-4) ────

/** DE-4 U-1: the eight include lists and the one exclude, pinned literally. */
const DE4_PINS: Record<string, { section: string; columns: string[]; excluded: string[] }> = {
  crm_pipeline_stages: {
    section: 'pipeline_stages',
    columns: ['id', 'vertical', 'stage_key', 'stage_label', 'position', 'color', 'stage_type', 'is_primary_client_stage', 'created_at'],
    excluded: ['user_id'],
  },
  crm_contacts: {
    section: 'clients',
    columns: [
      'id', 'first_name', 'last_name', 'email', 'phone', 'stage', 'stage_entered_at', 'tags', 'custom_fields', 'notes',
      'source', 'source_metadata', 'referrer_domain', 'utm_source', 'utm_medium', 'utm_campaign', 'created_at', 'updated_at',
    ],
    excluded: ['user_id'],
  },
  crm_activities: {
    section: 'client_activities',
    columns: [
      'id', 'contact_id', 'activity_type', 'title', 'description', 'activity_date', 'auto_logged', 'source_capability',
      'source_entity_id', 'created_at',
    ],
    excluded: ['user_id'],
  },
  crm_tasks: {
    section: 'client_tasks',
    columns: [
      'id', 'contact_id', 'title', 'description', 'priority', 'status', 'due_date', 'reminder_at', 'completed_at',
      'created_by', 'source_entity_type', 'source_entity_id', 'tags', 'created_at', 'updated_at',
    ],
    excluded: ['user_id'],
  },
  contact_documents: {
    section: 'client_documents',
    columns: [
      'id', 'contact_id', 'name', 'document_type', 'file_name', 'file_size', 'mime_type', 'description', 'tags', 'status',
      'created_at', 'updated_at',
    ],
    excluded: ['user_id', 'storage_path', 'storage_bucket'],
  },
  scheduling_services: {
    section: 'services',
    columns: [
      'id', 'service_name', 'description', 'duration_minutes', 'price', 'currency', 'buffer_minutes', 'max_bookings_per_day',
      'advance_booking_days', 'min_notice_hours', 'availability', 'is_active', 'status', 'is_scheduled', 'collection',
      'sale_mode', 'payment_type', 'installment_count', 'installment_frequency', 'first_payment_due', 'first_payment_days',
      'source', 'created_at', 'updated_at',
    ],
    excluded: ['user_id', 'ai_suggestions'],
  },
  scheduling_bookings: {
    section: 'bookings',
    columns: [
      'id', 'service_id', 'contact_id', 'parent_booking_id', 'occurrence_number', 'start_time', 'end_time', 'timezone',
      'status', 'cancellation_reason', 'cancel_reason', 'cancel_note', 'cancelled_by', 'booking_source', 'notes',
      'internal_notes', 'payment_status', 'payment_method', 'payment_amount', 'payment_currency', 'payment_id', 'invoice_id',
      'payment_plan_id', 'intake_responses', 'intake_completed_at', 'created_at', 'updated_at',
    ],
    excluded: [
      'user_id', 'reminder_24hr_sent', 'reminder_2hr_sent', 'intake_sent_at', 'intake_reminded_at',
      'external_calendar_event_id', 'calendar_sync_provider', 'calendar_synced_at', 'calendar_sync_error',
    ],
  },
  scheduling_availability_exceptions: {
    section: 'time_off',
    columns: ['id', 'exception_type', 'start_date', 'end_date', 'custom_hours', 'reason', 'created_at'],
    excluded: ['user_id'],
  },
};

const CALENDAR_REASON = "user 2026-10-15: synced copy of the owner's own external calendar, not Business OS data";
// MX-7 (D-1): was "...; it is in export_metadata.user_id" (export_metadata went with the ZIP).
const OWNER_ID_REASON = 'always the exporting account itself, so it is never a column of the export';

/** The DE-4 pins as a pure check, so a planted copy can be run through it (negative control). */
function de4PinProblems(ds: readonly PurgeDescriptor[]): string[] {
  const problems: string[] = [];
  for (const [table, pin] of Object.entries(DE4_PINS)) {
    const e = ds.find((d) => d.table === table)?.export;
    if (e?.kind !== 'include') {
      problems.push(`${table} must be include`);
      continue;
    }
    if (e.section !== pin.section) problems.push(`${table} must be section ${pin.section}`);
    if (JSON.stringify(e.columns) !== JSON.stringify(pin.columns)) problems.push(`${table} columns changed`);
    if (JSON.stringify(Object.keys(e.excludedColumns ?? {})) !== JSON.stringify(pin.excluded)) problems.push(`${table} excludedColumns changed`);
    if (e.excludedColumns?.user_id !== OWNER_ID_REASON) problems.push(`${table} user_id must carry the OWNER_ID reason`);
  }
  const calendar = ds.find((d) => d.table === 'external_calendar_events')?.export;
  if (!(calendar?.kind === 'exclude' && calendar.reason === CALENDAR_REASON)) {
    problems.push("external_calendar_events must be excluded with the user's wording (BC-5)");
  }
  if (ds.some((d) => d.export?.kind === 'planned' && d.export.slice === 'DE-4')) problems.push('a table is still planned for DE-4');
  return problems;
}

describe('DE-4 U-1 the client-record classifications are pinned', () => {
  it('eight include, one exclude, no DE-4 planned row left', () => {
    expect(de4PinProblems(PURGE_DESCRIPTORS)).toEqual([]);
    expect(PURGE_DESCRIPTORS.filter((d) => d.export.kind === 'planned' && d.export.slice === 'DE-4')).toEqual([]);
  });

  it('every excludedColumns reason is non-empty', () => {
    for (const table of Object.keys(DE4_PINS)) {
      const e = exportClassificationOf(table);
      if (e?.kind !== 'include') throw new Error(`${table} not include`);
      for (const reason of Object.values(e.excludedColumns ?? {})) expect(reason.trim().length).toBeGreaterThan(10);
    }
  });

  it('BC-6 / BC-7 / BC-1 decisions: markers and ai_suggestions out, internal_notes and intake answers in', () => {
    const bookings = exportClassificationOf('scheduling_bookings');
    const services = exportClassificationOf('scheduling_services');
    if (bookings?.kind !== 'include' || services?.kind !== 'include') throw new Error('not include');
    for (const c of ['reminder_24hr_sent', 'reminder_2hr_sent', 'intake_sent_at', 'intake_reminded_at']) {
      expect(bookings.excludedColumns?.[c]).toMatch(/BC-6/);
    }
    expect(services.excludedColumns?.ai_suggestions).toMatch(/BC-7/);
    for (const c of ['internal_notes', 'intake_responses', 'intake_completed_at']) expect(bookings.columns).toContain(c);
    expect(services.columns.indexOf('currency')).toBeGreaterThan(-1);
    expect(bookings.columns).toContain('payment_currency');
  });

  it('negative controls: a re-planned table, a column moved into columns, a reworded calendar reason', () => {
    const replanned = PURGE_DESCRIPTORS.map((d) =>
      d.table === 'crm_tasks' ? { ...d, export: { kind: 'planned' as const, slice: 'DE-4' as const } } : d
    );
    expect(de4PinProblems(replanned)).toEqual(['crm_tasks must be include', 'a table is still planned for DE-4']);
    const moved = PURGE_DESCRIPTORS.map((d) => {
      if (d.table !== 'scheduling_bookings' || d.export.kind !== 'include') return d;
      const { calendar_sync_error: _moved, ...rest } = d.export.excludedColumns ?? {};
      void _moved;
      return { ...d, export: { ...d.export, columns: [...d.export.columns, 'calendar_sync_error'], excludedColumns: rest } };
    });
    expect(de4PinProblems(moved)).toEqual(['scheduling_bookings columns changed', 'scheduling_bookings excludedColumns changed']);
    const reworded = PURGE_DESCRIPTORS.map((d) =>
      d.table === 'external_calendar_events' ? { ...d, export: { kind: 'exclude' as const, reason: 'calendar' } } : d
    );
    expect(de4PinProblems(reworded)).toEqual(["external_calendar_events must be excluded with the user's wording (BC-5)"]);
  });
});

describe('DE-4 U-2 the declared lists match the live columns (T-0 Q1 fixture, SA-Q10)', () => {
  const de4Tables = Object.keys(DE4_PINS);

  it('the fixture is the measured state: eight tables, Q2 counts', () => {
    const counts: Record<string, number> = {};
    for (const c of DE4_LIVE_COLUMNS) counts[c.table_name] = (counts[c.table_name] ?? 0) + 1;
    expect(counts).toEqual(DE4_LIVE_COLUMN_COUNTS);
    expect(Object.keys(counts).sort()).toEqual([...de4Tables].sort());
  });

  it('no drift and nothing missing for the eight tables', () => {
    expect(exportColumnDrift(DE4_LIVE_COLUMNS).filter((r) => de4Tables.includes(r.table))).toEqual([]);
    expect(exportColumnsMissing(DE4_LIVE_COLUMNS).filter((r) => de4Tables.includes(r.table))).toEqual([]);
    // Every live column is decided: columns + excludedColumns = the live set, exactly.
    for (const table of de4Tables) {
      const e = exportClassificationOf(table);
      if (e?.kind !== 'include') throw new Error(`${table} not include`);
      const decided = [...e.columns, ...Object.keys(e.excludedColumns ?? {})].sort();
      expect(decided).toEqual(DE4_LIVE_COLUMNS.filter((c) => c.table_name === table).map((c) => c.column_name).sort());
    }
  });

  it('negative controls: an extra live column is drift; a declared column missing live is reported', () => {
    const extra = [...DE4_LIVE_COLUMNS, { table_name: 'crm_contacts', column_name: 'brand_new_column' }];
    expect(exportColumnDrift(extra).filter((r) => de4Tables.includes(r.table))).toEqual([
      { table: 'crm_contacts', column: 'brand_new_column' },
    ]);
    const without = DE4_LIVE_COLUMNS.filter((c) => !(c.table_name === 'scheduling_bookings' && c.column_name === 'cancel_note'));
    expect(exportColumnsMissing(without).filter((r) => de4Tables.includes(r.table))).toEqual([
      { table: 'scheduling_bookings', column: 'cancel_note' },
    ]);
  });
});

describe('DE-4 U-3 stage_key passes only through its reviewed exception (SA-Q5)', () => {
  it('excused by DENY_EXCEPTIONS, and the exception is not stale', () => {
    expect(isDeniedColumn('crm_pipeline_stages', 'stage_key')).toBe(false);
    expect(DENY_EXCEPTIONS['crm_pipeline_stages.stage_key']).toMatch(/not a credential/);
    expect(staleDenyExceptions()).toEqual([]);
  });

  it('negative control: without the entry the T-4 deny check flags it', () => {
    const { 'crm_pipeline_stages.stage_key': _dropped, ...without } = DENY_EXCEPTIONS;
    void _dropped;
    expect(isDeniedColumn('crm_pipeline_stages', 'stage_key', without)).toBe(true);
    expect(tableExportProblems(byTable.get('crm_pipeline_stages')!, { plannedAllowed: true, exceptions: without })).toEqual([
      'crm_pipeline_stages: column stage_key is on the secret deny list',
    ]);
    expect(() => exportColumnsOf('crm_pipeline_stages', PURGE_DESCRIPTORS, without)).toThrow(/stage_key/);
  });
});

describe('DE-4 U-4 rowFilter rules (SA-Q2, C-6)', () => {
  it('only contact_documents has one: status not in (deleted), with a reason', () => {
    const withFilter = PURGE_DESCRIPTORS.filter((d) => d.export.kind === 'include' && d.export.rowFilter);
    expect(withFilter.map((d) => d.table)).toEqual(['contact_documents']);
    const e = exportClassificationOf('contact_documents');
    if (e?.kind !== 'include' || !e.rowFilter) throw new Error('no rowFilter');
    expect(e.rowFilter.column).toBe('status');
    expect(e.rowFilter.notIn).toEqual(['deleted']);
    expect(e.rowFilter.reason).toMatch(/SQ-E5/);
    // Archived is a status, not a delete (BC-3).
    expect(e.rowFilter.notIn).not.toContain('archived');
    expect(rowFilterInList(e.rowFilter)).toBe('("deleted")');
  });

  const docs = (rowFilter: unknown) => {
    const real = exportClassificationOf('contact_documents');
    if (real?.kind !== 'include') throw new Error('not include');
    return withExport('contact_documents', { ...real, rowFilter });
  };

  it.each([
    [{ column: 'storage_path', notIn: ['deleted'], reason: 'r' }, 'contact_documents: rowFilter column "storage_path" is not a declared column'],
    [{ column: 'status', notIn: [], reason: 'r' }, 'contact_documents: rowFilter needs a non-empty notIn list'],
    [{ column: 'status', notIn: ['deleted'], reason: '  ' }, 'contact_documents: rowFilter has no reason'],
    [{ column: 'status', notIn: ['de leted'], reason: 'r' }, 'contact_documents: rowFilter value "de leted" is not a plain word'],
    ['status', 'contact_documents: rowFilter must be { column, notIn, reason }'],
  ])('negative control: %j is flagged', (rowFilter, problem) => {
    expect(tableProblems([docs(rowFilter)])).toEqual([problem]);
  });

  it('rowFilterInList refuses a value that would need escaping', () => {
    expect(() => rowFilterInList({ column: 'status', notIn: ['a,b'], reason: 'r' })).toThrow(ExportClassificationError);
  });

  it('C-6: the filter column is NOT NULL live (fixture, from §10.1)', () => {
    expect(rowFilterNullabilityProblems(DE4_LIVE_COLUMNS)).toEqual([]);
  });

  it('negative controls: a nullable or unknown-nullability filter column is flagged', () => {
    const nullable = DE4_LIVE_COLUMNS.map((c) =>
      c.table_name === 'contact_documents' && c.column_name === 'status' ? { ...c, is_nullable: 'YES' } : c
    );
    expect(rowFilterNullabilityProblems(nullable)).toEqual([
      'contact_documents: rowFilter column status is not NOT NULL live (is_nullable "YES")',
    ]);
    const unknown = DE4_LIVE_COLUMNS.map((c) => ({ table_name: c.table_name, column_name: c.column_name }));
    expect(rowFilterNullabilityProblems(unknown)).toEqual([
      'contact_documents: rowFilter column status is not NOT NULL live (is_nullable null)',
    ]);
  });
});

describe('DE-4 C-4 a section resolves to exactly one include descriptor', () => {
  it.each(Object.entries(DE4_PINS))('%s', (table, pin) => {
    expect(exportDescriptorOfSection(pin.section as never).table).toBe(table);
  });

  it('every table section of the registry resolves (the reader never takes a table name)', () => {
    for (const id of sectionIds) {
      if (id in NON_TABLE_SECTIONS) continue;
      expect(exportDescriptorOfSection(id).export.kind).toBe('include');
    }
  });

  it('negative controls: an unregistered section, and two descriptors on one section, fail closed', () => {
    expect(() => exportDescriptorOfSection('calendar_busy_times' as never)).toThrow(ExportClassificationError);
    const two = PURGE_DESCRIPTORS.map((d) =>
      d.table === 'crm_tasks' ? { ...d, export: { kind: 'include' as const, section: 'clients' as const, columns: ['id'] } } : d
    );
    expect(() => exportDescriptorOfSection('clients', two)).toThrow(/found 2/);
  });
});

// ── DE-3 (BUSINESS_OS_DATA_EXPORT_DE3_WORKPLAN.md §3, §7; SA review DE-3) ────

/**
 * DE-3: the five include lists, pinned literally (SA "Final column lists",
 * 2026-10-16). `excluded` is the key list of `excludedColumns`, in order.
 */
const DE3_PINS: Record<string, { section: string; columns: string[]; excluded: string[] }> = {
  profiles: {
    section: 'user_profile',
    columns: [
      'id', 'full_name', 'avatar_url', 'company', 'job_title', 'timezone', 'language', 'created_at', 'updated_at',
      'role', 'domain', 'onboarding', 'onboarding_goal', 'onboarding_mode', 'onboarding_data',
    ],
    excluded: ['plan', 'org_id', 'hourly_rate_usd'],
  },
  user_preferences: {
    section: 'preferences',
    columns: [
      'id', 'preferred_language', 'timezone', 'timezone_confirmed_at', 'preferred_currency', 'theme', 'sidebar_collapsed',
      'compact_mode', 'show_timestamps', 'enable_sounds', 'keyboard_shortcuts', 'data_retention_days', 'analytics_enabled',
      'telemetry_enabled', 'created_at', 'updated_at',
    ],
    excluded: ['user_id', 'default_model', 'max_tokens', 'temperature', 'auto_save_conversations', 'debug_mode', 'beta_features'],
  },
  notification_settings: {
    section: 'notification_settings',
    columns: [
      'id', 'email_enabled', 'email_frequency', 'email_system_alerts', 'email_security_alerts', 'email_marketing',
      'push_enabled', 'push_system_alerts', 'push_mentions', 'desktop_enabled', 'desktop_system_alerts', 'inapp_enabled',
      'inapp_sounds', 'inapp_popups', 'quiet_hours_enabled', 'quiet_hours_start', 'quiet_hours_end', 'quiet_hours_timezone',
      'created_at', 'updated_at',
    ],
    excluded: ['user_id', 'email_agent_updates', 'push_agent_updates', 'desktop_agent_updates'],
  },
  business_profiles: {
    section: 'business_profile',
    columns: [
      'id',
      'vertical', 'sub_vertical', 'company_name', 'company_size', 'clients_per_week', 'revenue_tier', 'description', 'services',
      'pain_points', 'goals', 'tools', 'payment_mode', 'online_presence_mode', 'primary_crm', 'primary_calendar', 'primary_payment',
      /* 20261105_own_site_and_lead_arrival. Their own answers about being
         findable already, which `online_presence_mode` cannot carry. */
      'has_website', 'leads_arrive_by_email',
      'phone', 'email', 'address', 'address_parts', 'address_id', 'invoice_address_id',
      'website_url', 'landing_pages', 'logo_url', 'show_logo_on_smart_links', 'theme', 'template_id', 'subdomain', 'user_code',
      'scheduling_availability', 'process_steps', 'language', 'currency',
      'invoice_company_name', 'invoice_address', 'invoice_tax_id', 'invoice_footer_text', 'invoice_number_prefix',
      'invoice_document_type', 'invoice_prices_include_tax', 'invoice_tax_rate', 'invoice_tax_label', 'invoice_payment_terms_days',
      'collection_method', 'default_payment_processor', 'payment_retry_enabled', 'payment_retry_intervals', 'payment_max_retries',
      'payment_reminder_enabled', 'payment_reminder_days_before', 'payment_overdue_reminder_days', 'payment_reminder_channels',
      'daily_briefing_email_enabled', 'lead_alert_email_enabled', 'lead_autosend_enabled', 'chase_invoices_enabled',
      'chase_intake_enabled', 'chase_quotes_enabled', 'automations_declined', 'meeting_reminder_enabled',
      'meeting_reminder_hours_before', 'meeting_reminder_notify_client', 'meeting_reminder_notify_owner',
      'auto_complete_meetings_enabled',
      'created_at', 'updated_at',
    ],
    excluded: [
      'user_id', 'website_analysis', 'extracted_data', 'onboarding_conversation', 'connected_plugins',
      'calendar_sync_enabled', 'calendar_sync_provider', 'calendar_last_synced_at',
      'onboarding_completed', 'profile_completeness', 'setup_checklist_dismissed', 'dismissed_setup_steps', 'needs_stripe_connect',
      'invoice_bank_name', 'invoice_bank_account', 'invoice_bank_routing', 'invoice_payment_instructions',
    ],
  },
  business_addresses: {
    section: 'business_addresses',
    columns: ['id', 'label', 'parts', 'is_default', 'created_at', 'updated_at'],
    excluded: ['user_id'],
  },
};

/** The user's reason texts, verbatim (BC-A / BC-B, 2026-10-16; DE-3 SA C-1). */
const AGENT_SETTING_REASON = 'user 2026-10-16: agent-platform setting, Business OS data only';
const BANK_DETAILS_REASON = 'user 2026-10-16: bank details left out of the file';

type RuledExclusion = [table: string, column: string, reason: string];
const ruled = (table: string, columns: string[], reason: string): RuledExclusion[] => columns.map((c) => [table, c, reason]);

/**
 * DE-3 X-2 / X-3 / C-1: each excluded column that carries a ruled reason, named
 * one by one, with the reason it must carry ('' = any non-empty reason).
 */
const DE3_RULED_EXCLUSIONS: RuledExclusion[] = [
  ['profiles', 'hourly_rate_usd', AGENT_SETTING_REASON],
  ['profiles', 'org_id', ''],
  ['profiles', 'plan', 'DX-1a / DE-1 SA Q-3: no plan or billing data'],
  ...ruled('user_preferences', ['default_model', 'max_tokens', 'temperature', 'auto_save_conversations', 'debug_mode', 'beta_features'], AGENT_SETTING_REASON),
  ...ruled('notification_settings', ['email_agent_updates', 'push_agent_updates', 'desktop_agent_updates'], AGENT_SETTING_REASON),
  ...ruled('business_profiles', ['invoice_bank_name', 'invoice_bank_account', 'invoice_bank_routing'], BANK_DETAILS_REASON),
  [
    'business_profiles',
    'invoice_payment_instructions',
    BANK_DETAILS_REASON + ' (free-text payment instructions; the product treats them as the same thing as bank details: SA DE-3)',
  ],
  ...ruled('business_profiles', ['website_analysis', 'extracted_data', 'onboarding_conversation'], ''),
  ['business_profiles', 'connected_plugins', 'connected apps are not exported (user DE4-U2, 2026-10-15)'],
  ...ruled('business_profiles', ['calendar_sync_enabled', 'calendar_sync_provider', 'calendar_last_synced_at'], 'calendar sync plumbing'),
];

/** DE-3 pins as a pure check, so a planted copy can be run through it (negative control). */
function de3PinProblems(ds: readonly PurgeDescriptor[]): string[] {
  const problems: string[] = [];
  const includeOf = (table: string) => {
    const e = ds.find((d) => d.table === table)?.export;
    return e?.kind === 'include' ? e : undefined;
  };
  for (const [table, pin] of Object.entries(DE3_PINS)) {
    const e = includeOf(table);
    if (!e) {
      problems.push(`${table} must be include`);
      continue;
    }
    if (e.section !== pin.section) problems.push(`${table} must be section ${pin.section}`);
    if (JSON.stringify(e.columns) !== JSON.stringify(pin.columns)) problems.push(`${table} columns changed`);
    if (JSON.stringify(Object.keys(e.excludedColumns ?? {})) !== JSON.stringify(pin.excluded)) problems.push(`${table} excludedColumns changed`);
    if (table !== 'profiles' && e.excludedColumns?.user_id !== OWNER_ID_REASON) problems.push(`${table} user_id must carry the OWNER_ID reason`);
  }
  for (const [table, column, reason] of DE3_RULED_EXCLUSIONS) {
    const e = includeOf(table);
    if (!e) continue;
    if (e.columns.includes(column)) problems.push(`${table}.${column} must not be exported`);
    const held = e.excludedColumns?.[column];
    if (typeof held !== 'string' || held.trim() === '') problems.push(`${table}.${column} must be excluded with a reason`);
    else if (reason && held !== reason) problems.push(`${table}.${column} must carry the ruled reason`);
  }
  if (!includeOf('profiles')?.columns.includes('role')) problems.push('profiles.role must be exported (BC-G)');
  if (!includeOf('business_profiles')?.columns.includes('invoice_tax_id')) problems.push('business_profiles.invoice_tax_id must be exported (SA R-1)');
  if (!includeOf('notification_settings')?.columns.includes('quiet_hours_timezone')) {
    problems.push('notification_settings.quiet_hours_timezone must be exported (SA-Q8)');
  }
  if (ds.some((d) => d.export?.kind === 'planned' && d.export.slice === 'DE-3')) problems.push('a table is still planned for DE-3');
  return problems;
}

/**
 * DE-3 live columns, verbatim and in live order from the T-0 Q1 output (DE-3
 * workplan §10.1, prod, 2026-10-16). Inline, not a fixture file: DE-3 adds no
 * new file (SA C-7). A migration adding a column to one of these tables adds
 * it here AND classifies it in its descriptor.
 */
const DE3_LIVE_TABLES: Record<string, string> = {
  profiles:
    'id full_name avatar_url plan company job_title timezone language created_at updated_at role domain onboarding ' +
    'onboarding_goal onboarding_mode onboarding_data hourly_rate_usd org_id',
  user_preferences:
    'id user_id theme sidebar_collapsed compact_mode data_retention_days analytics_enabled telemetry_enabled default_model ' +
    'max_tokens temperature auto_save_conversations show_timestamps enable_sounds keyboard_shortcuts debug_mode beta_features ' +
    'created_at updated_at preferred_currency preferred_language timezone timezone_confirmed_at',
  notification_settings:
    'id user_id email_enabled email_frequency email_agent_updates email_system_alerts email_security_alerts email_marketing ' +
    'push_enabled push_agent_updates push_system_alerts push_mentions desktop_enabled desktop_agent_updates ' +
    'desktop_system_alerts inapp_enabled inapp_sounds inapp_popups quiet_hours_enabled quiet_hours_start quiet_hours_end ' +
    'quiet_hours_timezone created_at updated_at',
  business_profiles:
    'id user_id vertical sub_vertical company_name company_size clients_per_week revenue_tier website_url landing_pages ' +
    'website_analysis connected_plugins primary_crm primary_calendar primary_payment onboarding_completed ' +
    'onboarding_conversation profile_completeness language created_at updated_at services scheduling_availability ' +
    'calendar_sync_enabled calendar_sync_provider calendar_last_synced_at default_payment_processor payment_retry_enabled ' +
    'payment_retry_intervals payment_max_retries payment_reminder_enabled payment_reminder_days_before ' +
    'payment_overdue_reminder_days payment_reminder_channels process_steps dismissed_setup_steps invoice_company_name ' +
    'invoice_address invoice_tax_id invoice_bank_name invoice_bank_account invoice_bank_routing invoice_payment_instructions ' +
    'invoice_footer_text invoice_number_prefix logo_url pain_points goals tools payment_mode online_presence_mode ' +
    'needs_stripe_connect extracted_data description user_code setup_checklist_dismissed show_logo_on_smart_links ' +
    'collection_method theme template_id phone email address invoice_document_type invoice_prices_include_tax ' +
    'invoice_tax_rate invoice_tax_label daily_briefing_email_enabled invoice_payment_terms_days subdomain ' +
    'lead_alert_email_enabled lead_autosend_enabled chase_invoices_enabled chase_intake_enabled automations_declined currency ' +
    'meeting_reminder_enabled meeting_reminder_hours_before meeting_reminder_notify_client meeting_reminder_notify_owner ' +
    'address_parts address_id invoice_address_id auto_complete_meetings_enabled chase_quotes_enabled ' +
    /* 20261105_own_site_and_lead_arrival: the two facts `online_presence_mode`
       cannot carry, since it records only what WE build. Appended, which is
       where ALTER TABLE ... ADD COLUMN puts them. */
    'has_website leads_arrive_by_email',
  business_addresses: 'id user_id parts label is_default created_at updated_at',
};
const DE3_LIVE_COLUMNS: LiveColumn[] = Object.entries(DE3_LIVE_TABLES).flatMap(([table_name, names]) =>
  names.split(' ').map((column_name) => ({ table_name, column_name }))
);
const DE3_TABLES = Object.keys(DE3_PINS);

/** A copy of the descriptors with one include rewritten (negative controls). */
function withInclude(
  table: string,
  edit: (e: Extract<PurgeDescriptor['export'], { kind: 'include' }>) => Extract<PurgeDescriptor['export'], { kind: 'include' }>
): PurgeDescriptor[] {
  return PURGE_DESCRIPTORS.map((d) => (d.table === table && d.export.kind === 'include' ? { ...d, export: edit(d.export) } : d));
}

describe('DE-3 X-1 / X-2 / X-3 the profile-detail classifications are pinned', () => {
  it('five include rows, the ruled exclusions, no DE-3 planned row left', () => {
    expect(de3PinProblems(PURGE_DESCRIPTORS)).toEqual([]);
    expect(PURGE_DESCRIPTORS.filter((d) => d.export.kind === 'planned' && d.export.slice === 'DE-3')).toEqual([]);
  });

  it('every DE-3 excludedColumns reason is non-empty, and the two user reasons are verbatim', () => {
    for (const table of DE3_TABLES) {
      const e = exportClassificationOf(table);
      if (e?.kind !== 'include') throw new Error(`${table} not include`);
      for (const reason of Object.values(e.excludedColumns ?? {})) expect(reason.trim().length).toBeGreaterThan(10);
    }
    const profiles = exportClassificationOf('profiles');
    const business = exportClassificationOf('business_profiles');
    if (profiles?.kind !== 'include' || business?.kind !== 'include') throw new Error('not include');
    expect(profiles.excludedColumns?.hourly_rate_usd).toBe(AGENT_SETTING_REASON);
    expect(business.excludedColumns?.invoice_bank_account).toBe(BANK_DETAILS_REASON);
  });

  it('X-1 negative control: re-planning business_addresses is reported', () => {
    const replanned = PURGE_DESCRIPTORS.map((d) =>
      d.table === 'business_addresses' ? { ...d, export: { kind: 'planned' as const, slice: 'DE-3' as const } } : d
    );
    expect(de3PinProblems(replanned)).toEqual(['business_addresses must be include', 'a table is still planned for DE-3']);
  });

  it('X-2 negative controls: org_id back in columns; hourly_rate_usd reworded', () => {
    const orgBack = withInclude('profiles', (e) => {
      const { org_id: _moved, ...rest } = e.excludedColumns ?? {};
      void _moved;
      return { ...e, columns: [...e.columns, 'org_id'], excludedColumns: rest };
    });
    expect(de3PinProblems(orgBack)).toEqual([
      'profiles columns changed',
      'profiles excludedColumns changed',
      'profiles.org_id must not be exported',
      'profiles.org_id must be excluded with a reason',
    ]);
    const reworded = withInclude('profiles', (e) => ({
      ...e,
      excludedColumns: { ...e.excludedColumns, hourly_rate_usd: 'agent setting' },
    }));
    expect(de3PinProblems(reworded)).toEqual(['profiles.hourly_rate_usd must carry the ruled reason']);
  });

  it('X-3 negative controls: onboarding_conversation planted into columns; an empty connected_plugins reason', () => {
    const planted = withInclude('business_profiles', (e) => ({ ...e, columns: [...e.columns, 'onboarding_conversation'] }));
    expect(de3PinProblems(planted)).toEqual([
      'business_profiles columns changed',
      'business_profiles.onboarding_conversation must not be exported',
    ]);
    expect(tableProblems(planted.filter((d) => d.table === 'business_profiles'))).toEqual([
      'business_profiles: onboarding_conversation is both included and excluded',
    ]);
    const emptied = withInclude('business_profiles', (e) => ({
      ...e,
      excludedColumns: { ...e.excludedColumns, connected_plugins: '' },
    }));
    expect(tableProblems(emptied.filter((d) => d.table === 'business_profiles'))).toEqual([
      'business_profiles: excluded column connected_plugins has no reason',
    ]);
    expect(de3PinProblems(emptied)).toEqual(['business_profiles.connected_plugins must be excluded with a reason']);
  });

  it('C-1 negative controls: a bank column and an agent toggle moved into columns are reported', () => {
    const bank = withInclude('business_profiles', (e) => ({ ...e, columns: [...e.columns, 'invoice_bank_routing'] }));
    expect(de3PinProblems(bank)).toEqual([
      'business_profiles columns changed',
      'business_profiles.invoice_bank_routing must not be exported',
    ]);
    const agent = withInclude('notification_settings', (e) => ({ ...e, columns: [...e.columns, 'push_agent_updates'] }));
    expect(de3PinProblems(agent)).toEqual([
      'notification_settings columns changed',
      'notification_settings.push_agent_updates must not be exported',
    ]);
  });
});

describe('DE-3 X-4 the deny list holds for the DE-3 columns', () => {
  it('no DE-3 column is denied; DENY_EXCEPTIONS still has its one entry', () => {
    for (const table of DE3_TABLES) {
      expect(exportColumnsOf(table).filter((c) => isDeniedColumn(table, c))).toEqual([]);
    }
    expect(Object.keys(DENY_EXCEPTIONS)).toEqual(['crm_pipeline_stages.stage_key']);
  });

  it('negative control: a planted push_token on notification_settings fails in CI and at request time', () => {
    const planted = withInclude('notification_settings', (e) => ({ ...e, columns: [...e.columns, 'push_token'] }));
    expect(tableProblems(planted.filter((d) => d.table === 'notification_settings'))).toEqual([
      'notification_settings: column push_token is on the secret deny list',
    ]);
    expect(() => exportColumnsOf('notification_settings', planted)).toThrow(/secret deny list/);
  });
});

describe('DE-3 the declared lists match the live columns (T-0 Q1, workplan §10.1)', () => {
  it('the inline live set is the measured state: Q2 counts', () => {
    const counts: Record<string, number> = {};
    for (const c of DE3_LIVE_COLUMNS) counts[c.table_name] = (counts[c.table_name] ?? 0) + 1;
    expect(counts).toEqual({ profiles: 18, user_preferences: 23, notification_settings: 24, business_profiles: 87, business_addresses: 7 });
  });

  it('no drift and nothing missing; columns + excludedColumns = the live set, exactly', () => {
    expect(exportColumnDrift(DE3_LIVE_COLUMNS).filter((r) => DE3_TABLES.includes(r.table))).toEqual([]);
    expect(exportColumnsMissing(DE3_LIVE_COLUMNS).filter((r) => DE3_TABLES.includes(r.table))).toEqual([]);
    for (const table of DE3_TABLES) {
      const e = exportClassificationOf(table);
      if (e?.kind !== 'include') throw new Error(`${table} not include`);
      const decided = [...e.columns, ...Object.keys(e.excludedColumns ?? {})].sort();
      expect(decided).toEqual(DE3_LIVE_COLUMNS.filter((c) => c.table_name === table).map((c) => c.column_name).sort());
    }
  });

  it('negative controls: an extra live column is drift; a declared column missing live is reported', () => {
    const extra = [...DE3_LIVE_COLUMNS, { table_name: 'user_preferences', column_name: 'push_subscription' }];
    expect(exportColumnDrift(extra).filter((r) => DE3_TABLES.includes(r.table))).toEqual([
      { table: 'user_preferences', column: 'push_subscription' },
    ]);
    const without = DE3_LIVE_COLUMNS.filter((c) => !(c.table_name === 'business_profiles' && c.column_name === 'subdomain'));
    expect(exportColumnsMissing(without).filter((r) => DE3_TABLES.includes(r.table))).toEqual([
      { table: 'business_profiles', column: 'subdomain' },
    ]);
  });

  it('each DE-3 section resolves to its one include descriptor', () => {
    for (const [table, pin] of Object.entries(DE3_PINS)) {
      expect(exportDescriptorOfSection(pin.section as never).table).toBe(table);
    }
  });
});

/** Source with comments and string contents removed, so only code is matched (C-5). */
function codeOnly(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^[ \t]*\/\/.*$/gm, '')
    .replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/g, "''");
}

/** True when the source READS a descriptor's `export` (property access or an object key). */
function readsExportField(source: string): boolean {
  const noComments = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');
  if (/\[\s*(['"`])export\1\s*\]/.test(noComments)) return true;
  const code = codeOnly(source);
  return /\.export\b/.test(code) || /(^|[{,\s])export\s*:/m.test(code);
}

describe('T-13 the purge engine is blind to export (SA-Q3, C-5)', () => {
  const engineFiles = fs
    .readdirSync(PURGE_DIR, { withFileTypes: true })
    .filter((e) => e.isFile() && /\.tsx?$/.test(e.name))
    .map((e) => e.name)
    .filter((name) => name !== 'descriptors.ts' && name !== 'types.ts');

  it('scanned the engine (non-vacuous, by name)', () => {
    expect(engineFiles).toEqual(expect.arrayContaining(['ResetService.ts', 'SchemaReconciler.ts', 'deleteGraph.ts', 'PreviewService.ts']));
  });

  it('no purge engine file other than descriptors.ts / types.ts reads export', () => {
    const offenders = engineFiles.filter((name) => readsExportField(fs.readFileSync(path.join(PURGE_DIR, name), 'utf-8')));
    expect(offenders).toEqual([]);
  });

  it('negative controls: property access, bracket access and an object key are flagged', () => {
    expect(readsExportField("if (d.export.kind === 'include') remove(d);")).toBe(true);
    expect(readsExportField("const k = d['export'];")).toBe(true);
    expect(readsExportField('const x = { table, export: e };')).toBe(true);
    expect(readsExportField('const k = d?.export;')).toBe(true);
  });

  it('negative controls: export declarations, comments, strings and look-alike names are not flagged', () => {
    expect(readsExportField('export const X = 1;\nexport function f() {}\nexport type T = string;\nexport { a };')).toBe(false);
    expect(readsExportField('// d.export.kind\n/* { export: x } */ const a = 1;')).toBe(false);
    expect(readsExportField("const msg = 'see d.export and { export: 1 }';")).toBe(false);
    expect(readsExportField('const n = result.exportColumnDrift.length; const o = { exportColumnsMissing: [] };')).toBe(false);
  });
});

describe('C-2 classification.ts closes no import cycle', () => {
  const source = fs.readFileSync(path.join(REPO, 'lib', 'business-os', 'data-export', 'classification.ts'), 'utf-8');
  const imports = [...source.matchAll(/^import[\s\S]*?from\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]);

  it('imports only the descriptors, the purge types and the classification types', () => {
    expect(imports.length).toBeGreaterThan(0);
    expect(imports.filter((i) => /sections|repositories|server-only/.test(i))).toEqual([]);
    expect(new Set(imports)).toEqual(
      new Set([
        '@/lib/business-os/purge/descriptors',
        '@/lib/business-os/purge/types',
        '@/lib/business-os/data-export/classificationTypes',
      ])
    );
  });

  it('classificationTypes.ts imports nothing', () => {
    const types = fs.readFileSync(path.join(REPO, 'lib', 'business-os', 'data-export', 'classificationTypes.ts'), 'utf-8');
    expect(/^import\s/m.test(types)).toBe(false);
  });
});

// ── DE-5 (BUSINESS_OS_DATA_EXPORT_DE5_WORKPLAN.md §3, §8; SA review DE-5; user §13.1) ──

/**
 * DE-5 M-1 / M-2 (SA C-2): the ten include lists, pinned literally, in order.
 * `excluded` is the key list of `excludedColumns`, in order. BC-3 (user
 * 2026-10-16, overriding SA-Q5): the Stripe invoice web and PDF links are IN.
 */
const DE5_PINS: Record<string, { section: string; columns: string[]; excluded: string[] }> = {
  payment_transactions: {
    section: 'payments',
    columns: [
      'id', 'contact_id', 'invoice_id', 'booking_id', 'service_id', 'amount', 'currency', 'status', 'payment_method',
      'description', 'metadata', 'failure_reason', 'paid_at', 'refund_status', 'refunded_amount', 'refunded_at',
      'refund_reason', 'processor_type', 'processor_refund_id', 'processor_fee', 'net_amount', 'fee_currency',
      'stripe_payment_intent_id', 'stripe_charge_id', 'stripe_customer_id', 'stripe_connect_account_id', 'created_at',
      'updated_at',
    ],
    excluded: ['user_id', 'account_resolution', 'charge_account_kind'],
  },
  payment_refunds: {
    section: 'refunds',
    columns: [
      'id', 'transaction_id', 'invoice_id', 'amount', 'amount_minor', 'currency', 'status', 'reason', 'reason_note',
      'processor_type', 'processor_refund_id', 'stripe_connect_account_id', 'source', 'failure_code', 'failure_message',
      'fee_returned', 'refund_fee', 'created_at', 'updated_at', 'succeeded_at',
    ],
    excluded: ['user_id', 'idempotency_key', 'initiated_by', 'metadata'],
  },
  payment_invoices: {
    section: 'invoices',
    columns: [
      'id', 'contact_id', 'booking_id', 'service_id', 'invoice_number', 'amount', 'currency', 'status', 'line_items',
      'due_date', 'payment_terms', 'notes', 'internal_notes', 'sent_at', 'paid_at', 'payment_method', 'payment_received_at',
      'payment_notes', 'processor_type', 'processor_checkout_id', 'processor_payment_id', 'processor_customer_id',
      'processor_payment_method_id', 'stripe_invoice_id', 'stripe_hosted_invoice_url', 'stripe_invoice_pdf', 'client_name',
      'client_email', 'client_address', 'refunded_amount', 'refund_status', 'refunded_at', 'allow_online_payment',
      'created_at', 'updated_at',
    ],
    excluded: ['user_id', 'retry_count', 'last_retry_at', 'next_retry_at'],
  },
  proposals: {
    section: 'quotes',
    columns: [
      'id', 'contact_id', 'service_id', 'booking_id', 'package_booking_id', 'document_id', 'supersedes_id',
      'created_invoice_id', 'created_plan_id', 'title', 'description', 'currency', 'total', 'prices_include_tax', 'tax_rate',
      'tax_label', 'payment_shape', 'payment_terms_days', 'sessions', 'status', 'valid_until', 'decline_reason',
      'decline_note', 'stop_reason', 'stop_note', 'accepted_snapshot', 'sent_at', 'viewed_at', 'decided_at', 'stopped_at',
      'created_at', 'updated_at',
    ],
    excluded: ['user_id'],
  },
  payment_plans: {
    section: 'payment_plans',
    columns: [
      'id', 'service_id', 'name', 'description', 'total_amount', 'currency', 'supported_currencies', 'installment_count',
      'installment_amount', 'installment_frequency', 'allowed_processors', 'preferred_processor', 'is_active', 'created_at',
      'updated_at',
    ],
    excluded: ['user_id'],
  },
  payment_plan_subscriptions: {
    section: 'client_payment_plans',
    columns: [
      'id', 'contact_id', 'booking_id', 'service_id', 'payment_plan_id', 'stripe_subscription_id', 'stripe_schedule_id',
      'stripe_price_id', 'stripe_customer_id', 'stripe_connect_account_id', 'installment_count', 'installment_amount',
      'currency', 'frequency', 'periods_paid', 'status', 'next_charge_at', 'next_charge_amount', 'last_failure_code',
      'last_failure_at', 'card_brand', 'card_last4', 'cancel_reason', 'cancel_note', 'cancelled_by', 'created_at',
      'updated_at', 'completed_at', 'cancelled_at',
    ],
    excluded: ['user_id', 'card_exp_month', 'card_exp_year', 'metadata'],
  },
  payment_plan_installments: {
    section: 'installments',
    columns: [
      'id', 'payment_plan_id', 'subscription_id', 'booking_id', 'contact_id', 'proposal_id', 'invoice_id', 'transaction_id',
      'installment_number', 'label', 'trigger', 'amount', 'currency', 'due_date', 'status', 'paid_at', 'payment_method',
      'processor_type', 'stripe_invoice_id', 'completed_at', 'cancel_reason', 'cancel_note', 'cancelled_by', 'cancelled_at',
      'created_at', 'updated_at',
    ],
    excluded: ['user_id', 'retry_count', 'last_retry_at', 'next_retry_at'],
  },
  saved_payment_methods: {
    section: 'client_payment_methods',
    columns: [
      'id', 'contact_id', 'processor_type', 'processor_customer_id', 'processor_method_id', 'method_type', 'brand',
      'last_four', 'is_default', 'is_valid', 'created_at', 'updated_at',
    ],
    excluded: ['user_id', 'expiry_month', 'expiry_year'],
  },
  stripe_connect_accounts: {
    section: 'payment_account',
    columns: [
      'id', 'stripe_account_id', 'stripe_account_type', 'charges_enabled', 'payouts_enabled', 'details_submitted',
      'onboarding_completed', 'country', 'currency', 'business_type', 'stripe_email', 'created_at', 'updated_at',
    ],
    excluded: ['user_id'],
  },
  payment_processors: {
    section: 'payment_providers',
    columns: ['id', 'processor_type', 'is_active', 'is_default', 'connection_status', 'last_verified_at', 'created_at', 'updated_at'],
    excluded: [
      'user_id', 'credentials', 'supports_checkout', 'supports_saved_methods', 'supports_refunds', 'supports_partial_refunds',
    ],
  },
};
const DE5_TABLES = Object.keys(DE5_PINS);

/** The five DE-5 excludes and the user decision each reason must name (§13.1). */
const DE5_EXCLUDES: Record<string, RegExp> = {
  payment_events: /BC-5/,
  payment_automation_executions: /BC-5/,
  payment_automation_rules: /BC-6/,
  payment_reminders: /BC-4/,
  payment_methods: /dead table/,
};

const RULED_REASON = {
  CARD_EXPIRY: 'user 2026-10-16 (DE-5 BC-1): card brand and last 4 digits only; the expiry stays out',
  SECRET: 'secrets and credentials are never exported (§3.2)',
};

/** DE-5 pins as a pure check, so a planted copy can be run through it (negative control). */
function de5PinProblems(ds: readonly PurgeDescriptor[]): string[] {
  const problems: string[] = [];
  for (const [table, pin] of Object.entries(DE5_PINS)) {
    const e = ds.find((d) => d.table === table)?.export;
    if (e?.kind !== 'include') {
      problems.push(`${table} must be include`);
      continue;
    }
    if (e.section !== pin.section) problems.push(`${table} must be section ${pin.section}`);
    if (JSON.stringify(e.columns) !== JSON.stringify(pin.columns)) problems.push(`${table} columns changed`);
    if (JSON.stringify(Object.keys(e.excludedColumns ?? {})) !== JSON.stringify(pin.excluded)) problems.push(`${table} excludedColumns changed`);
    if (e.excludedColumns?.user_id !== OWNER_ID_REASON) problems.push(`${table} user_id must carry the OWNER_ID reason`);
    // M-8 / DX-8: all history in; no DE-5 table soft-deletes, so no row filter.
    if (e.rowFilter) problems.push(`${table} must have no rowFilter (all history in)`);
  }
  for (const [table, reason] of Object.entries(DE5_EXCLUDES)) {
    const e = ds.find((d) => d.table === table)?.export;
    if (!(e?.kind === 'exclude' && reason.test(e.reason))) problems.push(`${table} must be excluded with its ruled reason`);
  }
  if (ds.some((d) => d.export?.kind === 'planned' && d.export.slice === 'DE-5')) problems.push('a table is still planned for DE-5');
  return problems;
}

/**
 * DE-5 live columns, verbatim and in live order from the T-0 Q1 output (DE-5
 * workplan §11.1, prod, 2026-10-16). Inline, not a fixture file (no new file).
 * A migration adding a column to one of these tables adds it here AND
 * classifies it in its descriptor.
 */
const DE5_LIVE_TABLES: Record<string, string> = {
  payment_transactions:
    'id user_id contact_id stripe_payment_intent_id stripe_charge_id stripe_customer_id amount currency status payment_method ' +
    'description invoice_id metadata failure_reason paid_at created_at updated_at refund_status refunded_amount refunded_at ' +
    'refund_reason processor_refund_id processor_type service_id booking_id stripe_connect_account_id charge_account_kind ' +
    'account_resolution processor_fee net_amount fee_currency',
  payment_refunds:
    'id user_id transaction_id invoice_id amount amount_minor currency status reason processor_type processor_refund_id ' +
    'stripe_connect_account_id idempotency_key source initiated_by failure_code failure_message metadata created_at updated_at ' +
    'succeeded_at fee_returned refund_fee reason_note',
  payment_invoices:
    'id user_id contact_id invoice_number amount currency status line_items due_date payment_terms notes internal_notes sent_at ' +
    'paid_at created_at updated_at payment_method payment_received_at payment_notes processor_type processor_checkout_id ' +
    'processor_payment_id processor_customer_id processor_payment_method_id retry_count last_retry_at next_retry_at ' +
    'stripe_invoice_id stripe_hosted_invoice_url stripe_invoice_pdf client_name client_email client_address booking_id ' +
    'service_id refunded_amount refund_status refunded_at allow_online_payment',
  proposals:
    'id user_id contact_id service_id title description currency total prices_include_tax tax_rate tax_label status valid_until ' +
    'payment_shape decline_reason decline_note supersedes_id accepted_snapshot created_invoice_id created_plan_id sent_at ' +
    'viewed_at decided_at created_at updated_at booking_id document_id payment_terms_days stop_reason stop_note stopped_at ' +
    'sessions package_booking_id',
  payment_plans:
    'id user_id service_id name description total_amount currency supported_currencies installment_count installment_amount ' +
    'installment_frequency allowed_processors preferred_processor is_active created_at updated_at',
  payment_plan_subscriptions:
    'id user_id contact_id booking_id service_id payment_plan_id stripe_subscription_id stripe_schedule_id stripe_price_id ' +
    'stripe_customer_id stripe_connect_account_id installment_count installment_amount currency frequency periods_paid status ' +
    'next_charge_at next_charge_amount last_failure_code last_failure_at card_brand card_last4 card_exp_month card_exp_year ' +
    'metadata created_at updated_at completed_at cancelled_at cancel_reason cancel_note cancelled_by',
  payment_plan_installments:
    'id user_id payment_plan_id booking_id contact_id installment_number amount currency due_date status paid_at payment_method ' +
    'processor_type transaction_id retry_count last_retry_at next_retry_at created_at updated_at subscription_id invoice_id ' +
    'stripe_invoice_id label trigger completed_at proposal_id cancel_reason cancel_note cancelled_by cancelled_at',
  saved_payment_methods:
    'id user_id contact_id processor_type processor_customer_id processor_method_id method_type last_four brand expiry_month ' +
    'expiry_year is_default is_valid created_at updated_at',
  stripe_connect_accounts:
    'id user_id stripe_account_id stripe_account_type charges_enabled payouts_enabled details_submitted onboarding_completed ' +
    'country currency business_type created_at updated_at stripe_email',
  payment_processors:
    'id user_id processor_type is_active is_default credentials supports_checkout supports_saved_methods supports_refunds ' +
    'supports_partial_refunds connection_status last_verified_at created_at updated_at',
};
const DE5_LIVE_COLUMNS: LiveColumn[] = Object.entries(DE5_LIVE_TABLES).flatMap(([table_name, names]) =>
  names.split(' ').map((column_name) => ({ table_name, column_name }))
);

describe('DE-5 M-1 the client-money classifications are pinned', () => {
  it('ten include rows, five excludes with their ruled reasons, no DE-5 planned row left', () => {
    expect(de5PinProblems(PURGE_DESCRIPTORS)).toEqual([]);
    expect(PURGE_DESCRIPTORS.filter((d) => d.export.kind === 'planned' && d.export.slice === 'DE-5')).toEqual([]);
  });

  // DE-6: 155 = 33 include + 5 planned (DE-7) + 117 exclude, was 23 + 17 (DE-6 12, DE-7 5) + 115.
  // DE-7 (D-1): 155 = 38 include + 0 planned + 117 exclude, was 33 + 5 (DE-7) + 117.
  // Finance 4b.1: 156 = 38 + 0 + 118, the new exclude is business_os_boost_reversal_events (billing).
  // DE-8a: 156 = 38 include + 0 planned + 118 exclude (business_os_data_exports, the export itself).
  // Merged (finance 4b.1 + DE-8a): 157 = 38 + 0 + 119.
  // Finance 8.1 on top (MR-1): 158 = 38 include + 0 planned + 120 exclude (business_os_finance_snapshots, platform data).
  // DE-10b.1 on top: 159 = 38 include + 0 planned + 121 exclude (business_os_deletion_receipts, platform data).
  // +2 scheduling (2026-10-21): 161 = 38 include + 0 planned + 123 exclude
  // (abandoned_bookings, scheduling_meetings).
  // DL-1a on top: 162 = 38 include + 0 planned + 124 exclude (business_os_account_closures, the deletion request itself).
  // MX-1a on top: 164 = 38 include + 0 planned + 126 exclude (the two export history tables).
  // +2 quote children (2026-11-11): 166 = 38 include + 0 planned + 128 exclude.
  // +refund_requests (2026-11-13): 167 = 38 include + 0 planned + 129 exclude.
  // +crm_client_standing (2026-11-18, derived): 168 = 38 include + 0 planned + 130 exclude.
  // MX-7: -1 (business_os_data_exports dropped): 167 = 38 include + 0 planned + 129 exclude.
  // Issue reporting 1.1a (2026-11-27): +1 issue_reports, include (CR-19): 168 = 39 + 0 + 129.
  // Issue reporting 1.3a (2026-11-29): +1 issue_report_outbox, exclude (operator data): 169 = 39 + 0 + 130.
  // Learning Loop Phase A 5a (2026-12-08): +1 client_send_decisions, exclude (activity): 170 = 39 + 0 + 131.
  // Learning Loop Phase B B-4 (2026-12-08): +1 advisor_quiet_state, exclude (activity): 171 = 39 + 0 + 132.
  //   A client's refund request. Excluded as ACTIVITY: their words about their
  //   money, not the business's authored content. The refund itself lives in
  //   payment_refunds and is classified on its own terms.
  //   proposal_attachments and proposal_signatures, both excluded: the owner already holds
  //   the attached files, and a signature is evidence about a third party rather than the
  //   business's own authored content.
  it('the classification totals: 171 = 39 include + 0 planned + 132 exclude', () => {
    const kinds = { include: 0, planned: 0, exclude: 0 } as Record<string, number>;
    const bySlice: Record<string, number> = {};
    for (const d of PURGE_DESCRIPTORS) {
      kinds[d.export.kind] += 1;
      if (d.export.kind === 'planned') bySlice[d.export.slice] = (bySlice[d.export.slice] ?? 0) + 1;
    }
    expect(PURGE_DESCRIPTORS).toHaveLength(171);
    expect(kinds).toEqual({ include: 39, planned: 0, exclude: 132 });
    expect(bySlice).toEqual({});
  });

  it('every DE-5 excludedColumns reason is non-empty; credentials carries the SECRET reason', () => {
    for (const table of DE5_TABLES) {
      const e = exportClassificationOf(table);
      if (e?.kind !== 'include') throw new Error(`${table} not include`);
      for (const reason of Object.values(e.excludedColumns ?? {})) expect(reason.trim().length).toBeGreaterThan(10);
    }
    const processors = exportClassificationOf('payment_processors');
    if (processors?.kind !== 'include') throw new Error('not include');
    expect(processors.excludedColumns?.credentials).toBe(RULED_REASON.SECRET);
  });

  it('negative controls: a re-planned refunds table, a link moved out of columns, a reworded exclude', () => {
    const replanned = PURGE_DESCRIPTORS.map((d) =>
      d.table === 'payment_refunds' ? { ...d, export: { kind: 'planned' as const, slice: 'DE-5' as const } } : d
    );
    expect(de5PinProblems(replanned)).toEqual(['payment_refunds must be include', 'a table is still planned for DE-5']);
    // BC-3: taking the invoice web link back out of the file fails the pin.
    const linkOut = withInclude('payment_invoices', (e) => ({
      ...e,
      columns: e.columns.filter((c) => c !== 'stripe_hosted_invoice_url'),
      excludedColumns: { ...e.excludedColumns, stripe_hosted_invoice_url: 'bearer link' },
    }));
    expect(de5PinProblems(linkOut)).toEqual(['payment_invoices columns changed', 'payment_invoices excludedColumns changed']);
    const reworded = PURGE_DESCRIPTORS.map((d) =>
      d.table === 'payment_reminders' ? { ...d, export: { kind: 'exclude' as const, reason: 'reminders' } } : d
    );
    expect(de5PinProblems(reworded)).toEqual(['payment_reminders must be excluded with its ruled reason']);
  });
});

describe('DE-5 M-2 the declared lists match the live columns (T-0 Q1, workplan §11.1; SA C-2)', () => {
  it('the inline live set is the measured state: Q2 counts', () => {
    const counts: Record<string, number> = {};
    for (const c of DE5_LIVE_COLUMNS) counts[c.table_name] = (counts[c.table_name] ?? 0) + 1;
    expect(counts).toEqual({
      payment_transactions: 31, payment_refunds: 24, payment_invoices: 39, proposals: 33, payment_plans: 16,
      payment_plan_subscriptions: 33, payment_plan_installments: 30, saved_payment_methods: 15, stripe_connect_accounts: 14,
      payment_processors: 14,
    });
  });

  it('no drift and nothing missing; columns + excludedColumns = the live set, exactly', () => {
    expect(exportColumnDrift(DE5_LIVE_COLUMNS).filter((r) => DE5_TABLES.includes(r.table))).toEqual([]);
    expect(exportColumnsMissing(DE5_LIVE_COLUMNS).filter((r) => DE5_TABLES.includes(r.table))).toEqual([]);
    for (const table of DE5_TABLES) {
      const e = exportClassificationOf(table);
      if (e?.kind !== 'include') throw new Error(`${table} not include`);
      const decided = [...e.columns, ...Object.keys(e.excludedColumns ?? {})].sort();
      expect(decided).toEqual(DE5_LIVE_COLUMNS.filter((c) => c.table_name === table).map((c) => c.column_name).sort());
    }
  });

  it('negative controls: an extra live column is drift; a declared column missing live is reported', () => {
    const extra = [...DE5_LIVE_COLUMNS, { table_name: 'payment_refunds', column_name: 'operator_note' }];
    expect(exportColumnDrift(extra).filter((r) => DE5_TABLES.includes(r.table))).toEqual([
      { table: 'payment_refunds', column: 'operator_note' },
    ]);
    const without = DE5_LIVE_COLUMNS.filter((c) => !(c.table_name === 'payment_transactions' && c.column_name === 'fee_currency'));
    expect(exportColumnsMissing(without).filter((r) => DE5_TABLES.includes(r.table))).toEqual([
      { table: 'payment_transactions', column: 'fee_currency' },
    ]);
  });

  it('each DE-5 section resolves to its one include descriptor (the reader never takes a table name)', () => {
    for (const [table, pin] of Object.entries(DE5_PINS)) {
      expect(exportDescriptorOfSection(pin.section as never).table).toBe(table);
      expect(byTable.get(table)?.scope.kind).toBe('user_id');
    }
  });
});

describe('DE-5 M-3 / M-12 secrets and card data (SA-Q11, user BC-1, BC-3, BC-12)', () => {
  it('credentials and idempotency_key are out and selected by no include; DENY_EXCEPTIONS still has its one entry', () => {
    for (const d of PURGE_DESCRIPTORS) {
      if (d.export.kind !== 'include') continue;
      expect(d.export.columns).not.toContain('credentials');
      expect(d.export.columns).not.toContain('idempotency_key');
    }
    expect(Object.keys(DENY_EXCEPTIONS)).toEqual(['crm_pipeline_stages.stage_key']);
    for (const table of DE5_TABLES) expect(exportColumnsOf(table).filter((c) => isDeniedColumn(table, c))).toEqual([]);
  });

  it('BC-3: both Stripe invoice links pass the deny list with no exception (no rule would block them)', () => {
    for (const c of ['stripe_hosted_invoice_url', 'stripe_invoice_pdf']) {
      expect(matchesSecretDeny(c)).toBe(false);
      expect(exportColumnsOf('payment_invoices')).toContain(c);
      expect(Object.keys(DENY_EXCEPTIONS).some((k) => k.endsWith(`.${c}`))).toBe(false);
    }
  });

  it('SA-Q11: card_number, cvc, cvv are denied by name; client_secret by the _secret pattern; no existing include is hit', () => {
    expect(SECRET_COLUMN_DENY_EXACT).toEqual(expect.arrayContaining(['card_number', 'cvc', 'cvv']));
    expect(SECRET_COLUMN_DENY_EXACT).not.toContain('client_secret');
    for (const c of ['card_number', 'cvc', 'cvv', 'client_secret']) expect(matchesSecretDeny(c)).toBe(true);
    // The additions add no hit to DE-1 … DE-5 output (C-7): no include lists any of them.
    for (const d of PURGE_DESCRIPTORS) {
      if (d.export.kind !== 'include') continue;
      expect(d.export.columns.filter((c) => ['card_number', 'cvc', 'cvv'].includes(c))).toEqual([]);
    }
  });

  it('negative controls: a planted credentials or card_number column fails in CI and at request time', () => {
    for (const column of ['credentials', 'card_number', 'cvv']) {
      const planted = withInclude('payment_processors', (e) => ({ ...e, columns: [...e.columns, column] }));
      expect(tableProblems(planted.filter((d) => d.table === 'payment_processors'))).toEqual(
        column === 'credentials'
          ? ['payment_processors: column credentials is on the secret deny list', 'payment_processors: credentials is both included and excluded']
          : [`payment_processors: column ${column} is on the secret deny list`]
      );
      expect(() => exportColumnsOf('payment_processors', planted)).toThrow(/secret deny list/);
    }
    // idempotency_key is caught by /_key$/ even without its exclusion.
    expect(isDeniedColumn('payment_refunds', 'idempotency_key')).toBe(true);
  });

  it('BC-1: brand and last 4 in; no expiry column in any include; expiry out with the ruled reason', () => {
    const subs = exportClassificationOf('payment_plan_subscriptions');
    const saved = exportClassificationOf('saved_payment_methods');
    if (subs?.kind !== 'include' || saved?.kind !== 'include') throw new Error('not include');
    expect(subs.columns).toEqual(expect.arrayContaining(['card_brand', 'card_last4']));
    expect(saved.columns).toEqual(expect.arrayContaining(['brand', 'last_four']));
    for (const d of PURGE_DESCRIPTORS) {
      if (d.export.kind !== 'include') continue;
      expect(d.export.columns.filter((c) => /(^|_)exp(iry)?_(month|year)$/.test(c))).toEqual([]);
    }
    for (const c of ['card_exp_month', 'card_exp_year']) expect(subs.excludedColumns?.[c]).toBe(RULED_REASON.CARD_EXPIRY);
    for (const c of ['expiry_month', 'expiry_year']) expect(saved.excludedColumns?.[c]).toBe(RULED_REASON.CARD_EXPIRY);
  });

  it('SA-Q3: only payments selects metadata (allow-listed in sections.ts); refunds and plan subscriptions leave it out', () => {
    expect(exportColumnsOf('payment_transactions')).toContain('metadata');
    expect(exportColumnsOf('payment_refunds')).not.toContain('metadata');
    expect(exportColumnsOf('payment_plan_subscriptions')).not.toContain('metadata');
  });

  it('SA-Q7 / Q12 / Q15: charge_account_kind, account_resolution, the retry counters and initiated_by are out', () => {
    const out: Array<[string, string]> = [
      ['payment_transactions', 'charge_account_kind'], ['payment_transactions', 'account_resolution'],
      ['payment_invoices', 'retry_count'], ['payment_invoices', 'last_retry_at'], ['payment_invoices', 'next_retry_at'],
      ['payment_plan_installments', 'retry_count'], ['payment_plan_installments', 'last_retry_at'],
      ['payment_plan_installments', 'next_retry_at'], ['payment_refunds', 'initiated_by'],
    ];
    for (const [table, column] of out) {
      expect(exportColumnsOf(table)).not.toContain(column);
      const e = exportClassificationOf(table);
      expect(e?.kind === 'include' && typeof e.excludedColumns?.[column] === 'string').toBe(true);
    }
  });
});

/**
 * DE-5 SA C-4 (M-4): every amount is exported next to the currency column it
 * is denominated in. Three parts, local to the test (SA-Q10: no new
 * descriptor field). `table.amount` -> `table.currency_column`.
 */
const AMOUNT_CURRENCY: Record<string, string> = {
  'payment_transactions.amount': 'currency',
  'payment_transactions.refunded_amount': 'currency',
  // F-5: Stripe's settlement currency, not always the payment's.
  'payment_transactions.processor_fee': 'fee_currency',
  'payment_transactions.net_amount': 'fee_currency',
  'payment_refunds.amount': 'currency',
  'payment_refunds.amount_minor': 'currency',
  'payment_invoices.amount': 'currency',
  'payment_invoices.refunded_amount': 'currency',
  'payment_invoices.line_items': 'currency',
  'proposals.total': 'currency',
  'proposals.payment_shape': 'currency',
  'proposals.sessions': 'currency',
  'proposals.accepted_snapshot': 'currency',
  'payment_plans.total_amount': 'currency',
  'payment_plans.installment_amount': 'currency',
  'payment_plan_subscriptions.installment_amount': 'currency',
  'payment_plan_subscriptions.next_charge_amount': 'currency',
  'payment_plan_installments.amount': 'currency',
};

/** SA-Q6: amounts the platform never recorded a currency for. Exactly these two. */
const NO_CURRENCY_COLUMN: readonly string[] = ['payment_refunds.fee_returned', 'payment_refunds.refund_fee'];

/** A column name that reads as an amount (SA C-4); `tax_rate`, `*_currency`, `*_id` are excluded by name. */
const AMOUNT_NAME = /(^|_)(amount|fee|total)(_|$)|_minor$/;
const notAnAmount = (column: string): boolean => column === 'tax_rate' || column.endsWith('_currency') || column.endsWith('_id');

/** `table` -> its catalog `type: 'money'` columns, where the catalog covers the table. */
const CATALOG_MONEY: Map<string, Set<string>> = (() => {
  const out = new Map<string, Set<string>>();
  for (const entity of Object.values(SEMANTIC_CATALOG) as unknown as Array<{ table: string; fields?: Record<string, { column?: string; type?: string }> }>) {
    for (const f of Object.values(entity.fields ?? {})) {
      if (f.type !== 'money' || !f.column) continue;
      out.set(entity.table, (out.get(entity.table) ?? new Set<string>()).add(f.column));
    }
  }
  return out;
})();

/**
 * Pairing problems over the given descriptors (a pure check, so a planted copy
 * can be run through it). Completeness: every DE-5 `columns` entry that is
 * catalog money OR reads as an amount must be in the map or the no-currency
 * set. Catalog and name are UNIONED, not "catalog where it covers the table":
 * the catalog types only `amount` as money on payments, so the narrower rule
 * would let `processor_fee` / `net_amount` / `refunded_amount` pass unpaired.
 */
function currencyPairingProblems(
  ds: readonly PurgeDescriptor[],
  map: Readonly<Record<string, string>> = AMOUNT_CURRENCY,
  noCurrency: readonly string[] = NO_CURRENCY_COLUMN
): string[] {
  const problems: string[] = [];
  for (const table of DE5_TABLES) {
    const e = ds.find((d) => d.table === table)?.export;
    if (e?.kind !== 'include') continue;
    for (const column of e.columns) {
      const key = `${table}.${column}`;
      const isAmount = CATALOG_MONEY.get(table)?.has(column) || (AMOUNT_NAME.test(column) && !notAnAmount(column));
      if (isAmount && !(key in map) && !noCurrency.includes(key)) problems.push(`${key} has no currency pairing`);
      const currency = map[key];
      if (currency !== undefined && !e.columns.includes(currency)) problems.push(`${key} is exported without its currency ${currency}`);
    }
  }
  for (const key of Object.keys(map)) {
    const [table, column] = key.split('.');
    const e = ds.find((d) => d.table === table)?.export;
    if (e?.kind !== 'include' || !e.columns.includes(column)) problems.push(`${key} is mapped but not exported`);
  }
  return problems;
}

describe('DE-5 M-4 every amount travels with its own currency (SA C-4, SA-Q6, SA-Q10)', () => {
  it('the real descriptors pair every amount; nothing is mapped that is not exported', () => {
    expect(currencyPairingProblems(PURGE_DESCRIPTORS)).toEqual([]);
  });

  it('the no-currency set is exactly fee_returned and refund_fee, and they get no currency in the descriptors', () => {
    expect([...NO_CURRENCY_COLUMN]).toEqual(['payment_refunds.fee_returned', 'payment_refunds.refund_fee']);
    for (const key of NO_CURRENCY_COLUMN) expect(key in AMOUNT_CURRENCY).toBe(false);
    // The refund row exports its own currency (that of `amount`) and NO fee currency.
    expect(exportColumnsOf('payment_refunds')).not.toContain('fee_currency');
  });

  it('the check is not vacuous: the catalog covers the payment tables and the name rule sees the fee columns', () => {
    expect(CATALOG_MONEY.get('payment_refunds')).toEqual(new Set(['amount', 'fee_returned', 'refund_fee']));
    expect(CATALOG_MONEY.get('payment_transactions')?.has('amount')).toBe(true);
    for (const c of ['processor_fee', 'net_amount', 'refunded_amount', 'amount_minor', 'total', 'next_charge_amount']) {
      expect(AMOUNT_NAME.test(c)).toBe(true);
    }
    for (const c of ['tax_rate', 'fee_currency', 'installment_count', 'payment_terms_days']) {
      expect(AMOUNT_NAME.test(c) && !notAnAmount(c)).toBe(false);
    }
  });

  it('negative control: dropping fee_currency while processor_fee is in is red', () => {
    const noFeeCurrency = withInclude('payment_transactions', (e) => ({ ...e, columns: e.columns.filter((c) => c !== 'fee_currency') }));
    expect(currencyPairingProblems(noFeeCurrency)).toEqual([
      'payment_transactions.processor_fee is exported without its currency fee_currency',
      'payment_transactions.net_amount is exported without its currency fee_currency',
    ]);
    const noCurrency = withInclude('payment_transactions', (e) => ({ ...e, columns: e.columns.filter((c) => c !== 'currency') }));
    expect(currencyPairingProblems(noCurrency)).toEqual([
      'payment_transactions.amount is exported without its currency currency',
      'payment_transactions.refunded_amount is exported without its currency currency',
    ]);
  });

  it('negative control: a planted deposit_amount with no pairing is red', () => {
    const planted = withInclude('proposals', (e) => ({ ...e, columns: [...e.columns, 'deposit_amount'] }));
    expect(currencyPairingProblems(planted)).toEqual(['proposals.deposit_amount has no currency pairing']);
  });

  it('negative control: a fee column moved out of the no-currency set is red', () => {
    expect(currencyPairingProblems(PURGE_DESCRIPTORS, AMOUNT_CURRENCY, ['payment_refunds.fee_returned'])).toEqual([
      'payment_refunds.refund_fee has no currency pairing',
    ]);
  });
});

/**
 * DE-5 SA C-6 (b): money paid to US is never a section. Every name must have a
 * purge descriptor, so it is classified here; a descriptor alone does NOT prove
 * the table is live (SchemaReconciler reports dead ones under `missingNever`).
 * The names were checked live by TL (business-os-schema-check, 2026-10-16):
 * `subscriptions` is not a live table and is deliberately absent (SA F-1).
 */
const BILLING_TABLES: readonly string[] = [
  'billing_events', 'boost_pack_purchases', 'user_subscriptions', 'credit_transactions',
  'subscription_invoices', 'business_os_account_plans', 'business_os_boost_purchases',
  // Finance 4b.1: the boost_ prefix is not matched below, so the reversal events are listed by hand.
  'business_os_boost_reversal_events',
  ...PURGE_DESCRIPTORS.map((d) => d.table).filter((t) => t.startsWith('business_os_billing_') || t.startsWith('business_os_credit_')),
];

function billingIncludeProblems(ds: readonly PurgeDescriptor[]): string[] {
  return BILLING_TABLES.filter((t) => ds.find((d) => d.table === t)?.export.kind !== 'exclude').map(
    (t) => `${t} (money paid to AgentPilot) must be excluded`
  );
}

describe('DE-5 M-6 money paid to AgentPilot is never a section (DX-1a; SA C-6 b)', () => {
  it('every billing table has a descriptor (a live name) and is excluded; the prefixes match real tables', () => {
    expect(BILLING_TABLES.filter((t) => t.startsWith('business_os_billing_')).length).toBeGreaterThanOrEqual(2);
    expect(BILLING_TABLES.filter((t) => t.startsWith('business_os_credit_')).length).toBeGreaterThanOrEqual(4);
    expect(BILLING_TABLES.filter((t) => !byTable.has(t))).toEqual([]);
    expect(billingIncludeProblems(PURGE_DESCRIPTORS)).toEqual([]);
    // And no section resolves to one.
    for (const id of sectionIds) {
      if (id in NON_TABLE_SECTIONS) continue;
      expect(BILLING_TABLES).not.toContain(exportDescriptorOfSection(id).table);
    }
  });

  it('negative control: a billing table planted as an include is red', () => {
    const planted = PURGE_DESCRIPTORS.map((d) =>
      d.table === 'billing_events' ? { ...d, export: { kind: 'include' as const, section: 'payments' as const, columns: ['id'] } } : d
    );
    expect(billingIncludeProblems(planted)).toEqual(['billing_events (money paid to AgentPilot) must be excluded']);
  });
});

/** Source with comments removed (string contents kept), for import specifiers. */
const withoutComments = (source: string): string => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');

/** DE-5 C-5: conversion, FX or currency-case code in the export's own source. */
function currencyConversionHits(source: string): string[] {
  const hits: string[] = [];
  const code = codeOnly(source);
  for (const re of [/exchange_?rate/i, /convertCurrency/i, /\bfx\b/i, /\.toUpperCase\s*\(/, /\.toLowerCase\s*\(/, /toFixed\s*\(/]) {
    if (re.test(code)) hits.push(String(re));
  }
  const imports = [...withoutComments(source).matchAll(/(?:from|require\()\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
  for (const spec of imports) if (/currency|exchange|fx|money/i.test(spec)) hits.push(`import ${spec}`);
  return hits;
}

/**
 * DE-8b: lower-casing that is about file names, not currency, by file and with
 * its reason. Only `.toLowerCase(` and only these files; every other pattern
 * still applies to them (negative control below). SA reviews this list.
 */
const LOWER_CASE_EXEMPT: Readonly<Record<string, string>> = {
  'columnLabels.ts': 'CI rule L-5 compares CSV header labels case-insensitively (MX-2b SA MX2B-5); labels only, never a cell value',
};
const LOWER_CASE_HIT = String(/\.toLowerCase\s*\(/);

function exportSourceHits(file: string, source: string): string[] {
  const exempt = path.basename(file) in LOWER_CASE_EXEMPT;
  return currencyConversionHits(source).filter((hit) => !(exempt && hit === LOWER_CASE_HIT));
}

describe('DE-5 M-5 no conversion, no FX, no currency rewriting in the export (SA C-5)', () => {
  const DATA_EXPORT_DIR = path.join(REPO, 'lib', 'business-os', 'data-export');
  const scanned = [
    ...fs.readdirSync(DATA_EXPORT_DIR, { withFileTypes: true })
      .filter((e) => e.isFile() && /\.tsx?$/.test(e.name))
      .map((e) => path.join(DATA_EXPORT_DIR, e.name)),
    path.join(REPO, 'lib', 'repositories', 'BusinessDataExportRepository.ts'),
    // DE-9: the JSON route (app/api/user/data-export) is retired. MX-3.1 (2026-10-30):
    // re-pointed from the deleted ZIP routes to the module export request route and its worker cron.
    path.join(REPO, 'app', 'api', 'business-os', 'export-requests', 'route.ts'),
    path.join(REPO, 'app', 'api', 'cron', 'data-export-modules', 'route.ts'),
  ];

  it('scanned the export source (non-vacuous, by name), and none of it converts or rewrites a currency', () => {
    expect(scanned.map((f) => path.basename(f))).toEqual(
      expect.arrayContaining(['sections.ts', 'joinedCsv.ts', 'classification.ts', 'BusinessDataExportRepository.ts', 'route.ts'])
    );
    const offenders = scanned.flatMap((f) => exportSourceHits(f, fs.readFileSync(f, 'utf-8')).map((h) => `${path.basename(f)}: ${h}`));
    expect(offenders).toEqual([]);
  });

  it('DE-8b negative control: the lower-case exemption covers only its listed files and only .toLowerCase(', () => {
    const planted = ['const a = name.toLowerCase();', 'const b = code.toUpperCase();', ''].join('\n');
    expect(exportSourceHits('lib/business-os/data-export/columnLabels.ts', planted)).toEqual([String(/\.toUpperCase\s*\(/)]);
    expect(exportSourceHits('lib/business-os/data-export/moduleExportWorker.ts', planted)).toEqual([String(/\.toUpperCase\s*\(/), LOWER_CASE_HIT]);
    for (const file of Object.keys(LOWER_CASE_EXEMPT)) expect(scanned.map((f) => path.basename(f))).toContain(file);
  });

  it('negative controls: a rate lookup, an FX import, an upper-cased currency are flagged; comments and strings are not', () => {
    expect(currencyConversionHits("const r = await getExchangeRate('USD', row.currency);")).toEqual(['/exchange_?rate/i']);
    expect(currencyConversionHits("import { convert } from '@/lib/fx/rates';")).toEqual(["import @/lib/fx/rates"]);
    expect(currencyConversionHits('row.currency = String(row.currency).toUpperCase();')).toEqual(['/\\.toUpperCase\\s*\\(/']);
    expect(currencyConversionHits("// exchange_rates are never read\nconst s = 'convertCurrency';")).toEqual([]);
  });
});

// ── DE-6 (BUSINESS_OS_DATA_EXPORT_DE6_WORKPLAN.md §3, §8; SA review DE-6; TL defaults §13.1) ──

/**
 * DE-6 N-1 / N-2: the ten include lists, pinned literally, in order.
 * `excluded` is the key list of `excludedColumns`, in order.
 */
const DE6_PINS: Record<string, { section: string; columns: string[]; excluded: string[] }> = {
  user_intake_settings: {
    section: 'intake_settings',
    columns: ['id', 'is_enabled', 'send_after_booking', 'created_at', 'updated_at'],
    excluded: ['user_id'],
  },
  business_intake_forms: {
    section: 'intake_forms',
    columns: ['id', 'version', 'status', 'questions', 'generated_at', 'published_at', 'created_at', 'updated_at'],
    excluded: ['user_id', 'generated_from'],
  },
  email_campaigns: {
    section: 'email_campaigns',
    columns: [
      'id', 'name', 'subject', 'body_html', 'body_text', 'segment_filter', 'status', 'scheduled_at', 'sent_at', 'created_at',
      'updated_at',
    ],
    excluded: ['user_id', 'recipients_count', 'sent_count', 'opened_count', 'clicked_count', 'failed_count'],
  },
  email_sequences: {
    section: 'email_sequences',
    columns: ['id', 'name', 'description', 'trigger_type', 'trigger_config', 'is_active', 'created_at', 'updated_at'],
    excluded: ['user_id', 'total_sent', 'total_opened', 'total_clicked'],
  },
  email_sequence_steps: {
    section: 'email_sequence_steps',
    columns: ['id', 'sequence_id', 'step_number', 'delay_minutes', 'subject', 'body_html', 'body_text', 'created_at'],
    excluded: ['user_id', 'sent_count', 'opened_count', 'clicked_count'],
  },
  email_sequence_enrollments: {
    section: 'email_sequence_enrollments',
    columns: ['id', 'sequence_id', 'contact_id', 'status', 'current_step_number', 'enrolled_at', 'completed_at'],
    excluded: ['user_id', 'next_send_at'],
  },
  business_subscribers: {
    section: 'newsletter_subscribers',
    columns: [
      'id', 'email', 'name', 'status', 'source', 'attribution', 'subscribed_at', 'confirmed_at', 'promoted_contact_id',
      'promoted_at', 'created_at', 'updated_at',
    ],
    excluded: ['user_id', 'email_normalized'],
  },
  marketing_consent_events: {
    section: 'consent_records',
    columns: [
      'id', 'contact_id', 'email', 'channel', 'purpose', 'decision', 'method', 'statement_text', 'statement_locale',
      'statement_version', 'privacy_policy_url', 'source_surface', 'source_page_url', 'evidence', 'redacted_at',
      'occurred_at', 'created_at',
    ],
    excluded: ['user_id', 'email_normalized', 'ip_hash', 'ip_hash_salt', 'user_agent', 'session_id', 'recorded_by'],
  },
  marketing_consent_settings: {
    section: 'consent_settings',
    columns: [
      'capture_enabled', 'statement_en', 'statement_es', 'statement_he', 'statement_version', 'privacy_policy_mode',
      'privacy_policy_url', 'privacy_policy_body', 'privacy_policy_updated_at', 'postal_address', 'label_as_advertisement',
      'created_at', 'updated_at',
    ],
    excluded: ['user_id'],
  },
  email_unsubscribes: {
    section: 'email_unsubscribes',
    columns: ['id', 'contact_id', 'email', 'reason', 'unsubscribed_at'],
    excluded: ['user_id'],
  },
};
const DE6_TABLES = Object.keys(DE6_PINS);

/** The two DE-6 excludes and what each reason must name (TL defaults §13.1, SA-Q3 / SA-Q9). */
const DE6_EXCLUDES: Record<string, RegExp> = {
  lead_responses: /^DX-1d: activity .*BC-2/,
  marketing_consent_state: /^cache or derived data.*marketing_consent_events.*BC-6/,
};

/** DE-6 pins as a pure check, so a planted copy can be run through it (negative control). */
function de6PinProblems(ds: readonly PurgeDescriptor[]): string[] {
  const problems: string[] = [];
  for (const [table, pin] of Object.entries(DE6_PINS)) {
    const e = ds.find((d) => d.table === table)?.export;
    if (e?.kind !== 'include') {
      problems.push(`${table} must be include`);
      continue;
    }
    if (e.section !== pin.section) problems.push(`${table} must be section ${pin.section}`);
    if (JSON.stringify(e.columns) !== JSON.stringify(pin.columns)) problems.push(`${table} columns changed`);
    if (JSON.stringify(Object.keys(e.excludedColumns ?? {})) !== JSON.stringify(pin.excluded)) problems.push(`${table} excludedColumns changed`);
    if (!e.excludedColumns?.user_id?.startsWith(OWNER_ID_REASON)) problems.push(`${table} user_id must carry the OWNER_ID reason`);
    // N-10 / DX-8: all history in; no DE-6 table soft-deletes, so no row filter.
    if (e.rowFilter) problems.push(`${table} must have no rowFilter (all history in)`);
  }
  for (const [table, reason] of Object.entries(DE6_EXCLUDES)) {
    const e = ds.find((d) => d.table === table)?.export;
    if (!(e?.kind === 'exclude' && reason.test(e.reason))) problems.push(`${table} must be excluded with its ruled reason`);
  }
  if (ds.some((d) => d.export?.kind === 'planned' && d.export.slice === 'DE-6')) problems.push('a table is still planned for DE-6');
  return problems;
}

/**
 * DE-6 live columns, verbatim and in live order from the T-0 Q1 output (DE-6
 * workplan §11.1, prod, 2026-10-16). Inline, not a fixture file (no new file).
 * A migration adding a column to one of these tables adds it here AND
 * classifies it in its descriptor.
 */
const DE6_LIVE_TABLES: Record<string, string> = {
  business_intake_forms:
    'id user_id version status questions generated_at generated_from published_at created_at updated_at',
  business_subscribers:
    'id user_id email email_normalized name status source attribution subscribed_at confirmed_at promoted_contact_id ' +
    'promoted_at created_at updated_at',
  email_campaigns:
    'id user_id name subject body_html body_text segment_filter status scheduled_at sent_at recipients_count sent_count ' +
    'opened_count clicked_count failed_count created_at updated_at',
  email_sequence_enrollments:
    'id user_id sequence_id contact_id status current_step_number next_send_at enrolled_at completed_at',
  email_sequence_steps:
    'id sequence_id user_id step_number delay_minutes subject body_html body_text sent_count opened_count clicked_count created_at',
  email_sequences:
    'id user_id name description trigger_type trigger_config is_active total_sent total_opened total_clicked created_at updated_at',
  email_unsubscribes: 'id user_id contact_id email reason unsubscribed_at',
  marketing_consent_events:
    'id user_id contact_id email email_normalized channel purpose decision method statement_text statement_locale ' +
    'statement_version privacy_policy_url source_surface source_page_url ip_hash ip_hash_salt user_agent session_id ' +
    'recorded_by evidence redacted_at occurred_at created_at',
  marketing_consent_settings:
    'user_id capture_enabled statement_en statement_es statement_he statement_version privacy_policy_mode privacy_policy_url ' +
    'privacy_policy_body privacy_policy_updated_at postal_address label_as_advertisement created_at updated_at',
  user_intake_settings: 'id user_id is_enabled send_after_booking created_at updated_at',
};
const DE6_LIVE_COLUMNS: LiveColumn[] = Object.entries(DE6_LIVE_TABLES).flatMap(([table_name, names]) =>
  names.split(' ').map((column_name) => ({ table_name, column_name }))
);

describe('DE-6 N-1 the intake, email marketing and consent classifications are pinned', () => {
  it('ten include rows, two excludes with their ruled reasons, no DE-6 planned row left', () => {
    expect(de6PinProblems(PURGE_DESCRIPTORS)).toEqual([]);
    expect(PURGE_DESCRIPTORS.filter((d) => d.export.kind === 'planned' && d.export.slice === 'DE-6')).toEqual([]);
  });

  it('every DE-6 excludedColumns reason is non-empty; the tracking four share the VISITOR_EVIDENCE reason', () => {
    for (const table of DE6_TABLES) {
      const e = exportClassificationOf(table);
      if (e?.kind !== 'include') throw new Error(`${table} not include`);
      for (const reason of Object.values(e.excludedColumns ?? {})) expect(reason.trim().length).toBeGreaterThan(10);
    }
    const events = exportClassificationOf('marketing_consent_events');
    if (events?.kind !== 'include') throw new Error('not include');
    const tracking = ['ip_hash', 'ip_hash_salt', 'user_agent', 'session_id'].map((c) => events.excludedColumns?.[c]);
    expect(new Set(tracking).size).toBe(1);
    expect(tracking[0]).toMatch(/visitor tracking.*BC-1/);
  });

  it('the 12 DE-6 rows keep their purge fields: email_unsubscribes, consent events and state stay never (N-13)', () => {
    for (const table of ['email_unsubscribes', 'marketing_consent_events', 'marketing_consent_state']) {
      expect(byTable.get(table)?.level).toBe('never');
    }
    for (const table of [...DE6_TABLES, ...Object.keys(DE6_EXCLUDES)]) expect(byTable.get(table)?.scope).toEqual({ kind: 'user_id' });
  });

  it('negative controls: a re-planned subscribers table, ip_hash_salt moved into columns, a reworded exclude, a rowFilter', () => {
    const replanned = PURGE_DESCRIPTORS.map((d) =>
      d.table === 'business_subscribers' ? { ...d, export: { kind: 'planned' as const, slice: 'DE-6' as const } } : d
    );
    expect(de6PinProblems(replanned)).toEqual(['business_subscribers must be include', 'a table is still planned for DE-6']);
    const saltIn = withInclude('marketing_consent_events', (e) => {
      const { ip_hash_salt: _salt, ...rest } = e.excludedColumns ?? {};
      void _salt;
      return { ...e, columns: [...e.columns, 'ip_hash_salt'], excludedColumns: rest };
    });
    expect(de6PinProblems(saltIn)).toEqual(['marketing_consent_events columns changed', 'marketing_consent_events excludedColumns changed']);
    // SA-Q5: and the deny list now catches it on its own.
    expect(tableProblems(saltIn.filter((d) => d.table === 'marketing_consent_events'))).toEqual([
      'marketing_consent_events: column ip_hash_salt is on the secret deny list',
    ]);
    const reworded = PURGE_DESCRIPTORS.map((d) =>
      d.table === 'lead_responses' ? { ...d, export: { kind: 'exclude' as const, reason: 'lead stuff' } } : d
    );
    expect(de6PinProblems(reworded)).toEqual(['lead_responses must be excluded with its ruled reason']);
    const filtered = withInclude('business_intake_forms', (e) => ({ ...e, rowFilter: { column: 'status', notIn: ['archived'], reason: 'x' } }));
    expect(de6PinProblems(filtered)).toEqual(['business_intake_forms must have no rowFilter (all history in)']);
  });
});

describe('DE-6 N-2 the declared lists match the live columns (T-0 Q1, workplan §11.1)', () => {
  it('the inline live set is the measured state: Q2 counts', () => {
    const counts: Record<string, number> = {};
    for (const c of DE6_LIVE_COLUMNS) counts[c.table_name] = (counts[c.table_name] ?? 0) + 1;
    expect(counts).toEqual({
      business_intake_forms: 10, business_subscribers: 14, email_campaigns: 17, email_sequence_enrollments: 9,
      email_sequence_steps: 12, email_sequences: 12, email_unsubscribes: 6, marketing_consent_events: 24,
      marketing_consent_settings: 14, user_intake_settings: 6,
    });
  });

  it('no drift and nothing missing; columns + excludedColumns = the live set, exactly', () => {
    expect(exportColumnDrift(DE6_LIVE_COLUMNS).filter((r) => DE6_TABLES.includes(r.table))).toEqual([]);
    expect(exportColumnsMissing(DE6_LIVE_COLUMNS).filter((r) => DE6_TABLES.includes(r.table))).toEqual([]);
    for (const table of DE6_TABLES) {
      const e = exportClassificationOf(table);
      if (e?.kind !== 'include') throw new Error(`${table} not include`);
      const decided = [...e.columns, ...Object.keys(e.excludedColumns ?? {})].sort();
      expect(decided).toEqual(DE6_LIVE_COLUMNS.filter((c) => c.table_name === table).map((c) => c.column_name).sort());
    }
  });

  it('negative controls: an extra live column is drift; a declared column missing live is reported', () => {
    const extra = [...DE6_LIVE_COLUMNS, { table_name: 'marketing_consent_events', column_name: 'device_id' }];
    expect(exportColumnDrift(extra).filter((r) => DE6_TABLES.includes(r.table))).toEqual([
      { table: 'marketing_consent_events', column: 'device_id' },
    ]);
    const without = DE6_LIVE_COLUMNS.filter((c) => !(c.table_name === 'marketing_consent_settings' && c.column_name === 'postal_address'));
    expect(exportColumnsMissing(without).filter((r) => DE6_TABLES.includes(r.table))).toEqual([
      { table: 'marketing_consent_settings', column: 'postal_address' },
    ]);
  });

  it('each DE-6 section resolves to its one include descriptor, user_id scoped (the reader never takes a table name)', () => {
    for (const [table, pin] of Object.entries(DE6_PINS)) {
      expect(exportDescriptorOfSection(pin.section as never).table).toBe(table);
      expect(byTable.get(table)?.scope.kind).toBe('user_id');
    }
  });
});

describe('DE-6 N-9 / SA-Q1 (2), (3) the rowKey rules in CI', () => {
  const settings = byTable.get('marketing_consent_settings')!;

  it('only marketing_consent_settings carries a rowKey, and it is user_id (a second one is an SA item)', () => {
    const withKey = PURGE_DESCRIPTORS.filter((d) => d.export.kind === 'include' && d.export.rowKey !== undefined);
    expect(withKey.map((d) => d.table)).toEqual(['marketing_consent_settings']);
    expect(settings.export.kind === 'include' && settings.export.rowKey).toBe('user_id');
    expect(settings.export.kind === 'include' && settings.export.columns.includes('id')).toBe(false);
    expect(tableProblems([settings])).toEqual([]);
  });

  // DE-7: 37, was 32 (+ the five content tables, website_blocks included).
  // Issue reporting 1.1a (2026-11-27, SA RC-3): 38, + issue_reports.
  it('every include without rowKey lists id (the converse rule; all 38 pass)', () => {
    const keyed = PURGE_DESCRIPTORS.filter((d) => d.export.kind === 'include' && d.export.rowKey === undefined);
    expect(keyed).toHaveLength(38);
    for (const d of keyed) expect(d.export.kind === 'include' && d.export.columns.includes('id')).toBe(true);
  });

  it('negative control: an include without rowKey and without id is reported', () => {
    expect(tableProblems([withExport('user_intake_settings', { kind: 'include', section: 'intake_settings', columns: ['is_enabled'] })])).toEqual([
      'user_intake_settings: include without rowKey must list id (the keyset reader pages on it)',
    ]);
    const { rowKey: _rk, ...noKey } = settings.export as Extract<PurgeDescriptor['export'], { kind: 'include' }>;
    void _rk;
    expect(tableProblems([{ ...settings, export: noKey }])).toEqual([
      'marketing_consent_settings: include without rowKey must list id (the keyset reader pages on it)',
    ]);
  });

  it("negative controls: rowKey 'id', user_id in columns, a via scope, a rowFilter beside it", () => {
    const e = settings.export as Extract<PurgeDescriptor['export'], { kind: 'include' }>;
    expect(tableProblems([{ ...settings, export: { ...e, rowKey: 'id' } }])).toEqual([
      'marketing_consent_settings: rowKey must be \'user_id\', got "id"',
    ]);
    expect(tableProblems([{ ...settings, export: { ...e, columns: ['user_id', ...e.columns], excludedColumns: {} } }])).toEqual([
      'marketing_consent_settings: rowKey user_id must not be in columns (it is the owner id)',
    ]);
    // DE-7 (V-1): a via-scoped include without the viaParent opt-in is now reported too.
    expect(tableProblems([{ ...settings, scope: { kind: 'via', parent: 'business_profiles', fk: 'user_id' } as never }])).toEqual([
      'marketing_consent_settings: rowKey needs a user_id scope',
      "marketing_consent_settings: a via-scoped include needs viaParent (the parent-scoped read's opt-in)",
    ]);
    expect(tableProblems([{ table: 'marketing_consent_settings', export: e }])).toEqual([
      'marketing_consent_settings: rowKey needs a user_id scope',
    ]);
    expect(
      tableProblems([{ ...settings, export: { ...e, rowFilter: { column: 'privacy_policy_mode', notIn: ['none'], reason: 'x' } } }])
    ).toEqual(['marketing_consent_settings: rowKey and rowFilter together are not allowed']);
  });
});

describe('DE-6 N-3 / SA-Q5 visitor tracking is never selected, and the deny list now says so', () => {
  const TRACKING = ['ip_hash', 'ip_hash_salt', 'user_agent', 'session_id'];

  it('the four are excluded on the consent ledger and selected by no include anywhere', () => {
    const events = exportClassificationOf('marketing_consent_events');
    if (events?.kind !== 'include') throw new Error('not include');
    for (const c of TRACKING) expect(Object.keys(events.excludedColumns ?? {})).toContain(c);
    for (const d of PURGE_DESCRIPTORS) {
      if (d.export.kind !== 'include') continue;
      expect(d.export.columns.filter((c) => TRACKING.includes(c) || c === 'ip_address' || c === 'fingerprint')).toEqual([]);
    }
  });

  it('SA-Q5: the five names are denied exactly, and /_salt$/ by pattern; look-alikes are not', () => {
    expect(SECRET_COLUMN_DENY_EXACT).toEqual([
      'access_token', 'refresh_token', 'token', 'credentials', 'secret', 'api_key',
      'password', 'password_hash', 'account_token', 'cost_usd', 'provider_cost_usd',
      'card_number', 'cvc', 'cvv',
      'ip_hash_salt', 'user_agent', 'session_id', 'ip_address', 'fingerprint',
    ]);
    expect(SECRET_COLUMN_DENY_PATTERNS.map(String)).toEqual([
      '/_token$/', '/_secret$/', '/_key$/', '/_credentials$/', '/_hash$/', '/cost_usd$/', '/_salt$/',
    ]);
    for (const c of [...TRACKING, 'ip_address', 'fingerprint', 'password_salt']) expect(matchesSecretDeny(c)).toBe(true);
    // Exact, not a pattern: these stay exportable names (DE-5 excludes checkout_session_id on its own).
    for (const c of ['checkout_session_id', 'salt', 'user_agent_family', 'stage_key']) expect(matchesSecretDeny(c)).toBe(c === 'stage_key');
  });

  it('the hardening adds no hit to DE-1 … DE-6 output: every include passes, DENY_EXCEPTIONS still has its one entry', () => {
    expect(Object.keys(DENY_EXCEPTIONS)).toEqual(['crm_pipeline_stages.stage_key']);
    expect(staleDenyExceptions()).toEqual([]);
    for (const d of PURGE_DESCRIPTORS) {
      if (d.export.kind !== 'include') continue;
      expect(exportColumnsOf(d.table).filter((c) => isDeniedColumn(d.table, c))).toEqual([]);
    }
  });

  it('negative control: user_agent planted into the consent columns fails in CI and at request time', () => {
    const planted = withInclude('marketing_consent_events', (e) => {
      const { user_agent: _ua, ...rest } = e.excludedColumns ?? {};
      void _ua;
      return { ...e, columns: [...e.columns, 'user_agent'], excludedColumns: rest };
    });
    expect(tableProblems(planted.filter((d) => d.table === 'marketing_consent_events'))).toEqual([
      'marketing_consent_events: column user_agent is on the secret deny list',
    ]);
    expect(() => exportColumnsOf('marketing_consent_events', planted)).toThrow(/secret deny list/);
  });

  it('SA-Q8 / SA-Q10 / SA-Q6: email_normalized, recorded_by, next_send_at and generated_from are out', () => {
    const out: Array<[string, string]> = [
      ['marketing_consent_events', 'email_normalized'], ['business_subscribers', 'email_normalized'],
      ['marketing_consent_events', 'recorded_by'], ['email_sequence_enrollments', 'next_send_at'],
      ['business_intake_forms', 'generated_from'],
    ];
    for (const [table, column] of out) {
      expect(exportColumnsOf(table)).not.toContain(column);
      const e = exportClassificationOf(table);
      expect(e?.kind === 'include' && typeof e.excludedColumns?.[column] === 'string').toBe(true);
    }
  });
});

// ── DE-7 (BUSINESS_OS_DATA_EXPORT_DE7_WORKPLAN.md §3, §5, §8 D-1…D-4, D-14, D-17; SA review DE-7) ──

/** DE-7 pins: each include's section, its columns in order, and its excluded columns in order (§3, T-0 §11.1). */
const DE7_PINS: Record<string, { section: string; columns: string[]; excluded: string[] }> = {
  website_content: {
    section: 'website_content',
    columns: [
      'id', 'hero', 'about', 'services', 'testimonials', 'faq', 'team', 'contact', 'process', 'features', 'stats',
      'pricing', 'gallery', 'cta', 'newsletter', 'logo_cloud', 'video', 'booking_widget', 'payment_button', 'intake_form',
      'created_at', 'updated_at',
    ],
    excluded: ['user_id'],
  },
  website_pages: {
    section: 'website_pages',
    columns: [
      'id', 'page_type', 'slug', 'title', 'meta_description', 'seo_keywords', 'published', 'published_at', 'template_id',
      'theme', 'created_at', 'updated_at', 'subdomain', 'custom_domain', 'custom_domain_verified', 'status',
      'last_published_at', 'favicon_url', 'og_image_url', 'client_flow', 'website_language', 'content_generated_at',
    ],
    excluded: ['user_id'],
  },
  website_blocks: {
    section: 'website_blocks',
    columns: ['id', 'page_id', 'block_type', 'position', 'content', 'styles', 'created_at', 'enabled', 'capability_config'],
    excluded: [],
  },
  smart_links: {
    section: 'smart_links',
    columns: [
      'id', 'code', 'name', 'destination_url', 'destination_type', 'source', 'medium', 'campaign', 'content', 'is_active',
      'created_at', 'updated_at', 'metadata',
    ],
    excluded: ['user_id', 'click_count', 'conversion_count', 'revenue_cents'],
  },
  user_media: {
    section: 'images',
    columns: ['id', 'public_url', 'source', 'section', 'aspect', 'description', 'width', 'height', 'created_at'],
    excluded: ['user_id', 'storage_path', 'source_ref'],
  },
};
const DE7_TABLES = Object.keys(DE7_PINS);
const DE7_VIA_PARENT = { parent: 'website_pages', fk: 'page_id' };

/** DE-7 pins as a pure check, so a planted copy can be run through it (negative control). */
function de7PinProblems(ds: readonly PurgeDescriptor[]): string[] {
  const problems: string[] = [];
  for (const [table, pin] of Object.entries(DE7_PINS)) {
    const e = ds.find((d) => d.table === table)?.export;
    if (e?.kind !== 'include') {
      problems.push(`${table} must be include`);
      continue;
    }
    if (e.section !== pin.section) problems.push(`${table} must be section ${pin.section}`);
    if (JSON.stringify(e.columns) !== JSON.stringify(pin.columns)) problems.push(`${table} columns changed`);
    if (JSON.stringify(Object.keys(e.excludedColumns ?? {})) !== JSON.stringify(pin.excluded)) problems.push(`${table} excludedColumns changed`);
    if (pin.excluded.includes('user_id') && e.excludedColumns?.user_id !== OWNER_ID_REASON) problems.push(`${table} user_id must carry the OWNER_ID reason`);
    // D-14 / DX-8: all history in; no DE-7 table soft-deletes, so no row filter.
    if (e.rowFilter) problems.push(`${table} must have no rowFilter (all history in)`);
    if (e.rowKey !== undefined) problems.push(`${table} must have no rowKey`);
    const expectedVia = table === 'website_blocks' ? DE7_VIA_PARENT : undefined;
    if (JSON.stringify(e.viaParent) !== JSON.stringify(expectedVia)) problems.push(`${table} viaParent changed`);
  }
  if (ds.some((d) => d.export?.kind === 'planned' && d.export.slice === 'DE-7')) problems.push('a table is still planned for DE-7');
  return problems;
}

/**
 * DE-7 live columns, verbatim and in live order from the T-0 Q1 output (DE-7
 * workplan §11.1, prod, 2026-10-17). Inline, not a fixture file (no new file).
 * A migration adding a column to one of these tables adds it here AND
 * classifies it in its descriptor.
 */
const DE7_LIVE_TABLES: Record<string, string> = {
  website_content:
    'id user_id hero about services testimonials faq team contact process features stats pricing gallery cta newsletter ' +
    'logo_cloud video booking_widget payment_button intake_form created_at updated_at',
  website_pages:
    'id user_id page_type slug title meta_description seo_keywords published published_at template_id theme created_at ' +
    'updated_at subdomain custom_domain custom_domain_verified status last_published_at favicon_url og_image_url ' +
    'client_flow website_language content_generated_at',
  website_blocks: 'id page_id block_type position content styles created_at enabled capability_config',
  smart_links:
    'id user_id code name destination_url destination_type source medium campaign content click_count conversion_count ' +
    'revenue_cents is_active created_at updated_at metadata',
  user_media: 'id user_id storage_path public_url source source_ref section aspect description width height created_at',
};
const DE7_LIVE_COLUMNS: LiveColumn[] = Object.entries(DE7_LIVE_TABLES).flatMap(([table_name, names]) =>
  names.split(' ').map((column_name) => ({ table_name, column_name }))
);

/** A copy of the descriptors with one descriptor rewritten whole (negative controls). */
const replaceDescriptor = (table: string, edit: (d: PurgeDescriptor) => PurgeDescriptor): PurgeDescriptor[] =>
  PURGE_DESCRIPTORS.map((d) => (d.table === table ? edit(d) : d));
const includeOf = (d: PurgeDescriptor) => d.export as Extract<PurgeDescriptor['export'], { kind: 'include' }>;

describe('DE-7 D-1 / D-2 the website and content classifications are pinned', () => {
  it('five include rows with the §2.3 section ids; no planned row anywhere', () => {
    expect(de7PinProblems(PURGE_DESCRIPTORS)).toEqual([]);
    expect(PURGE_DESCRIPTORS.filter((d) => d.export.kind === 'planned')).toEqual([]);
    for (const [table, pin] of Object.entries(DE7_PINS)) expect(exportDescriptorOfSection(pin.section as never).table).toBe(table);
  });

  it('the excluded reasons: counters are activity (BC-1), revenue has no currency, storage_path is DE-4\'s reason byte for byte, source_ref is the reuse key', () => {
    const links = includeOf(byTable.get('smart_links')!);
    expect(links.excludedColumns?.click_count).toBe(links.excludedColumns?.conversion_count);
    expect(links.excludedColumns?.click_count).toMatch(/^DX-1d: .*activity.*BC-1/);
    expect(links.excludedColumns?.revenue_cents).toMatch(/no currency of its own.*Currency/);
    const media = includeOf(byTable.get('user_media')!);
    expect(media.excludedColumns?.storage_path).toBe(includeOf(byTable.get('contact_documents')!).excludedColumns?.storage_path);
    expect(media.excludedColumns?.source_ref).toMatch(/fetched or paid for twice.*SA-Q6/);
    for (const table of DE7_TABLES) {
      for (const reason of Object.values(includeOf(byTable.get(table)!).excludedColumns ?? {})) expect(reason.trim().length).toBeGreaterThan(10);
    }
    // website_blocks has no user_id and nothing to exclude.
    expect(includeOf(byTable.get('website_blocks')!).excludedColumns).toBeUndefined();
  });

  it('out columns are selected by no include anywhere; code and public_url are in', () => {
    for (const d of PURGE_DESCRIPTORS) {
      if (d.export.kind !== 'include') continue;
      expect(d.export.columns.filter((c) => ['click_count', 'conversion_count', 'revenue_cents', 'source_ref', 'storage_path'].includes(c))).toEqual([]);
    }
    expect(exportColumnsOf('smart_links')).toContain('code');
    expect(exportColumnsOf('user_media')).toContain('public_url');
    expect(exportColumnsOf('user_media')).toContain('description');
  });

  it('negative controls: a re-planned smart_links, click_count or storage_path moved into columns, a rowFilter, a moved viaParent', () => {
    const replanned = replaceDescriptor('smart_links', (d) => ({ ...d, export: { kind: 'planned', slice: 'DE-7' } }));
    expect(de7PinProblems(replanned)).toEqual(['smart_links must be include', 'a table is still planned for DE-7']);
    // D-1: and the CI rule reports it with the table flag false (the default).
    expect(tableProblems(replanned.filter((d) => d.table === 'smart_links'))).toEqual([
      'smart_links: still planned (DE-7); every table must be include or exclude by now',
    ]);
    const clicksIn = withInclude('smart_links', (e) => {
      const { click_count: _c, ...rest } = e.excludedColumns ?? {};
      void _c;
      return { ...e, columns: [...e.columns, 'click_count'], excludedColumns: rest };
    });
    expect(de7PinProblems(clicksIn)).toEqual(['smart_links columns changed', 'smart_links excludedColumns changed']);
    const pathIn = withInclude('user_media', (e) => {
      const { storage_path: _p, ...rest } = e.excludedColumns ?? {};
      void _p;
      return { ...e, columns: [...e.columns, 'storage_path'], excludedColumns: rest };
    });
    expect(de7PinProblems(pathIn)).toEqual(['user_media columns changed', 'user_media excludedColumns changed']);
    // D-14: a status filter on the pages would hide archived pages.
    const filtered = withInclude('website_pages', (e) => ({ ...e, rowFilter: { column: 'status', notIn: ['archived'], reason: 'x' } }));
    expect(de7PinProblems(filtered)).toEqual(['website_pages must have no rowFilter (all history in)']);
    const viaOnLinks = withInclude('smart_links', (e) => ({ ...e, viaParent: DE7_VIA_PARENT }));
    expect(de7PinProblems(viaOnLinks)).toEqual(['smart_links viaParent changed']);
  });
});

describe('DE-7 D-2 the declared lists match the live columns (T-0 Q1, workplan §11.1)', () => {
  it('the inline live set is the measured state: Q2 counts (84 columns)', () => {
    const counts: Record<string, number> = {};
    for (const c of DE7_LIVE_COLUMNS) counts[c.table_name] = (counts[c.table_name] ?? 0) + 1;
    expect(counts).toEqual({ website_content: 23, website_pages: 23, website_blocks: 9, smart_links: 17, user_media: 12 });
    expect(DE7_LIVE_COLUMNS).toHaveLength(84);
  });

  it('no drift and nothing missing; columns + excludedColumns = the live set, exactly (75 in + 9 out)', () => {
    expect(exportColumnDrift(DE7_LIVE_COLUMNS).filter((r) => DE7_TABLES.includes(r.table))).toEqual([]);
    expect(exportColumnsMissing(DE7_LIVE_COLUMNS).filter((r) => DE7_TABLES.includes(r.table))).toEqual([]);
    let included = 0;
    let excluded = 0;
    for (const table of DE7_TABLES) {
      const e = includeOf(byTable.get(table)!);
      included += e.columns.length;
      excluded += Object.keys(e.excludedColumns ?? {}).length;
      const decided = [...e.columns, ...Object.keys(e.excludedColumns ?? {})].sort();
      expect(decided).toEqual(DE7_LIVE_COLUMNS.filter((c) => c.table_name === table).map((c) => c.column_name).sort());
    }
    expect([included, excluded]).toEqual([75, 9]);
  });

  it('negative controls: an extra live column is drift; a declared column missing live is reported', () => {
    const extra = [...DE7_LIVE_COLUMNS, { table_name: 'website_blocks', column_name: 'user_id' }];
    expect(exportColumnDrift(extra).filter((r) => DE7_TABLES.includes(r.table))).toEqual([{ table: 'website_blocks', column: 'user_id' }]);
    const without = DE7_LIVE_COLUMNS.filter((c) => !(c.table_name === 'website_content' && c.column_name === 'intake_form'));
    expect(exportColumnsMissing(without).filter((r) => DE7_TABLES.includes(r.table))).toEqual([{ table: 'website_content', column: 'intake_form' }]);
  });

  it('the deny list matches no DE-7 column; DENY_EXCEPTIONS still has its one entry', () => {
    for (const table of DE7_TABLES) expect(exportColumnsOf(table).filter((c) => isDeniedColumn(table, c))).toEqual([]);
    expect(Object.keys(DENY_EXCEPTIONS)).toEqual(['crm_pipeline_stages.stage_key']);
    expect(staleDenyExceptions()).toEqual([]);
  });
});

describe('DE-7 D-4 the viaParent rules in CI (V-1…V-3, V-7, V-8; SA-Q2)', () => {
  const blocks = byTable.get('website_blocks')!;
  const blocksExport = includeOf(blocks);

  it('only website_blocks carries viaParent, and it equals its purge scope (a second one is an SA item)', () => {
    const withVia = PURGE_DESCRIPTORS.filter((d) => d.export.kind === 'include' && d.export.viaParent !== undefined);
    expect(withVia.map((d) => d.table)).toEqual(['website_blocks']);
    expect(blocks.scope).toEqual({ kind: 'via', ...DE7_VIA_PARENT });
    expect(blocksExport.viaParent).toEqual(DE7_VIA_PARENT);
    expect(tableProblems([blocks])).toEqual([]);
    expect(viaParentProblems(PURGE_DESCRIPTORS)).toEqual([]);
    // Every other via-scoped table is excluded, so no other via table is ever read.
    const otherVia = PURGE_DESCRIPTORS.filter((d) => d.scope.kind === 'via' && d.table !== 'website_blocks');
    expect(otherVia.length).toBeGreaterThan(0);
    for (const d of otherVia) expect(d.export.kind).toBe('exclude');
  });

  it('viaParentOf resolves the parent from the child descriptor at request time', () => {
    expect(viaParentOf(blocks).table).toBe('website_pages');
  });

  it.each<[string, Record<string, unknown>, string[]]>([
    ['a viaParent with a different fk', { ...blocks, export: { ...blocksExport, viaParent: { parent: 'website_pages', fk: 'id' } } }, ['website_blocks: viaParent must equal the via scope { parent, fk }']],
    ['a viaParent with a different parent', { ...blocks, export: { ...blocksExport, viaParent: { parent: 'website_content', fk: 'page_id' } } }, ['website_blocks: viaParent must equal the via scope { parent, fk }']],
    ['a viaParent on a user_id scope', { ...blocks, scope: { kind: 'user_id' } }, ['website_blocks: viaParent needs a via scope']],
    ['a via include without viaParent', { ...blocks, export: { ...blocksExport, viaParent: undefined } }, ["website_blocks: a via-scoped include needs viaParent (the parent-scoped read's opt-in)"]],
    ['a viaParent missing its fk', { ...blocks, export: { ...blocksExport, viaParent: { parent: 'website_pages' } } }, ['website_blocks: viaParent must be exactly { parent, fk }, both non-empty strings']],
    ['a viaParent with an extra key', { ...blocks, export: { ...blocksExport, viaParent: { ...DE7_VIA_PARENT, user_id: 'x' } } }, ['website_blocks: viaParent must be exactly { parent, fk }, both non-empty strings']],
    ['a child without the fk in columns', { ...blocks, export: { ...blocksExport, columns: blocksExport.columns.filter((c) => c !== 'page_id') } }, ['website_blocks: viaParent fk page_id must be in columns']],
    ['a child with a rowFilter', { ...blocks, export: { ...blocksExport, rowFilter: { column: 'block_type', notIn: ['hero'], reason: 'x' } } }, ['website_blocks: viaParent and rowFilter together are not allowed']],
  ])('V-1 / V-3 negative control: %s', (_name, planted, expected) => {
    expect(tableProblems([planted as { table: string; export?: unknown; scope?: unknown }])).toEqual(expected);
  });

  it('V-3 negative control: a child with a rowKey', () => {
    const planted = { ...blocks, export: { ...blocksExport, rowKey: 'user_id' } };
    expect(tableProblems([planted])).toContain('website_blocks: viaParent and rowKey together are not allowed');
  });

  it.each<[string, PurgeDescriptor[], string]>([
    ['the parent not include', replaceDescriptor('website_pages', (d) => ({ ...d, export: { kind: 'exclude', reason: 'x' } })), 'website_blocks: viaParent parent website_pages must be include'],
    ['the parent via-scoped', replaceDescriptor('website_pages', (d) => ({ ...d, scope: { kind: 'via', parent: 'business_profiles', fk: 'user_id' } })), 'website_blocks: viaParent parent website_pages must be user_id-scoped (one hop only)'],
    ['the parent with a rowFilter', replaceDescriptor('website_pages', (d) => ({ ...d, export: { ...includeOf(d), rowFilter: { column: 'status', notIn: ['archived'], reason: 'x' } } })), 'website_blocks: viaParent parent website_pages must have no rowFilter'],
    ['the parent with a rowKey', replaceDescriptor('website_pages', (d) => ({ ...d, export: { ...includeOf(d), rowKey: 'user_id' } })), 'website_blocks: viaParent parent website_pages must have no rowKey'],
    ['the parent without id', replaceDescriptor('website_pages', (d) => ({ ...d, export: { ...includeOf(d), columns: includeOf(d).columns.filter((c) => c !== 'id') } })), 'website_blocks: viaParent parent website_pages must list id'],
    ['the parent missing', PURGE_DESCRIPTORS.filter((d) => d.table !== 'website_pages'), 'website_blocks: viaParent parent website_pages must be exactly one descriptor, found 0'],
  ])('V-2 negative control: %s', (_name, descriptors, expected) => {
    expect(viaParentProblems(descriptors)).toEqual([expected]);
    // The request-time half refuses the same set (C-5): fail closed, invalid_via_parent.
    try {
      viaParentOf(descriptors.find((d) => d.table === 'website_blocks')!, descriptors);
      throw new Error('viaParentOf did not throw');
    } catch (err) {
      expect(err).toBeInstanceOf(ExportClassificationError);
      expect((err as ExportClassificationError).code).toBe('invalid_via_parent');
      expect((err as Error).message).toContain(expected.replace('website_blocks: ', ''));
    }
  });
});

describe('DE-7 D-17 the five rows keep their purge fields (the export is a second axis)', () => {
  it('level, area, scope, snapshot, order band and notes are unchanged on the five rows', () => {
    const fields = (t: string) => {
      const d = byTable.get(t)!;
      return { level: d.level, area: d.area, scope: d.scope, snapshot: d.snapshot, notes: d.notes };
    };
    expect(fields('website_pages')).toEqual({ level: 'reset', area: 'website', scope: { kind: 'user_id' }, snapshot: 'rows', notes: undefined });
    expect(fields('website_blocks')).toEqual({
      level: 'reset', area: 'website', scope: { kind: 'via', parent: 'website_pages', fk: 'page_id' }, snapshot: 'ids',
      notes: 'No user_id column. Child ids captured pre-delete so AC-5 has an oracle (C-13).',
    });
    expect(fields('website_content')).toEqual({ level: 'reset', area: 'website', scope: { kind: 'user_id' }, snapshot: 'rows', notes: '1:1. No DELETE RLS policy.' });
    expect(fields('smart_links')).toEqual({ level: 'reset', area: 'smart_links', scope: { kind: 'user_id' }, snapshot: 'rows', notes: undefined });
    expect(fields('user_media')).toMatchObject({ level: 'reset', area: 'website', scope: { kind: 'user_id' }, snapshot: 'rows' });
    expect(byTable.get('user_media')!.notes).toMatch(/^CONFIRMED at T4: storage_path points at the EXISTING website-images bucket/);
    // Order bands: the two roots share crm_contacts' band, the three leaves website_page_views' band.
    for (const t of ['website_pages', 'smart_links']) expect(byTable.get(t)!.order).toBe(byTable.get('crm_contacts')!.order);
    for (const t of ['website_blocks', 'website_content', 'user_media']) expect(byTable.get(t)!.order).toBe(byTable.get('website_page_views')!.order);
  });

  it('descriptors.ts no longer defines the planned() helper; the planned variant and slice type stay (SA-Q9)', () => {
    const source = fs.readFileSync(path.join(PURGE_DIR, 'descriptors.ts'), 'utf-8');
    expect(source).not.toMatch(/const planned\s*=/);
    expect(source).not.toMatch(/planned\(\s*'DE-/);
    const types = fs.readFileSync(path.join(REPO, 'lib', 'business-os', 'data-export', 'classificationTypes.ts'), 'utf-8');
    expect(types).toMatch(/export type PlannedTableSlice = /);
    expect(types).toMatch(/\{ kind: 'planned'; slice: PlannedTableSlice \}/);
  });
});

// ── Issue reporting 1.1a (BUSINESS_OS_ISSUE_REPORTING_SLICE_1_1_WORKPLAN.md §6.2; CR-19, SA Q4, Q7) ──

describe('issue reporting 1.1a: the issue_reports classification is pinned', () => {
  const MIGRATION = fs
    .readFileSync(path.join(REPO, 'supabase', 'migrations', '20261137_issue_reports.sql'), 'utf-8')
    .replace(/\r\n/g, '\n');
  /** The column names of the CREATE TABLE, in table order (one column per line, before the constraints). */
  const migrationColumns = (): string[] => {
    const start = MIGRATION.indexOf('CREATE TABLE public.issue_reports (\n');
    const end = MIGRATION.indexOf('\n\n  CONSTRAINT ', start);
    expect([start >= 0, end > start]).toEqual([true, true]);
    return MIGRATION.slice(start, end)
      .split('\n')
      .slice(1)
      .map((line) => /^  ([a-z_]+) +(uuid|text|jsonb|timestamptz) /.exec(line)?.[1])
      .filter((name): name is string => name !== undefined);
  };

  const d = byTable.get('issue_reports');
  const e = d?.export;

  it('is a user-scoped never descriptor that includes its own account section (SA Q1, Q4)', () => {
    expect(d?.level).toBe('never');
    expect(d?.scope).toEqual({ kind: 'user_id' });
    expect(e?.kind).toBe('include');
    expect(e?.kind === 'include' && e.section).toBe('issue_reports');
    expect(e?.kind === 'include' && e.rowKey).toBeUndefined();
    expect(e?.kind === 'include' && e.rowFilter).toBeUndefined();
    expect(EXPORT_SECTIONS.find((s) => s.id === 'issue_reports')).toMatchObject({ group: 'account', gdprRole: 'controller' });
  });

  it('exports the report, its context and the status; never the owner id, the file path or the two operator fields', () => {
    expect(e?.kind === 'include' && e.columns).toEqual([
      'id', 'reference', 'created_at', 'status', 'category_hint', 'message', 'page', 'area', 'environment', 'context', 'updated_at',
      // Issue reporting user side (SA Q-S7, migration 20261160): the screenshot columns are the person's own data.
      'screenshot_hidden', 'screenshot_drawn', 'screenshot_uploaded_at', 'screenshot_deleted_at',
      // Issue reporting admin side (SA Q-S7, migration 20261162): the category the customer is shown, and when it changed.
      'category', 'status_changed_at',
    ]);
    expect(e?.kind === 'include' && Object.keys(e.excludedColumns ?? {}).sort()).toEqual(['closed_reason', 'problem_id', 'screenshot_path', 'user_id']);
    for (const reason of Object.values((e?.kind === 'include' && e.excludedColumns) || {})) expect(reason.trim()).not.toBe('');
  });

  it('columns + excludedColumns are exactly the 15 columns of migration 20261137 plus the 4 of 20261160 and the 2 of 20261162 (non-vacuous, read from their text)', () => {
    const addedBy = (file: string) =>
      fs
        .readFileSync(path.join(REPO, 'supabase', 'migrations', file), 'utf-8')
        .split('\n')
        .map((line) => /^  ADD COLUMN ([a-z_]+) /.exec(line)?.[1])
        .filter((name): name is string => name !== undefined);
    const added = addedBy('20261160_issue_report_screenshots.sql');
    expect(added).toHaveLength(4);
    const handling = addedBy('20261162_issue_report_manual_handling.sql');
    expect(handling).toEqual(['category', 'status_changed_at']);
    const live = [...migrationColumns(), ...added, ...handling];
    expect(live).toHaveLength(21);
    const classified = e?.kind === 'include' ? [...e.columns, ...Object.keys(e.excludedColumns ?? {})] : [];
    expect([...classified].sort()).toEqual([...live].sort());
    expect(new Set(classified).size).toBe(classified.length);
  });

  it('passes every table rule (deny list, id listed, no planned)', () => {
    expect(tableProblems([d!])).toEqual([]);
  });
});
