/**
 * @jest-environment jsdom
 *
 * The quiet part of `useInsights` (learning loop Phase B, B-5 and B-6; QA B-5
 * edge case 1 and QA B-6 edge case 2, owner round 2026-12-09).
 *
 *   - The question opens only when the server answered a Dismiss or Not now
 *     with `askQuiet` (the browser never counts presses), never on another
 *     action, and never on a press that failed.
 *   - `answerQuiet` returns true on a saved answer and false on a refusal or a
 *     network error, with no reload either way.
 *   - `showAgain` posts to the undo route; reloads on success and on a 404 (no
 *     row at all), but not on a 500 or a network error, which return false.
 *     On success it closes an open question about the SAME type only.
 *
 * `fetch` is mocked per URL and method; no test reaches the network.
 */

import { renderHook, act, waitFor } from '@testing-library/react';
import { useInsights } from './useInsights';

const INSIGHTS_URL = '/api/business-os/insights?includeProjection=true';
const PRESS_URL = '/api/business-os/insights';
const UNDO_URL = '/api/business-os/insights/quiet';
const INSIGHT = '22222222-2222-4222-8222-222222222222';
const OTHER_INSIGHT = '33333333-3333-4333-8333-333333333333';

type Reply = { status?: number; body?: unknown; reject?: Error };

/** Replies for POSTs, consumed in order per URL; the GET always answers the same. */
let postReplies: Record<string, Reply[]>;
const fetchMock = jest.fn();

const jsonResponse = (reply: Reply) => ({
  status: reply.status ?? 200,
  ok: (reply.status ?? 200) < 400,
  json: async () => reply.body,
});

const GET_BODY = {
  success: true,
  data: { insights: [], correlatedInsights: [], autonomousWork: [], quiet: { enabled: true, types: [] } },
};

beforeEach(() => {
  postReplies = {};
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string, init?: { method?: string }) => {
    if (!init || init.method === undefined || init.method === 'GET') {
      if (url === INSIGHTS_URL) return jsonResponse({ body: GET_BODY });
      throw new Error(`unexpected GET ${url}`);
    }
    const next = postReplies[url]?.shift();
    if (!next) throw new Error(`unexpected POST ${url}`);
    if (next.reject) throw next.reject;
    return jsonResponse(next);
  });
  (globalThis as unknown as { fetch: typeof fetchMock }).fetch = fetchMock;
});

const getCount = () => fetchMock.mock.calls.filter(([url]) => url === INSIGHTS_URL).length;
const postsTo = (url: string) =>
  fetchMock.mock.calls.filter(([u, init]) => u === url && (init as { method?: string } | undefined)?.method === 'POST');

async function mounted() {
  const hook = renderHook(() => useInsights());
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  expect(getCount()).toBe(1);
  return hook;
}

/** Open a question about `type` through a press the server answered with askQuiet. */
async function openQuestion(hook: Awaited<ReturnType<typeof mounted>>, insightId: string, type: string) {
  postReplies[PRESS_URL] = [{ body: { success: true, data: { status: 'dismissed', askQuiet: true, recommendationType: type } } }];
  await act(async () => {
    await hook.result.current.runAction(insightId, 'dismiss');
  });
  expect(hook.result.current.quietPrompt).toEqual({ insightId, recommendationType: type });
}

describe('the question opens only on askQuiet', () => {
  it('a Dismiss answered with askQuiet opens it for that insight and type', async () => {
    const hook = await mounted();
    await openQuestion(hook, INSIGHT, 'cash_income_drop');
  });

  it('a Not now answered with askQuiet opens it too', async () => {
    const hook = await mounted();
    postReplies[PRESS_URL] = [
      { body: { success: true, data: { status: 'snoozed', until: 'x', askQuiet: true, recommendationType: 'crm_cold_leads' } } },
    ];
    await act(async () => {
      await hook.result.current.runAction(INSIGHT, 'snooze', { snoozeUntil: new Date().toISOString() });
    });
    expect(hook.result.current.quietPrompt).toEqual({ insightId: INSIGHT, recommendationType: 'crm_cold_leads' });
  });

  it('a press with no askQuiet leaves it closed', async () => {
    const hook = await mounted();
    postReplies[PRESS_URL] = [{ body: { success: true, data: { status: 'dismissed' } } }];
    await act(async () => {
      await hook.result.current.runAction(INSIGHT, 'dismiss');
    });
    expect(hook.result.current.quietPrompt).toBeNull();
  });

  it('askQuiet on another action (run) is ignored', async () => {
    const hook = await mounted();
    postReplies[PRESS_URL] = [{ body: { success: true, data: { askQuiet: true, recommendationType: 'crm_cold_leads' } } }];
    await act(async () => {
      await hook.result.current.runAction(INSIGHT, 'run');
    });
    expect(hook.result.current.quietPrompt).toBeNull();
  });

  it('askQuiet with no type is ignored', async () => {
    const hook = await mounted();
    postReplies[PRESS_URL] = [{ body: { success: true, data: { status: 'dismissed', askQuiet: true } } }];
    await act(async () => {
      await hook.result.current.runAction(INSIGHT, 'dismiss');
    });
    expect(hook.result.current.quietPrompt).toBeNull();
  });

  it('a press the server refused (500) opens nothing, returns false and does not reload', async () => {
    const hook = await mounted();
    postReplies[PRESS_URL] = [{ status: 500, body: { success: false, error: 'Could not save that. Please try again.' } }];
    let ok: boolean | undefined;
    await act(async () => {
      ok = await hook.result.current.runAction(INSIGHT, 'dismiss');
    });
    expect(ok).toBe(false);
    expect(hook.result.current.quietPrompt).toBeNull();
    expect(getCount()).toBe(1);
  });
});

describe('answerQuiet', () => {
  it('true when saved, posting the quiet_answer for her insight, with no reload', async () => {
    const hook = await mounted();
    postReplies[PRESS_URL] = [{ body: { success: true, data: { state: 'quiet_not_now' } } }];
    let ok: boolean | undefined;
    await act(async () => {
      ok = await hook.result.current.answerQuiet(INSIGHT, 'not_now');
    });
    expect(ok).toBe(true);
    const [, init] = postsTo(PRESS_URL)[0];
    expect(JSON.parse((init as { body: string }).body)).toEqual({ insightId: INSIGHT, action: 'quiet_answer', quietAnswer: 'not_now' });
    expect(getCount()).toBe(1);
  });

  it('false when the server refuses', async () => {
    const hook = await mounted();
    postReplies[PRESS_URL] = [{ status: 500, body: { success: false, error: 'Could not save the answer' } }];
    let ok: boolean | undefined;
    await act(async () => {
      ok = await hook.result.current.answerQuiet(INSIGHT, 'not_relevant');
    });
    expect(ok).toBe(false);
  });

  it('false on a network error, with no reload', async () => {
    const hook = await mounted();
    postReplies[PRESS_URL] = [{ reject: new TypeError('Failed to fetch') }];
    let ok: boolean | undefined;
    await act(async () => {
      ok = await hook.result.current.answerQuiet(INSIGHT, 'not_relevant');
    });
    expect(ok).toBe(false);
    expect(getCount()).toBe(1);
  });
});

describe('showAgain', () => {
  const press = async (hook: Awaited<ReturnType<typeof mounted>>, type: string) => {
    let ok: boolean | undefined;
    await act(async () => {
      ok = await hook.result.current.showAgain(type);
    });
    return ok;
  };

  it('success: posts the type to the undo route, reloads once, returns true', async () => {
    const hook = await mounted();
    postReplies[UNDO_URL] = [{ body: { success: true, data: { changed: true } } }];
    expect(await press(hook, 'crm_cold_leads')).toBe(true);
    const [, init] = postsTo(UNDO_URL)[0];
    expect(JSON.parse((init as { body: string }).body)).toEqual({ recommendationType: 'crm_cold_leads' });
    expect(getCount()).toBe(2);
  });

  it('404 (no row at all): returns false and reloads, so a stale row leaves the list', async () => {
    const hook = await mounted();
    postReplies[UNDO_URL] = [{ status: 404, body: { success: false, error: 'No hidden advice of this kind', code: 'not_found' } }];
    expect(await press(hook, 'crm_cold_leads')).toBe(false);
    expect(getCount()).toBe(2);
  });

  it('500: returns false with no reload', async () => {
    const hook = await mounted();
    postReplies[UNDO_URL] = [{ status: 500, body: { success: false, error: 'Could not show this kind of advice again' } }];
    expect(await press(hook, 'crm_cold_leads')).toBe(false);
    expect(getCount()).toBe(1);
  });

  it('a network error: returns false with no reload', async () => {
    const hook = await mounted();
    postReplies[UNDO_URL] = [{ reject: new TypeError('Failed to fetch') }];
    expect(await press(hook, 'crm_cold_leads')).toBe(false);
    expect(getCount()).toBe(1);
  });

  it('success closes an open question about the same type', async () => {
    const hook = await mounted();
    await openQuestion(hook, INSIGHT, 'crm_cold_leads');
    postReplies[UNDO_URL] = [{ body: { success: true, data: { changed: true } } }];
    expect(await press(hook, 'crm_cold_leads')).toBe(true);
    expect(hook.result.current.quietPrompt).toBeNull();
  });

  it("success leaves another type's question open", async () => {
    const hook = await mounted();
    await openQuestion(hook, OTHER_INSIGHT, 'cash_income_drop');
    postReplies[UNDO_URL] = [{ body: { success: true, data: { changed: true } } }];
    expect(await press(hook, 'crm_cold_leads')).toBe(true);
    expect(hook.result.current.quietPrompt).toEqual({ insightId: OTHER_INSIGHT, recommendationType: 'cash_income_drop' });
  });

  it('a failure leaves the same-type question open', async () => {
    const hook = await mounted();
    await openQuestion(hook, INSIGHT, 'crm_cold_leads');
    postReplies[UNDO_URL] = [{ status: 500, body: { success: false } }];
    expect(await press(hook, 'crm_cold_leads')).toBe(false);
    expect(hook.result.current.quietPrompt).toEqual({ insightId: INSIGHT, recommendationType: 'crm_cold_leads' });
  });
});
