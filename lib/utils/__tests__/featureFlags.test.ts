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
  isV6ReviewModeEnabled,
  getFeatureFlags,
} from '../featureFlags';
import { parseBooleanFlag } from '../parseBooleanFlag';

describe('Feature Flags', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    // Create a new copy of process.env for isolation
    process.env = { ...originalEnv };
    // Clear the flag the getFeatureFlags tests set
    delete process.env.NEXT_PUBLIC_USE_V6_REVIEW_MODE;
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
      expect('isV6ReviewModeEnabled' in flags).toBe(true);
    });

    it('should reflect current environment state', () => {
      process.env.NEXT_PUBLIC_USE_V6_REVIEW_MODE = 'false';
      expect(getFeatureFlags().isV6ReviewModeEnabled).toBe(false);

      jest.resetModules();
      process.env.NEXT_PUBLIC_USE_V6_REVIEW_MODE = 'true';
      expect(getFeatureFlags().isV6ReviewModeEnabled).toBe(true);
    });

    it('no longer reports the five flags retired on 2026-12-06', () => {
      const flags = getFeatureFlags();
      for (const key of [
        'isThreadBasedAgentCreationEnabled',
        'isNewAgentCreationUIEnabled',
        'isV6AgentGenerationEnabled',
        'isMoveToCalibrationAfterCreationEnabled',
        'isAIDataLayerEnabled',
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
    });
  });

  describe('isV6ReviewModeEnabled', () => {
    beforeEach(() => {
      jest.resetModules();
      delete process.env.NEXT_PUBLIC_USE_V6_REVIEW_MODE;
    });

    // NOTE: This flag defaults to TRUE (unlike other flags that default to false)
    it('should return true when flag is not set (default behavior)', () => {
      delete process.env.NEXT_PUBLIC_USE_V6_REVIEW_MODE;
      expect(isV6ReviewModeEnabled()).toBe(true);
    });

    it('should return false when flag is "false"', () => {
      process.env.NEXT_PUBLIC_USE_V6_REVIEW_MODE = 'false';
      expect(isV6ReviewModeEnabled()).toBe(false);
    });

    it('should return false when flag is "0"', () => {
      process.env.NEXT_PUBLIC_USE_V6_REVIEW_MODE = '0';
      expect(isV6ReviewModeEnabled()).toBe(false);
    });

    it('should return true when flag is "true"', () => {
      process.env.NEXT_PUBLIC_USE_V6_REVIEW_MODE = 'true';
      expect(isV6ReviewModeEnabled()).toBe(true);
    });

    it('should return true when flag is "1"', () => {
      process.env.NEXT_PUBLIC_USE_V6_REVIEW_MODE = '1';
      expect(isV6ReviewModeEnabled()).toBe(true);
    });

    // NOTE: Invalid values default to TRUE for this flag
    it('should return true for invalid values (defaults to true)', () => {
      process.env.NEXT_PUBLIC_USE_V6_REVIEW_MODE = 'invalid';
      expect(isV6ReviewModeEnabled()).toBe(true);
    });

    it('should be case-insensitive for "true"', () => {
      process.env.NEXT_PUBLIC_USE_V6_REVIEW_MODE = 'TRUE';
      expect(isV6ReviewModeEnabled()).toBe(true);
    });

    it('should be case-insensitive for "false"', () => {
      process.env.NEXT_PUBLIC_USE_V6_REVIEW_MODE = 'FALSE';
      expect(isV6ReviewModeEnabled()).toBe(false);
    });

    // NOTE: Empty string defaults to TRUE for this flag
    it('should return true for empty string (defaults to true)', () => {
      process.env.NEXT_PUBLIC_USE_V6_REVIEW_MODE = '';
      expect(isV6ReviewModeEnabled()).toBe(true);
    });

    // NOTE: Whitespace defaults to TRUE for this flag
    it('should return true for whitespace (defaults to true)', () => {
      process.env.NEXT_PUBLIC_USE_V6_REVIEW_MODE = '   ';
      expect(isV6ReviewModeEnabled()).toBe(true);
    });

    it('should handle mixed case correctly', () => {
      process.env.NEXT_PUBLIC_USE_V6_REVIEW_MODE = 'TrUe';
      expect(isV6ReviewModeEnabled()).toBe(true);
    });

    it('should handle mixed case for false correctly', () => {
      process.env.NEXT_PUBLIC_USE_V6_REVIEW_MODE = 'FaLsE';
      expect(isV6ReviewModeEnabled()).toBe(false);
    });
  });

  describe('getFeatureFlags includes isV6ReviewModeEnabled', () => {
    beforeEach(() => {
      jest.resetModules();
      delete process.env.NEXT_PUBLIC_USE_V6_REVIEW_MODE;
    });

    it('should include isV6ReviewModeEnabled property', () => {
      const flags = getFeatureFlags();

      expect('isV6ReviewModeEnabled' in flags).toBe(true);
    });

    it('should return isV6ReviewModeEnabled as true by default', () => {
      const flags = getFeatureFlags();

      expect(flags.isV6ReviewModeEnabled).toBe(true);
    });

    it('should return isV6ReviewModeEnabled as false when explicitly disabled', () => {
      process.env.NEXT_PUBLIC_USE_V6_REVIEW_MODE = 'false';
      const flags = getFeatureFlags();

      expect(flags.isV6ReviewModeEnabled).toBe(false);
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
