/**
 * @jest-environment jsdom
 *
 * A Dismiss / Not now / Got it the server did not save says so (Learning Loop
 * Phase B finalize, SA Code Review: Finalize ruling 2, owner decision OB-13).
 *
 * Since the finalize round the press route answers 500 when the status write
 * fails, `runAction` returns false, and the card stays where it is, which is
 * the true state. Before this the button simply seemed to do nothing. Now:
 *
 *   - a failed press shows one error toast with `insights.action.failed`, the
 *     approved wording of `setup.clock.failed` in en, he and es;
 *   - a failed Not now never also says "Hidden for a week.";
 *   - a press that saved shows no error (Not now keeps its success toast).
 *
 * `sonner` is mocked; `onAction` is a mock. No network.
 */

import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { en } from '@/lib/business-os/translations/en';
import { he } from '@/lib/business-os/translations/he';
import { es } from '@/lib/business-os/translations/es';
import { InsightAdvisorCard } from '../InsightAdvisorCard';

const mockToast = { success: jest.fn(), error: jest.fn() };
jest.mock('sonner', () => ({ toast: { success: (...a: unknown[]) => mockToast.success(...a), error: (...a: unknown[]) => mockToast.error(...a) } }));

jest.mock('@/lib/business-os/LanguageContext', () => {
  const { en: dict } = jest.requireActual('@/lib/business-os/translations/en');
  return {
    useLanguage: () => ({
      language: 'en',
      isRTL: false,
      formatCurrency: (n: number) => `₪${n}`,
      /* As the real `t`: the key itself when missing; placeholders only with vars. */
      t: (key: string, vars?: Record<string, string | number>) => {
        let text = (dict as Record<string, string>)[key] ?? key;
        for (const [k, v] of Object.entries(vars ?? {})) text = text.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
        return text;
      },
    }),
  };
});

/** An open card. With a paired process it can run, so its secondary is "Not now" (snooze). */
function insight(over: Record<string, unknown> = {}) {
  return {
    id: 'i1',
    detector_id: 'cash_income_drop',
    category: 'cashflow',
    severity: 'medium',
    title: 'Income is down',
    description: 'Money received fell against the four weeks before.',
    affected_count: 1,
    status: 'new',
    priority_score: 60,
    process_parameters: {},
    ...over,
  } as never;
}

function draw(card: never, onAction: jest.Mock) {
  render(
    <InsightAdvisorCard
      insights={[card] as never}
      currentIndex={0}
      onIndexChange={() => {}}
      onAction={onAction}
      onAutomate={async () => {}}
      onDeclineAutomate={() => {}}
    />
  );
}

beforeEach(() => {
  mockToast.success.mockReset();
  mockToast.error.mockReset();
});

describe('a press the server did not save', () => {
  it('Got it (dismiss) that failed shows the failure toast', async () => {
    const onAction = jest.fn().mockResolvedValue(false);
    draw(insight(), onAction);

    fireEvent.click(screen.getByRole('button', { name: en['insight.action.acknowledge'] }));

    await waitFor(() => expect(mockToast.error).toHaveBeenCalledTimes(1));
    expect(onAction).toHaveBeenCalledWith('dismiss', 'i1');
    expect(mockToast.error).toHaveBeenCalledWith(en['insights.action.failed']);
    expect(mockToast.success).not.toHaveBeenCalled();
  });

  it('Not now (snooze) that failed shows the failure toast and never "Hidden for a week."', async () => {
    const onAction = jest.fn().mockResolvedValue(false);
    draw(insight({ paired_process_id: 'p1' }), onAction);

    fireEvent.click(screen.getByRole('button', { name: en['insight.action.secondary'] }));

    await waitFor(() => expect(mockToast.error).toHaveBeenCalledTimes(1));
    expect(onAction.mock.calls[0][0]).toBe('snooze');
    expect(mockToast.error).toHaveBeenCalledWith(en['insights.action.failed']);
    expect(mockToast.success).not.toHaveBeenCalled();
  });
});

describe('a press that saved', () => {
  it('Got it shows no error', async () => {
    const onAction = jest.fn().mockResolvedValue(true);
    draw(insight(), onAction);

    fireEvent.click(screen.getByRole('button', { name: en['insight.action.acknowledge'] }));

    await waitFor(() => expect(onAction).toHaveBeenCalledTimes(1));
    expect(mockToast.error).not.toHaveBeenCalled();
  });

  it('Not now keeps its success toast and shows no error', async () => {
    const onAction = jest.fn().mockResolvedValue(true);
    draw(insight({ paired_process_id: 'p1' }), onAction);

    fireEvent.click(screen.getByRole('button', { name: en['insight.action.secondary'] }));

    await waitFor(() => expect(mockToast.success).toHaveBeenCalledWith(en['insights.snoozed']));
    expect(mockToast.error).not.toHaveBeenCalled();
  });
});

describe('the copy (OB-13: the approved wording of setup.clock.failed, reused)', () => {
  it('insights.action.failed is word for word setup.clock.failed in en, he and es, with no em dash', () => {
    for (const dict of [en, he, es] as Array<Record<string, string>>) {
      expect(dict['insights.action.failed']).toBe(dict['setup.clock.failed']);
      expect(dict['insights.action.failed']).not.toContain('\u2014');
    }
    expect(en['insights.action.failed']).toBe('That did not save. Please try again.');
  });
});
