/**
 * Pilot Configuration Service
 *
 * Loads Pilot workflow configuration from database
 * Provides defaults and caching for performance
 */

import { SupabaseClient } from '@supabase/supabase-js';
import { PilotOptions } from './types';
import { createLogger } from '@/lib/logger';
import { numberOrDefault } from '@/lib/utils/numberOrDefault';

const logger = createLogger({ service: 'PilotConfigService' });

export class PilotConfigService {
  private static configCache: PilotOptions | null = null;
  private static lastFetch: number = 0;
  private static readonly CACHE_TTL = 5 * 60 * 1000; // 5 minutes

  /**
   * Get default Pilot configuration
   */
  private static getDefaultConfig(): PilotOptions {
    return {
      maxParallelSteps: 3,
      defaultTimeout: 300000, // 5 minutes
      enableCaching: false,
      continueOnError: false,
      enableProgressTracking: true,
      enableRealTimeUpdates: false,
      enableOptimizations: true,
      cacheStepResults: false,
      defaultRetryPolicy: {
        maxRetries: 3,
        backoffMs: 1000, // Start with 1 second
        backoffMultiplier: 2, // Exponential backoff
        retryableErrors: ['TIMEOUT', 'NETWORK_ERROR', 'RATE_LIMIT', 'SERVICE_UNAVAILABLE'],
      },
    };
  }

  /**
   * Load Pilot configuration from database
   *
   * @param supabase - Supabase client
   * @returns Pilot configuration with fallback to defaults
   */
  static async loadPilotConfig(supabase: SupabaseClient): Promise<PilotOptions> {
    // Return cached config if still valid
    const now = Date.now();
    if (this.configCache && (now - this.lastFetch) < this.CACHE_TTL) {
      return this.configCache;
    }

    try {
      const { data, error } = await supabase
        .from('system_settings_config')
        .select('key, value')
        .in('key', [
          'pilot_max_parallel_steps',
          'pilot_max_execution_time_ms',
          'pilot_enable_caching',
          'pilot_continue_on_error',
          'pilot_enable_progress_tracking',
          'pilot_enable_real_time_updates',
          'pilot_enable_optimizations',
          'pilot_cache_step_results',
        ]);

      if (error || !data) {
        logger.warn({ err: error }, 'Failed to load Pilot config from database, using defaults');
        this.configCache = this.getDefaultConfig();
        this.lastFetch = now;
        return this.configCache;
      }

      // Parse configuration
      const config: Record<string, any> = {};
      data.forEach((row) => {
        config[row.key] = row.value;
      });

      const defaults = this.getDefaultConfig();

      // Parallel steps below 1 cannot run: ParallelExecutor.chunkArray steps
      // through the list by this number, so 0 would never advance. Such a
      // value keeps the default (as it always did) and is logged — it is the
      // one numeric key here where a stored 0 is NOT used.
      let maxParallelSteps = numberOrDefault(parseInt(config['pilot_max_parallel_steps']), defaults.maxParallelSteps!);
      if (maxParallelSteps < 1) {
        logger.warn(
          { stored: config['pilot_max_parallel_steps'], used: defaults.maxParallelSteps },
          'pilot_max_parallel_steps is below 1, using the default'
        );
        maxParallelSteps = defaults.maxParallelSteps!;
      }

      this.configCache = {
        maxParallelSteps,
        // A stored 0 is kept: WorkflowPilot applies the timeout only when > 0,
        // so 0 means "no execution time limit". Missing/unparseable → default.
        defaultTimeout: numberOrDefault(parseInt(config['pilot_max_execution_time_ms']), defaults.defaultTimeout!),
        enableCaching: config['pilot_enable_caching'] === true,
        continueOnError: config['pilot_continue_on_error'] === true,
        enableProgressTracking: config['pilot_enable_progress_tracking'] !== false, // Default true
        enableRealTimeUpdates: config['pilot_enable_real_time_updates'] === true,
        enableOptimizations: config['pilot_enable_optimizations'] !== false, // Default true
        cacheStepResults: config['pilot_cache_step_results'] === true,
        defaultRetryPolicy: defaults.defaultRetryPolicy, // Use default for now
      };

      this.lastFetch = now;
      logger.info({ config: this.configCache }, 'Pilot configuration loaded from database');
      return this.configCache;
    } catch (err) {
      logger.error({ err }, 'Error loading Pilot config, using defaults');
      this.configCache = this.getDefaultConfig();
      this.lastFetch = now;
      return this.configCache;
    }
  }

  /**
   * Clear the configuration cache
   * Useful for testing or forcing a refresh
   */
  static clearCache(): void {
    this.configCache = null;
    this.lastFetch = 0;
  }
}
