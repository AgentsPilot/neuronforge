'use client';

import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { Logo } from '@/components/brand/Logo';
import { motion, AnimatePresence } from 'framer-motion';
import {
  MessageSquare,
  Server,
  X,
  Coins,
  Users,
  Settings,
  Gift,
  FileText,
  Brain,
  Activity,
  Palette,
  BarChart3,
  DollarSign,
  MessageCircle,
  HardDrive,
  UserCheck,
  Sparkles,
  Bot,
  Layers,
  HeartPulse,
  Archive,
  Clock,
  MailPlus,
  Wallet,
  SlidersHorizontal,
  Flag
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

interface AdminSidebarProps {
  isOpen: boolean;
  onClose: () => void;
}

interface NavItem {
  name: string;
  href: string;
  icon: LucideIcon;
  description: string;
}

interface NavSection {
  title: string;
  /**
   * Kept in the data but not rendered. The routes still work by URL; the
   * section just takes no sidebar space. Flip to false to bring it back.
   */
  hidden?: boolean;
  items: NavItem[];
}

/**
 * Sidebar IA, slice 1 of ADMIN_MODULE_BOS_REORGANISATION_REQUIREMENT.md (§4, §7).
 *
 * Sections follow the job, not the system: Monitor, then Businesses, then
 * Settings, with the parked AgentsPilot product last. Only labels and
 * descriptions were changed; every href is the route it always was, so no
 * bookmark breaks. Labels are honest about which product a page serves: a
 * page that only configures or shows AgentsPilot says so.
 *
 * Slice 4 made `/admin` the Health landing and moved the old AgentsPilot
 * dashboard to its own URL-only page (user decision U-6). Money M-8 (BD-34)
 * marked that page redundant and removed its hidden parked item.
 *
 * ADMIN_BOS_CLEANUP slice 2 split Model pricing from the AgentsPilot billing
 * settings, which moved to a new URL-only parked page, and moved Free tier &
 * onboarding to the parked section: the Business OS free plan is the trial
 * shown on Plans & entitlements.
 *
 * Money M-5 (finance health §11H.3, BD-21, BD-24): a Money section follows
 * Monitor, holding Finance (first), Charge checks (the cost report and Leak
 * check, moved out of the Business OS AI page) and AI calls & usage (detail).
 * Nothing with action buttons is in it. This is the user's recorded exception
 * to the fixed sidebar of the Admin Layout Standard (§11H.0, BQ-1 and BQ-6).
 * Plan payments P-8a.1 (BD-23) adds Subscriptions, read-only, after Finance.
 *
 * Exchange Rates is deliberately NOT listed (requirement §4.3): it writes to
 * the database straight from the browser, so surfacing it would widen exposure.
 * Money M-8 (BD-34) marked it and the old dashboard redundant: neither is
 * listed, and this file names neither route.
 *
 * Pinned by `app/admin/components/__tests__/AdminSidebar.nav.test.ts` (section
 * order, one entry per admin page) and by the per-page nav tests next to the
 * Business OS pages.
 */
const navigationSections: NavSection[] = [
  {
    title: 'Monitor',
    items: [
      {
        name: 'Health',
        href: '/admin',
        icon: HeartPulse,
        // Slice 4: the landing answers "is anything wrong?" in red / amber /
        // grey tiles. The description must never claim that all is well.
        description: 'Is anything wrong? Business OS'
      },
      {
        // Slice 5: the Business OS crons and the send queues (six since issue reporting 1.3c), read-only.
        name: 'Scheduled jobs & queues',
        href: '/admin/jobs-queues',
        icon: Clock,
        description: 'Business OS job runs and send queues'
      },
      {
        // Issue reporting admin side (BUSINESS_OS_ISSUE_REPORTING_ADMIN_SIDE_WORKPLAN.md): problem reports sent from "Report an issue".
        name: 'Issue reports',
        href: '/admin/issue-reports',
        icon: Flag,
        description: 'Problems users reported'
      },
      {
        name: 'Audit trail',
        href: '/admin/audit-trail',
        icon: FileText,
        description: 'System event history'
      },
      {
        name: 'Archiving',
        href: '/admin/archiving',
        icon: Archive,
        description: 'Move old audit records out'
      },
    ]
  },
  {
    // Money M-5 (BD-21): read-only money pages, Finance first. Pages with
    // actions (Businesses, Model pricing, Jobs) stay where they are.
    title: 'Money',
    items: [
      {
        // Finance & business health slice 1a; first in Money since M-5.
        name: 'Finance',
        href: '/admin/finance',
        icon: Wallet,
        description: 'Revenue, AI cost and credits, Business OS'
      },
      {
        // Money MK-3 (C-3, sign-off by Q-1): one AI cost page for Charge checks
        // (its Summary & checks tab, MK-3a) and AI calls & usage (its Calls
        // tab, MK-3b), so Money has two entries. Both old addresses redirect.
        // MK3A-FU-2: a money icon, not Charge checks' person-with-tick.
        name: 'AI cost',
        href: '/admin/ai-cost',
        icon: Coins,
        description: 'Charged and recorded AI cost, the charge checks and every AI call'
      },
    ]
  },
  {
    title: 'Businesses',
    items: [
      {
        // Renamed in slice 2b, once each row shows its business and the detail
        // opens on a Business OS panel. The list still holds every login
        // (one login = one business); a login with no business says so.
        name: 'Businesses',
        href: '/admin/users',
        icon: Users,
        description: 'Every login and its Business OS business'
      },
      {
        name: 'Plans & entitlements',
        href: '/admin/business-os-tiers',
        icon: Layers,
        // Names the product so it is never mistaken for the AgentsPilot free
        // tier on the onboarding page. The Business OS free plan is the
        // entitlements trial, shown here (ADMIN_BOS_CLEANUP FR-FT2).
        description: 'Business OS plans & trial, read-only'
      },
      {
        // Invite-only signup, Slice 0: issue, list and revoke invite links.
        // Named "Signup Invites" (Slice 1a, user request) so it is not read as
        // team or seat invites, which are a different feature.
        name: 'Signup Invites',
        href: '/admin/business-os-invites',
        icon: MailPlus,
        description: 'Business OS invite links'
      },
      {
        name: 'Messages',
        href: '/admin/messages',
        icon: MessageSquare,
        description: 'Contact inquiries'
      },
    ]
  },
  {
    title: 'Settings',
    items: [
      {
        name: 'Business OS AI',
        href: '/admin/business-os-llm',
        icon: Bot,
        // FR-12: the page no longer mirrors the on/off switch (runbook §4 is
        // the switch's door), so the previous description named a surface that
        // is not there. Pinned by `business-os-llm/__tests__/nav.test.ts`,
        // scoped to THIS entry, so it cannot drift back unnoticed.
        // Credit deduction slice 4a added a "Costs & credits" tab; Money M-5
        // moved it to Charge checks, so the page now holds settings and the
        // AI activity list (S-4).
        description: 'Models, temperatures & AI activity'
      },
      {
        // ADMIN_BOS_CLEANUP slice 2: only the AI model price table every
        // Business OS charge is computed from. The AgentsPilot billing settings
        // (grace period, boost packs, calculator) moved to the parked
        // AgentsPilot billing page below.
        name: 'Model pricing',
        href: '/admin/system-config',
        icon: DollarSign,
        description: 'Sets every Business OS charge'
      },
      {
        name: 'Admin users',
        href: '/admin/settings',
        icon: Settings,
        description: 'People who can sign in to admin'
      },
      {
        // Admin environment view EC-2 (FR-9, SA OQ-1): appended, nothing else moves.
        name: 'Environment',
        href: '/admin/environment',
        icon: SlidersHorizontal,
        description: 'How this deployment is configured, read-only'
      },
    ]
  },
  {
    // Parked, not retired (decision D-3): every page still works at its old
    // URL. Hidden from the sidebar (user decision after slice 1 review,
    // 2026-09-25): twelve always-open items forced a scrollbar for pages
    // nobody operates day to day. Fifteen items after ADMIN_BOS_CLEANUP
    // slice 2 (2026-10-03); fourteen since Money M-8 (BD-34) removed the old
    // AgentsPilot dashboard's item (the page is kept, redundant, URL-only).
    title: 'AgentsPilot (parked)',
    hidden: true,
    items: [
      {
        name: 'Agent execution queue',
        href: '/admin/queues',
        icon: Server,
        description: 'AgentsPilot agent runs'
      },
      {
        name: 'System flow',
        href: '/admin/system-flow',
        icon: Activity,
        description: 'AgentsPilot pipeline explainer'
      },
      {
        name: 'Agent generation',
        href: '/admin/agent-generation-config',
        icon: Sparkles,
        description: 'AgentsPilot workflow models'
      },
      {
        name: 'Orchestration',
        href: '/admin/orchestration-config',
        icon: Brain,
        description: 'AgentsPilot model routing'
      },
      {
        name: 'AIS config',
        href: '/admin/ais-config',
        icon: Settings,
        description: 'AgentsPilot agent intensity'
      },
      {
        // Not Business OS Insights: this is agent memory, hence the rename.
        name: 'Agent memory config',
        href: '/admin/memory-config',
        icon: Brain,
        description: 'AgentsPilot memory settings'
      },
      {
        name: 'Agent memory dashboard',
        href: '/admin/learning-system',
        icon: BarChart3,
        description: 'AgentsPilot memory & ROI'
      },
      {
        name: 'Reward config',
        href: '/admin/reward-config',
        icon: Gift,
        description: 'AgentsPilot sharing rewards'
      },
      {
        name: 'Storage config',
        href: '/admin/storage-config',
        icon: HardDrive,
        description: 'AgentsPilot storage tiers'
      },
      {
        name: 'Executions config',
        href: '/admin/executions-config',
        icon: BarChart3,
        description: 'AgentsPilot execution quotas'
      },
      {
        name: 'UI config',
        href: '/admin/ui-config',
        icon: Palette,
        description: 'AgentsPilot app UI version'
      },
      {
        name: 'HelpBot config',
        href: '/admin/helpbot-config',
        icon: MessageCircle,
        description: 'AgentsPilot help assistant'
      },
      {
        // ADMIN_BOS_CLEANUP slice 2 (FR-FT1): moved from Settings. This is the
        // AgentsPilot free-tier grant; the Business OS free plan is the trial
        // on Plans & entitlements.
        name: 'Free tier & onboarding',
        href: '/admin/onboarding',
        icon: UserCheck,
        description: 'AgentsPilot free-tier grant & signups'
      },
      {
        // ADMIN_BOS_CLEANUP slice 2 (FR-PR2): grace period, boost packs and the
        // Pilot Credit calculator, moved off the Model pricing page.
        name: 'AgentsPilot billing',
        href: '/admin/agentspilot-billing',
        icon: DollarSign,
        description: 'AgentsPilot boost packs, grace, calculator'
      },
    ]
  },
];

const visibleSections = navigationSections.filter((section) => !section.hidden);

export default function AdminSidebar({ isOpen, onClose }: AdminSidebarProps) {
  const pathname = usePathname();

  return (
    <>
      {/* Mobile Backdrop */}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/50 backdrop-blur-sm z-40 lg:hidden"
            onClick={onClose}
          />
        )}
      </AnimatePresence>

      {/* Sidebar - Always visible on desktop, toggleable on mobile */}
      <div className={`
        fixed left-0 top-0 bottom-0 w-64 z-50
        lg:relative lg:z-auto lg:translate-x-0 lg:flex-shrink-0
        ${isOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}
        transition-transform duration-300 ease-in-out
      `}>
        <div className="h-full bg-slate-900/95 backdrop-blur-xl border-r border-white/10 flex flex-col overflow-hidden">
          {/* Header */}
          <div className="p-4 border-b border-white/10">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                {/*
                  The shared logo, so admin matches the Business OS header.
                  `surface="dark"`: this sidebar is dark in every theme.
                  `compact`, fixed: the header-size lockup, the badge and the
                  mobile close button do not fit the 256px sidebar together.
                */}
                <Logo surface="dark" placement="compact" responsive={false} priority />
                <span className="text-xs px-2 py-1 rounded bg-purple-500/20 text-purple-400 font-medium">
                  Admin
                </span>
              </div>

              <button
                onClick={onClose}
                className="lg:hidden p-1.5 text-slate-400 hover:text-white hover:bg-white/10 rounded-lg transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Navigation */}
          <nav className="flex-1 min-h-0 p-3 overflow-y-auto scrollbar-thin scrollbar-thumb-slate-700 scrollbar-track-transparent">
            {visibleSections.map((section, sectionIndex) => (
              <div key={section.title} className={sectionIndex > 0 ? 'mt-6' : ''}>
                {/* Section Title */}
                <div className="px-3 mb-2">
                  <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                    {section.title}
                  </h3>
                </div>

                {/* Section Items */}
                <div className="space-y-1">
                  {section.items.map((item, itemIndex) => {
                    const isActive = pathname === item.href;
                    const Icon = item.icon;
                    const globalIndex = sectionIndex * 10 + itemIndex;

                    return (
                      <motion.div
                        key={item.name}
                        initial={{ opacity: 0, x: -20 }}
                        animate={{ opacity: 1, x: 0 }}
                        transition={{ duration: 0.3, delay: globalIndex * 0.02 }}
                      >
                        <Link
                          href={item.href}
                          onClick={onClose}
                          className={`relative group flex items-center gap-2.5 px-3 py-2 rounded-lg transition-all duration-200 ${
                            isActive
                              ? 'bg-gradient-to-r from-blue-500/20 to-purple-500/20 text-white border border-blue-400/30'
                              : 'text-slate-300 hover:text-white hover:bg-white/5'
                          }`}
                        >
                          {/* Active indicator */}
                          {isActive && (
                            <motion.div
                              layoutId="activeIndicator"
                              className="absolute left-0 w-1 h-6 bg-gradient-to-b from-blue-400 to-purple-400 rounded-r-full"
                              transition={{ type: "spring", duration: 0.6 }}
                            />
                          )}

                          <div className={`p-1.5 rounded-md transition-colors ${
                            isActive
                              ? 'bg-blue-500/20'
                              : 'bg-slate-800/50 group-hover:bg-slate-700/50'
                          }`}>
                            <Icon className="w-4 h-4" />
                          </div>

                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-medium truncate">{item.name}</p>
                            <p className="text-xs text-slate-400 group-hover:text-slate-300 truncate">
                              {item.description}
                            </p>
                          </div>
                        </Link>
                      </motion.div>
                    );
                  })}
                </div>

                {/* Separator between sections (except last one) */}
                {sectionIndex < visibleSections.length - 1 && (
                  <div className="mt-4 px-3">
                    <div className="h-px bg-white/5" />
                  </div>
                )}
              </div>
            ))}
          </nav>
        </div>
      </div>
    </>
  );
}