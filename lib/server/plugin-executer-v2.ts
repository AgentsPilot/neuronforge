// lib/server/plugin-executer-v2.ts

import { UserPluginConnections } from './user-plugin-connections';
import { PluginManagerV2 } from './plugin-manager-v2';
import { BasePluginExecutor, type PluginRunContext } from './base-plugin-executor';
import { ExecutionResult } from '@/lib/types/plugin-types';
import { createLogger } from '@/lib/logger';

// Import all plugin executors
import { GmailPluginExecutor } from './gmail-plugin-executor';
import { GoogleDrivePluginExecutor } from './google-drive-plugin-executor';
import { GoogleSheetsPluginExecutor } from './google-sheets-plugin-executor';
import { GoogleDocsPluginExecutor } from './google-docs-plugin-executor';
import { GoogleCalendarPluginExecutor } from './google-calendar-plugin-executor';
import { SlackPluginExecutor } from './slack-plugin-executor';
import { WhatsAppPluginExecutor } from './whatsapp-business-plugin-executor';
import { HubSpotPluginExecutor } from './hubspot-plugin-executor';
import { ChatGPTResearchPluginExecutor } from './chatgpt-research-plugin-executor';
import { LinkedInPluginExecutor } from './linkedin-plugin-executor';
import { AirtablePluginExecutor } from './airtable-plugin-executor';
import { DocumentExtractorPluginExecutor } from './document-extractor-plugin-executor';
import { BusinessOsPluginExecutor } from './business-os-plugin-executor';
import { NotionPluginExecutor } from './notion-plugin-executor';
import { OutlookPluginExecutor } from './outlook-plugin-executor';
import { OneDrivePluginExecutor } from './onedrive-plugin-executor';
import { DiscordPluginExecutor } from './discord-plugin-executor';
import { SalesforcePluginExecutor } from './salesforce-plugin-executor';
import { MetaAdsPluginExecutor } from './meta-ads-plugin-executor';
import { MetaInsightsPluginExecutor } from './meta-insights-plugin-executor';
import { GoogleAnalyticsPluginExecutor } from './google-analytics-plugin-executor';
import { GoogleBusinessProfilePluginExecutor } from './google-business-profile-plugin-executor';
import { DropboxPluginExecutor } from './dropbox-plugin-executor';
import { StripePluginExecutor } from './stripe-plugin-executor';
import { CRMPluginExecutor } from './crm-plugin-executor';
import { SchedulingPluginExecutor } from './scheduling-plugin-executor';
import { PaymentsPluginExecutor } from './payments-plugin-executor';
import { WebsitePluginExecutor } from './website-plugin-executor';

const logger = createLogger({ module: 'PluginExecuter', service: 'plugin-system' });
let pluginExecuterInstance: PluginExecuterV2 | null = null;

// Type for plugin executor constructor
type PluginExecutorConstructor = new (
  userConnections: UserPluginConnections,
  pluginManager: PluginManagerV2
) => BasePluginExecutor;

export class PluginExecuterV2 {
  // Registry mapping plugin names to their executor classes
  private static executorRegistry: Record<string, PluginExecutorConstructor> = {
    'google-mail': GmailPluginExecutor,
    'google-drive': GoogleDrivePluginExecutor,
    'google-sheets': GoogleSheetsPluginExecutor,
    'google-docs': GoogleDocsPluginExecutor,
    'google-calendar': GoogleCalendarPluginExecutor,
    'slack': SlackPluginExecutor,
    'whatsapp-business': WhatsAppPluginExecutor,
    'hubspot': HubSpotPluginExecutor,
    'chatgpt-research': ChatGPTResearchPluginExecutor,
    'linkedin': LinkedInPluginExecutor,
    'airtable': AirtablePluginExecutor,
    'document-extractor': DocumentExtractorPluginExecutor,
    // INTERIM DUPLICATION - see the note on the `business-os` entry of PLUGIN_PROFILES
    // in lib/server/plugin-profile.ts.
    // `business-os` (BizQL-backed, discoverable) and the four internal plugins below
    // (repository-backed, hidden from discovery) are two surfaces over the same tables,
    // built in parallel and kept side by side on purpose. They have distinct consumers
    // and do not contend. Decision owed - see D9 / Q2-Q4 in
    // docs/requirements/BUSINESS_OS_REPORTS_MERGE_REQUIREMENT.md.
    'business-os': BusinessOsPluginExecutor,
    'notion': NotionPluginExecutor,
    'outlook': OutlookPluginExecutor,
    'onedrive': OneDrivePluginExecutor,
    'discord': DiscordPluginExecutor,
    'salesforce': SalesforcePluginExecutor,
    'meta-ads': MetaAdsPluginExecutor,
    'meta-insights': MetaInsightsPluginExecutor,
    'google-analytics': GoogleAnalyticsPluginExecutor,
    'google-business-profile': GoogleBusinessProfilePluginExecutor,
    'dropbox': DropboxPluginExecutor,
    'stripe': StripePluginExecutor,
    'crm': CRMPluginExecutor, // Internal (repository-backed) plugin — db_active access strategy
    'scheduling': SchedulingPluginExecutor, // Internal (repository-backed) plugin — db_active
    'payments': PaymentsPluginExecutor, // Internal (repository-backed) plugin — db_active
    'website': WebsitePluginExecutor, // Internal (repository-backed) plugin — db_active
    // Add new plugin executors here
  };

  private pluginInstances: Map<string, BasePluginExecutor> = new Map();
  public readonly pluginManager: PluginManagerV2;
  public readonly userConnections: UserPluginConnections;
  public static debug = process.env.NODE_ENV === 'development';
  private debug = process.env.NODE_ENV === 'development';
  private initialized = false;

  private constructor(userConnections: UserPluginConnections, pluginManager: PluginManagerV2) {
    this.userConnections = userConnections;
    this.pluginManager = pluginManager;
  }

  // Singleton factory for serverless functions
  static async getInstance(): Promise<PluginExecuterV2> {
    if (!pluginExecuterInstance) {
      const userConnections = UserPluginConnections.getInstance();
      const pluginManager = await PluginManagerV2.getInstance();
      pluginExecuterInstance = new PluginExecuterV2(userConnections, pluginManager);
      await pluginExecuterInstance.initialize();
    }
    return pluginExecuterInstance;
  }

  // Initialize plugin executer
  async initialize(): Promise<void> {
    if (this.initialized) {
      return;
    }

    // Plugin instances will be created lazily on-demand
    this.initialized = true;
  }

  // Unified execute method - routes to appropriate plugin executor
  async execute(
    userId: string,
    pluginName: string,
    actionName: string,
    parameters: any,
    /* The run this action belongs to, passed through to the executor unread.
       Optional: every existing caller is unchanged. Learning Loop Phase A 5a. */
    runContext?: PluginRunContext
  ): Promise<ExecutionResult> {
    // Profile gate first: a registered plugin outside the active profile is a
    // configuration choice, not a bug, so it gets its own stable non-throwing result
    // and never reaches executor construction or the execution log below.
    const notEnabledMessage = this.getNotEnabledMessage(pluginName);
    if (notEnabledMessage) {
      logger.warn(
        { userId, pluginKey: pluginName, profile: this.pluginManager.getActiveProfile().name, actionName },
        'Plugin not enabled in active profile'
      );
      return { success: false, error: 'plugin_not_enabled', message: notEnabledMessage };
    }

    logger.info({ userId, pluginName, actionName }, 'Executing plugin action');

    try {
      // Get or create the executor instance for this plugin
      const executor = this.getOrCreateExecutor(pluginName);

      // Execute the action using the executor
      const result = await executor.executeAction(userId, actionName, parameters || {}, runContext);

      return result;
    } catch (error: any) {
      logger.error({ err: error, pluginName, actionName }, 'Plugin execution error');

      return {
        success: false,
        error: 'execution_error',
        message: error.message || 'Unknown error occurred during execution'
      };
    }
  }

  // Returns the not-enabled message for a registered plugin outside the manager's
  // active profile, or null when the call should proceed. Unregistered keys return
  // null on purpose so they keep today's "executor not found" execution_error: that
  // one is a real bug, this one is a deployment choice. The manager's profile (not
  // the resolver) is used so executor and manager always agree on the loaded set.
  private getNotEnabledMessage(pluginName: string): string | null {
    // hasOwnProperty, not `in`, so prototype names like `constructor` don't count as registered.
    if (!Object.prototype.hasOwnProperty.call(PluginExecuterV2.executorRegistry, pluginName)) {
      return null;
    }
    const profile = this.pluginManager.getActiveProfile();
    if (profile.pluginKeys.includes(pluginName)) {
      return null;
    }
    return `Plugin '${pluginName}' is not enabled in the '${profile.name}' plugin profile`;
  }

  // Lazy instantiation: Get existing executor or create new one
  private getOrCreateExecutor(pluginName: string): BasePluginExecutor {
    // Check if we already have an instance
    if (this.pluginInstances.has(pluginName)) {
      return this.pluginInstances.get(pluginName)!;
    }

    // Look up executor class in registry
    const ExecutorClass = PluginExecuterV2.executorRegistry[pluginName];
    if (!ExecutorClass) {
      throw new Error(`Plugin executor not found for: ${pluginName}. Please ensure it's registered in PluginExecuterV2.executorRegistry`);
    }

    // Create new instance
    const executor = new ExecutorClass(this.userConnections, this.pluginManager);

    // Cache the instance
    this.pluginInstances.set(pluginName, executor);

    return executor;
  }

  /**
   * Fetch dynamic options for a plugin parameter
   * Used by fetch-options API for populating dynamic dropdowns
   */
  async fetchDynamicOptions(
    pluginName: string,
    fetchMethod: string,
    connection: any,
    options: { page?: number; limit?: number; [key: string]: any }
  ): Promise<{ value: string; label: string; description?: string; icon?: string; group?: string }[]> {
    // Same profile gate as execute(); this method's contract is throw-on-failure.
    const notEnabledMessage = this.getNotEnabledMessage(pluginName);
    if (notEnabledMessage) {
      logger.warn(
        { pluginKey: pluginName, profile: this.pluginManager.getActiveProfile().name },
        'Plugin not enabled in active profile'
      );
      throw new Error(notEnabledMessage);
    }

    const executor = this.getOrCreateExecutor(pluginName);

    // Check if the method exists on the executor
    if (typeof (executor as any)[fetchMethod] !== 'function') {
      throw new Error(`Method ${fetchMethod} not implemented in ${pluginName} executor`);
    }

    // Call the dynamic fetch method
    return await (executor as any)[fetchMethod](connection, options);
  }
}
