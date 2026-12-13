/**
 * TokenBudgetManager
 *
 * Manages token budget allocation and tracking for workflow executions
 * Key responsibilities:
 * - Allocate budgets per step based on intent and agent AIS scores
 * - Track token usage in real-time
 * - Enforce budget constraints
 * - Provide overage handling
 *
 * Integrates with:
 * - IntentClassifier (for intent-based budgets)
 * - AIS system (agent-level complexity scores)
 * - Database configuration (all budgets configurable via admin UI)
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  TokenBudget,
  BudgetConstraints,
  BudgetAllocationStrategy,
  IntentType,
  IntentClassification,
  ITokenBudgetManager,
  OrchestrationConfigKey,
} from './types';
import { BudgetExceededError } from './types';
import { TokenBudgetPredictor } from './TokenBudgetPredictor';
import { createLogger } from '@/lib/logger';
import { numberOrDefault } from '@/lib/utils/numberOrDefault';

const logger = createLogger({ service: 'TokenBudgetManager' });

export class TokenBudgetManager implements ITokenBudgetManager {
  private supabase: SupabaseClient;
  private budgets: Map<string, TokenBudget> = new Map();
  private constraints: BudgetConstraints | null = null;
  private intentBudgets: Map<IntentType, number> | null = null;
  private predictor: TokenBudgetPredictor;

  constructor(supabaseClient: SupabaseClient) {
    this.supabase = supabaseClient;
    this.predictor = new TokenBudgetPredictor(supabaseClient);
  }

  /**
   * Allocate budgets for all workflow steps
   * Uses agent AIS scores and intent classifications
   */
  async allocateBudget(
    workflow: any,
    intents: IntentClassification[],
    agentAIS?: { creation_score: number; execution_score: number; combined_score: number }
  ): Promise<Map<string, TokenBudget>> {
    const startTime = Date.now();

    try {
      // Load configuration
      await this.loadConfiguration();

      // Get workflow steps
      const steps = workflow.workflow_steps || workflow.steps || [];

      if (steps.length !== intents.length) {
        throw new Error(
          `Step count (${steps.length}) does not match intent count (${intents.length})`
        );
      }

      // Get allocation strategy
      const strategy = this.constraints!.allowOverage
        ? await this.getAllocationStrategy()
        : 'proportional';

      logger.info({ stepCount: steps.length, strategy }, 'Allocating token budget');

      // Calculate budgets based on strategy
      const budgets = await this.calculateBudgets(
        steps,
        intents,
        strategy,
        agentAIS
      );

      // Validate total budget doesn't exceed workflow limit
      const totalAllocated = Array.from(budgets.values()).reduce(
        (sum, budget) => sum + budget.allocated,
        0
      );

      if (totalAllocated > this.constraints!.maxTokensPerWorkflow) {
        logger.warn(
          { totalAllocated, maxTokensPerWorkflow: this.constraints!.maxTokensPerWorkflow },
          'Total allocated exceeds workflow limit, scaling down'
        );
        this.scaleDownBudgets(budgets, this.constraints!.maxTokensPerWorkflow);
      }

      // Store budgets
      this.budgets = budgets;

      const elapsed = Date.now() - startTime;
      logger.info({ totalAllocated, stepCount: steps.length, elapsedMs: elapsed }, 'Token budget allocated');

      return budgets;
    } catch (error) {
      logger.error({ err: error }, 'Budget allocation error');
      throw error;
    }
  }

  /**
   * Track token usage for a step
   */
  async trackUsage(stepId: string, tokensUsed: number): Promise<void> {
    const budget = this.budgets.get(stepId);

    if (!budget) {
      logger.warn({ stepId }, 'No budget found for step, skipping tracking');
      return;
    }

    // Update budget
    budget.used += tokensUsed;
    budget.remaining = Math.max(0, budget.allocated - budget.used);

    // Check for overage
    if (budget.used > budget.allocated && !budget.overageAllowed) {
      logger.warn({ stepId, used: budget.used, allocated: budget.allocated }, 'Budget exceeded for step');
    }

    logger.debug(
      { stepId, used: budget.used, allocated: budget.allocated, remaining: budget.remaining },
      'Step token usage tracked'
    );
  }

  /**
   * Check if a step has sufficient budget
   */
  async checkBudget(stepId: string, requiredTokens: number): Promise<boolean> {
    const budget = this.budgets.get(stepId);

    if (!budget) {
      logger.warn({ stepId }, 'No budget found for step, allowing by default');
      return true;
    }

    // If overage allowed, check against overage limit
    if (budget.overageAllowed && budget.overageLimit) {
      const maxAllowed = budget.allocated + budget.overageLimit;
      return budget.used + requiredTokens <= maxAllowed;
    }

    // Otherwise, check against allocated budget
    return budget.used + requiredTokens <= budget.allocated;
  }

  /**
   * Get budget status for a step
   */
  async getBudgetStatus(stepId: string): Promise<TokenBudget> {
    const budget = this.budgets.get(stepId);

    if (!budget) {
      throw new Error(`No budget found for step ${stepId}`);
    }

    return { ...budget }; // Return copy
  }

  /**
   * Get total budget summary
   */
  getTotalBudgetSummary(): {
    totalAllocated: number;
    totalUsed: number;
    totalRemaining: number;
    totalCompressed: number;
    utilizationRate: number;
  } {
    const budgets = Array.from(this.budgets.values());

    const totalAllocated = budgets.reduce((sum, b) => sum + b.allocated, 0);
    const totalUsed = budgets.reduce((sum, b) => sum + b.used, 0);
    const totalRemaining = budgets.reduce((sum, b) => sum + b.remaining, 0);
    const totalCompressed = budgets.reduce((sum, b) => sum + b.compressed, 0);
    const utilizationRate = totalAllocated > 0 ? totalUsed / totalAllocated : 0;

    return {
      totalAllocated,
      totalUsed,
      totalRemaining,
      totalCompressed,
      utilizationRate,
    };
  }

  /**
   * Record compressed tokens (tokens saved via compression)
   */
  recordCompression(stepId: string, tokensSaved: number): void {
    const budget = this.budgets.get(stepId);

    if (!budget) {
      logger.warn({ stepId }, 'No budget found for step, skipping compression record');
      return;
    }

    budget.compressed += tokensSaved;
    logger.debug({ stepId, tokensSaved, totalSaved: budget.compressed }, 'Tokens saved via compression');
  }

  /**
   * Load configuration from database
   */
  private async loadConfiguration(): Promise<void> {
    // Load constraints
    if (!this.constraints) {
      this.constraints = await this.loadBudgetConstraints();
    }

    // Load intent budgets
    if (!this.intentBudgets) {
      this.intentBudgets = await this.loadIntentBudgets();
    }
  }

  /**
   * Load budget constraints from database
   */
  private async loadBudgetConstraints(): Promise<BudgetConstraints> {
    try {
      const { data, error } = await this.supabase
        .from('system_settings_config')
        .select('key, value')
        .in('key', [
          'orchestration_max_tokens_per_step',
          'orchestration_max_tokens_per_workflow',
          'orchestration_budget_overage_allowed',
          'orchestration_budget_overage_threshold',
          'token_budget_critical_step_multiplier',
        ]);

      if (error) {
        logger.warn({ err: error }, 'Error loading budget constraints, using defaults');
        return this.getDefaultConstraints();
      }

      const config: Record<string, any> = {};
      data?.forEach((row) => {
        config[row.key] = row.value;
      });

      // A stored 0 is 0; only a missing or unparseable value takes the
      // default. `|| '4000'` kept "0" (a truthy string) but replaced a jsonb
      // number 0, and let "abc" through as NaN. See lib/utils/numberOrDefault.ts.
      return {
        maxTokensPerStep: numberOrDefault(parseInt(config['orchestration_max_tokens_per_step']), 4000),
        maxTokensPerWorkflow: numberOrDefault(parseInt(config['orchestration_max_tokens_per_workflow']), 20000),
        allowOverage:
          config['orchestration_budget_overage_allowed'] === true,
        overageThreshold: numberOrDefault(parseFloat(config['orchestration_budget_overage_threshold']), 1.2),
        criticalStepMultiplier: numberOrDefault(parseFloat(config['token_budget_critical_step_multiplier']), 1.5),
      };
    } catch (error) {
      logger.error({ err: error }, 'Error loading budget constraints, using defaults');
      return this.getDefaultConstraints();
    }
  }

  /**
   * Load intent-specific budgets from database
   */
  private async loadIntentBudgets(): Promise<Map<IntentType, number>> {
    try {
      const intentTypes: IntentType[] = [
        'extract',
        'summarize',
        'generate',
        'validate',
        'send',
        'transform',
        'conditional',
        'aggregate',
        'filter',
        'enrich',
      ];

      const configKeys = intentTypes.map(
        (intent) => `orchestration_token_budget_${intent}`
      );

      const { data, error } = await this.supabase
        .from('system_settings_config')
        .select('key, value')
        .in('key', configKeys);

      if (error) {
        logger.warn({ err: error }, 'Error loading intent budgets, using defaults');
        return this.getDefaultIntentBudgets();
      }

      const budgets = new Map<IntentType, number>();
      const defaults = this.getDefaultIntentBudgets();

      // Parse configuration. A stored 0 is kept; an unparseable value takes
      // the intent's default instead of becoming NaN.
      data?.forEach((row) => {
        const intent = row.key.replace(
          'orchestration_token_budget_',
          ''
        ) as IntentType;
        const fallback = defaults.get(intent);
        if (fallback === undefined) return; // not one of the intents asked for
        budgets.set(intent, numberOrDefault(parseInt(row.value), fallback));
      });

      // Fill in missing intents with defaults
      intentTypes.forEach((intent) => {
        if (!budgets.has(intent)) {
          budgets.set(intent, defaults.get(intent)!);
        }
      });

      return budgets;
    } catch (error) {
      logger.error({ err: error }, 'Error loading intent budgets, using defaults');
      return this.getDefaultIntentBudgets();
    }
  }

  /**
   * Get allocation strategy from database
   */
  private async getAllocationStrategy(): Promise<BudgetAllocationStrategy> {
    try {
      const { data, error } = await this.supabase
        .from('system_settings_config')
        .select('value')
        .eq('key', 'orchestration_budget_allocation_strategy')
        .single();

      if (error || !data) {
        return 'proportional';
      }

      const strategy = data.value as BudgetAllocationStrategy;
      const validStrategies: BudgetAllocationStrategy[] = [
        'equal',
        'proportional',
        'adaptive',
        'priority',
        'predictive',
      ];

      return validStrategies.includes(strategy) ? strategy : 'proportional';
    } catch (error) {
      logger.error({ err: error }, 'Error loading allocation strategy, using proportional');
      return 'proportional';
    }
  }

  /**
   * Calculate budgets based on strategy
   */
  private async calculateBudgets(
    steps: any[],
    intents: IntentClassification[],
    strategy: BudgetAllocationStrategy,
    agentAIS?: { creation_score: number; execution_score: number; combined_score: number }
  ): Promise<Map<string, TokenBudget>> {
    const budgets = new Map<string, TokenBudget>();

    switch (strategy) {
      case 'equal':
        return this.calculateEqualBudgets(steps, intents);
      case 'proportional':
        return this.calculateProportionalBudgets(steps, intents, agentAIS);
      case 'adaptive':
        return this.calculateAdaptiveBudgets(steps, intents, agentAIS);
      case 'priority':
        return this.calculatePriorityBudgets(steps, intents, agentAIS);
      case 'predictive':
        return this.calculatePredictiveBudgets(steps, intents, agentAIS);
      default:
        return this.calculateProportionalBudgets(steps, intents, agentAIS);
    }
  }

  /**
   * Equal budget allocation - same budget for all steps
   */
  private calculateEqualBudgets(
    steps: any[],
    intents: IntentClassification[]
  ): Map<string, TokenBudget> {
    const budgets = new Map<string, TokenBudget>();
    const budgetPerStep = Math.floor(
      this.constraints!.maxTokensPerWorkflow / steps.length
    );

    steps.forEach((step, index) => {
      const stepId = step.id || step.step_id || `step_${index}`;
      budgets.set(stepId, {
        allocated: Math.min(budgetPerStep, this.constraints!.maxTokensPerStep),
        used: 0,
        remaining: budgetPerStep,
        compressed: 0,
        overageAllowed: this.constraints!.allowOverage,
        overageLimit: Math.floor(budgetPerStep * (this.constraints!.overageThreshold - 1)),
      });
    });

    return budgets;
  }

  /**
   * Proportional budget allocation - based on intent types
   */
  private calculateProportionalBudgets(
    steps: any[],
    intents: IntentClassification[],
    agentAIS?: { creation_score: number; execution_score: number; combined_score: number }
  ): Map<string, TokenBudget> {
    const budgets = new Map<string, TokenBudget>();

    // Calculate total baseline budget needed
    let totalBaseline = 0;
    const stepBaselines: number[] = [];

    steps.forEach((step, index) => {
      const intent = intents[index].intent;
      const baseline = this.intentBudgets!.get(intent) || 1000;
      stepBaselines.push(baseline);
      totalBaseline += baseline;
    });

    // Apply AIS multiplier if available
    let aisMultiplier = 1.0;
    if (agentAIS) {
      // Higher combined_score = more complex agent = need more tokens
      // Scale from 1.0 (score 0) to 1.5 (score 10)
      aisMultiplier = 1.0 + (agentAIS.combined_score / 10) * 0.5;
    }

    // Allocate proportionally
    steps.forEach((step, index) => {
      const stepId = step.id || step.step_id || `step_${index}`;
      const baseline = stepBaselines[index];
      const proportion = baseline / totalBaseline;
      const allocated = Math.floor(
        this.constraints!.maxTokensPerWorkflow * proportion * aisMultiplier
      );

      const finalAllocated = Math.min(
        allocated,
        this.constraints!.maxTokensPerStep
      );

      budgets.set(stepId, {
        allocated: finalAllocated,
        used: 0,
        remaining: finalAllocated,
        compressed: 0,
        overageAllowed: this.constraints!.allowOverage,
        overageLimit: Math.floor(
          finalAllocated * (this.constraints!.overageThreshold - 1)
        ),
      });
    });

    return budgets;
  }

  /**
   * Adaptive budget allocation - based on execution history
   * TODO: Implement learning from past executions
   */
  private async calculateAdaptiveBudgets(
    steps: any[],
    intents: IntentClassification[],
    agentAIS?: { creation_score: number; execution_score: number; combined_score: number }
  ): Promise<Map<string, TokenBudget>> {
    // For now, fall back to proportional
    // In Phase 2, we'll add learning from execution history
    logger.debug('Adaptive strategy not fully implemented, using proportional');
    return this.calculateProportionalBudgets(steps, intents, agentAIS);
  }

  /**
   * Predictive budget allocation - uses historical data for optimal allocation
   * Phase 1 Implementation: Token Budget Prediction
   *
   * Queries historical token usage for similar steps and allocates budget
   * with 95% confidence (μ + 2σ), reducing waste from 40% to 5%.
   *
   * Falls back to proportional strategy if insufficient historical data.
   */
  private async calculatePredictiveBudgets(
    steps: any[],
    intents: IntentClassification[],
    agentAIS?: { creation_score: number; execution_score: number; combined_score: number }
  ): Promise<Map<string, TokenBudget>> {
    logger.debug('Using predictive budget allocation strategy');

    const budgets = new Map<string, TokenBudget>();
    const predictions: Array<{
      stepId: string;
      stepIndex: number;
      prediction: any;
      intent: IntentType;
    }> = [];

    let totalPredicted = 0;

    // Step 1: Get predictions for all steps
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      const stepId = step.id || step.step_id || `step_${i}`;
      const intent = intents[i].intent;

      // For prediction, we need tier and complexity score
      // These might come from step metadata or need to be estimated
      const tier = step.tier || step.selected_tier || 'balanced';
      const complexityScore = step.complexity_score || agentAIS?.combined_score || 5.0;

      const prediction = await this.predictor.predict(
        intent, // Use intent as step type
        tier,
        complexityScore
      );

      predictions.push({ stepId, stepIndex: i, prediction, intent });

      if (prediction) {
        totalPredicted += prediction.budget;
      }
    }

    // Step 2: Check if we have enough predictions
    const validPredictions = predictions.filter(p => p.prediction !== null);
    const coverageRatio = validPredictions.length / predictions.length;

    logger.debug(
      { predicted: validPredictions.length, total: predictions.length, coverageRatio },
      'Prediction coverage'
    );

    // Step 3: If coverage is low (<50%), fallback to proportional
    if (coverageRatio < 0.5) {
      logger.info({ coverageRatio }, 'Insufficient prediction coverage, falling back to proportional strategy');
      return this.calculateProportionalBudgets(steps, intents, agentAIS);
    }

    // Step 4: Calculate proportional budgets for comparison (for metrics)
    const proportionalBudgets = this.calculateProportionalBudgets(steps, intents, agentAIS);

    // Step 5: Allocate based on predictions
    const remainingBudget = Math.max(0, this.constraints!.maxTokensPerWorkflow - totalPredicted);
    const unpredictedCount = predictions.filter(p => p.prediction === null).length;
    const fallbackBudgetPerStep = unpredictedCount > 0
      ? Math.max(500, Math.floor(remainingBudget / unpredictedCount))
      : 0;

    for (const { stepId, prediction, intent } of predictions) {
      let allocated: number;
      let source: string;

      if (prediction) {
        // Use predicted budget
        allocated = Math.min(prediction.budget, this.constraints!.maxTokensPerStep);
        source = 'prediction';

        logger.debug(
          { stepId, intent, allocated, confidence: prediction.confidence, sampleSize: prediction.sampleSize },
          'Step budget from prediction'
        );
      } else {
        // Fallback: Use proportional allocation
        allocated = fallbackBudgetPerStep;
        source = 'fallback';

        logger.debug({ stepId, intent, allocated }, 'Step budget from fallback (insufficient data)');
      }

      // Get proportional budget for comparison
      const proportionalBudget = proportionalBudgets.get(stepId);

      budgets.set(stepId, {
        allocated,
        used: 0,
        remaining: allocated,
        compressed: 0,
        overageAllowed: this.constraints!.allowOverage,
        overageLimit: Math.floor(allocated * (this.constraints!.overageThreshold - 1)),
      });

      // TODO: Store metadata for tracking (will be added to execution metadata)
      // metadata: {
      //   budget_strategy: 'predictive',
      //   prediction_source: source,
      //   predicted_budget: prediction?.budget || null,
      //   proportional_budget: proportionalBudget?.allocated || null,
      //   confidence: prediction?.confidence || null,
      //   sample_size: prediction?.sampleSize || null,
      // }
    }

    const totalAllocated = Array.from(budgets.values()).reduce((sum, b) => sum + b.allocated, 0);

    logger.info(
      { predicted: validPredictions.length, total: predictions.length, totalAllocated },
      'Predictive allocation complete'
    );

    return budgets;
  }

  /**
   * Priority-based budget allocation
   * Allocates more to critical steps
   */
  private calculatePriorityBudgets(
    steps: any[],
    intents: IntentClassification[],
    agentAIS?: { creation_score: number; execution_score: number; combined_score: number }
  ): Map<string, TokenBudget> {
    const budgets = new Map<string, TokenBudget>();

    // Determine priority for each step
    const priorities = steps.map((step, index) => {
      const intent = intents[index].intent;
      const confidence = intents[index].confidence;

      // Priority scoring: validate/generate get more, conditional/filter get less
      let priority = 1.0;
      if (intent === 'generate') priority = 1.5;
      else if (intent === 'validate') priority = 1.3;
      else if (intent === 'extract') priority = 1.2;
      else if (intent === 'conditional') priority = 0.5;
      else if (intent === 'filter') priority = 0.5;

      // Adjust by confidence (higher confidence = higher priority)
      priority *= confidence;

      return priority;
    });

    const totalPriority = priorities.reduce((sum, p) => sum + p, 0);

    // Allocate based on priority
    steps.forEach((step, index) => {
      const stepId = step.id || step.step_id || `step_${index}`;
      const proportion = priorities[index] / totalPriority;
      const allocated = Math.floor(
        this.constraints!.maxTokensPerWorkflow * proportion
      );

      const finalAllocated = Math.min(
        allocated,
        this.constraints!.maxTokensPerStep
      );

      budgets.set(stepId, {
        allocated: finalAllocated,
        used: 0,
        remaining: finalAllocated,
        compressed: 0,
        overageAllowed: this.constraints!.allowOverage,
        overageLimit: Math.floor(
          finalAllocated * (this.constraints!.overageThreshold - 1)
        ),
      });
    });

    return budgets;
  }

  /**
   * Scale down budgets proportionally to fit within limit
   */
  private scaleDownBudgets(budgets: Map<string, TokenBudget>, limit: number): void {
    const totalAllocated = Array.from(budgets.values()).reduce(
      (sum, b) => sum + b.allocated,
      0
    );
    const scaleFactor = limit / totalAllocated;

    budgets.forEach((budget) => {
      budget.allocated = Math.floor(budget.allocated * scaleFactor);
      budget.remaining = budget.allocated;
      if (budget.overageLimit) {
        budget.overageLimit = Math.floor(budget.overageLimit * scaleFactor);
      }
    });
  }

  /**
   * Default constraints (fallback)
   */
  private getDefaultConstraints(): BudgetConstraints {
    return {
      maxTokensPerStep: 4000,
      maxTokensPerWorkflow: 20000,
      allowOverage: true,
      overageThreshold: 1.2,
      criticalStepMultiplier: 1.5,
    };
  }

  /**
   * Default intent budgets (fallback)
   */
  private getDefaultIntentBudgets(): Map<IntentType, number> {
    return new Map<IntentType, number>([
      ['extract', 800],
      ['summarize', 1500],
      ['generate', 2500],
      ['validate', 1000],
      ['send', 500],
      ['transform', 800],
      ['conditional', 300],
      ['aggregate', 1200],
      ['filter', 600],
      ['enrich', 1000],
    ]);
  }

  /**
   * Reset all budgets
   */
  reset(): void {
    this.budgets.clear();
    this.constraints = null;
    this.intentBudgets = null;
    logger.debug('Token budget manager reset');
  }

  /**
   * Reload configuration from database
   */
  async reloadConfig(): Promise<void> {
    this.constraints = null;
    this.intentBudgets = null;
    await this.loadConfiguration();
    logger.info('Token budget configuration reloaded');
  }
}

/**
 * Singleton instance for convenient access
 * @deprecated Use instance-based approach with proper Supabase client
 * This singleton will fail on server-side because it requires a Supabase client
 * Usage: Create instance via OrchestrationService (already has TokenBudgetManager instance)
 */
// export const tokenBudgetManager = new TokenBudgetManager(); // Disabled - requires Supabase client
