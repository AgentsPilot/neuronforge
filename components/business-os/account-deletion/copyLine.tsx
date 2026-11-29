'use client';

/**
 * Copy helpers shared by the deletion drawer, the pending view and Keep my
 * account (DE-10b.2; moved here in DL-2a so the three render `{support}` the
 * same way).
 *
 * The support address is the `support_email` setting, read through
 * `useSupportEmail` (SUPPORT_EMAIL_CONFIG U-3): the code default until it
 * arrives, and on any failure, so the mailto is never empty.
 *
 * @module components/business-os/account-deletion/copyLine
 */

import React from 'react';
import { useSupportEmail } from '@/hooks/useSupportEmail';

export type CopyFn = (key: string, vars?: Record<string, string | number>) => string;

/** Render a copy line, turning `{support}` into the one support mailto (always left to right). */
export function WithSupport({ text }: { text: string }) {
  const supportEmail = useSupportEmail();
  const parts = text.split('{support}');
  return (
    <>
      {parts.map((part, index) => (
        <React.Fragment key={index}>
          {part}
          {index < parts.length - 1 && (
            <a href={`mailto:${supportEmail}`} className="underline font-medium" dir="ltr">
              {supportEmail}
            </a>
          )}
        </React.Fragment>
      ))}
    </>
  );
}

/** `tr` with `{support}` left in place for `WithSupport`. */
export const line = (tr: CopyFn, key: string, vars?: Record<string, string | number>) => tr(key, { support: '{support}', ...vars });
