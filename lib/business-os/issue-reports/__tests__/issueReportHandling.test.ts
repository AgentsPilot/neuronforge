/**
 * Issue reporting admin side (workplan BUSINESS_OS_ISSUE_REPORTING_ADMIN_SIDE_WORKPLAN.md
 * D-10, D-17; SA RC-3, RC-4, RC-11; requirement section 5.2, section 7, RC-R9).
 * The full move table, the one category map and the customer labels. Pure.
 */

import {
  ISSUE_REPORT_ADMIN_STATUS_WORDS,
  ISSUE_REPORT_CATEGORY_WORDS,
  ISSUE_REPORT_CLOSED_REASON_WORDS,
  ISSUE_REPORT_HANDLING_ACTIONS,
  issueReportTransition,
  type IssueReportHandlingAction,
  type IssueReportHandlingState,
} from '@/lib/business-os/issue-reports/issueReportHandling';
import {
  ISSUE_REPORT_CATEGORY_HINTS,
  ISSUE_REPORT_CLOSED_REASONS,
  ISSUE_REPORT_CUSTOMER_STATUS_LABELS,
  ISSUE_REPORT_STATUSES,
  issueReportCustomerStatus,
  type IssueReportStatus,
} from '@/lib/business-os/issue-reports/issueReportModel';

const state = (status: IssueReportStatus, category: IssueReportHandlingState['category'] = null): IssueReportHandlingState => ({
  status,
  category,
  closedReason: status === 'closed' ? 'spam' : null,
});

const MOVES: Record<string, IssueReportHandlingAction> = {
  start_review: { action: 'start_review' },
  set_bug: { action: 'set_category', category: 'bug' },
  resolve: { action: 'resolve' },
  close: { action: 'close', reason: 'duplicate' },
  reopen: { action: 'reopen' },
};

/** Expected next status per (status, move); '-' = refused. The category for `classified`/`resolved` rows is `support`. */
const TABLE: Record<IssueReportStatus, Record<keyof typeof MOVES, IssueReportStatus | '-'>> = {
  submitted: { start_review: 'in_review', set_bug: 'classified', resolve: '-', close: 'closed', reopen: '-' },
  in_review: { start_review: '-', set_bug: 'classified', resolve: '-', close: 'closed', reopen: '-' },
  classified: { start_review: '-', set_bug: 'classified', resolve: 'resolved', close: 'closed', reopen: '-' },
  actioned: { start_review: '-', set_bug: '-', resolve: '-', close: 'closed', reopen: '-' },
  resolved: { start_review: '-', set_bug: '-', resolve: '-', close: '-', reopen: 'in_review' },
  closed: { start_review: '-', set_bug: '-', resolve: '-', close: '-', reopen: 'in_review' },
};

describe('issueReportTransition: the full table (D-10, RC-11)', () => {
  for (const status of ISSUE_REPORT_STATUSES) {
    for (const [name, move] of Object.entries(MOVES)) {
      it(`${status} + ${name}`, () => {
        const category = status === 'classified' || status === 'resolved' ? 'support' : null;
        const result = issueReportTransition(state(status, category), move);
        const expected = TABLE[status][name];
        if (expected === '-') {
          expect(result).toEqual({ ok: false, code: 'move_not_allowed' });
        } else {
          expect(result.ok).toBe(true);
          if (result.ok) expect(result.next.status).toBe(expected);
        }
      });
    }
  }

  it('the five actions are exactly the move names, without actioned', () => {
    expect([...ISSUE_REPORT_HANDLING_ACTIONS]).toEqual(['start_review', 'set_category', 'resolve', 'close', 'reopen']);
  });

  it('never produces actioned', () => {
    for (const status of ISSUE_REPORT_STATUSES) {
      for (const move of Object.values(MOVES)) {
        const result = issueReportTransition(state(status, 'bug'), move);
        if (result.ok) expect(result.next.status).not.toBe('actioned');
      }
    }
  });

  it('in_review -> resolved is refused even with a category', () => {
    expect(issueReportTransition(state('in_review', 'bug'), { action: 'resolve' }).ok).toBe(false);
  });

  it('the same category is refused as same_category only when already sorted (SA RC-3, CR-1)', () => {
    expect(issueReportTransition(state('classified', 'bug'), MOVES.set_bug)).toEqual({ ok: false, code: 'same_category' });
  });

  it('SA CR-1: a reopened report keeps its category; picking it again sorts it, and it can then be resolved', () => {
    const reopened = issueReportTransition({ status: 'resolved', category: 'bug', closedReason: null }, MOVES.reopen);
    expect(reopened).toEqual({ ok: true, next: { status: 'in_review', category: 'bug', closedReason: null } });
    if (!reopened.ok) return;
    const sorted = issueReportTransition(reopened.next, MOVES.set_bug);
    expect(sorted).toEqual({ ok: true, next: { status: 'classified', category: 'bug', closedReason: null } });
    if (!sorted.ok) return;
    expect(issueReportTransition(sorted.next, MOVES.resolve)).toEqual({ ok: true, next: { status: 'resolved', category: 'bug', closedReason: null } });
  });

  it('SA CR-1: in_review or submitted with the same category moves to classified', () => {
    for (const status of ['in_review', 'submitted'] as const) {
      expect(issueReportTransition(state(status, 'bug'), MOVES.set_bug)).toEqual({ ok: true, next: { status: 'classified', category: 'bug', closedReason: null } });
    }
  });

  it('close sets the reason; reopen clears it and keeps the category (RC-R7 b)', () => {
    const closed = issueReportTransition(state('classified', 'feature'), MOVES.close);
    expect(closed).toEqual({ ok: true, next: { status: 'closed', category: 'feature', closedReason: 'duplicate' } });
    const reopened = issueReportTransition({ status: 'closed', category: 'feature', closedReason: 'duplicate' }, MOVES.reopen);
    expect(reopened).toEqual({ ok: true, next: { status: 'in_review', category: 'feature', closedReason: null } });
  });

  it('a classified or resolved result always holds a category (the 20261162 CHECK)', () => {
    for (const status of ISSUE_REPORT_STATUSES) {
      for (const move of Object.values(MOVES)) {
        const result = issueReportTransition(state(status, status === 'classified' || status === 'resolved' ? 'bug' : null), move);
        if (result.ok && (result.next.status === 'classified' || result.next.status === 'resolved')) {
          expect(result.next.category).not.toBeNull();
        }
      }
    }
  });
});

describe('one category map, one reason map (SA RC-4)', () => {
  it('the words cover exactly ISSUE_REPORT_CATEGORY_HINTS, support is Question and feature is Idea', () => {
    expect(Object.keys(ISSUE_REPORT_CATEGORY_WORDS).sort()).toEqual([...ISSUE_REPORT_CATEGORY_HINTS].sort());
    expect(ISSUE_REPORT_CATEGORY_WORDS).toEqual({ bug: 'Bug', support: 'Question', feature: 'Idea' });
  });

  it('the reasons cover exactly ISSUE_REPORT_CLOSED_REASONS', () => {
    expect(Object.keys(ISSUE_REPORT_CLOSED_REASON_WORDS).sort()).toEqual([...ISSUE_REPORT_CLOSED_REASONS].sort());
    expect(ISSUE_REPORT_CLOSED_REASON_WORDS.no_response).toBe('No response');
  });

  it('every status has an admin word; actioned reads In review', () => {
    expect(Object.keys(ISSUE_REPORT_ADMIN_STATUS_WORDS).sort()).toEqual([...ISSUE_REPORT_STATUSES].sort());
    expect(ISSUE_REPORT_ADMIN_STATUS_WORDS.actioned).toBe('In review');
  });
});

describe('issueReportCustomerStatus (RC-R9, D-17)', () => {
  it('maps every status and every category to a known label', () => {
    for (const status of ISSUE_REPORT_STATUSES) {
      for (const category of [null, ...ISSUE_REPORT_CATEGORY_HINTS]) {
        expect(ISSUE_REPORT_CUSTOMER_STATUS_LABELS).toContain(issueReportCustomerStatus(status, category));
      }
    }
  });

  it('the category words show only on classified', () => {
    expect(issueReportCustomerStatus('classified', 'bug')).toBe('inReviewBug');
    expect(issueReportCustomerStatus('classified', 'support')).toBe('inReviewQuestion');
    expect(issueReportCustomerStatus('classified', 'feature')).toBe('inReviewIdea');
    expect(issueReportCustomerStatus('classified', null)).toBe('inReview');
    expect(issueReportCustomerStatus('in_review', 'bug')).toBe('inReview');
    expect(issueReportCustomerStatus('resolved', 'bug')).toBe('resolved');
  });

  it('actioned reads In review; submitted and closed read as themselves', () => {
    expect(issueReportCustomerStatus('actioned', null)).toBe('inReview');
    expect(issueReportCustomerStatus('submitted', null)).toBe('submitted');
    expect(issueReportCustomerStatus('closed', 'bug')).toBe('closed');
  });
});
