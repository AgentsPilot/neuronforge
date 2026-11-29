// lib/server/plugin-manager-v2.ts

import { UserPluginConnections } from './user-plugin-connections';
import { PluginDefinition, ActionDefinition, ValidationResult, RuleDefinition, ActionablePlugin, UserConnection, ActionRuleDefinition } from '@/lib/types/plugin-types'
import { PluginDefinitionContext } from '@/lib/types/plugin-definition-context'
import { isPluginDiscoverable } from '@/lib/plugins/plugin-visibility';
import { createLogger } from '@/lib/logger';
import { type PluginProfile, getPluginProfile, resolveActivePluginProfile } from '@/lib/server/plugin-profile';
import { platformOrigin } from '@/lib/utils/origins';
import * as fs from 'fs';
import * as path from 'path';

// Create logger instance for plugin manager
const logger = createLogger({ module: 'PluginManager', service: 'plugin-system' });

/**
 * The one definition placeholder that names the app's own address.
 *
 * It is resolved through `platformOrigin()`, never read raw (PROD-1c, SA D-6).
 * The raw value is wrong on a PR preview (unset, so the literal placeholder
 * reached the provider as the redirect URI) and on a preview that carries
 * production's value (a preview's OAuth would land on production). The
 * resolver answers both, and the client and the token exchange use the string
 * resolved here, so the three cannot disagree. Generic: no plugin is named.
 */
const APP_ADDRESS_PLACEHOLDER = 'NEXT_PUBLIC_APP_URL';

// Use globalThis to ensure singleton persists across module reloads (important for Next.js dev mode)
const globalForPluginManager = globalThis as unknown as {
  pluginManagerInstance: PluginManagerV2 | null;
  pluginManagerInitPromise: Promise<PluginManagerV2> | null;
};

export class PluginManagerV2 {
  private plugins: Map<string, PluginDefinition> = new Map();
  private userConnections: UserPluginConnections;
  // The plugin profile this instance loaded; set by initializeWithCorePlugins.
  private profile: PluginProfile | null = null;
  public static debug = process.env.NODE_ENV === 'development';
  private debug = process.env.NODE_ENV === 'development';
  public initialized = false;

  constructor(userConnections: UserPluginConnections) {
    this.userConnections = userConnections;
    logger.debug('PluginManagerV2 instance created');
  }

  // Singleton factory for serverless functions
  // Uses globalThis to persist across module reloads in Next.js dev mode
  // Also handles concurrent initialization to prevent race conditions
  static async getInstance(): Promise<PluginManagerV2> {
    // Return cached instance if available
    if (globalForPluginManager.pluginManagerInstance?.initialized) {
      return globalForPluginManager.pluginManagerInstance;
    }

    // If initialization is already in progress, wait for it
    if (globalForPluginManager.pluginManagerInitPromise) {
      return globalForPluginManager.pluginManagerInitPromise;
    }

    // Start initialization and cache the promise to prevent race conditions
    globalForPluginManager.pluginManagerInitPromise = (async () => {
      logger.debug('Creating new PluginManagerV2 instance for serverless function');

      const userConnections = UserPluginConnections.getInstance();
      const instance = new PluginManagerV2(userConnections);
      await instance.initializeWithCorePlugins();

      globalForPluginManager.pluginManagerInstance = instance;
      return instance;
    })();

    try {
      const instance = await globalForPluginManager.pluginManagerInitPromise;
      return instance;
    } finally {
      // Clear the promise after initialization completes (success or failure)
      globalForPluginManager.pluginManagerInitPromise = null;
    }
  }

  // Initialize plugin manager with core plugins (called once per cold start).
  // Production passes nothing, so the active profile comes from the resolver.
  // Tests may pass an explicit profile (requirement SA Q5-a); no env var involved.
  async initializeWithCorePlugins(profile: PluginProfile = resolveActivePluginProfile()): Promise<void> {
    if (this.initialized) {
      logger.debug('PluginManagerV2 already initialized, skipping');
      return;
    }

    this.profile = profile;
    await this.loadCorePlugins(profile);
    this.initialized = true;

    const loadedPluginKeys = [...this.plugins.keys()];
    // Skipped = everything outside the profile. These files are never read, so this
    // one summary line is the only place they appear in the logs.
    const skippedPluginKeys = getPluginProfile('all').pluginKeys.filter(key => !profile.pluginKeys.includes(key));
    logger.info({
      profile: profile.name,
      loadedPluginKeys,
      loadedCount: loadedPluginKeys.length,
      skippedPluginKeys,
      skippedCount: skippedPluginKeys.length,
    }, 'Plugin manager initialized');
  }

  /**
   * The plugin profile this instance loaded. Before initialization it returns the
   * profile the manager WILL load by default (the resolver's answer), so it is
   * truthful either way. It must never throw: PluginExecuterV2 calls it outside
   * execute()'s try/catch, and execute() must always resolve.
   */
  getActiveProfile(): PluginProfile {
    return this.profile ?? resolveActivePluginProfile();
  }

  // Load the profile's plugins from JSON files with environment variable substitution.
  // Plugins outside the profile are never read, parsed or env-substituted.
  private async loadCorePlugins(profile: PluginProfile): Promise<void> {
    logger.debug({ profile: profile.name }, 'Loading core plugins from filesystem');

    // Get the plugins directory path (relative to project root)
    const pluginsDir = path.join(process.cwd(), 'lib', 'plugins', 'definitions');

    for (const pluginName of profile.pluginKeys) {
      // A profile key with no file fails at readFileSync below and is logged once
      // by the catch (requirement FR10); the integrity test guards against typos.
      const fileName = `${pluginName}-plugin-v2.json`;
      try {
        const filePath = path.join(pluginsDir, fileName);

        logger.trace({ fileName, filePath }, 'Loading plugin file');

        // Read and parse JSON file
        const fileContent = fs.readFileSync(filePath, 'utf8');
        const pluginDefinition = JSON.parse(fileContent);

        // Process environment variables
        const processedDefinition = this.processEnvironmentVariables(pluginDefinition);

        // Validate plugin definition
        this.validatePluginDefinition(processedDefinition);

        // Load the plugin
        this.plugins.set(pluginName, processedDefinition);

        logger.trace({ pluginName }, 'Successfully loaded plugin');
      } catch (error) {
        logger.error({ err: error, fileName }, 'Failed to load plugin');
        // Continue loading other plugins even if one fails
      }
    }
  }

  // Process environment variables in plugin definition
  private processEnvironmentVariables(definition: any): any {
    logger.trace('Processing environment variables in plugin definition');

    const processed = JSON.parse(JSON.stringify(definition)); // Deep clone

    const replaceEnvVars = (obj: any): void => {
      for (const key in obj) {
        if (typeof obj[key] === 'string') {
          // Replace ${VAR_NAME} with process.env.VAR_NAME
          obj[key] = obj[key].replace(/\$\{([^}]+)\}/g, (match: string, varName: string) => {
            if (varName === APP_ADDRESS_PLACEHOLDER) {
              logger.trace({ varName }, 'Resolved the app address placeholder through the resolver');
              return platformOrigin();
            }
            const envValue = process.env[varName];
            if (!envValue) {
              logger.warn({ varName }, 'Environment variable not found, keeping placeholder');
              return match;
            }
            logger.trace({ varName }, 'Replaced environment variable');
            return envValue;
          });
        } else if (typeof obj[key] === 'object' && obj[key] !== null) {
          replaceEnvVars(obj[key]);
        }
      }
    };

    replaceEnvVars(processed);
    return processed;
  }

  // Get all available plugins in registry (static)
  getAvailablePlugins(): Record<string, PluginDefinition> {
    const result: Record<string, PluginDefinition> = {};
    for (const [name, definition] of this.plugins) {
      result[name] = definition;
    }
    return result;
  }

  /**
   * Get condensed plugin summaries for Stage 1 workflow generation
   * Returns ONLY essential information: name, description, action names, and OUTPUT FIELDS
   *
   * ✅ FIX: Now includes output schema field names so LLM doesn't guess
   * This prevents errors like {{step1.data.results}} when the actual field is {{step1.data.summary}}
   *
   * Token savings: ~65% reduction (was 73%, but output fields add ~50 tokens)
   * Full plugin definition: ~150 tokens each
   * Summary with output fields: ~50-60 tokens each
   */
  getPluginSummariesForStage1(connectedPlugins: string[]): Record<string, any> {
    logger.debug({ connectedPlugins, totalPlugins: this.plugins.size }, 'Getting plugin summaries for Stage 1');

    const summaries: Record<string, any> = {};

    for (const pluginKey of connectedPlugins) {
      const definition = this.plugins.get(pluginKey);
      if (!definition) {
        logger.warn({ pluginKey }, 'Plugin not found in registry, skipping');
        continue;
      }

      // Extract only essential information
      summaries[pluginKey] = {
        name: definition.plugin.name,
        description: definition.plugin.description,
        actions: Object.entries(definition.actions).map(([actionKey, actionDef]) => ({
          name: actionKey,
          description: actionDef.description,
          // Include ONLY required parameters with type hints
          required_params: (actionDef.parameters?.required || []).map((paramName: string) => {
            const paramSchema = actionDef.parameters?.properties?.[paramName];
            if (!paramSchema) return paramName;

            const type = paramSchema.type;
            // Add type hints for complex types
            if (type === 'array') {
              const itemType = paramSchema.items?.type;
              if (itemType === 'array') return `${paramName}:array<array>`; // 2D array
              if (itemType === 'object') return `${paramName}:array<object>`;
              return `${paramName}:array`;
            }
            if (type === 'object') return `${paramName}:object`;
            // For primitives, don't add type (too verbose)
            return paramName;
          }),
          // ✅ CRITICAL FIX: Include output field names WITH TYPE HINTS so LLM knows data structures
          // Compressed format: show top 3 fields with types + "+N" for remaining (68% token reduction)
          output_fields: actionDef.output_schema?.properties
            ? (() => {
                const props = actionDef.output_schema.properties;
                const allFieldNames = Object.keys(props);

                // Generate type hints for top 3 fields
                const fieldHints = allFieldNames.slice(0, 3).map((fieldName) => {
                  const schema = props[fieldName];
                  const type = schema.type;
                  const isArray = type === 'array';

                  if (!isArray) {
                    // Simple type: fieldName:type
                    return `${fieldName}:${type}`;
                  }

                  // Array type - detect structure
                  const itemSchema = schema.items;
                  if (!itemSchema) {
                    return `${fieldName}:array`;
                  }

                  // Check if it's a 2D array (array of arrays)
                  if (itemSchema.type === 'array') {
                    return `${fieldName}:array<array>`;  // 2D array like Google Sheets
                  }

                  // Check if it's an array of objects - show nested fields
                  if (itemSchema.type === 'object' || itemSchema.properties) {
                    const nestedFields = itemSchema.properties
                      ? Object.keys(itemSchema.properties).slice(0, 3).join(',')
                      : 'object';
                    return `${fieldName}:array<{${nestedFields}}>`;  // e.g., emails:array<{from,subject,body}>
                  }

                  // Array of primitives
                  return `${fieldName}:array<${itemSchema.type || 'any'}>`;
                });

                const remaining = allFieldNames.length - 3;
                return remaining > 0 ? [...fieldHints, `+${remaining}`] : fieldHints;
              })()
            : []
        }))
      };
    }

    logger.debug({ summaryCount: Object.keys(summaries).length }, 'Plugin summaries generated');
    return summaries;
  }

  // Get actionable system plugins (no OAuth required, auto-available for all users).
  // Discovery-scoped: `business_os` plugins are excluded unless the caller opts in via
  // `includeBusinessOs` (see docs/PLUGIN_VISIBILITY_SCOPING.md).
  getActionableSystemPlugins(
    userId: string,
    options: { includeBusinessOs?: boolean } = {}
  ): Record<string, ActionablePlugin> {
    const { includeBusinessOs = false } = options;
    const systemPlugins: Record<string, ActionablePlugin> = {};

    for (const [pluginKey, definition] of this.plugins.entries()) {
      // Check if this is a system plugin (and discoverable for this caller)
      if (definition.plugin.isSystem && isPluginDiscoverable(definition, includeBusinessOs)) {
        // Create a virtual connection for system plugins (no database record needed)
        systemPlugins[pluginKey] = {
          definition,
          connection: {
            user_id: userId,
            plugin_key: pluginKey,
            plugin_name: definition.plugin.displayName || definition.plugin.name,
            access_token: 'system', // Placeholder - not used by system plugins
            refresh_token: null,
            expires_at: null, // System plugins don't expire
            scope: null,
            username: 'System',
            email: null,
            profile_data: { isSystem: true },
            settings: {},
            status: 'active',
            id: `system-${userId}-${pluginKey}`,
            connected_at: new Date().toISOString(),
            updated_at: new Date().toISOString()
          }
        };
      }
    }

    return systemPlugins;
  }

  // Get all active plugin keys (including expired tokens) + system plugins
  // Use for: Showing users all their active services regardless of token status
  async getAllActivePluginKeys(
    userId: string,
    options: { includeBusinessOs?: boolean } = {}
  ): Promise<string[]> {
    // Get ALL active OAuth plugins (including those with expired tokens)
    const allActiveOAuthConnections = await this.userConnections.getAllActivePlugins(userId);
    const activeOAuthKeys = allActiveOAuthConnections.map(conn => conn.plugin_key);

    // Get system plugins (discovery-scoped)
    const systemPlugins = this.getActionableSystemPlugins(userId, options);
    const systemPluginKeys = Object.keys(systemPlugins);

    // Combine both (deduplicate in case of overlap)
    return [...new Set([...activeOAuthKeys, ...systemPluginKeys])];
  }
  
  // Get user's connected plugins (active status only, no token refresh - FAST)
  // Use for: UI display, status checks, listing connected services
  // @param userId - The user ID to get connected plugins for
  // @param options.includeSystemPlugins - Whether to include system plugins (default: true)
  async getConnectedPlugins(
    userId: string,
    options: { includeSystemPlugins?: boolean; includeBusinessOs?: boolean } = {}
  ): Promise<Record<string, ActionablePlugin>> {
    const { includeSystemPlugins = true, includeBusinessOs = false } = options;

    const actionablePlugins: Record<string, ActionablePlugin> = {};

    // Get connected plugin connections (simple query, no token operations)
    const connections = await this.userConnections.getConnectedPlugins(userId);

    // Build actionable plugins from connections
    for (const connection of connections) {
      const pluginKey = connection.plugin_key;
      const definition = this.plugins.get(pluginKey);

      if (!definition) {
        continue;
      }

      actionablePlugins[pluginKey] = {
        definition,
        connection
      };
    }

    // Add system plugins (no database connection required, always available)
    // Only if includeSystemPlugins is true (default)
    if (includeSystemPlugins) {
      const systemPlugins = this.getActionableSystemPlugins(userId, { includeBusinessOs });
      for (const [pluginKey, systemPlugin] of Object.entries(systemPlugins)) {
        // Only add if not already present (OAuth connection takes precedence)
        if (!actionablePlugins[pluginKey]) {
          actionablePlugins[pluginKey] = systemPlugin;
        }
      }
    }

    return actionablePlugins;
  }

  // Get plugins with expired tokens (active but need refresh)
  // Returns plugin keys that are active in DB but have expired tokens
  async getActiveExpiredPluginKeys(userId: string): Promise<string[]> {
    return (await this.getActiveExpiredPlugins(userId)).map(entry => entry.key);
  }

  /**
   * Expired connections, and whether each can get itself going again.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * EXPIRED IS NOT BROKEN, AND CONFLATING THEM ALERTS EVERY HOUR.
   *
   * A Google access token lives exactly ONE HOUR. `isTokenValid` is
   * `expires_at > now` and nothing more, so sixty minutes after any refresh
   * every Google connection this platform holds leaves the `connected` list
   * and lands here — with its refresh token still perfectly good, and the
   * executors still refreshing it on demand without anybody noticing.
   *
   * Measured on a live account: a Gmail connection written at 21:44 with
   * `expires_at` 22:44, `status: active`, a refresh token present, and the
   * readiness card telling the owner their connection had died and they must
   * reconnect it. Every hour. For a connection that worked.
   *
   * That is the specific way an alert becomes furniture: the page's own note
   * about scoping this list warns that a false amber line "teaches them the
   * amber line is noise and the next one gets skipped with it".
   *
   * So the fact a caller actually needs is not "is the access token past its
   * hour" but "is there anything the OWNER has to do about it". A connection
   * holding a refresh token needs nothing from them; one without it cannot
   * recover on its own and is genuinely dead. Both are still reported here —
   * the distinction is the caller's to use, and the footer's refresh button
   * wants the refreshable ones too.
   * ───────────────────────────────────────────────────────────────────────────
   */
  async getActiveExpiredPlugins(
    userId: string
  ): Promise<{ key: string; canRefresh: boolean }[]> {
    // Get all active connections (including expired)
    const allActive = await this.userConnections.getAllActivePlugins(userId);

    // Get valid connected plugins (expired filtered out)
    const validConnected = await this.userConnections.getConnectedPlugins(userId);
    const validKeys = new Set(validConnected.map(conn => conn.plugin_key));

    /*
     * A GRANT THE PROVIDER HAS REFUSED IS EXPIRED, whatever the clock says.
     *
     * `expires_at` can sit comfortably in the future while the grant behind it
     * is gone — revoked in the owner's Google account, or lapsed. Such a
     * connection passed `isTokenValid`, stayed off this list, and so never
     * reached the readiness line: the owner's agents failed and no surface
     * said why. `refresh_failed_at` is written by `refreshToken` when the
     * provider answers `invalid_grant`, and it is the only proof that exists.
     */
    const refusedGrant = (conn: { settings?: unknown }) =>
      Boolean((conn.settings as { refresh_failed_at?: string } | null)?.refresh_failed_at);

    // Find plugins that are active but not in valid list (meaning expired)
    return allActive
      .filter(conn => !validKeys.has(conn.plugin_key) || refusedGrant(conn))
      .map(conn => ({
        key: conn.plugin_key,
        /*
         * Presence only. Whether the grant is still honoured is a question
         * only Google can answer, and asking costs a network round trip per
         * connection on a status read — so a refresh token that has since
         * been revoked still reads as refreshable here. That failure has its
         * own surface: the refresh fails, the run dead-letters, and the agents
         * list reports the agent as stopped with what to do about it.
         */
        /*
         * PRESENCE WAS NEVER PROOF. A refresh token exists on a revoked grant
         * too, and `canRefresh: true` is what kept readiness silent while the
         * owner's agents failed. Once the provider has actually refused it,
         * the answer is no — and the readiness line asks the owner to
         * reconnect, which is now the only thing that helps.
         */
        canRefresh:
          Boolean((conn as { refresh_token?: string | null }).refresh_token) &&
          !refusedGrant(conn),
      }));
  }

  // Get user's executable plugins (with valid refreshed tokens - SLOW but READY)
  // Use for: Before actual plugin execution, ensuring tokens are valid
  async getExecutablePlugins(userId: string, options = { forceRefresh: false }): Promise<Record<string, ActionablePlugin>> {
    logger.debug({ userId, forceRefresh: options.forceRefresh }, 'Getting executable plugins');

    // Get ALL active plugins (including expired ones) so we can refresh them
    const allActiveConnections = await this.userConnections.getAllActivePlugins(userId);
    const executablePlugins: Record<string, ActionablePlugin> = {};

    // Process each connection to ensure token validity for execution
    for (const conn of allActiveConnections) {
      const pluginKey = conn.plugin_key;
      const definition = this.plugins.get(pluginKey);

      if (!definition) {
        logger.debug({ pluginKey }, 'Plugin connected but not in registry, skipping');
        continue;
      }

      // System plugins are always executable (no tokens needed)
      if (definition.plugin.isSystem) {
        executablePlugins[pluginKey] = {
          definition,
          connection: conn
        };
        logger.debug({ pluginKey }, 'System plugin is always executable');
        continue;
      }

      // Check if token is expired or needs refresh
      if (conn.expires_at) {
        const isExpired = !this.userConnections.isTokenValid(conn.expires_at);
        const shouldRefresh = options.forceRefresh ||
                             isExpired ||
                             this.userConnections.shouldRefreshToken(conn.expires_at, 5);

        if (shouldRefresh) {
          const minutesUntilExpiry = Math.floor((new Date(conn.expires_at).getTime() - Date.now()) / 60000);

          if (isExpired) {
            logger.info({
              pluginKey,
              minutesAgo: -minutesUntilExpiry
            }, 'Token EXPIRED, attempting refresh');
          } else {
            logger.info({
              pluginKey,
              minutesUntilExpiry
            }, 'Token expires soon, refreshing for execution');
          }

          // Get auth config for token refresh
          const authConfig = definition.plugin.auth_config;

          // Attempt to refresh the token
          const refreshedConnection = await this.userConnections.refreshToken(conn, authConfig);

          if (refreshedConnection) {
            logger.info({ pluginKey }, 'Token refresh success - plugin is now executable');
            executablePlugins[pluginKey] = {
              definition,
              connection: refreshedConnection
            };
          } else {
            logger.warn({ pluginKey }, 'Token refresh failed - user needs to reconnect, skipping from executable list');
            // Plugin not executable - skip it (handled gracefully)
          }
          continue;
        }
      }

      // Token is valid or doesn't expire - plugin is executable
      executablePlugins[pluginKey] = {
        definition,
        connection: conn
      };
      logger.debug({ pluginKey }, 'Plugin token is valid, executable');
    }

    logger.debug({
      executableCount: Object.keys(executablePlugins).length,
      totalActive: allActiveConnections.length
    }, 'Executable plugins retrieved');

    return executablePlugins;
  }

  /**
   * @deprecated Use getConnectedPlugins() for status checks or getExecutablePlugins() for execution
   * This method will be removed in v3.0
   *
   * Migration guide:
   * - For UI display / status checks: use getConnectedPlugins(userId)
   * - For plugin execution: use getExecutablePlugins(userId)
   */
  async getUserActionablePlugins(userId: string, options = { skipTokenRefresh: false }): Promise<Record<string, ActionablePlugin>> {
    logger.warn({
      userId,
      skipTokenRefresh: options.skipTokenRefresh
    }, 'DEPRECATED: getUserActionablePlugins() called - use getConnectedPlugins() or getExecutablePlugins()');

    // Redirect to new methods based on option
    if (options.skipTokenRefresh) {
      return this.getConnectedPlugins(userId);
    } else {
      return this.getExecutablePlugins(userId);
    }
  }

  // Get disconnected plugins (plugins available but not connected)
  // @param connectedKeys - Optional pre-fetched connected keys to avoid duplicate DB query
  async getDisconnectedPlugins(
    userId: string,
    connectedKeys?: string[]
  ): Promise<Record<string, { plugin: PluginDefinition; reason: string; auth_url: string }>> {
    const allPlugins = this.getAvailablePlugins();
    const availablePluginKeys = Object.keys(allPlugins);

    // Get disconnected plugin keys, passing connectedKeys if available to avoid duplicate query
    const disconnectedKeys = await this.userConnections.getDisconnectedPluginKeys(
      userId,
      availablePluginKeys,
      connectedKeys
    );

    const disconnectedPlugins: Record<string, { plugin: PluginDefinition; reason: string; auth_url: string }> = {};

    // Build the disconnected plugins object with definitions
    for (const pluginKey of disconnectedKeys) {
      const definition = allPlugins[pluginKey];
      if (definition) {
        // Skip system plugins (they're never "disconnected" - always available)
        if (definition.plugin.isSystem) {
          continue;
        }

        disconnectedPlugins[pluginKey] = {
          plugin: definition,
          reason: 'not_connected', // Simplified reason since we're just checking active status
          auth_url: definition.plugin.auth_config.auth_url
        };
      }
    }

    return disconnectedPlugins;
  }

  // Validate action parameters against plugin schema and rules
  validateActionParameters(pluginName: string, actionName: string, parameters: any): ValidationResult {
    logger.debug({ pluginName, actionName }, 'Validating action parameters');
    
    const plugin = this.plugins.get(pluginName);
    if (!plugin) {
      return {
        valid: false,
        errors: [`Plugin ${pluginName} not found`],
        confirmations_required: [],
        blocked: true,
        block_reason: `Plugin ${pluginName} not found`
      };
    }

    const action = plugin.actions[actionName];
    if (!action) {
      return {
        valid: false,
        errors: [`Action ${actionName} not found in plugin ${pluginName}`],
        confirmations_required: [],
        blocked: true,
        block_reason: `Action ${actionName} not found`
      };
    }

    // Validate parameters against JSON Schema
    const schemaErrors = this.validateParametersAgainstSchema(parameters, action.parameters);
    
    // Validate against plugin rules (rules may be undefined for some actions)
    const ruleValidation = action.rules
      ? this.validateRules(action.rules, parameters)
      : { blocked: false, confirmations: [], errors: [] };
    
    const result: ValidationResult = {
      valid: schemaErrors.length === 0 && !ruleValidation.blocked,
      errors: [...schemaErrors, ...ruleValidation.errors],
      confirmations_required: ruleValidation.confirmations,
      blocked: ruleValidation.blocked,
      block_reason: ruleValidation.block_reason
    };

    logger.debug({ pluginName, actionName, result }, 'Validation result');

    return result;
  }

  // Generate complete LLM context (actionable + available plugins)
  async generateLLMContext(userId: string): Promise<{
    connected_plugins: Record<string, any>;
    available_plugins: Record<string, any>;
  }> {
    logger.debug({ userId }, 'Generating LLM context');
    
    const actionablePlugins = await this.getUserActionablePlugins(userId);
    const disconnectedPlugins = await this.getDisconnectedPlugins(userId);
    
    // Format actionable plugins for LLM (can perform actions)
    const llmConnectedPlugins: Record<string, any> = {};
    for (const [pluginName, actionablePlugin] of Object.entries(actionablePlugins)) {
      llmConnectedPlugins[pluginName] = {
        name: actionablePlugin.definition.plugin.name,
        description: actionablePlugin.definition.plugin.description,
        context: actionablePlugin.definition.plugin.context,
        status: 'ready',
        actions: this.formatActionsForLLM(actionablePlugin.definition.actions)
      };
    }
    
    // Format available plugins for LLM (guidance only)
    const llmAvailablePlugins: Record<string, any> = {};
    for (const [pluginName, data] of Object.entries(disconnectedPlugins)) {
      llmAvailablePlugins[pluginName] = {
        name: data.plugin.plugin.name,
        description: data.plugin.plugin.description,
        reason: data.reason,
        auth_url: data.auth_url,
        message: `To use ${data.plugin.plugin.name}, please connect it in Settings → Connected Apps`
      };
    }

    const context = {
      connected_plugins: llmConnectedPlugins,
      available_plugins: llmAvailablePlugins
    };

    logger.debug({
      connectedCount: Object.keys(llmConnectedPlugins).length,
      availableCount: Object.keys(llmAvailablePlugins).length
    }, 'LLM context generated');

    return context;
  }

  // Generate a Skinny LLM context (actionable filtered plugins)
  async generateSkinnyLLMContextByPluginName(userId: string, filteredPlugins: string[], includeRules?: boolean, includeOutputGuidence?: boolean): Promise<Record<string, PluginDefinition>>
  {
    logger.debug({
      userId,
      filteredPlugins,
      includeRules,
      includeOutputGuidence
    }, 'Generating Skinny LLM context');

    // Format actionable plugins for LLM (can perform actions)
    const llmPluginsContext: Record<string, PluginDefinition> = {};
    for (const pluginName of filteredPlugins) {
      const pluginDef = this.getPluginDefinition(pluginName);
      if (!pluginDef) {
        logger.debug({ pluginName }, 'Plugin not found in registry, skipping');
        continue;
      }
      llmPluginsContext[pluginName] = pluginDef;
      if (!includeRules || !includeOutputGuidence) {
        for (const [actionName, action] of Object.entries(llmPluginsContext[pluginName].actions)) {
          if (!includeRules) {
            action.rules = {};
          }
          if (!includeOutputGuidence) {
            action.output_guidance = { success_description: "", common_errors: {} };
          }
        }
      }
    }
    logger.debug({ contextCount: Object.keys(llmPluginsContext).length }, 'Skinny LLM context generated');
    return llmPluginsContext;
  }

  // Get plugin definition by name
  getPluginDefinition(pluginName: string): PluginDefinition | undefined {
    return this.plugins.get(pluginName);
  }

  // Get all plugin names
  getAllPluginNames(): string[] {
    return Array.from(this.plugins.keys());
  }

  // Get all plugin definitions
  getAllPluginDefinitions(): Map<string, PluginDefinition> {
    return this.plugins;
  }

  // Get action definition
  getActionDefinition(pluginName: string, actionName: string): ActionDefinition | undefined {
    const plugin = this.plugins.get(pluginName);
    return plugin?.actions[actionName];
  }

  // Get output guidance for action
  getOutputGuidance(pluginName: string, actionName: string): { success_description: string; sample_output?: any; common_errors: Record<string, string> } | undefined {
    const action = this.getActionDefinition(pluginName, actionName);
    return action?.output_guidance;
  }

  // Convert connected plugins to PluginDefinitionContext array
  convertToPluginDefinitionContext(connectedPlugins: Record<string, ActionablePlugin>): PluginDefinitionContext[] {    
    return Object.values(connectedPlugins).map(p => new PluginDefinitionContext(p.definition));
  }

  // Get multiple plugin definition by name
  getPluginsDefinitionContext(plugins: string[]): PluginDefinitionContext[] {    
    const pluginsDefs: PluginDefinitionContext[] = [];
    for (const name of plugins) {
      const def = this.getPluginDefinition(name);
      if (def) {
        pluginsDefs.push(new PluginDefinitionContext(def));
      }  
    }
    return pluginsDefs;
  }

  // Get plugin Display Name by name
  getPluginDisplayName(pluginName: string): string {
    logger.debug({ pluginName }, 'Getting plugin display name');
    const plugin = this.getPluginDefinition(pluginName);
    return plugin?.plugin.displayName || plugin?.plugin.label || pluginName;
  }

  // Private helper methods

  // Validate plugin definition structure
  private validatePluginDefinition(definition: PluginDefinition): void {
    logger.trace('Validating plugin definition structure');
    
    if (!definition.plugin?.name) {
      throw new Error('Plugin definition missing required field: plugin.name');
    }

    // Access gating may be declared either via a full OAuth `auth_config` (external plugins) or
    // an explicit `access_strategy` (internal / repository-backed plugins, which carry only a
    // minimal internal auth_config stub). Require at least one so every plugin has a resolvable
    // gate; existing external plugins are unaffected since they still declare auth_config.
    if (!definition.plugin?.auth_config && !definition.plugin?.access_strategy) {
      throw new Error('Plugin definition must declare either plugin.auth_config or plugin.access_strategy');
    }

    // A `db_active` internal plugin runs on the non-OAuth execution rail (no DB connection),
    // which is only reached when the plugin is a system plugin.
    if (definition.plugin?.access_strategy?.type === 'db_active' && !definition.plugin?.isSystem) {
      throw new Error('Plugin with access_strategy "db_active" must set plugin.isSystem = true');
    }

    if (!definition.actions || Object.keys(definition.actions).length === 0) {
      throw new Error('Plugin definition must have at least one action');
    }
    
    // Validate each action has required fields
    for (const [actionName, action] of Object.entries(definition.actions)) {
      if (!action.description || !action.parameters || !action.output_guidance) {
        throw new Error(`Action ${actionName} missing required fields`);
      }
    }

    logger.trace('Plugin definition validation passed');
  }

  // Validate parameters against JSON Schema
  private validateParametersAgainstSchema(parameters: any, schema: any): string[] {
    logger.debug('Validating parameters against schema');

    const errors: string[] = [];
    
    // Check required fields
    if (schema.required) {
      for (const required of schema.required) {
        if (!parameters || parameters[required] === undefined || parameters[required] === null) {
          errors.push(`Missing required parameter: ${required}`);
        }
      }
    }
    
    // Basic type checking for properties
    if (schema.properties && parameters) {
      for (const [key, value] of Object.entries(parameters)) {
        const propSchema = schema.properties[key];
        if (propSchema && propSchema.type) {
          const actualType = typeof value;
          const expectedType = propSchema.type;
          
          if (expectedType === 'array' && !Array.isArray(value)) {
            errors.push(`Parameter ${key} should be array, got ${actualType}`);
          } else if (expectedType === 'object' && (actualType !== 'object' || Array.isArray(value) || value === null)) {
            errors.push(`Parameter ${key} should be object, got ${actualType}`);
          } else if (expectedType === 'integer') {
            // In JavaScript, integers are numbers - check if it's a number and is an integer
            if (actualType !== 'number') {
              errors.push(`Parameter ${key} should be integer, got ${actualType}`);
            } else if (!Number.isInteger(value)) {
              errors.push(`Parameter ${key} should be integer, got decimal number`);
            }
          } else if (expectedType === 'number' && actualType !== 'number') {
            errors.push(`Parameter ${key} should be number, got ${actualType}`);
          } else if (expectedType === 'string' && actualType !== 'string') {
            errors.push(`Parameter ${key} should be string, got ${actualType}`);
          } else if (expectedType === 'boolean' && actualType !== 'boolean') {
            errors.push(`Parameter ${key} should be boolean, got ${actualType}`);
          }
        }
      }
    }

    logger.debug({ errorCount: errors.length }, 'Schema validation complete');

    return errors;
  }

  // Validate rules against parameters
  private validateRules(rules: ActionRuleDefinition, parameters: any): {
    blocked: boolean;
    block_reason?: string;
    confirmations: string[];
    errors: string[];
  } {
    logger.debug('Validating rules');
    
    const result = {
      blocked: false,
      block_reason: "",
      confirmations: [] as string[],
      errors: [] as string[]
    };
    
    // Extract values for rule evaluation
    const ruleContext = this.extractRuleContext(parameters);
    
    // Check limit rules (blocking)
    if (rules.limits) {
      for (const [ruleName, rule] of Object.entries(rules.limits)) {
        if (this.evaluateCondition(rule.condition, ruleContext)) {
          result.blocked = true;
          result.block_reason = rule.message;
          logger.debug({ ruleName, message: rule.message }, 'Rule blocked action');
          break;
        }
      }
    }

    // Check confirmation rules
    if (rules.confirmations && !result.blocked) {
      for (const [ruleName, rule] of Object.entries(rules.confirmations)) {
        if (this.evaluateCondition(rule.condition, ruleContext)) {
          result.confirmations.push(rule.message);
          logger.debug({ ruleName, message: rule.message }, 'Rule requires confirmation');
        }
      }
    }

    return result;
  }

  // Extract values from parameters for rule evaluation
  private extractRuleContext(parameters: any): Record<string, any> {
    logger.debug('Extracting rule context from parameters');
    
    const context: Record<string, any> = {};
    
    // Extract recipient count
    if (parameters.recipients) {
      const to = parameters.recipients.to || [];
      const cc = parameters.recipients.cc || [];
      const bcc = parameters.recipients.bcc || [];
      context.total_recipients = to.length + cc.length + bcc.length;
      
      // Check for external domains (simplified - replace with actual domain logic)
      context.has_external_recipients = [...to, ...cc, ...bcc].some((email: string) => 
        email && typeof email === 'string' && !email.includes('@yourdomain.com')
      );
    }
    
    // Extract subject length
    if (parameters.content?.subject) {
      context.subject = parameters.content.subject;
      context.subject_length = parameters.content.subject.length;
    }

    logger.debug({ context }, 'Rule context extracted');

    return context;
  }

  // Simple condition evaluation (supports basic comparisons)
  private evaluateCondition(condition: string, context: Record<string, any>): boolean {
    logger.debug({ condition }, 'Evaluating condition');
    
    try {
      // Simple regex-based condition parsing
      const match = condition.match(/(\w+)\s*(>|<|==|!=|>=|<=)\s*(\w+)/);

      if (!match) {
        logger.debug('Could not parse condition');
        return false;
      }

      const [, variable, operator, value] = match;
      const contextValue = context[variable];
      const compareValue = isNaN(Number(value)) ? value : Number(value);

      let result = false;

      switch (operator) {
        case '>':
          result = contextValue > compareValue;
          break;
        case '<':
          result = contextValue < compareValue;
          break;
        case '>=':
          result = contextValue >= compareValue;
          break;
        case '<=':
          result = contextValue <= compareValue;
          break;
        case '==':
          result = contextValue == compareValue;
          break;
        case '!=':
          result = contextValue != compareValue;
          break;
      }

      logger.debug({
        condition,
        result,
        contextValue,
        operator,
        compareValue
      }, 'Condition evaluated');

      return result;
    } catch (error) {
      logger.debug({ err: error, condition }, 'Error evaluating condition');
      return false;
    }
  }

  // Format actions for LLM consumption
  private formatActionsForLLM(actions: Record<string, ActionDefinition>): Record<string, any> {
    logger.debug('Formatting actions for LLM');

    const formatted: Record<string, any> = {};

    for (const [actionName, action] of Object.entries(actions)) {
      formatted[actionName] = {
        description: action.description,
        usage_context: action.usage_context,
        parameters: action.parameters,
        rules: action.rules,
        output_schema: action.output_schema,
        output_guidance: action.output_guidance
      };
    }

    return formatted;
  }

  /**
   * Check if a plugin action is idempotent
   * @param pluginKey - Plugin identifier (e.g., 'google-drive')
   * @param actionName - Action name (e.g., 'create_folder')
   * @returns true if action is idempotent, false otherwise, undefined if not found
   */
  isIdempotent(pluginKey: string, actionName: string): boolean | undefined {
    const plugin = this.plugins.get(pluginKey);
    if (!plugin) {
      logger.warn({ pluginKey }, 'Plugin not found for idempotency check');
      return undefined;
    }

    const action = plugin.actions[actionName];
    if (!action) {
      logger.warn({ pluginKey, actionName }, 'Action not found for idempotency check');
      return undefined;
    }

    return action.idempotent;
  }

  /**
   * Get idempotent alternative for a non-idempotent action
   * @param pluginKey - Plugin identifier (e.g., 'google-drive')
   * @param actionName - Action name (e.g., 'create_folder')
   * @returns Alternative action name if available, null otherwise
   *
   * @example
   * // Returns 'get_or_create_folder'
   * manager.getIdempotentAlternative('google-drive', 'create_folder');
   */
  getIdempotentAlternative(pluginKey: string, actionName: string): string | null {
    const plugin = this.plugins.get(pluginKey);
    if (!plugin) {
      logger.warn({ pluginKey }, 'Plugin not found for idempotent alternative lookup');
      return null;
    }

    const action = plugin.actions[actionName];
    if (!action) {
      logger.warn({ pluginKey, actionName }, 'Action not found for idempotent alternative lookup');
      return null;
    }

    return action.idempotent_alternative || null;
  }

  /**
   * Get all non-idempotent actions for a plugin
   * Useful for compiler to warn about unsafe operations
   * @param pluginKey - Plugin identifier
   * @returns Array of non-idempotent action names
   */
  getNonIdempotentActions(pluginKey: string): string[] {
    const plugin = this.plugins.get(pluginKey);
    if (!plugin) {
      logger.warn({ pluginKey }, 'Plugin not found for non-idempotent actions lookup');
      return [];
    }

    return Object.entries(plugin.actions)
      .filter(([_, action]) => action.idempotent === false)
      .map(([actionName, _]) => actionName);
  }

  /**
   * Get idempotency metadata for all actions in a plugin
   * @param pluginKey - Plugin identifier
   * @returns Map of action name to idempotency info
   */
  getIdempotencyMetadata(pluginKey: string): Record<string, { idempotent: boolean; alternative?: string }> | null {
    const plugin = this.plugins.get(pluginKey);
    if (!plugin) {
      logger.warn({ pluginKey }, 'Plugin not found for idempotency metadata lookup');
      return null;
    }

    const metadata: Record<string, { idempotent: boolean; alternative?: string }> = {};

    for (const [actionName, action] of Object.entries(plugin.actions)) {
      metadata[actionName] = {
        idempotent: action.idempotent ?? true, // Default to true for safety
        ...(action.idempotent_alternative && { alternative: action.idempotent_alternative })
      };
    }

    return metadata;
  }
}

// Default export for dynamic imports
export default PluginManagerV2;