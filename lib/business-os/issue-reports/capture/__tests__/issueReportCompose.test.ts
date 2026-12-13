/**
 * The one composed picture (user side workplan D-18, H.4; SA OQ-S15;
 * requirement SG-4, SG-10). jsdom has no canvas, so a recording fake stands in.
 */

import {
  ISSUE_REPORT_JPEG_QUALITIES,
  ISSUE_REPORT_STROKE_COLOUR,
  composeIssueReportPicture,
  issueReportComposeSize,
  issueReportJpeg,
} from '../issueReportCompose';

type Op = [string, ...unknown[]];

function fakeCanvas(width: number, height: number, blobs: Array<Blob | null> = []) {
  const ops: Op[] = [];
  const ctx: Record<string, unknown> = {};
  for (const name of ['drawImage', 'beginPath', 'moveTo', 'lineTo', 'stroke']) ctx[name] = (...a: unknown[]) => ops.push([name, ...a]);
  const qualities: number[] = [];
  const canvas = {
    width,
    height,
    getContext: () => ctx,
    toBlob: (cb: (b: Blob | null) => void, _type: string, quality: number) => {
      qualities.push(quality);
      cb(blobs.shift() ?? null);
    },
  } as unknown as HTMLCanvasElement;
  return { canvas, ops, ctx, qualities };
}

describe('issueReportComposeSize (OQ-S15)', () => {
  it('longest side at most 1,600, never enlarged', () => {
    expect(issueReportComposeSize(3200, 1800)).toEqual({ width: 1600, height: 900 });
    expect(issueReportComposeSize(900, 2400)).toEqual({ width: 600, height: 1600 });
    expect(issueReportComposeSize(1200, 800)).toEqual({ width: 1200, height: 800 });
  });
});

describe('composeIssueReportPicture (SG-4, SG-10)', () => {
  it('draws the base once at the upload size, then every stroke in red into the same canvas', () => {
    const base = fakeCanvas(3200, 1800).canvas;
    let made: ReturnType<typeof fakeCanvas> | null = null;
    const out = composeIssueReportPicture(base, [[{ x: 0.5, y: 0.5 }, { x: 0.75, y: 0.5 }], [{ x: 0.1, y: 0.1 }]], (w, h) => {
      made = fakeCanvas(w, h);
      return made.canvas;
    });
    expect([out.width, out.height]).toEqual([1600, 900]);
    const ops = made!.ops;
    expect(ops[0]).toEqual(['drawImage', base, 0, 0, 1600, 900]);
    expect(ops.filter((op) => op[0] === 'stroke')).toHaveLength(2);
    expect(ops).toContainEqual(['moveTo', 800, 450]);
    expect(ops).toContainEqual(['lineTo', 1200, 450]);
    expect(made!.ctx.strokeStyle).toBe(ISSUE_REPORT_STROKE_COLOUR);
  });

  it('StrictMode fix (b): a 0-width base never reaches drawImage, and a canvas still comes back', () => {
    let made: ReturnType<typeof fakeCanvas> | null = null;
    const out = composeIssueReportPicture(fakeCanvas(0, 900).canvas, [[{ x: 0.5, y: 0.5 }]], (w, h) => ((made = fakeCanvas(w, h)), made.canvas));
    expect(out).toBeDefined();
    expect(made!.ops.filter((op) => op[0] === 'drawImage')).toEqual([]);
  });

  it('no strokes: only the base is drawn', () => {
    let made: ReturnType<typeof fakeCanvas> | null = null;
    composeIssueReportPicture(fakeCanvas(800, 600).canvas, [], (w, h) => ((made = fakeCanvas(w, h)), made.canvas));
    expect(made!.ops.map((op) => op[0])).toEqual(['drawImage']);
  });
});

describe('issueReportJpeg (OQ-S15)', () => {
  const jpeg = (size: number) => new Blob([new Uint8Array(size)], { type: 'image/jpeg' });

  it('one image: the first try when under 1 MB', async () => {
    const fake = fakeCanvas(10, 10, [jpeg(1000)]);
    const blob = await issueReportJpeg(fake.canvas);
    expect(blob?.size).toBe(1000);
    expect(fake.qualities).toEqual([ISSUE_REPORT_JPEG_QUALITIES[0]]);
  });

  it('one retry at the lower quality, then no picture', async () => {
    const retry = fakeCanvas(10, 10, [jpeg(2_000_000), jpeg(900_000)]);
    expect((await issueReportJpeg(retry.canvas))?.size).toBe(900_000);
    expect(retry.qualities).toEqual([...ISSUE_REPORT_JPEG_QUALITIES]);
    expect(await issueReportJpeg(fakeCanvas(10, 10, [jpeg(2_000_000), jpeg(2_000_000)]).canvas)).toBeNull();
  });

  it('a browser that answers another type is refused (never a PNG fallback)', async () => {
    const png = new Blob([new Uint8Array(10)], { type: 'image/png' });
    expect(await issueReportJpeg(fakeCanvas(10, 10, [png, png]).canvas)).toBeNull();
  });
});
