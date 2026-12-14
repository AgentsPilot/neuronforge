// lib/business-os/issue-reports/capture/issueReportCloneTransform.ts
//
// Business OS "Report an issue", the screenshot: what happens to the COPY of
// the page before it is drawn (user side workplan
// BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md D-14, D-16, G.2; SA RC-4,
// RC-5, OQ-S18, SA Phase E condition 4; requirement SG-4 to SG-8).
//
// It runs only on the clone, through the capture library's hooks: `filter`
// (isExcludedFromIssueReportPicture) and `onCloneNode` (transformIssueReportClone,
// once, on the finished clone root, after the library has copied input values,
// computed styles and pseudo-elements, so nothing it does is undone). The live
// page is never changed.
//
// ALWAYS, hiding on or off (SG-6, SG-7):
//   - every input, textarea, select and editable area is blanked: value,
//     placeholder, option text and editable text all go;
//   - every frame, video, object and embed is emptied to a blank box;
//   - every image from another origin is replaced by an empty pixel (nothing
//     is fetched anyway: the library's fetchFn answers every image URL with a
//     placeholder).
//
// WITH "Hide my details" ON (fail-closed, D-1, RC-R4), outside every subtree
// marked safe to show:
//   - every text run has its characters replaced by solid blocks and its box
//     filled solid (OQ-S18: solid fill, never blur);
//   - every image, inline SVG (boxed whole), picture, canvas copy, CSS
//     background image (data: URIs included) and ::before / ::after content
//     becomes a solid box of the same size (RC-5).
// Nothing is decided from the text itself.
//
// Also (RC-4): the body's scroll lock from an open drawer is undone on the
// clone root, and the main scroller's position is applied to the clone (a
// copied element loses its scrollTop).
//
// PURE over a DOM tree, so jsdom tests prove it (RC-11 i). No backslash appears
// in this file (lib/ is scanned by Tailwind): the block character is built
// with String.fromCharCode.

import {
  ISSUE_REPORT_EXCLUDE_ATTRIBUTE,
  ISSUE_REPORT_SAFE_TO_SHOW_ATTRIBUTE,
} from '@/lib/business-os/issue-reports/capture/issueReportCaptureMarks';

/** U+2588 FULL BLOCK. */
const BLOCK = String.fromCharCode(0x2588);

/** The solid fill of a hidden area. A mid grey reads as "hidden" on light and dark pages. */
export const ISSUE_REPORT_MASK_COLOUR = '#9ca3af';

/*
 * The fill picked from the page's own background (2026-12-14): the mid grey
 * above, on a dark page, made every word a bright slab and the picture looked
 * broken. Still one solid, opaque colour (OQ-S18): only its shade follows the
 * page, a step lighter than a dark background or darker than a light one.
 */
export const ISSUE_REPORT_MASK_COLOUR_ON_DARK = '#3A4558';
export const ISSUE_REPORT_MASK_COLOUR_ON_LIGHT = '#D1D5DB';

/** The mask shade for a page background such as "rgb(17, 24, 39)". Unknown → the mid grey. */
export function issueReportMaskColourFor(background: string | null | undefined): string {
  // Parsed by splitting, not a regex: this file must hold no backslash (header).
  if (!background || !background.startsWith('rgb')) return ISSUE_REPORT_MASK_COLOUR;
  const inside = background.slice(background.indexOf('(') + 1, background.lastIndexOf(')'));
  const parts = inside.split(/[ ,/]+/).filter(Boolean).map(Number);
  if (parts.length < 3 || parts.slice(0, 3).some(n => Number.isNaN(n))) return ISSUE_REPORT_MASK_COLOUR;
  // A transparent body says nothing about what is drawn behind it.
  if (parts.length > 3 && parts[3] === 0) return ISSUE_REPORT_MASK_COLOUR;
  const [r, g, b] = parts;
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance < 128 ? ISSUE_REPORT_MASK_COLOUR_ON_DARK : ISSUE_REPORT_MASK_COLOUR_ON_LIGHT;
}

/** A one-pixel transparent GIF: what an image becomes (no request, same box). */
export const ISSUE_REPORT_EMPTY_PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

/** The class the transform puts on masked elements, so their pseudo content is dropped. */
export const ISSUE_REPORT_MASKED_CLASS = 'ir-masked';

const FORM_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
const EMPTIED_TAGS = new Set(['IFRAME', 'VIDEO', 'OBJECT', 'EMBED', 'AUDIO']);
const SKIP_TEXT_PARENTS = new Set(['STYLE', 'SCRIPT', 'NOSCRIPT', 'TEMPLATE']);
/** Never cloned at all (SA code review 1): the library's own cloners for these fetch or hang. */
export const ISSUE_REPORT_FILTERED_TAGS: ReadonlySet<string> = new Set(['VIDEO', 'AUDIO', 'IFRAME', 'OBJECT', 'EMBED']);
const FILTERED_TAGS = ISSUE_REPORT_FILTERED_TAGS;

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;

/**
 * The capture library's `filter`: false for what never goes in the picture
 * (SG-8): anything marked EXCLUDE, any dialog, and the drawer's own portal,
 * which Radix renders as a direct child of <body> holding the dimming overlay
 * and the dialog (and any popper). A retake with the drawer open therefore shows neither (RC-4).
 */
export function isExcludedFromIssueReportPicture(node: Node): boolean {
  if (node.nodeType !== ELEMENT_NODE) return false;
  const element = node as Element;
  if (element.hasAttribute(ISSUE_REPORT_EXCLUDE_ATTRIBUTE)) return true;
  // SA code review 1: never let the library clone media or frames. Its own
  // cloners run BEFORE our transform: a video copy is reloaded (a request) and
  // waited on with no limit, and a same-origin frame's whole document is copied
  // in as <html>, which the transform would not recognise. Left out, they are
  // simply absent from the picture (a gap where they were).
  if (FILTERED_TAGS.has(element.tagName.toUpperCase())) return true;
  if (element.getAttribute('role') === 'dialog' || element.getAttribute('role') === 'alertdialog') return true;
  if (element.hasAttribute('data-radix-popper-content-wrapper')) return true;
  // A Radix portal is a direct child of <body> whose OWN children are the
  // dimming overlay (data-state) and the dialog. Only such a portal goes, never
  // the app root, even if a page renders an inline dialog deep inside it
  // (SA code review 15).
  const parent = element.parentElement;
  if (parent && parent.tagName === 'BODY') {
    if (element.hasAttribute('data-state')) return true;
    // SA L-1: only a real dialog portal. A Radix dialog portal always holds a
    // dialog; a page root whose first child is, say, a collapsible with
    // data-state keeps its content.
    if (element.hasAttribute('data-radix-portal')) return true;
    for (const child of Array.from(element.children)) {
      const role = child.getAttribute('role');
      if (role === 'dialog' || role === 'alertdialog') return true;
    }
  }
  return false;
}

/** The library calls `filter` expecting "keep this node". */
export function keepInIssueReportPicture(node: Node): boolean {
  return !isExcludedFromIssueReportPicture(node);
}

function isSafe(element: Element | null): boolean {
  let current: Element | null = element;
  while (current) {
    if (current.hasAttribute(ISSUE_REPORT_SAFE_TO_SHOW_ATTRIBUTE)) return true;
    current = current.parentElement;
  }
  return false;
}

function setStyle(element: Element, name: string, value: string): void {
  const style = (element as HTMLElement).style;
  if (style && typeof style.setProperty === 'function') style.setProperty(name, value, 'important');
}

function blankFormControl(element: Element): void {
  element.removeAttribute('placeholder');
  element.removeAttribute('value');
  if (element.tagName === 'INPUT') {
    (element as HTMLInputElement).value = '';
    const type = (element.getAttribute('type') ?? '').toLowerCase();
    if (type === 'checkbox' || type === 'radio') element.removeAttribute('checked');
  } else if (element.tagName === 'TEXTAREA') {
    (element as HTMLTextAreaElement).value = '';
    element.textContent = '';
  } else if (element.tagName === 'SELECT') {
    for (const option of Array.from(element.querySelectorAll('option'))) {
      option.textContent = '';
      option.removeAttribute('label');
      option.removeAttribute('value');
    }
  }
}

function emptyElement(element: Element): void {
  for (const attribute of ['src', 'srcdoc', 'data', 'poster']) element.removeAttribute(attribute);
  while (element.firstChild) element.removeChild(element.firstChild);
}

function isOtherOriginUrl(url: string | null, origin: string): boolean {
  if (!url) return false;
  if (url.startsWith('data:') || url.startsWith('blob:')) return false;
  try {
    return new URL(url, origin).origin !== origin;
  } catch {
    return true;
  }
}

function maskBox(element: Element, colour: string): void {
  setStyle(element, 'background-image', 'none');
  setStyle(element, 'background-color', colour);
  setStyle(element, 'color', colour);
  setStyle(element, '-webkit-text-fill-color', colour);
  setStyle(element, 'border-color', colour);
  setStyle(element, 'box-shadow', 'none');
  element.classList.add(ISSUE_REPORT_MASKED_CLASS);
}

/**
 * QA Bug 1: whether a parent already has its solid text box is tracked here,
 * not read from the masked class, because the element pass puts that class on
 * every element first (for the pseudo-content rule).
 */
function maskText(text: Text, colour: string, boxed: Set<Element>): void {
  const value = text.data;
  if (value.trim() === '') return;
  let replaced = '';
  for (const char of value) replaced += char.trim() === '' ? char : BLOCK;
  text.data = replaced;
  const parent = text.parentElement;
  if (parent && !boxed.has(parent)) {
    boxed.add(parent);
    /*
     * Invisible, not boxed (owner's call, 2026-12-14): the grey slabs made the
     * picture look broken. The characters are already gone (blocks above), and
     * transparent paint draws no pixel of them, so nothing is readable.
     * `colour` is kept for images and pictures, which still get a solid box.
     */
    void colour;
    setStyle(parent, 'color', 'transparent');
    // A style that paints text through this property (gradient or clipped
    // text) ignores `color`; without it those words would still be drawn.
    setStyle(parent, '-webkit-text-fill-color', 'transparent');
    // The background is left alone, so a chip or badge keeps its own colour.
    setStyle(parent, 'text-shadow', 'none');
    setStyle(parent, 'text-decoration-color', 'transparent');
    parent.classList.add(ISSUE_REPORT_MASKED_CLASS);
  }
}

export interface IssueReportCloneOptions {
  /** "Hide my details" (on by default, SG-3). */
  hide: boolean;
  /** The page origin, to tell another origin's images. */
  origin: string;
  /** The main scroller's id and its live scroll position (RC-4). */
  scroller?: { id: string; top: number; left: number };
  colour?: string;
  /**
   * "Hide only the owner's data" (owner's call, 2026-12-14: hiding every word
   * made the picture useless). Given, a text run this says is the app's OWN
   * wording stays readable; everything else is still boxed. Still fail-closed:
   * the test is an exact match against the app's fixed strings, so a name, an
   * email, an amount, a count or a sentence with a figure in it never matches.
   * Omitted, every word is boxed as before.
   */
  isAppText?: (text: string) => boolean;
  /**
   * A text run that fills one of the app's sentence templates, split into the
   * app's fixed words (shown) and what filled the gaps (hidden), or null.
   */
  appTemplateParts?: (text: string) => { show: boolean; text: string }[] | null;
}

/** Only symbols and punctuation (·, ×, →, •): no letter or digit, nothing to hide. */
function isOnlySymbols(value: string): boolean {
  for (const char of value) {
    if (char.toLowerCase() !== char.toUpperCase()) return false; // a cased letter
    if (char >= '0' && char <= '9') return false;
    const code = char.charCodeAt(0);
    if (code >= 0x0590 && code <= 0x05ff) return false; // Hebrew
    if (code >= 0x0600 && code <= 0x06ff) return false; // Arabic
    if (code >= 0x0660 && code <= 0x0669) return false;
  }
  return true;
}

/** An app icon (lucide, or a small drawn glyph), not a picture of anything the owner made. */
function isAppIcon(element: Element): boolean {
  const cls = element.getAttribute('class') ?? '';
  if (cls.includes('lucide')) return true;
  const width = Number(element.getAttribute('width'));
  const height = Number(element.getAttribute('height'));
  return width > 0 && height > 0 && width <= 32 && height <= 32;
}

/**
 * The transform over the finished clone (the capture library's `onCloneNode`).
 * Mutates `root` in place. Safe to call on any element tree.
 */
export function transformIssueReportClone(root: Node, options: IssueReportCloneOptions): void {
  if (!root || root.nodeType !== ELEMENT_NODE) return;
  const rootElement = root as Element;
  const colour = options.colour ?? ISSUE_REPORT_MASK_COLOUR;

  // RC-4: undo an open drawer's scroll lock on the copy.
  for (const name of ['overflow', 'padding-right', 'margin-right', 'pointer-events']) {
    (rootElement as HTMLElement).style?.removeProperty?.(name);
  }

  // The main scroller keeps its position: shift its content by what was scrolled.
  if (options.scroller && (options.scroller.top !== 0 || options.scroller.left !== 0)) {
    const scroller = rootElement.id === options.scroller.id ? rootElement : rootElement.querySelector(`#${options.scroller.id}`);
    if (scroller) {
      setStyle(scroller, 'overflow', 'hidden');
      for (const child of Array.from(scroller.children)) {
        setStyle(child, 'transform', `translate(${-options.scroller.left}px, ${-options.scroller.top}px)`);
      }
    }
  }

  const elements: Element[] = [rootElement, ...Array.from(rootElement.querySelectorAll('*'))];

  // ALWAYS: form values, frames and media, other-origin images (SG-6, SG-7).
  for (const element of elements) {
    if (FORM_TAGS.has(element.tagName)) blankFormControl(element);
    if (element.getAttribute('contenteditable') !== null && element.getAttribute('contenteditable') !== 'false') {
      element.textContent = '';
    }
    if (EMPTIED_TAGS.has(element.tagName)) {
      emptyElement(element);
      setStyle(element, 'background-color', colour);
    }
    if (element.tagName === 'IMG' && isOtherOriginUrl(element.getAttribute('src'), options.origin)) {
      element.setAttribute('src', ISSUE_REPORT_EMPTY_PIXEL);
      element.removeAttribute('srcset');
    }
    if (element.tagName === 'SOURCE') {
      element.removeAttribute('srcset');
      element.removeAttribute('src');
    }
  }

  if (!options.hide) return;

  // HIDING ON: fail-closed, outside safe-marked subtrees.
  for (const element of elements) {
    if (isSafe(element)) continue;
    const tag = element.tagName.toUpperCase();
    if (tag === 'IMG') {
      element.setAttribute('src', ISSUE_REPORT_EMPTY_PIXEL);
      element.removeAttribute('srcset');
      maskBox(element, colour);
    } else if (tag === 'SVG') {
      // In "only the owner's data" mode an app icon stays: it is the app's own
      // drawing, and boxing every icon is most of what made the picture ugly.
      if (options.isAppText && isAppIcon(element)) continue;
      while (element.firstChild) element.removeChild(element.firstChild);
      maskBox(element, colour);
    } else if (tag === 'PICTURE' || tag === 'CANVAS' || EMPTIED_TAGS.has(tag)) {
      maskBox(element, colour);
    } else {
      // Background images (data: included) and pseudo content go on every element.
      setStyle(element, 'background-image', 'none');
      element.classList.add(ISSUE_REPORT_MASKED_CLASS);
    }
  }

  // Text runs: walk every text node once.
  const doc = rootElement.ownerDocument;
  const walker = doc.createTreeWalker(rootElement, 4 /* NodeFilter.SHOW_TEXT */);
  const texts: Text[] = [];
  const boxedParents = new Set<Element>();
  let node = walker.nextNode();
  while (node) {
    if (node.nodeType === TEXT_NODE) texts.push(node as Text);
    node = walker.nextNode();
  }
  for (const text of texts) {
    const parent = text.parentElement;
    if (!parent || SKIP_TEXT_PARENTS.has(parent.tagName.toUpperCase())) continue;
    if (parent.closest('svg')) continue;
    if (isSafe(parent)) continue;
    if (options.isAppText) {
      const value = text.data.trim();
      if (isOnlySymbols(value) || options.isAppText(value)) continue;
      const parts = options.appTemplateParts?.(value);
      if (parts) {
        // Keep the app's words; only the filled-in gaps become invisible blocks.
        const fragment = doc.createDocumentFragment();
        const raw = text.data;
        const lead = raw.slice(0, raw.length - raw.trimStart().length);
        const trail = raw.slice(raw.trimEnd().length);
        if (lead) fragment.appendChild(doc.createTextNode(lead));
        if (trail) parts.push({ show: true, text: trail });
        for (const part of parts) {
          if (part.show) {
            fragment.appendChild(doc.createTextNode(part.text));
          } else {
            const span = doc.createElement('span');
            let blocks = '';
            for (const char of part.text) blocks += char.trim() === '' ? char : BLOCK;
            span.textContent = blocks;
            setStyle(span, 'color', 'transparent');
            setStyle(span, '-webkit-text-fill-color', 'transparent');
            setStyle(span, 'text-shadow', 'none');
            fragment.appendChild(span);
          }
        }
        parent.replaceChild(fragment, text);
        continue;
      }
    }
    maskText(text, colour, boxedParents);
  }

  // ::before / ::after content of every masked element is dropped.
  const style = doc.createElement('style');
  style.textContent = `.${ISSUE_REPORT_MASKED_CLASS}::before, .${ISSUE_REPORT_MASKED_CLASS}::after { content: none !important; background-image: none !important; }`;
  rootElement.appendChild(style);
}
