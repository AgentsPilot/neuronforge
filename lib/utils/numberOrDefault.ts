// lib/utils/numberOrDefault.ts
//
// A stored number, or the default when there is no usable number.
//
// Why this exists (2026-12-13): runtime readers of `system_settings_config`
// wrote `parseFloat(v) || 0.1`. `||` treats 0 as "missing", so an admin who
// saved 0 (temperature 0, a routing weight of 0) saw 0 on the admin page while
// agents kept running with the default. Only a value that is not a finite
// number — absent, empty, unparseable — falls back now.
//
// Pass the already-parsed value (`parseFloat(raw)`, `parseInt(raw)`, or a
// field of parsed JSON). Deliberately does NOT coerce: `null`, `''`, `true`
// and numeric strings are "not a number" here, so the caller keeps control of
// how a stored string is parsed.

export function numberOrDefault(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}
