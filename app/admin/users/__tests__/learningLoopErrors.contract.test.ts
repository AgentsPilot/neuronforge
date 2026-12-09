/**
 * @jest-environment jsdom
 */

/**
 * Every refusal the learning loop measures route can return has a sentence in
 * the drawer section (learning loop B-2, WR-11). The summaryErrors.contract
 * pattern: the codes are read from the route's own source, so a new refusal
 * without copy is a red test rather than a raw code on the screen. 401 and 403
 * come from `requireAdmin`, not this source, and read as an ended session
 * (LearningLoopMeasuresSection.render.test.tsx).
 */

import * as fs from 'fs';
import * as path from 'path';

import { LEARNING_LOOP_ERROR_COPY } from '../components/LearningLoopMeasuresSection';

const routeSource = fs.readFileSync(
  path.join(process.cwd(), 'app/api/admin/business-os/accounts/[accountId]/learning-loop/route.ts'),
  'utf8'
);

const codes = [
  ...new Set([...routeSource.matchAll(/error:\s*(['"`])([^'"`]+)\1/g)].map((match) => match[2])),
];

describe('the learning loop route’s refusals all have copy', () => {
  it('found the codes to check: a scan that found none would prove nothing', () => {
    expect(codes).toEqual(
      expect.arrayContaining([
        'invalid_account_id',
        'invalid_range',
        'platform_account',
        'tenant_check_failed',
        'not_a_business_os_account',
        'Internal server error',
      ])
    );
  });

  it.each(codes)('%s has a sentence, not a code', (code) => {
    const copy = LEARNING_LOOP_ERROR_COPY[code];
    expect(copy).toBeDefined();
    expect(copy).not.toContain(code);
    expect(copy.length).toBeGreaterThan(20);
  });
});
