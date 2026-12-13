/**
 * The screenshot trial's fixture page (TEST ONLY; issue reporting user side,
 * workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md task E.1, SA RC-5,
 * RC-7, RC-10; requirement §15.3 SG-4 to SG-8, M2 "done when").
 *
 * One page holding every case the capture must handle, with INVENTED content
 * only and no database read:
 *   - oklch() and color-mix() colours (what html2canvas could not draw);
 *   - Hebrew right-to-left text, and our two fonts (the layout loads them);
 *   - a filled form: input with a value and a placeholder, textarea, select
 *     with options, a contenteditable (SG-6: must come out empty);
 *   - a cross-origin frame, an other-origin image, a video (SG-7: blank boxes,
 *     no request during capture);
 *   - a data: background image, ::before content, an inline SVG chart with
 *     <text> amounts, <picture>, <object>, <embed> (RC-5: covered when hiding
 *     is on);
 *   - names and amounts in cards and a long list (fail-closed hiding);
 *   - a block marked safe to show, to prove the mark is honoured.
 *
 * `notFound()` unless the deployment is not Production AND its own switch is
 * on (`isIssueReportCaptureFixtureEnabled`). Linked from nowhere.
 *
 * No backslash appears in this file: app/ is scanned by Tailwind.
 */

import { notFound } from 'next/navigation';
import { isIssueReportCaptureFixtureEnabled } from '@/lib/business-os/issue-reports/issueReportCaptureFixtureFlag';

export const dynamic = 'force-dynamic';

const TRANSPARENT_PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const AVATAR_SVG =
  "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='40' height='40'><circle cx='20' cy='20' r='20' fill='%23f97316'/><text x='20' y='26' font-size='16' text-anchor='middle' fill='white'>MR</text></svg>";

const ORDERS = Array.from({ length: 30 }, (_, i) => ({
  id: i + 1,
  name: ['Maya Rosen', 'Noa Katz', 'Dana Levi', 'Yossi Peretz', 'Lior Ben Ami'][i % 5],
  amount: `$${(i + 1) * 15}.00`,
}));

export default function CaptureFixturePage() {
  if (!isIssueReportCaptureFixtureEnabled()) notFound();

  return (
    <div className="mx-auto max-w-4xl p-6 flex flex-col gap-6" data-testid="capture-fixture">
      <h1 className="text-2xl font-bold">Capture fixture (test only)</h1>

      <section className="grid grid-cols-3 gap-3">
        <div className="rounded-lg p-4" style={{ background: 'oklch(0.92 0.05 250)' }}>
          <div className="text-xs">Owed to you</div>
          <div className="text-xl font-bold">$165.00</div>
        </div>
        <div className="rounded-lg p-4" style={{ background: 'color-mix(in oklch, var(--v2-primary) 20%, white)' }}>
          <div className="text-xs">Paid this month</div>
          <div className="text-xl font-bold">$1,240.00</div>
        </div>
        <div className="rounded-lg p-4 bg-amber-100">
          <div className="text-xs">Overdue</div>
          <div className="text-xl font-bold">$45.00</div>
        </div>
      </section>

      <section dir="rtl" lang="he" className="rounded-lg border p-4">
        <h2 className="font-semibold">הזמנות אחרונות</h2>
        <p>מאיה רוזן · חבילה של 4 מפגשים · ₪600</p>
        <p>נועה כץ · מפגש בודד · ₪150</p>
      </section>

      <section className="rounded-lg border p-4 flex flex-col gap-3">
        <h2 className="font-semibold">A filled form (must come out empty)</h2>
        <input className="border rounded p-2" defaultValue="maya.rosen@example.com" aria-label="Email" />
        <input className="border rounded p-2" placeholder="Card number 4242 4242 4242 4242" aria-label="Card" />
        <textarea className="border rounded p-2" defaultValue="Private note about the client" aria-label="Note" />
        <select className="border rounded p-2" defaultValue="b" aria-label="Client">
          <option value="a">Noa Katz</option>
          <option value="b">Maya Rosen</option>
        </select>
        <div contentEditable suppressContentEditableWarning className="border rounded p-2">
          Editable text with a phone 054-123-4567
        </div>
      </section>

      <section className="grid grid-cols-2 gap-3">
        <iframe title="Cross-origin frame" src="https://example.com/" className="h-40 w-full border" />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img alt="Other-origin image" src="https://www.gravatar.com/avatar/00000000000000000000000000000000?d=identicon&s=160" className="h-40 w-40" />
        <video className="h-40 w-full bg-black" muted />
        <picture>
          <source srcSet={AVATAR_SVG} type="image/svg+xml" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img alt="Picture element" src={TRANSPARENT_PIXEL} className="h-20 w-20" />
        </picture>
        <object data={AVATAR_SVG} type="image/svg+xml" className="h-20 w-20" aria-label="Object element" />
        <embed src={AVATAR_SVG} type="image/svg+xml" className="h-20 w-20" />
      </section>

      <section className="flex items-center gap-3 rounded-lg border p-4">
        <span className="inline-block h-10 w-10 rounded-full bg-cover" style={{ backgroundImage: `url("${AVATAR_SVG}")` }} aria-hidden="true" />
        <span className="before:content-['VIP:_'] before:font-bold">Maya Rosen</span>
        <svg width="220" height="80" role="img" aria-label="Chart">
          <rect x="10" y="30" width="40" height="40" fill="oklch(0.7 0.15 150)" />
          <text x="10" y="25" fontSize="12">$1,240</text>
          <rect x="70" y="10" width="40" height="60" fill="oklch(0.7 0.15 30)" />
          <text x="70" y="8" fontSize="12">$2,010</text>
        </svg>
      </section>

      <section className="rounded-lg border p-4" data-bos-safe-to-show="">
        <h2 className="font-semibold">Safe-marked block (stays visible with hiding on)</h2>
        <p>Column headers: Client · Amount · Status</p>
      </section>

      <section className="rounded-lg border">
        {ORDERS.map((order) => (
          <div key={order.id} className="flex justify-between border-b px-4 py-2 text-sm">
            <span>{order.name}</span>
            <span>{order.amount}</span>
          </div>
        ))}
      </section>
    </div>
  );
}
