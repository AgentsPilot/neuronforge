/**
 * Feature Flags Tests
 *
 * Tests for the feature flag utility functions.
 * These tests verify proper handling of environment variables
 * and correct fallback behavior for thread-based agent creation.
 */

// AD-2a: a static import; this reader reads process.env at call time, so no module reset is needed.
import { readFileSync } from 'fs';
import { join } from 'path';
import { isAdminBusinessDeleteEnabled, isAccountSelfDeleteEnabled, isIssueReportingEnabled } from '../featureFlags';

describe('Feature Flags', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    // Reset modules to ensure fresh imports for each test
    jest.resetModules();
    // Create a new copy of process.env for isolation
    process.env = { ...originalEnv };
    // Clear the specific flag we're testing
    delete process.env.NEXT_PUBLIC_USE_THREAD_BASED_AGENT_CREATION;
  });

  afterAll(() => {
    // Restore original environment after all tests
    process.env = originalEnv;
  });

  describe('isThreadBasedAgentCreationEnabled', () => {
    it('should return false when flag is not set', () => {
      // Import after setting env to ensure fresh module
      const { isThreadBasedAgentCreationEnabled } = require('../featureFlags');
      delete process.env.NEXT_PUBLIC_USE_THREAD_BASED_AGENT_CREATION;
      expect(isThreadBasedAgentCreationEnabled()).toBe(false);
    });

    it('should return false when flag is "false"', () => {
      process.env.NEXT_PUBLIC_USE_THREAD_BASED_AGENT_CREATION = 'false';
      const { isThreadBasedAgentCreationEnabled } = require('../featureFlags');
      expect(isThreadBasedAgentCreationEnabled()).toBe(false);
    });

    it('should return false when flag is "0"', () => {
      process.env.NEXT_PUBLIC_USE_THREAD_BASED_AGENT_CREATION = '0';
      const { isThreadBasedAgentCreationEnabled } = require('../featureFlags');
      expect(isThreadBasedAgentCreationEnabled()).toBe(false);
    });

    it('should return true when flag is "true"', () => {
      process.env.NEXT_PUBLIC_USE_THREAD_BASED_AGENT_CREATION = 'true';
      const { isThreadBasedAgentCreationEnabled } = require('../featureFlags');
      expect(isThreadBasedAgentCreationEnabled()).toBe(true);
    });

    it('should return true when flag is "1"', () => {
      process.env.NEXT_PUBLIC_USE_THREAD_BASED_AGENT_CREATION = '1';
      const { isThreadBasedAgentCreationEnabled } = require('../featureFlags');
      expect(isThreadBasedAgentCreationEnabled()).toBe(true);
    });

    it('should return false for invalid values', () => {
      process.env.NEXT_PUBLIC_USE_THREAD_BASED_AGENT_CREATION = 'invalid';
      const { isThreadBasedAgentCreationEnabled } = require('../featureFlags');
      expect(isThreadBasedAgentCreationEnabled()).toBe(false);
    });

    it('should be case-insensitive for "true"', () => {
      process.env.NEXT_PUBLIC_USE_THREAD_BASED_AGENT_CREATION = 'TRUE';
      const { isThreadBasedAgentCreationEnabled } = require('../featureFlags');
      expect(isThreadBasedAgentCreationEnabled()).toBe(true);
    });

    it('should be case-insensitive for "false"', () => {
      process.env.NEXT_PUBLIC_USE_THREAD_BASED_AGENT_CREATION = 'FALSE';
      const { isThreadBasedAgentCreationEnabled } = require('../featureFlags');
      expect(isThreadBasedAgentCreationEnabled()).toBe(false);
    });

    // Additional edge case tests
    it('should return false for empty string', () => {
      process.env.NEXT_PUBLIC_USE_THREAD_BASED_AGENT_CREATION = '';
      const { isThreadBasedAgentCreationEnabled } = require('../featureFlags');
      expect(isThreadBasedAgentCreationEnabled()).toBe(false);
    });

    it('should return false for whitespace', () => {
      process.env.NEXT_PUBLIC_USE_THREAD_BASED_AGENT_CREATION = '   ';
      const { isThreadBasedAgentCreationEnabled } = require('../featureFlags');
      expect(isThreadBasedAgentCreationEnabled()).toBe(false);
    });

    it('should handle mixed case correctly', () => {
      process.env.NEXT_PUBLIC_USE_THREAD_BASED_AGENT_CREATION = 'TrUe';
      const { isThreadBasedAgentCreationEnabled } = require('../featureFlags');
      expect(isThreadBasedAgentCreationEnabled()).toBe(true);
    });

    it('should return false for numeric values other than 1', () => {
      process.env.NEXT_PUBLIC_USE_THREAD_BASED_AGENT_CREATION = '2';
      const { isThreadBasedAgentCreationEnabled } = require('../featureFlags');
      expect(isThreadBasedAgentCreationEnabled()).toBe(false);
    });

    it('should return false for "yes"', () => {
      process.env.NEXT_PUBLIC_USE_THREAD_BASED_AGENT_CREATION = 'yes';
      const { isThreadBasedAgentCreationEnabled } = require('../featureFlags');
      expect(isThreadBasedAgentCreationEnabled()).toBe(false);
    });

    it('should return false for "on"', () => {
      process.env.NEXT_PUBLIC_USE_THREAD_BASED_AGENT_CREATION = 'on';
      const { isThreadBasedAgentCreationEnabled } = require('../featureFlags');
      expect(isThreadBasedAgentCreationEnabled()).toBe(false);
    });
  });

  describe('getFeatureFlags', () => {
    it('should return all feature flags with thread flag enabled', () => {
      process.env.NEXT_PUBLIC_USE_THREAD_BASED_AGENT_CREATION = 'true';
      const { getFeatureFlags } = require('../featureFlags');
      const flags = getFeatureFlags();

      expect(flags).toHaveProperty('isThreadBasedAgentCreationEnabled');
      expect(flags.isThreadBasedAgentCreationEnabled).toBe(true);
    });

    it('should return all feature flags with thread flag disabled', () => {
      process.env.NEXT_PUBLIC_USE_THREAD_BASED_AGENT_CREATION = 'false';
      const { getFeatureFlags } = require('../featureFlags');
      const flags = getFeatureFlags();

      expect(flags.isThreadBasedAgentCreationEnabled).toBe(false);
    });

    it('should reflect current environment state', () => {
      // First call with false
      process.env.NEXT_PUBLIC_USE_THREAD_BASED_AGENT_CREATION = 'false';
      const { getFeatureFlags: getFlags1 } = require('../featureFlags');
      const flags1 = getFlags1();
      expect(flags1.isThreadBasedAgentCreationEnabled).toBe(false);

      // Reset modules and change env
      jest.resetModules();
      process.env.NEXT_PUBLIC_USE_THREAD_BASED_AGENT_CREATION = 'true';
      const { getFeatureFlags: getFlags2 } = require('../featureFlags');
      const flags2 = getFlags2();
      expect(flags2.isThreadBasedAgentCreationEnabled).toBe(true);
    });

    it('should return an object with all expected properties', () => {
      const { getFeatureFlags } = require('../featureFlags');
      const flags = getFeatureFlags();

      expect(typeof flags).toBe('object');
      expect(flags).not.toBeNull();
      expect('isThreadBasedAgentCreationEnabled' in flags).toBe(true);
      expect('isV6AgentGenerationEnabled' in flags).toBe(true);
    });
  });

  describe('isV6AgentGenerationEnabled', () => {
    beforeEach(() => {
      jest.resetModules();
      delete process.env.NEXT_PUBLIC_USE_V6_AGENT_GENERATION;
    });

    it('should return false when flag is not set', () => {
      const { isV6AgentGenerationEnabled } = require('../featureFlags');
      delete process.env.NEXT_PUBLIC_USE_V6_AGENT_GENERATION;
      expect(isV6AgentGenerationEnabled()).toBe(false);
    });

    it('should return false when flag is "false"', () => {
      process.env.NEXT_PUBLIC_USE_V6_AGENT_GENERATION = 'false';
      const { isV6AgentGenerationEnabled } = require('../featureFlags');
      expect(isV6AgentGenerationEnabled()).toBe(false);
    });

    it('should return false when flag is "0"', () => {
      process.env.NEXT_PUBLIC_USE_V6_AGENT_GENERATION = '0';
      const { isV6AgentGenerationEnabled } = require('../featureFlags');
      expect(isV6AgentGenerationEnabled()).toBe(false);
    });

    it('should return true when flag is "true"', () => {
      process.env.NEXT_PUBLIC_USE_V6_AGENT_GENERATION = 'true';
      const { isV6AgentGenerationEnabled } = require('../featureFlags');
      expect(isV6AgentGenerationEnabled()).toBe(true);
    });

    it('should return true when flag is "1"', () => {
      process.env.NEXT_PUBLIC_USE_V6_AGENT_GENERATION = '1';
      const { isV6AgentGenerationEnabled } = require('../featureFlags');
      expect(isV6AgentGenerationEnabled()).toBe(true);
    });

    it('should return false for invalid values', () => {
      process.env.NEXT_PUBLIC_USE_V6_AGENT_GENERATION = 'invalid';
      const { isV6AgentGenerationEnabled } = require('../featureFlags');
      expect(isV6AgentGenerationEnabled()).toBe(false);
    });

    it('should be case-insensitive for "true"', () => {
      process.env.NEXT_PUBLIC_USE_V6_AGENT_GENERATION = 'TRUE';
      const { isV6AgentGenerationEnabled } = require('../featureFlags');
      expect(isV6AgentGenerationEnabled()).toBe(true);
    });

    it('should be case-insensitive for "false"', () => {
      process.env.NEXT_PUBLIC_USE_V6_AGENT_GENERATION = 'FALSE';
      const { isV6AgentGenerationEnabled } = require('../featureFlags');
      expect(isV6AgentGenerationEnabled()).toBe(false);
    });

    it('should return false for empty string', () => {
      process.env.NEXT_PUBLIC_USE_V6_AGENT_GENERATION = '';
      const { isV6AgentGenerationEnabled } = require('../featureFlags');
      expect(isV6AgentGenerationEnabled()).toBe(false);
    });

    it('should return false for whitespace', () => {
      process.env.NEXT_PUBLIC_USE_V6_AGENT_GENERATION = '   ';
      const { isV6AgentGenerationEnabled } = require('../featureFlags');
      expect(isV6AgentGenerationEnabled()).toBe(false);
    });

    it('should handle mixed case correctly', () => {
      process.env.NEXT_PUBLIC_USE_V6_AGENT_GENERATION = 'TrUe';
      const { isV6AgentGenerationEnabled } = require('../featureFlags');
      expect(isV6AgentGenerationEnabled()).toBe(true);
    });
  });

  describe('isV6ReviewModeEnabled', () => {
    beforeEach(() => {
      jest.resetModules();
      delete process.env.NEXT_PUBLIC_USE_V6_REVIEW_MODE;
    });

    // NOTE: This flag defaults to TRUE (unlike other flags that default to false)
    it('should return true when flag is not set (default behavior)', () => {
      const { isV6ReviewModeEnabled } = require('../featureFlags');
      delete process.env.NEXT_PUBLIC_USE_V6_REVIEW_MODE;
      expect(isV6ReviewModeEnabled()).toBe(true);
    });

    it('should return false when flag is "false"', () => {
      process.env.NEXT_PUBLIC_USE_V6_REVIEW_MODE = 'false';
      const { isV6ReviewModeEnabled } = require('../featureFlags');
      expect(isV6ReviewModeEnabled()).toBe(false);
    });

    it('should return false when flag is "0"', () => {
      process.env.NEXT_PUBLIC_USE_V6_REVIEW_MODE = '0';
      const { isV6ReviewModeEnabled } = require('../featureFlags');
      expect(isV6ReviewModeEnabled()).toBe(false);
    });

    it('should return true when flag is "true"', () => {
      process.env.NEXT_PUBLIC_USE_V6_REVIEW_MODE = 'true';
      const { isV6ReviewModeEnabled } = require('../featureFlags');
      expect(isV6ReviewModeEnabled()).toBe(true);
    });

    it('should return true when flag is "1"', () => {
      process.env.NEXT_PUBLIC_USE_V6_REVIEW_MODE = '1';
      const { isV6ReviewModeEnabled } = require('../featureFlags');
      expect(isV6ReviewModeEnabled()).toBe(true);
    });

    // NOTE: Invalid values default to TRUE for this flag
    it('should return true for invalid values (defaults to true)', () => {
      process.env.NEXT_PUBLIC_USE_V6_REVIEW_MODE = 'invalid';
      const { isV6ReviewModeEnabled } = require('../featureFlags');
      expect(isV6ReviewModeEnabled()).toBe(true);
    });

    it('should be case-insensitive for "true"', () => {
      process.env.NEXT_PUBLIC_USE_V6_REVIEW_MODE = 'TRUE';
      const { isV6ReviewModeEnabled } = require('../featureFlags');
      expect(isV6ReviewModeEnabled()).toBe(true);
    });

    it('should be case-insensitive for "false"', () => {
      process.env.NEXT_PUBLIC_USE_V6_REVIEW_MODE = 'FALSE';
      const { isV6ReviewModeEnabled } = require('../featureFlags');
      expect(isV6ReviewModeEnabled()).toBe(false);
    });

    // NOTE: Empty string defaults to TRUE for this flag
    it('should return true for empty string (defaults to true)', () => {
      process.env.NEXT_PUBLIC_USE_V6_REVIEW_MODE = '';
      const { isV6ReviewModeEnabled } = require('../featureFlags');
      expect(isV6ReviewModeEnabled()).toBe(true);
    });

    // NOTE: Whitespace defaults to TRUE for this flag
    it('should return true for whitespace (defaults to true)', () => {
      process.env.NEXT_PUBLIC_USE_V6_REVIEW_MODE = '   ';
      const { isV6ReviewModeEnabled } = require('../featureFlags');
      expect(isV6ReviewModeEnabled()).toBe(true);
    });

    it('should handle mixed case correctly', () => {
      process.env.NEXT_PUBLIC_USE_V6_REVIEW_MODE = 'TrUe';
      const { isV6ReviewModeEnabled } = require('../featureFlags');
      expect(isV6ReviewModeEnabled()).toBe(true);
    });

    it('should handle mixed case for false correctly', () => {
      process.env.NEXT_PUBLIC_USE_V6_REVIEW_MODE = 'FaLsE';
      const { isV6ReviewModeEnabled } = require('../featureFlags');
      expect(isV6ReviewModeEnabled()).toBe(false);
    });
  });

  describe('getFeatureFlags includes isV6ReviewModeEnabled', () => {
    beforeEach(() => {
      jest.resetModules();
      delete process.env.NEXT_PUBLIC_USE_V6_REVIEW_MODE;
    });

    it('should include isV6ReviewModeEnabled property', () => {
      const { getFeatureFlags } = require('../featureFlags');
      const flags = getFeatureFlags();

      expect('isV6ReviewModeEnabled' in flags).toBe(true);
    });

    it('should return isV6ReviewModeEnabled as true by default', () => {
      const { getFeatureFlags } = require('../featureFlags');
      const flags = getFeatureFlags();

      expect(flags.isV6ReviewModeEnabled).toBe(true);
    });

    it('should return isV6ReviewModeEnabled as false when explicitly disabled', () => {
      process.env.NEXT_PUBLIC_USE_V6_REVIEW_MODE = 'false';
      const { getFeatureFlags } = require('../featureFlags');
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
      const fs = jest.requireActual<typeof import('fs')>('fs');
      const path = jest.requireActual<typeof import('path')>('path');
      const src: string = fs.readFileSync(path.join(__dirname, '..', 'featureFlags.ts'), 'utf8');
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
