/**
 * Browser, OS, device class and viewport from the user agent (user side
 * workplan task B.3; requirement §4.1). Names and major version only.
 */

import { collectIssueReportDevice, describeIssueReportDevice } from '../issueReportDevice';

const UA = {
  chromeMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.86 Safari/537.36',
  safariIphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  edgeWindows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.2903.70',
  firefoxLinux: 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
  androidTablet: 'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  androidPhone: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  ipadDesktopMode: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
};

const collect = (userAgent: string, maxTouchPoints = 0) =>
  collectIssueReportDevice({ userAgent, maxTouchPoints, viewportWidth: 1440, viewportHeight: 900 });

describe('collectIssueReportDevice', () => {
  it.each([
    ['chromeMac', 0, 'Chrome', '131', 'macOS', 'desktop'],
    ['safariIphone', 5, 'Safari', '17', 'iOS', 'mobile'],
    ['edgeWindows', 0, 'Edge', '131', 'Windows', 'desktop'],
    ['firefoxLinux', 0, 'Firefox', '133', 'Linux', 'desktop'],
    ['androidTablet', 5, 'Chrome', '131', 'Android', 'tablet'],
    ['androidPhone', 5, 'Chrome', '131', 'Android', 'mobile'],
    ['ipadDesktopMode', 5, 'Safari', '17', 'iPadOS', 'tablet'],
  ])('%s', (key, touch, browser, version, os, deviceClass) => {
    expect(collect(UA[key as keyof typeof UA], touch as number)).toEqual({
      browser,
      browserVersion: version,
      os,
      deviceClass,
      viewport: { width: 1440, height: 900 },
    });
  });

  it('never keeps the full user agent (no device model)', () => {
    expect(JSON.stringify(collect(UA.androidTablet))).not.toContain('SM-X710');
  });

  it('an unknown agent and odd sizes are safe', () => {
    expect(collectIssueReportDevice({ userAgent: '', maxTouchPoints: 0, viewportWidth: -5, viewportHeight: 99999 })).toEqual({
      browser: 'Other',
      browserVersion: '',
      os: 'Other',
      deviceClass: 'desktop',
      viewport: { width: 0, height: 20000 },
    });
  });
});

describe('describeIssueReportDevice', () => {
  it('reads as in the mockup', () => {
    expect(describeIssueReportDevice(collect(UA.chromeMac))).toBe('Chrome 131 · macOS · desktop · 1440×900');
    expect(describeIssueReportDevice(collect(UA.chromeMac), 'מחשב')).toBe('Chrome 131 · macOS · מחשב · 1440×900');
  });
});
