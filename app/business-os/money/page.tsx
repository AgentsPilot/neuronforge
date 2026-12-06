'use client';

/**
 * `/business-os/money` — the money story, and what the Money tab now opens.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THIS IS THE ORDERS PAGE, REDESIGNED
 *
 * It was built beside `/business-os/orders` so the two could run side by side
 * while it was judged. The tab now points here.
 *
 * The old page is still there and still works, deliberately. Its URL is in the
 * wild in places this repo does not control: the Stripe Connect callback sends
 * people back to it after onboarding, the assistant links to it, and
 * `/business-os/payments` redirects to it in `next.config.js`. Breaking those
 * to tidy up a route would strand somebody mid-payment-setup.
 *
 * WHAT THIS PAGE ANSWERS FROM THE URL
 *
 *   ?action=create   open the invoice composer, which is how the dashboard's
 *                    "create invoice" and the assistant's reply both arrive.
 *
 *   ?invoice=<id>&contact=<id>
 *                    open the order holding that invoice in the drawer. In
 *                    this design "highlight" means "open": the Needs-you
 *                    card's "Open the invoice" lands here.
 *
 * `?transaction=` is NOT answered here yet; those links keep going to the
 * orders page, where they still work.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';

import { MoneyFlowPage } from '@/components/business-os/money/MoneyFlowPage';
import { NotYetGate } from '@/components/business-os/setup/NotYetGate';

function MoneyPageContent() {
  const searchParams = useSearchParams();

  const invoiceId = searchParams.get('invoice');

  return (
    <MoneyFlowPage
      openCreate={searchParams.get('action') === 'create'}
      openInvoice={invoiceId ? { invoiceId, contactId: searchParams.get('contact') } : undefined}
    />
  );
}

function MoneyPage() {
  return (
    <div className="min-h-full bg-[var(--v2-bg)]">
      {/* `useSearchParams` opts the tree into client rendering, and Next
          requires a Suspense boundary for it or the whole route deopts at
          build time. The same reason the orders page has one. */}
      <Suspense fallback={<div className="min-h-full bg-[var(--v2-bg)]" />}>
        <MoneyPageContent />
      </Suspense>
    </div>
  );
}

/**
 * Wrapped, with the page itself untouched above.
 *
 * The gate decides whether this area's configuration is finished; when it is,
 * it renders the page exactly as before. Written as a wrapper rather than an
 * early return inside the component so the page keeps its own hooks and its
 * own Suspense boundaries, and so removing the gate is deleting one function.
 */
export default function MoneyPageGated() {
  return (
    <NotYetGate area="money">
      <MoneyPage />
    </NotYetGate>
  );
}
