/**
 * The forward-rule guard for `supabase/SQL Scripts/` (PROD-2, D9 as redesigned
 * by SA on 2026-11-23; SA C-1 review ruling 2 (e), 2026-11-29).
 *
 * ── Why this exists ────────────────────────────────────────────────────────
 * Production was built from one schema baseline of staging, not by replaying
 * history. From `T_dump` on, every schema change is one numbered migration in
 * `supabase/migrations/`, applied to staging and then production (the forward
 * rule, `supabase/migrations/README.md`). The old habit was a hand-run script
 * in `supabase/SQL Scripts/`, pasted into one environment. Nothing applies such
 * a file to the other environment, so the two drift apart. This guard stops the
 * habit coming back.
 *
 * ── The rule ───────────────────────────────────────────────────────────────
 * A file in `supabase/SQL Scripts/` (other than README.md) is COMPLIANT only if
 * it is a migration's rollback: `<8 digits>_<slug>_rollback.sql`, where
 * `supabase/migrations/<8 digits>_<slug>.sql` exists. The pairing is by the
 * whole stem, not by the number alone: since 20261139 two different changes
 * share one number, and a number-only match would let
 * `20261139_support_email_config_rollback.sql` pass on the strength of
 * `20261139_issue_report_outbox.sql`, which SA ruling 2 (e) says it must not.
 *
 * Every file that is not compliant must be on FROZEN_SQL_SCRIPTS, and the list
 * is asserted by EQUALITY with the files that break the rule (the SECDEF
 * surface guard's frozen baseline is the precedent SA named). So:
 *   - a new hand-run script is a new break that is not on the list: red;
 *   - an entry removed from the list leaves a break unlisted: red;
 *   - an entry whose file is deleted or renamed is stale: red, so the list can
 *     only shrink.
 * The list was measured from the tree on 2026-12-13. It includes both
 * `20261139_support_email_config.sql` and its `_rollback.sql` (ruling 2 (e)).
 *
 * The README half: `supabase/migrations/README.md` carries the baseline marker
 * and names the high-water mark H, and `supabase/baseline/README.md` names the
 * same H. Once H is a number, it must be the version of a real migration.
 * `supabase/SQL Scripts/README.md` carries the marker and points at the rule.
 *
 * ── Known limits (stated, not glossed) ────────────────────────────────────
 *   - It polices repo files only. It cannot see SQL pasted into a dashboard,
 *     or a migration applied to one environment and not the other. The parity
 *     checker (`scripts/check-schema-parity.sql`) owns that (SA E-2).
 *   - It reads file names, not contents. A rollback file holding a forward
 *     change passes; review owns that.
 *
 * Pure fs, no database, no network: milliseconds.
 *
 * @see docs/workplans/prod-2-schema-baseline-workplan.md (sections 9 and 19, D9)
 * @see supabase/migrations/README.md (Forward rule)
 */

import fs from 'fs';
import path from 'path';

const REPO_ROOT = path.join(__dirname, '..', '..');
const SCRIPTS_DIR = path.join(REPO_ROOT, 'supabase', 'SQL Scripts');
const MIGRATIONS_DIR = path.join(REPO_ROOT, 'supabase', 'migrations');

/** The only non-SQL file the folder may hold: the marker itself. */
const README = 'README.md';

/** A migration's rollback, by name. Group 1 is the migration's stem. */
const ROLLBACK_NAME = /^(\d{8}_[a-z0-9][a-z0-9_]*)_rollback\.sql$/;

/**
 * Every file in `supabase/SQL Scripts/` that breaks the forward rule, frozen on
 * 2026-12-13. History only: never add to this list. A new change is a numbered
 * migration; this folder takes its rollback.
 */
export const FROZEN_SQL_SCRIPTS: ReadonlyArray<string> = [
  '20250112_seed_help_articles.sql',
  '20250112_support_bot_schema.sql',
  '20250113_add_execution_id_to_token_usage.sql',
  '20250119_update_pilot_credits_faqs.sql',
  '20250127_update_pricing_plans.sql',
  '20250128_add_run_and_sandbox_faqs.sql',
  '20250128_cleanup_duplicate_faqs.sql',
  '20250128_clear_sandbox_cache.sql',
  '20250128_remove_pilot_credits_faq.sql',
  '20250129_fix_creation_ranges.sql',
  '20250129_helpbot_page_contexts.sql',
  '20250130_fix_helpbot_theme_category.sql',
  '20250131_backfill_agent_quality_scores.sql',
  '20250131_populate_mockup_quality_scores.sql',
  '20251030_add_missing_models_pricing.sql',
  '20251030_create_audit_log_function.sql',
  '20251031_create_user_memory.sql',
  '20251101_remove_client_data_from_logs.sql',
  '20251112_orchestration_phase2.sql',
  '20251115_add_labels_to_input_schema.sql',
  '20251115_helpbot_config.sql',
  '20251115_per_step_routing_tracking.sql',
  '20251115_semantic_search_config.sql',
  '20251115_semantic_search_embeddings.sql',
  '20251116_fix_workflow_step_executions_rls.sql',
  '20251117000001_create_ais_system_config.sql',
  '20251117000002_token_based_storage_tiers.sql',
  '20251117000003_add_execution_quotas.sql',
  '20251117_complete_quota_system.sql',
  '20251118_add_company_jobtitle_to_profiles.sql',
  '20251118_add_onboarding_fields_to_profiles.sql',
  '20251118_update_profiles_role_constraint.sql',
  '20251201000000_create_search_similar_memories_function.sql',
  '20251212_add_phase4_support_agent_prompt_threads.sql',
  '20251214_add_ai_provider_model_to_agent_prompt_threads.sql',
  '20251214_agent_creation_provider_config.sql',
  '20251219_agent_generation_config.sql',
  '20251226_add_user_prompt_to_agent_prompt_threads.sql',
  '20251227_create_agent_prompt_workflow_generation_sessions.sql',
  '20251230_orchestration_routing_defaults.sql',
  '20260128_add_execution_type_to_workflow_executions.sql',
  '20260128_rollback_execution_type_from_workflow_executions.sql',
  '20260129_add_advisory_lock_functions.sql',
  '20260202_add_insights_enabled_to_agents.sql',
  '20260204_create_execution_metrics.sql',
  '20260205_add_memory_system_indexes.sql',
  '20260205_fix_run_number_race_condition.sql',
  '20260409_agent_execution_ai_processing_config.sql',
  '20260531_add_analytics_faqs.sql',
  '20260601_fix_execution_insights_schema.sql',
  '20260601_fix_insight_runs_rls.sql',
  '20260615_add_advisor_reports.sql',
  '20260615_add_automation_slas.sql',
  '20260615_add_group_metrics_rollup.sql',
  '20260615_add_metric_baselines.sql',
  '20260615_add_org_business_settings.sql',
  '20260615_seed_analytics_mockup_data.sql',
  '20260616_setup_org_data.sql',
  '20261010_ai_model_pricing_retire_duplicate_rows.sql',
  '20261010_ai_model_pricing_retire_duplicate_rows_rollback.sql',
  '20261109_restore_moved_makeup_lineage_data.sql',
  '20261111_relink_an_orphaned_plan_stage.sql',
  '20261113_free_the_hours_a_no_show_shares.sql',
  '20261114_resync_a_booking_to_its_moved_meeting.sql',
  '20261121_refund_requests_checker.sql',
  '20261121_refund_requests_precheck.sql',
  '20261123_refund_agent_checker.sql',
  '20261123_settle_trigger_repair.sql',
  '20261139_support_email_config.sql',
  '20261139_support_email_config_rollback.sql',
  '20261211_link_plan_payment_to_booking.sql',
  '20261212_void_duplicate_plan_bills.sql',
  '20261213_first_plan_period_billed.sql',
  '20261213_settle_one_unconfirmed_refund.sql',
  'add_deleted_at_to_agents.sql',
  'add_last_refreshed_at_to_plugin_connections.sql',
  'create_agent_prompt_threads.sql',
  'create_audit_trail.sql',
  'verify_phase1_migration.sql',
];

const listDir = (dir: string): string[] => fs.readdirSync(dir).sort();
const readText = (file: string): string => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');

/** True when `name` is a rollback whose migration exists, by the whole stem. */
const isPairedRollback = (name: string, migrations: ReadonlySet<string>): boolean => {
  const m = ROLLBACK_NAME.exec(name);
  return m !== null && migrations.has(`${m[1]}.sql`);
};

/** Every forward-rule break in the folder, as readable lines. Empty means compliant. */
export function forwardRuleViolations(
  scripts: ReadonlyArray<string>,
  migrations: ReadonlyArray<string>,
  frozen: ReadonlyArray<string>,
): string[] {
  const out: string[] = [];
  const migrationSet = new Set(migrations);
  const present = new Set(scripts);
  const frozenSet = new Set(frozen);

  if (frozenSet.size !== frozen.length) {
    const dupes = frozen.filter((name, i) => frozen.indexOf(name) !== i);
    out.push(`FROZEN_SQL_SCRIPTS lists ${[...new Set(dupes)].join(', ')} more than once`);
  }

  for (const name of scripts) {
    if (name === README || frozenSet.has(name) || isPairedRollback(name, migrationSet)) continue;
    const m = ROLLBACK_NAME.exec(name);
    if (m !== null) {
      out.push(
        `supabase/SQL Scripts/${name} is a rollback with no migration supabase/migrations/${m[1]}.sql. ` +
          'A rollback is named after its migration exactly: <migration stem>_rollback.sql.',
      );
    } else {
      out.push(
        `supabase/SQL Scripts/${name} is a new hand-run script. Since T_dump the forward rule takes every ` +
          'schema change as ONE numbered migration in supabase/migrations/ (8 digits), applied to staging ' +
          'and then production through the supabase-ops section 4 flow. Write a numbered migration instead; ' +
          'this folder takes only its rollback, named <migration stem>_rollback.sql. ' +
          'See supabase/migrations/README.md, "Forward rule".',
      );
    }
  }

  for (const name of frozen) {
    if (!present.has(name)) {
      out.push(`FROZEN_SQL_SCRIPTS entry ${name} is stale: the file is gone. Remove it from the list.`);
    } else if (isPairedRollback(name, migrationSet)) {
      out.push(`FROZEN_SQL_SCRIPTS entry ${name} is stale: it is now a paired rollback. Remove it from the list.`);
    }
  }
  return out;
}

const H_LINE = /^High-water mark \*\*H\*\*: (.+)$/gm;

/** The H values a README names, one per marker line. */
const namedH = (text: string): string[] => [...text.matchAll(H_LINE)].map((m) => m[1].trim());

/** README marker breaks, as readable lines. Empty means compliant. */
export function readmeMarkerViolations(
  migrationsReadme: string,
  scriptsReadme: string,
  baselineReadme: string,
  migrations: ReadonlyArray<string>,
): string[] {
  const out: string[] = [];
  const versions = new Set(migrations.map((name) => name.split('_', 1)[0]));

  if (!migrationsReadme.includes('## Baseline marker')) out.push('supabase/migrations/README.md has no "## Baseline marker" section');
  if (!migrationsReadme.includes('## Forward rule')) out.push('supabase/migrations/README.md has no "## Forward rule" section');
  if (!migrationsReadme.includes('(/supabase/baseline/README.md)')) out.push('supabase/migrations/README.md does not link the baseline manifest');
  if (!scriptsReadme.includes('## Baseline marker')) out.push('supabase/SQL Scripts/README.md has no "## Baseline marker" section');
  if (!scriptsReadme.includes('(/supabase/migrations/README.md')) out.push('supabase/SQL Scripts/README.md does not point at the forward rule');

  const h = namedH(migrationsReadme);
  const hBaseline = namedH(baselineReadme);
  if (h.length !== 1) out.push(`supabase/migrations/README.md names H ${h.length} times; it must name it once`);
  if (hBaseline.length !== 1) out.push(`supabase/baseline/README.md names H ${hBaseline.length} times; it must name it once`);
  if (h.length === 1 && hBaseline.length === 1 && h[0] !== hBaseline[0]) {
    out.push(`H differs: supabase/migrations/README.md says ${h[0]}, supabase/baseline/README.md says ${hBaseline[0]}`);
  }
  if (h.length === 1) {
    const num = /^`(\d{8})`$/.exec(h[0]);
    if (num === null) {
      out.push(`H must be an 8-digit migration number in backticks; it says ${h[0]}`);
    } else if (!versions.has(num[1])) {
      out.push(`H ${num[1]} is not the version of any migration in supabase/migrations/`);
    }
  }
  return out;
}

describe('forward rule: supabase/SQL Scripts takes rollbacks only (PROD-2 D9)', () => {
  const scripts = listDir(SCRIPTS_DIR);
  const migrations = listDir(MIGRATIONS_DIR).filter((name) => name.endsWith('.sql'));

  it('the scan found both folders', () => {
    expect(scripts.length).toBeGreaterThan(150);
    expect(migrations.length).toBeGreaterThan(300);
    expect(scripts).toContain(README);
  });

  it('every file is a paired rollback or on the frozen list, and the list holds no stale entry', () => {
    expect(forwardRuleViolations(scripts, migrations, FROZEN_SQL_SCRIPTS)).toEqual([]);
  });

  it('the frozen list holds both 20261139 support-email files (SA ruling 2 (e))', () => {
    expect(FROZEN_SQL_SCRIPTS).toContain('20261139_support_email_config.sql');
    expect(FROZEN_SQL_SCRIPTS).toContain('20261139_support_email_config_rollback.sql');
  });

  it('negative fixture: a new hand-run script fails, and the message asks for a numbered migration', () => {
    const v = forwardRuleViolations([...scripts, '20261200_fix_it_by_hand.sql'], migrations, FROZEN_SQL_SCRIPTS);
    expect(v).toHaveLength(1);
    expect(v[0]).toContain('20261200_fix_it_by_hand.sql is a new hand-run script');
    expect(v[0]).toContain('Write a numbered migration instead');
  });

  it('negative fixture: a script with no number, or an older-looking number, fails too', () => {
    expect(forwardRuleViolations([...scripts, 'hotfix.sql'], migrations, FROZEN_SQL_SCRIPTS)).toHaveLength(1);
    expect(forwardRuleViolations([...scripts, '20250101_looks_old.sql'], migrations, FROZEN_SQL_SCRIPTS)).toHaveLength(1);
  });

  it('negative fixture: a rollback with no migration of the same stem fails', () => {
    const v = forwardRuleViolations([...scripts, '20269999_nothing_rollback.sql'], migrations, FROZEN_SQL_SCRIPTS);
    expect(v).toEqual([expect.stringContaining('is a rollback with no migration supabase/migrations/20269999_nothing.sql')]);
  });

  it('negative fixture: removing ANY entry from the frozen list fails', () => {
    for (const entry of FROZEN_SQL_SCRIPTS) {
      const shorter = FROZEN_SQL_SCRIPTS.filter((name) => name !== entry);
      const v = forwardRuleViolations(scripts, migrations, shorter);
      expect(v).toEqual([expect.stringContaining(`supabase/SQL Scripts/${entry} is a`)]);
    }
  });

  it('negative fixture: the support-email rollback off the list fails, though a migration numbered 20261139 exists', () => {
    expect(migrations.some((name) => name.startsWith('20261139_'))).toBe(true);
    const shorter = FROZEN_SQL_SCRIPTS.filter((name) => name !== '20261139_support_email_config_rollback.sql');
    expect(forwardRuleViolations(scripts, migrations, shorter)).toHaveLength(1);
  });

  it('negative fixture: a stale entry (file gone) and a duplicate entry fail', () => {
    const gone = scripts.filter((name) => name !== 'create_audit_trail.sql');
    expect(forwardRuleViolations(gone, migrations, FROZEN_SQL_SCRIPTS)).toEqual([
      'FROZEN_SQL_SCRIPTS entry create_audit_trail.sql is stale: the file is gone. Remove it from the list.',
    ]);
    const twice = [...FROZEN_SQL_SCRIPTS, 'create_audit_trail.sql'];
    expect(forwardRuleViolations(scripts, migrations, twice)).toEqual([
      'FROZEN_SQL_SCRIPTS lists create_audit_trail.sql more than once',
    ]);
  });

  it('positive fixture: a new migration with its paired rollback passes', () => {
    const v = forwardRuleViolations(
      [...scripts, '20261200_new_change_rollback.sql'],
      [...migrations, '20261200_new_change.sql'],
      FROZEN_SQL_SCRIPTS,
    );
    expect(v).toEqual([]);
  });
});

describe('forward rule: the README marker names H (PROD-2 D9)', () => {
  const migrations = listDir(MIGRATIONS_DIR).filter((name) => name.endsWith('.sql'));
  const migrationsReadme = readText(path.join(MIGRATIONS_DIR, README));
  const scriptsReadme = readText(path.join(SCRIPTS_DIR, README));
  const baselineReadme = readText(path.join(REPO_ROOT, 'supabase', 'baseline', README));

  it('both READMEs carry the marker, and the migrations README and the manifest name the same H', () => {
    expect(readmeMarkerViolations(migrationsReadme, scriptsReadme, baselineReadme, migrations)).toEqual([]);
  });

  it('negative fixture: the marker removed fails', () => {
    const stripped = migrationsReadme.replace('## Baseline marker', '## Something else');
    expect(readmeMarkerViolations(stripped, scriptsReadme, baselineReadme, migrations)).toEqual([
      'supabase/migrations/README.md has no "## Baseline marker" section',
    ]);
  });

  it('negative fixture: H missing, H unequal, or H naming no migration fails', () => {
    const line = 'High-water mark **H**: ';
    const noH = migrationsReadme.replace(/^High-water mark \*\*H\*\*: .+$/m, 'High-water mark: unknown');
    expect(readmeMarkerViolations(noH, scriptsReadme, baselineReadme, migrations)).toEqual([
      'supabase/migrations/README.md names H 0 times; it must name it once',
    ]);
    const withH = (text: string, value: string): string => text.replace(/^High-water mark \*\*H\*\*: .+$/m, `${line}${value}`);
    expect(
      readmeMarkerViolations(withH(migrationsReadme, '`20261140`'), scriptsReadme, withH(baselineReadme, '`20261141`'), migrations),
    ).toEqual([expect.stringContaining('H differs')]);
    expect(
      readmeMarkerViolations(withH(migrationsReadme, '`20269999`'), scriptsReadme, withH(baselineReadme, '`20269999`'), migrations),
    ).toEqual(['H 20269999 is not the version of any migration in supabase/migrations/']);
    expect(
      readmeMarkerViolations(withH(migrationsReadme, '`20261141`'), scriptsReadme, withH(baselineReadme, '`20261141`'), migrations),
    ).toEqual([]);
    // SA R-1: H is filled, so the old placeholder text must fail, not pass quietly.
    const placeholder = '⬜ to fill from the private record';
    expect(
      readmeMarkerViolations(withH(migrationsReadme, placeholder), scriptsReadme, withH(baselineReadme, placeholder), migrations),
    ).toEqual([`H must be an 8-digit migration number in backticks; it says ${placeholder}`]);
  });
});
