/**
 * Feature Flags Tests
 *
 * Tests for the feature flag utility functions.
 * These tests verify proper handling of environment variables
 * and correct fallback behavior.
 */

// AD-2a: static imports. Every reader reads process.env at call time, so no
// module reset or require() is needed (the require() calls this file used to
// make were replaced with these imports on 2026-12-06).
import { readFileSync } from 'fs';
import { join } from 'path';
import * as featureFlagsModule from '../featureFlags';
import {
  isAdminBusinessDeleteEnabled,
  isAccountSelfDeleteEnabled,
  isIssueReportingEnabled,
  isIssueReportContextEnabled,
  isIssueReportScreenshotEnabled,
  getFeatureFlags,
} from '../featureFlags';
import { parseBooleanFlag } from '../parseBooleanFlag';

describe('Feature Flags', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    // Create a new copy of process.env for isolation
    process.env = { ...originalEnv };
    // Clear the flag the getFeatureFlags tests set
    delete process.env.NEXT_PUBLIC_BUSINESS_OS_CREDIT_HISTORY;
  });

  afterAll(() => {
    // Restore original environment after all tests
    process.env = originalEnv;
  });

  // The thread-based agent-creation reader these cases used to exercise was
  // retired on 2026-12-06 with its flag. The cases tested the shared lenient
  // parse, so they now run against parseBooleanFlag directly (default false).
  describe('parseBooleanFlag (default false)', () => {
    it.each([
      [undefined, false],
      ['false', false],
      ['0', false],
      ['true', true],
      ['1', true],
      ['invalid', false],
      ['TRUE', true],
      ['FALSE', false],
      ['', false],
      ['   ', false],
      ['TrUe', true],
      ['2', false],
      ['yes', false],
      ['on', false],
    ])('parses %p as %p', (value, expected) => {
      expect(parseBooleanFlag(value)).toBe(expected);
    });
  });

  describe('getFeatureFlags', () => {
    it('should return an object with the live flags', () => {
      const flags = getFeatureFlags();

      expect(typeof flags).toBe('object');
      expect(flags).not.toBeNull();
      expect('isBusinessOsCreditHistoryEnabled' in flags).toBe(true);
    });

    it('should reflect current environment state', () => {
      process.env.NEXT_PUBLIC_BUSINESS_OS_CREDIT_HISTORY = 'false';
      expect(getFeatureFlags().isBusinessOsCreditHistoryEnabled).toBe(false);

      process.env.NEXT_PUBLIC_BUSINESS_OS_CREDIT_HISTORY = 'true';
      expect(getFeatureFlags().isBusinessOsCreditHistoryEnabled).toBe(true);
    });

    it('no longer reports the retired flags (five on 2026-12-06, V6 review mode on 2026-12-07)', () => {
      const flags = getFeatureFlags();
      for (const key of [
        'isThreadBasedAgentCreationEnabled',
        'isNewAgentCreationUIEnabled',
        'isV6AgentGenerationEnabled',
        'isMoveToCalibrationAfterCreationEnabled',
        'isAIDataLayerEnabled',
        // Retired 2026-12-07 (Part 2).
        'isV6ReviewModeEnabled',
      ]) {
        expect(key in flags).toBe(false);
      }
    });
  });

  describe('retired always-on flag readers (2026-12-06)', () => {
    it('are no longer exported', () => {
      const mod: Record<string, unknown> = featureFlagsModule;
      expect(mod.isThreadBasedAgentCreationEnabled).toBeUndefined();
      expect(mod.isNewAgentCreationUIEnabled).toBeUndefined();
      expect(mod.isV6AgentGenerationEnabled).toBeUndefined();
      expect(mod.isMoveToCalibrationAfterCreationEnabled).toBeUndefined();
      expect(mod.isAIDataLayerEnabled).toBeUndefined();
      expect(mod.isV6ReviewModeEnabled).toBeUndefined();
    });
  });

  // The V6 review-mode reader was retired on 2026-12-07 with its flag. Its
  // cases tested the shared parse with a default of TRUE, so they now run
  // against parseBooleanFlag(value, true) directly.
  describe('parseBooleanFlag (default true)', () => {
    it.each([
      [undefined, true],
      ['false', false],
      ['0', false],
      ['true', true],
      ['1', true],
      ['invalid', true],
      ['TRUE', true],
      ['FALSE', false],
      ['', true],
      ['   ', true],
      ['TrUe', true],
      ['FaLsE', false],
    ])('parses %p as %p', (value, expected) => {
      expect(parseBooleanFlag(value, true)).toBe(expected);
    });
  });
});

describe('isBusinessOsCreditHistoryEnabled (credit deduction slice 7a — parked, default off)', () => {
  const original = process.env.NEXT_PUBLIC_BUSINESS_OS_CREDIT_HISTORY;
  beforeEach(() => {
    jest.resetModules();
    delete process.env.NEXT_PUBLIC_BUSINESS_OS_CREDIT_HISTORY;
  });
  afterAll(() => {
    if (original === undefined) delete process.env.NEXT_PUBLIC_BUSINESS_OS_CREDIT_HISTORY;
    else process.env.NEXT_PUBLIC_BUSINESS_OS_CREDIT_HISTORY = original;
  });

  it('is off when unset (the default)', async () => {
    const { isBusinessOsCreditHistoryEnabled } = await import('../featureFlags');
    expect(isBusinessOsCreditHistoryEnabled()).toBe(false);
  });

  it.each([['', false], ['false', false], ['0', false], ['yes', false], ['true', true], ['TRUE', true], ['1', true]])(
    'value %p → %p',
    async (value, expected) => {
      process.env.NEXT_PUBLIC_BUSINESS_OS_CREDIT_HISTORY = value;
      const { isBusinessOsCreditHistoryEnabled } = await import('../featureFlags');
      expect(isBusinessOsCreditHistoryEnabled()).toBe(expected);
    }
  );

  it('is listed by getFeatureFlags', async () => {
    const { getFeatureFlags } = await import('../featureFlags');
    expect(getFeatureFlags().isBusinessOsCreditHistoryEnabled).toBe(false);
  });

  describe('isAdminBusinessDeleteEnabled (admin delete BQ-1, server-only off switch)', () => {
    const prev = process.env.ADMIN_BUSINESS_DELETE_ENABLED;
    afterEach(() => {
      if (prev === undefined) delete process.env.ADMIN_BUSINESS_DELETE_ENABLED;
      else process.env.ADMIN_BUSINESS_DELETE_ENABLED = prev;
    });

    it('defaults to OFF when unset, blank or unrecognised', () => {
      delete process.env.ADMIN_BUSINESS_DELETE_ENABLED;
      expect(isAdminBusinessDeleteEnabled()).toBe(false);
      process.env.ADMIN_BUSINESS_DELETE_ENABLED = '';
      expect(isAdminBusinessDeleteEnabled()).toBe(false);
      process.env.ADMIN_BUSINESS_DELETE_ENABLED = 'yes';
      expect(isAdminBusinessDeleteEnabled()).toBe(false);
    });

    it('is on only for true / 1', () => {
      process.env.ADMIN_BUSINESS_DELETE_ENABLED = 'true';
      expect(isAdminBusinessDeleteEnabled()).toBe(true);
      process.env.ADMIN_BUSINESS_DELETE_ENABLED = '1';
      expect(isAdminBusinessDeleteEnabled()).toBe(true);
    });

    it('is not a NEXT_PUBLIC_ variable (never compiled into the client bundle)', () => {
      const src: string = readFileSync(join(__dirname, '..', 'featureFlags.ts'), 'utf8');
      expect(src).toContain('process.env.ADMIN_BUSINESS_DELETE_ENABLED');
      expect(src).not.toContain('NEXT_PUBLIC_ADMIN_BUSINESS_DELETE');
    });
  });
});

describe('isAccountSelfDeleteEnabled (data export DE-10b.2, server-only off switch, default off)', () => {
  const NAME = 'BUSINESS_OS_ACCOUNT_SELF_DELETE_ENABLED';
  const prev = process.env[NAME];
  afterEach(() => {
    if (prev === undefined) delete process.env[NAME];
    else process.env[NAME] = prev;
  });

  it.each([undefined, '', 'false', '1', 'TRUE ', 'True', ' true', 'yes'])('is off for %p', (value) => {
    if (value === undefined) delete process.env[NAME];
    else process.env[NAME] = value;
    expect(isAccountSelfDeleteEnabled()).toBe(false);
  });

  it('is on only for the exact string true', () => {
    process.env[NAME] = 'true';
    expect(isAccountSelfDeleteEnabled()).toBe(true);
  });

  it('is server-only and not named use… (npm run lint:hooks)', () => {
    const source = readFileSync(join(__dirname, '..', 'featureFlags.ts'), 'utf-8');
    expect(source).toContain(`process.env.${NAME}`);
    expect(source).not.toContain(`NEXT_PUBLIC_${NAME}`);
    expect(source).not.toMatch(/function useAccountSelfDelete/);
  });
});

describe('isIssueReportingEnabled (issue reporting slice 1.2b, server-only, default off; U-16)', () => {
  const NAME = 'BUSINESS_OS_ISSUE_REPORTING_ENABLED';
  const prev = process.env[NAME];
  afterEach(() => {
    if (prev === undefined) delete process.env[NAME];
    else process.env[NAME] = prev;
  });

  it.each([undefined, '', '   ', 'false', '0', 'yes', 'on', 'enabled'])('is off for %p', (value) => {
    if (value === undefined) delete process.env[NAME];
    else process.env[NAME] = value;
    expect(isIssueReportingEnabled()).toBe(false);
  });

  // SA correction to U-16: parseBooleanFlag trims and lower-cases, so 'TRUE ' is ON.
  it.each(['true', '1', 'TRUE ', 'True', ' true', ' 1 '])('is on for %p', (value) => {
    process.env[NAME] = value;
    expect(isIssueReportingEnabled()).toBe(true);
  });

  it('is server-only and not named use… (npm run lint:hooks)', () => {
    const source = readFileSync(join(__dirname, '..', 'featureFlags.ts'), 'utf-8');
    expect(source).toContain(`process.env.${NAME}`);
    expect(source).not.toContain(`NEXT_PUBLIC_${NAME}`);
    expect(source).not.toMatch(/function useIssueReporting/);
  });
});

describe.each([
  ['isIssueReportContextEnabled', 'BUSINESS_OS_ISSUE_REPORT_CONTEXT_ENABLED', () => isIssueReportContextEnabled()],
  ['isIssueReportScreenshotEnabled', 'BUSINESS_OS_ISSUE_REPORT_SCREENSHOT_ENABLED', () => isIssueReportScreenshotEnabled()],
])('%s (issue reporting user side, server-only, default off)', (reader, NAME, read) => {
  const prev = process.env[NAME];
  afterEach(() => {
    if (prev === undefined) delete process.env[NAME];
    else process.env[NAME] = prev;
  });

  it.each([undefined, '', 'false', '0', 'yes'])('is off for %p', (value) => {
    if (value === undefined) delete process.env[NAME];
    else process.env[NAME] = value;
    expect(read()).toBe(false);
  });

  it.each(['true', '1', ' TRUE '])('is on for %p', (value) => {
    process.env[NAME] = value;
    expect(read()).toBe(true);
  });

  it('is server-only and not named use…', () => {
    const source = readFileSync(join(__dirname, '..', 'featureFlags.ts'), 'utf-8');
    expect(source).toContain(`process.env.${NAME}`);
    expect(source).not.toContain(`NEXT_PUBLIC_${NAME}`);
    expect(reader.startsWith('is')).toBe(true);
  });
});

describe('isInsightHypothesesEnabled (Learning Loop Phase A slice 3, OQ-7: absent = paused)', () => {
  const NAME = 'INSIGHT_HYPOTHESES_ENABLED';
  const prev = process.env[NAME];
  afterEach(() => {
    if (prev === undefined) delete process.env[NAME];
    else process.env[NAME] = prev;
  });

  it.each([undefined, '', '   ', 'false', '0', 'yes', 'on', 'enabled'])('is off (paused) for %p', (value) => {
    if (value === undefined) delete process.env[NAME];
    else process.env[NAME] = value;
    expect(featureFlagsModule.isInsightHypothesesEnabled()).toBe(false);
  });

  it.each(['true', '1', 'TRUE ', ' 1 '])('is on for %p', (value) => {
    process.env[NAME] = value;
    expect(featureFlagsModule.isInsightHypothesesEnabled()).toBe(true);
  });

  it('is server-only and not named use… (npm run lint:hooks)', () => {
    const source = readFileSync(join(__dirname, '..', 'featureFlags.ts'), 'utf-8');
    expect(source).toContain(`process.env.${NAME}`);
    expect(source).not.toContain(`NEXT_PUBLIC_${NAME}`);
    expect(source).not.toMatch(/function useInsightHypotheses/);
  });
});

describe('isAdvisorQuietingEnabled (Learning Loop Phase B, B1-R12, OB-4: absent = off, platform-wide)', () => {
  const NAME = 'ADVISOR_QUIETING_ENABLED';
  const prev = process.env[NAME];
  afterEach(() => {
    if (prev === undefined) delete process.env[NAME];
    else process.env[NAME] = prev;
  });

  it.each([undefined, '', '   ', 'false', '0', 'yes', 'on', 'enabled'])('is off for %p', (value) => {
    if (value === undefined) delete process.env[NAME];
    else process.env[NAME] = value;
    expect(featureFlagsModule.isAdvisorQuietingEnabled()).toBe(false);
  });

  it.each(['true', '1', 'TRUE ', ' 1 '])('is on for %p', (value) => {
    process.env[NAME] = value;
    expect(featureFlagsModule.isAdvisorQuietingEnabled()).toBe(true);
  });

  it('is server-only, takes no account, and is not named use… (npm run lint:hooks)', () => {
    const source = readFileSync(join(__dirname, '..', 'featureFlags.ts'), 'utf-8');
    expect(source).toContain(`process.env.${NAME}`);
    expect(source).not.toContain(`NEXT_PUBLIC_${NAME}`);
    expect(source).not.toMatch(/function useAdvisorQuieting/);
    expect(source).toMatch(/export function isAdvisorQuietingEnabled\(\): boolean/);
    expect(featureFlagsModule.isAdvisorQuietingEnabled.length).toBe(0);
  });
});
