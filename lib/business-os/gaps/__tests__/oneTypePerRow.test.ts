/**
 * One row, one recommendation type (A1-R2; SA CR6-1, Learning Loop Phase A
 * slice 6).
 *
 * The day's exposure of a Needs-you row (written by the gaps GET) and every
 * reaction to that row (a press through `recordNeedsYouReaction`, "Not now"
 * through `gaps/hide`) must carry the SAME `recommendation_type`, because the
 * per-type stats are keyed on it and nothing is backfilled (OQ-4). Over every
 * gap id, every possible gap action and both `booking_cancelled` branches
 * (money held or a live plan, and neither), plus an action-less gap, the three
 * types are equal. The wiring that makes the card and the GET use the same
 * per-row rule is pinned on source.
 */

import fs from 'fs';
import path from 'path';

const recordReaction = jest.fn();

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));
jest.mock('@/lib/repositories/OwnerReactionRepository', () => ({
  ownerReactionRepository: { recordReaction: (...args: unknown[]) => recordReaction(...args) },
}));

import {
  NEEDS_YOU_ACTIONS,
  NEEDS_YOU_HANDLER_REACTIONS,
  needsYouRecommendationType,
  rowActionFor,
  type NeedsYouHandlerAction,
  type RowActionFacts,
} from '../actions';
import { GAP_IDS, needsYouContext } from '../reactionContext';
import type { GapAction, GapId } from '../types';
import { recordNeedsYouReaction } from '@/lib/business-os/reactions/recordNeedsYouReaction';
import type { Logger } from '@/lib/logger';

const logger = { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } as unknown as Logger;

const GAP_ACTIONS: GapAction[] = [null, ...(Object.keys(NEEDS_YOU_ACTIONS) as NonNullable<GapAction>[])];
const FACTS: Array<[string, RowActionFacts]> = [
  ['money held', { value: 120, planLive: false }],
  ['a live plan', { value: 0, planLive: true }],
  ['nothing held', { value: null, planLive: false }],
];

/** What the gaps GET records as the row's exposure type. */
function exposureType(gapId: GapId, gapAction: GapAction, facts: RowActionFacts): string {
  return needsYouRecommendationType(gapId, rowActionFor(gapId, gapAction, facts) ?? undefined).recommendationType;
}

/** What a press records, given the context the card builds (`reactionOf` -> `actionFor` -> `rowActionFor`). */
async function pressType(
  gapId: GapId,
  gapAction: GapAction,
  facts: RowActionFacts,
  pressed: NonNullable<GapAction> | NeedsYouHandlerAction
): Promise<string> {
  recordReaction.mockClear();
  await recordNeedsYouReaction({
    userId: 'u1',
    context: needsYouContext(gapId, rowActionFor(gapId, gapAction, facts) ?? undefined, 'system:needs_you').needsYou,
    pressed,
    entityType: 'x',
    entityId: 'e1',
    logger,
  });
  return recordReaction.mock.calls[0][0].recommendationType;
}

/** What "Not now" records: `gaps/hide` types the row from its context alone. */
function notNowType(gapId: GapId, gapAction: GapAction, facts: RowActionFacts): string {
  const context = needsYouContext(gapId, rowActionFor(gapId, gapAction, facts) ?? undefined, null).needsYou;
  return needsYouRecommendationType(context.gapId, context.action).recommendationType;
}

beforeEach(() => {
  recordReaction.mockResolvedValue({ data: true, error: null });
});

describe('the exposure and every reaction to a row carry one type (A1-R2, CR6-1)', () => {
  it('over every gap id, every gap action and both booking_cancelled branches', async () => {
    const presses: Array<NonNullable<GapAction> | NeedsYouHandlerAction> = [
      'mark_paid',
      'discard_draft',
      'stop_queued_reply',
      'refund',
      'send_booking_link',
    ];
    const mismatches: string[] = [];

    for (const gapId of GAP_IDS) {
      for (const gapAction of GAP_ACTIONS) {
        for (const [label, facts] of FACTS) {
          const shown = exposureType(gapId, gapAction, facts);
          if (notNowType(gapId, gapAction, facts) !== shown) mismatches.push(`${gapId}/${gapAction}/${label}/not_now`);
          for (const pressed of presses) {
            if ((await pressType(gapId, gapAction, facts, pressed)) !== shown) {
              mismatches.push(`${gapId}/${gapAction}/${label}/${pressed}`);
            }
          }
        }
      }
    }

    expect(mismatches).toEqual([]);
  });

  it('booking_cancelled: money held or a live plan is refund, nothing held is send_booking_link', () => {
    expect(exposureType('booking_cancelled', 'refund', { value: 120 })).toBe('refund:refund');
    expect(exposureType('booking_cancelled', 'refund', { value: 0, planLive: true })).toBe('refund:refund');
    expect(exposureType('booking_cancelled', 'refund', { value: null })).toBe('lead_enquiry:send_booking_link');
  });

  it('an action-less gap is none:<gapId>, never a merged none:not_now', async () => {
    expect(exposureType('meeting_upcoming', null, {})).toBe('none:meeting_upcoming');
    expect(notNowType('meeting_upcoming', null, {})).toBe('none:meeting_upcoming');
    expect(await pressType('client_needs_a_word', null, {}, 'not_now')).toBe('none:client_needs_a_word');
    expect(notNowType('client_needs_a_word', null, {})).not.toBe(notNowType('meeting_upcoming', null, {}));
  });

  it('the press stays in action_id only, and keeps its own job when the row has none', async () => {
    await pressType('meeting_upcoming', null, {}, 'discard_draft');
    const written = recordReaction.mock.calls[0][0];
    expect(written.actionId).toBe('discard_draft');
    expect(written.jobId).toBe(NEEDS_YOU_HANDLER_REACTIONS.discard_draft.jobId);
  });
});

describe('one per-row rule, read by the card and the gaps GET (source)', () => {
  const read = (file: string) =>
    fs
      .readFileSync(path.join(process.cwd(), file), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '');
  const card = read('components/business-os/insight/NeedsYouCard.tsx');
  const route = read('app/api/business-os/gaps/route.ts');
  const hide = read('app/api/business-os/gaps/hide/route.ts');
  const helper = read('lib/business-os/reactions/recordNeedsYouReaction.ts');

  it('the card decides a row action only through rowActionFor', () => {
    expect(card).toMatch(/function actionFor\(gap: GapView, item: GapItemView\): GapAction \{\s*return rowActionFor\(gap\.id, gap\.action, \{ value: item\.value, planLive: item\.planLive \}\);/);
  });

  it('the queued-reply press names its enquiry row action', () => {
    const control = card.slice(card.indexOf('const control = async'), card.indexOf('const data = await response.json();', card.indexOf('const control = async')));
    expect(control).toMatch(/needsYouContext\(\s*'enquiry_unanswered',\s*rowActionFor\(/);
  });

  it('the GET types each exposure from the per-row action, inside a try that cannot fail the read', () => {
    expect(route).toMatch(/const rowAction = rowActionFor\(gap\.id, gap\.action, \{ value: item\.value, planLive: item\.planLive \}\);/);
    expect(route).toMatch(/needsYouRecommendationType\(gap\.id, rowAction \?\? undefined\)/);
    const tryAt = route.lastIndexOf('try {', route.indexOf('recordExposures('));
    const catchAt = route.indexOf('} catch (err) {', route.indexOf('recordExposures('));
    expect(tryAt).toBeGreaterThan(route.indexOf('const gaps = visible.map'));
    expect(catchAt).toBeGreaterThan(route.indexOf('recordExposures('));
    expect(catchAt).toBeLessThan(route.lastIndexOf('return NextResponse.json({ success: true, gaps'));
  });

  it('"Not now" and every press type the row from its gap id and its own action', () => {
    expect(hide).toMatch(/needsYouRecommendationType\(needsYou\.gapId, needsYou\.action\)/);
    expect(helper).toMatch(/needsYouRecommendationType\(context\.gapId, context\.action\)/);
  });
});
