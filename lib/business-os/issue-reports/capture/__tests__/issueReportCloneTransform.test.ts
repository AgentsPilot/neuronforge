/**
 * @jest-environment jsdom
 *
 * The clone transform (user side workplan D-16, G.2; SA RC-4, RC-5, RC-11 i,
 * OQ-S18; requirement SG-4 to SG-8). Run on a DOM fixture, as the capture
 * library's onCloneNode runs it on the copy. jsdom has no layout, so pixel
 * claims are QA's; this proves what the copy becomes. No backslash in this file.
 */

import {
  ISSUE_REPORT_EMPTY_PIXEL,
  ISSUE_REPORT_MASKED_CLASS,
  isExcludedFromIssueReportPicture,
  transformIssueReportClone,
} from '../issueReportCloneTransform';

const ORIGIN = 'https://app.example.com';
const BLOCK = String.fromCharCode(0x2588);

function fixture(): HTMLElement {
  const root = document.createElement('div');
  root.innerHTML = `
    <div data-bos-safe-to-show=""><h1 id="title">Report header</h1><button id="safe-button">Settings</button></div>
    <section id="money"><span id="amount">$1,240.00</span><p id="name">Maya Rosen</p><button id="client-button">Maya Rosen</button></section>
    <input id="email" value="maya@example.com" placeholder="Card 4242">
    <textarea id="note">Private note</textarea>
    <select id="client"><option value="a">Noa Katz</option><option value="b" selected>Maya Rosen</option></select>
    <div id="editable" contenteditable="true">Phone 054-123-4567</div>
    <iframe id="frame" src="https://js.stripe.com/card"></iframe>
    <video id="video" src="/clip.mp4" poster="/poster.jpg"><source src="/clip.webm"></video>
    <img id="other" src="https://cdn.example.net/avatar.png">
    <img id="own" src="/logo.png">
    <picture id="picture"><source id="source" srcset="/a.webp"><img id="picture-img" src="/a.png"></picture>
    <svg id="chart"><text>$2,010</text><rect></rect></svg>
    <span id="bg" style="background-image: url(data:image/png;base64,AAAA)">x</span>
    <object id="object" data="/a.svg"></object>
    <embed id="embed" src="/a.svg">
    <style id="page-style">.x { color: red; }</style>
  `;
  document.body.appendChild(root);
  return root;
}

const byId = (root: HTMLElement, id: string) => root.querySelector(`#${id}`) as HTMLElement;

afterEach(() => {
  document.body.innerHTML = '';
});

describe('always, hiding on or off (SG-6, SG-7)', () => {
  it.each([[true], [false]])('hide=%p: inputs, placeholders, textarea, options and editable text are blank', (hide) => {
    const root = fixture();
    transformIssueReportClone(root, { hide, origin: ORIGIN });
    const email = byId(root, 'email') as HTMLInputElement;
    expect(email.value).toBe('');
    expect(email.getAttribute('value')).toBeNull();
    expect(email.getAttribute('placeholder')).toBeNull();
    expect((byId(root, 'note') as HTMLTextAreaElement).value).toBe('');
    expect(byId(root, 'note').textContent).toBe('');
    for (const option of Array.from(root.querySelectorAll('option'))) expect(option.textContent).toBe('');
    expect(byId(root, 'editable').textContent).toBe('');
  });

  it.each([[true], [false]])('hide=%p: frames, video, object and embed are emptied; another origin image becomes the empty pixel', (hide) => {
    const root = fixture();
    transformIssueReportClone(root, { hide, origin: ORIGIN });
    expect(byId(root, 'frame').getAttribute('src')).toBeNull();
    expect(byId(root, 'video').getAttribute('src')).toBeNull();
    expect(byId(root, 'video').getAttribute('poster')).toBeNull();
    expect(byId(root, 'video').children).toHaveLength(0);
    expect(byId(root, 'object').getAttribute('data')).toBeNull();
    expect(byId(root, 'embed').getAttribute('src')).toBeNull();
    expect(byId(root, 'other').getAttribute('src')).toBe(ISSUE_REPORT_EMPTY_PIXEL);
    expect(byId(root, 'source').getAttribute('srcset')).toBeNull();
  });

  it('hiding off: the page text and our own images stay as they are', () => {
    const root = fixture();
    transformIssueReportClone(root, { hide: false, origin: ORIGIN });
    expect(byId(root, 'amount').textContent).toBe('$1,240.00');
    expect(byId(root, 'own').getAttribute('src')).toBe('/logo.png');
    expect(root.querySelector('style:last-child')?.textContent).not.toContain(ISSUE_REPORT_MASKED_CLASS);
  });
});

describe('hiding on: fail-closed (D-1, RC-5, OQ-S18)', () => {
  it('every text run outside the safe mark becomes solid blocks with a solid box, a button with a name included', () => {
    const root = fixture();
    transformIssueReportClone(root, { hide: true, origin: ORIGIN });
    for (const id of ['amount', 'name', 'client-button']) {
      const element = byId(root, id);
      expect(element.textContent?.replace(new RegExp(BLOCK, 'g'), '').trim()).toBe('');
      // Invisible since 2026-12-14, not a solid box: no pixel of the text is drawn.
      expect(element.style.getPropertyValue('color')).toBe('transparent');
      expect(element.classList.contains(ISSUE_REPORT_MASKED_CLASS)).toBe(true);
    }
    expect(root.textContent).not.toContain('Maya');
    expect(root.textContent).not.toContain('1,240');
  });

  it('the safe-marked subtree is kept exactly', () => {
    const root = fixture();
    transformIssueReportClone(root, { hide: true, origin: ORIGIN });
    expect(byId(root, 'title').textContent).toBe('Report header');
    expect(byId(root, 'safe-button').textContent).toBe('Settings');
    expect(byId(root, 'title').classList.contains(ISSUE_REPORT_MASKED_CLASS)).toBe(false);
  });

  it('images (ours too), pictures, inline SVG (whole), object and embed become solid boxes; SVG text is gone', () => {
    const root = fixture();
    transformIssueReportClone(root, { hide: true, origin: ORIGIN });
    expect(byId(root, 'own').getAttribute('src')).toBe(ISSUE_REPORT_EMPTY_PIXEL);
    expect(byId(root, 'picture-img').getAttribute('src')).toBe(ISSUE_REPORT_EMPTY_PIXEL);
    expect(byId(root, 'chart').childNodes).toHaveLength(0);
    for (const id of ['own', 'picture', 'chart', 'object', 'embed']) expect(byId(root, id).classList.contains(ISSUE_REPORT_MASKED_CLASS)).toBe(true);
  });

  it('CSS background images (data: included) are removed and pseudo content is dropped by one appended rule', () => {
    const root = fixture();
    transformIssueReportClone(root, { hide: true, origin: ORIGIN });
    expect(byId(root, 'bg').style.getPropertyValue('background-image')).toBe('none');
    const rule = root.lastElementChild;
    expect(rule?.tagName).toBe('STYLE');
    expect(rule?.textContent).toContain(`.${ISSUE_REPORT_MASKED_CLASS}::before`);
    expect(rule?.textContent).toContain('content: none !important');
  });

  it('the page own style text is never rewritten', () => {
    const root = fixture();
    transformIssueReportClone(root, { hide: true, origin: ORIGIN });
    expect(byId(root, 'page-style').textContent).toBe('.x { color: red; }');
  });
});

describe('RC-4: the copy of a page under an open drawer', () => {
  it('the scroll lock is removed from the clone root and the main scroller keeps its position', () => {
    const root = document.createElement('body');
    root.style.overflow = 'hidden';
    root.style.paddingRight = '15px';
    root.style.pointerEvents = 'none';
    root.innerHTML = '<div id="scroller"><div id="content">x</div></div>';
    transformIssueReportClone(root, { hide: false, origin: ORIGIN, scroller: { id: 'scroller', top: 240, left: 0 } });
    expect(root.style.overflow).toBe('');
    expect(root.style.paddingRight).toBe('');
    expect(root.style.pointerEvents).toBe('');
    expect((root.querySelector('#content') as HTMLElement).style.getPropertyValue('transform')).toBe('translate(0px, -240px)');
  });

  it('SA code review 1: video, audio, frames, object and embed are never cloned at all', () => {
    for (const tag of ['video', 'audio', 'iframe', 'object', 'embed']) {
      expect(isExcludedFromIssueReportPicture(document.createElement(tag))).toBe(true);
    }
    expect(isExcludedFromIssueReportPicture(document.createElement('img'))).toBe(false);
  });

  it('SA code review 15: an inline dialog deep in the app root never drops the app root', () => {
    document.body.innerHTML = '<div id="app"><main><div role="dialog" data-state="open">inline</div></main></div>';
    expect(isExcludedFromIssueReportPicture(document.getElementById('app') as HTMLElement)).toBe(false);
  });

  it('SA L-1: a page root whose first child carries data-state (a collapsible) keeps its content', () => {
    document.body.innerHTML = '<div id="root"><div data-state="closed">menu</div><main>page</main></div>';
    expect(isExcludedFromIssueReportPicture(document.getElementById('root') as HTMLElement)).toBe(false);
  });

  it('QA Bug 1: hiding on paints the solid box on the text parent even though every element was marked first', () => {
    const root = document.createElement('div');
    root.innerHTML = '<p id="p">Maya Rosen</p>';
    transformIssueReportClone(root, { hide: true, origin: ORIGIN });
    const p = root.querySelector('#p') as HTMLElement;
    // The text paint, now invisible rather than a solid box (2026-12-14).
    expect(p.style.getPropertyValue('color')).toBe('transparent');
  });

  it('the filter leaves out the overlay, any dialog and the whole drawer portal (SG-8)', () => {
    document.body.innerHTML = `
      <div id="app"><main>page</main></div>
      <div id="portal"><div data-state="open" class="overlay"></div><div role="dialog">drawer</div></div>
      <div id="flash" data-issue-report-exclude=""></div>
      <div id="loose" data-state="open"></div>`;
    const el = (id: string) => document.getElementById(id) as HTMLElement;
    expect(isExcludedFromIssueReportPicture(el('app'))).toBe(false);
    expect(isExcludedFromIssueReportPicture(el('portal'))).toBe(true);
    expect(isExcludedFromIssueReportPicture(el('flash'))).toBe(true);
    expect(isExcludedFromIssueReportPicture(el('loose'))).toBe(true);
    expect(isExcludedFromIssueReportPicture(document.querySelector('[role="dialog"]') as HTMLElement)).toBe(true);
    expect(isExcludedFromIssueReportPicture(document.createTextNode('x'))).toBe(false);
  });
});
