/**
 * ContextBuilder for AI Data Layer
 *
 * Builds rich context for LLM including user profile, stats, recent activity,
 * and entity lists for intelligent resolution.
 */

import { createLogger } from '@/lib/logger';
import { businessProfileRepository } from '@/lib/repositories/BusinessProfileRepository';
import { userPreferencesRepository } from '@/lib/repositories/UserPreferencesRepository';
import { resolveBusinessTimezone } from '@/lib/business-os/businessDay';
import { resolveUserCurrency } from '@/lib/business-os/userCurrency';
import { supabaseServer } from '@/lib/supabaseServer';
import { crmContactRepository } from '@/lib/repositories/CRMContactRepository';
import { crmTaskRepository } from '@/lib/repositories/CRMTaskRepository';
import {
  schedulingServiceRepository,
  schedulingBookingRepository
} from '@/lib/repositories/SchedulingRepository';
import { paymentInvoiceRepository, paymentTransactionRepository } from '@/lib/repositories/PaymentRepository';
import type { UserContext } from './types';

const logger = createLogger({ service: 'AIDataLayerContextBuilder' });

export class ContextBuilder {
  /**
   * Build full context for LLM
   * This provides the LLM with everything it needs to understand the user's data
   */
  async buildContext(userId: string): Promise<UserContext> {
    logger.info({ userId }, 'Building AI data layer context');

    // Fetch all context in parallel for performance
    const [
      profileResult,
      contactsResult,
      servicesResult,
      statsResult,
      recentActivityResult
    ] = await Promise.all([
      this.fetchProfile(userId),
      this.fetchEntityLists(userId),
      this.fetchServices(userId),
      this.fetchStats(userId),
      this.fetchRecentActivity(userId)
    ]);

    const context: UserContext = {
      userId,
      profile: profileResult,
      stats: statsResult,
      recentActivity: recentActivityResult,
      entities: {
        services: servicesResult,
        contacts: contactsResult
      }
    };

    logger.info(
      {
        userId,
        contactCount: context.entities.contacts.length,
        serviceCount: context.entities.services.length,
        stats: context.stats
      },
      'AI data layer context built'
    );

    return context;
  }

  /**
   * Build minimal context (for simple queries)
   */
  async buildMinimalContext(userId: string): Promise<Pick<UserContext, 'userId' | 'profile'>> {
    const profile = await this.fetchProfile(userId);
    return { userId, profile };
  }

  /**
   * The profile facts that go into the system prompt.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * TWO PHANTOM READS FIXED HERE.
   *
   * 1. TIMEZONE. This read `result.data.timezone` from `business_profiles`,
   *    which HAS NO SUCH COLUMN. `findByUserId` uses `select('*')`, so
   *    PostgREST does not reject the query — the field is simply `undefined`
   *    every time, and `AIDataLayerService` then printed `Timezone: UTC` into
   *    every chat-v2 system prompt, for every business on the platform. The
   *    authority is `user_preferences.timezone` through
   *    `resolveBusinessTimezone`, which is the one resolver every correct
   *    caller already uses.
   *
   *    The `BusinessProfile` interface still declares `timezone?: string | null`
   *    with a comment saying no migration defines it, "to preserve
   *    defensive-read behavior" — which is precisely what let this typecheck.
   *
   * 2. CURRENCY. `business_profiles.currency` does exist, but it is a DEFAULT
   *    for new services and a LABEL for sums, never the authority for what a
   *    client is charged — and on live data it disagrees with the invoice for
   *    37 of 171 rows. The `|| 'ILS'` fallback then invented a currency for an
   *    account that had never set one. `resolveUserCurrency` derives it from
   *    what the business actually charges.
   * ───────────────────────────────────────────────────────────────────────────
   */
  private async fetchProfile(userId: string): Promise<UserContext['profile']> {
    try {
      const [result, timezoneResult, currency] = await Promise.all([
        businessProfileRepository.findByUserId(userId),
        userPreferencesRepository.findTimezone(userId),
        resolveUserCurrency(supabaseServer, userId),
      ]);

      /* 'UTC' only when the owner has genuinely not been asked, and said so. */
      const { timezone } = resolveBusinessTimezone({
        preferencesTimezone: timezoneResult.data,
      });

      if (result.data) {
        return {
          businessName: result.data.company_name || undefined,
          vertical: result.data.vertical || undefined,
          timezone,
          currency,
          language: result.data.language || 'en'
        };
      }

      /* No profile row, but the clock and the currency are still knowable. */
      return { timezone, currency, language: 'en' };
    } catch (error) {
      logger.error({ err: error, userId }, 'Failed to fetch profile for context');
    }

    return {
      language: 'en'
    };
  }

  private async fetchEntityLists(
    userId: string
  ): Promise<Array<{ id: string; name: string; email?: string }>> {
    try {
      const result = await crmContactRepository.list(userId, {
        limit: 100,
        orderBy: 'updated_at',
        orderDirection: 'desc'
      });

      if (result.data) {
        return result.data.map(contact => ({
          id: contact.id,
          name: `${contact.first_name || ''} ${contact.last_name || ''}`.trim() || contact.email || 'Unknown',
          email: contact.email || undefined
        }));
      }
    } catch (error) {
      logger.error({ err: error, userId }, 'Failed to fetch contacts for context');
    }

    return [];
  }

  private async fetchServices(
    userId: string
  ): Promise<Array<{ id: string; name: string; price: number; duration_minutes: number | null }>> {
    try {
      const result = await schedulingServiceRepository.listAll(userId, true);

      if (result.data) {
        return result.data.map(service => ({
          id: service.id,
          name: service.service_name,
          price: service.price || 0,
          duration_minutes: service.duration_minutes
        }));
      }
    } catch (error) {
      logger.error({ err: error, userId }, 'Failed to fetch services for context');
    }

    return [];
  }

  private async fetchStats(userId: string): Promise<UserContext['stats']> {
    const defaultStats: UserContext['stats'] = {
      totalContacts: 0,
      todayBookings: 0,
      pendingTasks: 0,
      pendingInvoices: 0,
      thisWeekRevenue: null
    };

    try {
      // Run all stat queries in parallel
      const [
        contactCountResult,
        todayBookingsResult,
        pendingTasksResult,
        pendingInvoicesResult,
        thisWeekRevenueResult
      ] = await Promise.all([
        crmContactRepository.count(userId),
        this.countTodayBookings(userId),
        this.countPendingTasks(userId),
        this.countPendingInvoices(userId),
        this.getThisWeekRevenue(userId)
      ]);

      return {
        totalContacts: contactCountResult.data || 0,
        todayBookings: todayBookingsResult,
        pendingTasks: pendingTasksResult,
        pendingInvoices: pendingInvoicesResult,
        thisWeekRevenue: thisWeekRevenueResult
      };
    } catch (error) {
      logger.error({ err: error, userId }, 'Failed to fetch stats for context');
      return defaultStats;
    }
  }

  private async countTodayBookings(userId: string): Promise<number> {
    try {
      const today = new Date();
      const startOfDay = new Date(today.setHours(0, 0, 0, 0)).toISOString();
      const endOfDay = new Date(today.setHours(23, 59, 59, 999)).toISOString();

      const result = await schedulingBookingRepository.list(userId, {
        startDate: startOfDay,
        endDate: endOfDay,
        status: 'confirmed'
      });

      return result.data?.length || 0;
    } catch {
      return 0;
    }
  }

  private async countPendingTasks(userId: string): Promise<number> {
    try {
      const result = await crmTaskRepository.countByStatus(userId);
      if (result.data) {
        return result.data.pending + result.data.in_progress;
      }
      return 0;
    } catch {
      return 0;
    }
  }

  private async countPendingInvoices(userId: string): Promise<number> {
    try {
      const result = await paymentInvoiceRepository.list(userId, { status: 'sent' });
      return result.data?.length || 0;
    } catch {
      return 0;
    }
  }

  /**
   * This week's revenue, or null when there is no single figure to give.
   *
   * `getRevenueBreakdown` refuses a total when the week's payments span more
   * than one currency, because no rate may be applied to combine them. That
   * refusal is passed through as null rather than coalesced to 0: a zero here
   * would say the business earned nothing, which is a different claim and a
   * false one.
   */
  private async getThisWeekRevenue(userId: string): Promise<number | null> {
    try {
      const now = new Date();
      const dayOfWeek = now.getDay();
      const startOfWeek = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dayOfWeek);

      const result = await paymentTransactionRepository.getRevenueBreakdown(
        userId,
        startOfWeek.toISOString(),
        now.toISOString()
      );

      return result.data?.total ?? null;
    } catch {
      return null;
    }
  }

  private async fetchRecentActivity(userId: string): Promise<UserContext['recentActivity']> {
    const activity: UserContext['recentActivity'] = {};

    try {
      // Get latest contact
      const contactsResult = await crmContactRepository.list(userId, {
        limit: 1,
        orderBy: 'created_at',
        orderDirection: 'desc'
      });

      if (contactsResult.data?.[0]) {
        const contact = contactsResult.data[0];
        activity.lastContact = {
          id: contact.id,
          name: `${contact.first_name || ''} ${contact.last_name || ''}`.trim() || 'Unknown',
          createdAt: contact.created_at
        };
      }

      // Get latest booking
      const bookingsResult = await schedulingBookingRepository.list(userId, {
        limit: 1
      });

      if (bookingsResult.data?.[0]) {
        const booking = bookingsResult.data[0];
        activity.lastBooking = {
          id: booking.id,
          serviceName: (booking as any).service?.service_name || 'Service',
          date: booking.start_time
        };
      }

      // Get latest task
      const tasksResult = await crmTaskRepository.list(userId, {
        limit: 1,
        include_completed: true
      });

      if (tasksResult.data?.[0]) {
        const task = tasksResult.data[0];
        activity.lastTask = {
          id: task.id,
          title: task.title,
          status: task.status
        };
      }
    } catch (error) {
      logger.error({ err: error, userId }, 'Failed to fetch recent activity for context');
    }

    return activity;
  }
}

// Singleton export
export const contextBuilder = new ContextBuilder();
