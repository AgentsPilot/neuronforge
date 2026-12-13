// lib/business-os/issue-reports/issueReportDevice.ts
//
// Business OS "Report an issue", M2 slice 2.1: browser, OS, device class and
// viewport (user side workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md
// task B.3; requirement §4.1 "Browser, OS, device class, viewport").
//
// Read in the browser when the form is sent, from the user agent string and
// the window size. Names and the major version only, never the full string
// (it can carry device model numbers). Nothing else about the device is read.
//
// PURE: takes the values as arguments so it is testable without a browser.
// No backslash appears in this file (lib/ is scanned by Tailwind).

import {
  ISSUE_REPORT_CONTEXT_CAPS,
  type IssueReportDevice,
} from '@/lib/business-os/issue-reports/issueReportContext';
import { capCodePoints } from '@/lib/business-os/issue-reports/issueReportRedact';

/** Ordered: the first match wins (Edge and Opera also say "Chrome"; Chrome also says "Safari"). */
const BROWSERS: ReadonlyArray<{ name: string; pattern: RegExp }> = [
  { name: 'Edge', pattern: /Edg(?:e|A|iOS)?[/]([0-9]+)/ },
  { name: 'Opera', pattern: /OPR[/]([0-9]+)/ },
  { name: 'Samsung Internet', pattern: /SamsungBrowser[/]([0-9]+)/ },
  { name: 'Firefox', pattern: /(?:Firefox|FxiOS)[/]([0-9]+)/ },
  { name: 'Chrome', pattern: /(?:Chrome|CriOS)[/]([0-9]+)/ },
  { name: 'Safari', pattern: /Version[/]([0-9]+)[^ ]* (?:Mobile[/][^ ]+ )?Safari/ },
];

function osOf(ua: string, maxTouchPoints: number): string {
  if (/iPhone|iPod/.test(ua)) return 'iOS';
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1)) return 'iPadOS';
  if (/Android/.test(ua)) return 'Android';
  if (/Windows/.test(ua)) return 'Windows';
  if (/CrOS/.test(ua)) return 'ChromeOS';
  if (/Mac OS X|Macintosh/.test(ua)) return 'macOS';
  if (/Linux/.test(ua)) return 'Linux';
  return 'Other';
}

function deviceClassOf(ua: string, os: string): IssueReportDevice['deviceClass'] {
  if (os === 'iPadOS') return 'tablet';
  if (/Android/.test(ua) && !/Mobile/.test(ua)) return 'tablet';
  if (/Mobi|iPhone|iPod|Android/.test(ua)) return 'mobile';
  return 'desktop';
}

/** The device facts of this browser. */
export function collectIssueReportDevice(input: {
  userAgent: string;
  maxTouchPoints: number;
  viewportWidth: number;
  viewportHeight: number;
}): IssueReportDevice {
  const ua = typeof input.userAgent === 'string' ? input.userAgent : '';
  let browser = 'Other';
  let browserVersion = '';
  for (const candidate of BROWSERS) {
    const match = candidate.pattern.exec(ua);
    if (match) {
      browser = candidate.name;
      browserVersion = match[1] ?? '';
      break;
    }
  }
  const os = osOf(ua, Number(input.maxTouchPoints) || 0);
  const clamp = (value: number) => Math.max(0, Math.min(20000, Math.round(Number(value) || 0)));
  return {
    browser: capCodePoints(browser, ISSUE_REPORT_CONTEXT_CAPS.browser),
    browserVersion: capCodePoints(browserVersion, ISSUE_REPORT_CONTEXT_CAPS.browserVersion),
    os: capCodePoints(os, ISSUE_REPORT_CONTEXT_CAPS.os),
    deviceClass: deviceClassOf(ua, os),
    viewport: { width: clamp(input.viewportWidth), height: clamp(input.viewportHeight) },
  };
}

/**
 * One line for the details list, as in the mockup: "Chrome 131 · macOS ·
 * desktop · 1440×900". `classLabel` is the translated device class word.
 */
export function describeIssueReportDevice(device: IssueReportDevice, classLabel: string = device.deviceClass): string {
  const name = device.browserVersion ? `${device.browser} ${device.browserVersion}` : device.browser;
  return `${name} · ${device.os} · ${classLabel} · ${device.viewport.width}×${device.viewport.height}`;
}
