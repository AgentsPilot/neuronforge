/**
 * The money export's columns, rows and file, in one place.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS IS A MODULE AND NOT A FUNCTION INSIDE THE LIST
 *
 * Two surfaces now export the same money: the orders list and the money page
 * that replaces it. An export is a document somebody reconciles a bank
 * statement against, so two implementations of "what are the columns" is two
 * answers to a question that must have one — and the second one drifts
 * silently, because a CSV that opens and has the right headings looks correct
 * whatever is in it.
 *
 * WHAT IS DELIBERATELY NOT HERE
 *
 * Choosing the rows. That is the caller's question and the two callers answer
 * it differently: a hand-picked selection, or every row the filter matches
 * re-asked of the route without the page window. This module is handed rows
 * and writes them.
 *
 * `formatDate` is injected for the same reason it is a callback in the list:
 * the cell must read as the row on screen does, in the business's own
 * timezone, and this module has no reader.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @module lib/payments/moneyCsv
 */

import { toCsvFile } from '@/lib/payments/csv';
import { type MoneyItem } from '@/lib/payments/moneyItems';
import { csvFiguresByCurrency } from '@/lib/payments/moneyStory';

/** The columns and their cells, headings first. */
export function buildMoneyCsvRows(
  items: MoneyItem[],
  t: (key: string) => string,
  formatDate: (date: string) => string
): (string | number | null)[][] {
  return [
    [
      /* The client leads, as the row on screen does. The old file opened with
         the service name and never named the person at all, which is the
         column an owner reconciling a bank statement actually needs. */
      t('payments.export.client') || 'Client',
      t('payments.export.item') || 'Item',
      t('payments.export.method') || 'How',
      t('payments.export.status') || 'Status',
      t('payments.export.amount') || 'Amount',
      t('payments.export.refunded_amount') || 'Refunded',
      /*
       * THE GAP BETWEEN THE FACE VALUE AND THE BANK, NAMED.
       *
       * `Amount` is the order's face value — everything it was ever billed for,
       * including stages that were later voided. So a quotation agreed at
       * 2,800.08 that took three stages and had the other four written off
       * exported as `2,800.08 / paid`, with nothing in the file accounting for
       * the 1,600.05 that never arrived. Measured on booking 83e8460c.
       *
       * `Status` cannot carry it either: it describes the MONEY, and on that
       * axis `paid` is true — every stage anybody was actually asked for came
       * in. The written-off part is a figure, so it gets a column.
       */
      t('payments.export.never_collected') || 'Never collected',
      t('payments.export.currency') || 'Currency',
      t('payments.export.date') || 'Date',
    ],
    /*
     * ONE LINE PER CURRENCY, and a cancelled duplicate bill is not the order
     * (money audit 2026-12-11, #12). `item.amount` added a cancelled bill
     * beside a plan (1,200 for an 800 order) and added currencies (₪500 + $100
     * read "600 ILS"). `csvFiguresByCurrency` keeps the face-value rule above:
     * voided plan stages stay in Amount and are named in Never collected; only
     * a CANCELLED separate bill comes off, the same rule the closed row uses.
     * An ordinary single-currency order exports exactly as before.
     */
    ...items.flatMap(item => csvFiguresByCurrency(item).map(figures => {
      const lost = figures.neverCollected;
      return [
        item.contactName ?? '',
        item.title,
        item.method,
        item.status,
        figures.amount.toFixed(2),
        figures.refunded ? figures.refunded.toFixed(2) : '',
        /* Blank rather than `0.00` when nothing was written off, so the column
           reads as an exception and a spreadsheet still sums it. */
        lost ? lost.toFixed(2) : '',
        figures.currency,
        /* The date the ROW shows, not the raw instant. This exported
           `item.date` whole, so a cell read `2026-10-14T09:00:00.000Z` — a
           timestamp in UTC, for a row whose date on screen is the business's
           own and may be the day before or after. */
        item.date ? formatDate(item.date) : '',
      ];
    })),
  ];
}

/**
 * Write the rows to a file the reader's browser saves.
 *
 * Here rather than at each call site so the file name and the Blob handling
 * cannot differ between the two exports either.
 */
export function downloadMoneyCsv(
  items: MoneyItem[],
  t: (key: string) => string,
  formatDate: (date: string) => string
): void {
  const url = URL.createObjectURL(
    /* `toCsvFile` quotes, keeps the BOM Excel needs for Hebrew, and
       neutralises a cell a spreadsheet would EVALUATE — every name in here
       was typed into a public form. See `lib/payments/csv`. */
    new Blob([toCsvFile(buildMoneyCsvRows(items, t, formatDate))], {
      type: 'text/csv;charset=utf-8;',
    })
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = `money-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}
