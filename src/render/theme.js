/**
 * Thresholds and glyph helpers shared by every surface.
 *
 * Every surface shows what is used: rings and bars fill with it. The colour says how full: green under 50% used, yellow
 * to 80%, red over it.
 */

/**
 * @typedef {"ok" | "warn" | "danger" | "unknown" | "dim" | "bold" | "accent"} PaletteKey
 */

/**
 * @typedef {(key: PaletteKey, text: string) => string} Paint
 */

/**
 * @param {number | null} remainingPercent
 * @returns {PaletteKey}
 */
export function thresholdKey(remainingPercent) {
  if (remainingPercent === null || !Number.isFinite(remainingPercent)) return "unknown";
  if (remainingPercent > 50) return "ok";
  if (remainingPercent >= 20) return "warn";
  return "danger";
}

/**
 * Five-step ring glyph for compact status lines: it fills with what is used.
 *
 * @param {number | null} usedPercent
 * @returns {string}
 */
export function ringGlyph(usedPercent) {
  if (usedPercent === null || !Number.isFinite(usedPercent)) return "◌";
  if (usedPercent >= 87.5) return "●";
  if (usedPercent >= 62.5) return "◕";
  if (usedPercent >= 37.5) return "◑";
  if (usedPercent >= 12.5) return "◔";
  return "○";
}

/**
 * Percentage bar for the detailed panel: it fills with what is used.
 *
 * @param {number | null} usedPercent
 * @param {number} [width]
 * @returns {string}
 */
export function bar(usedPercent, width = 14) {
  if (usedPercent === null || !Number.isFinite(usedPercent)) {
    return "·".repeat(width);
  }
  const filled = Math.round((Math.min(100, Math.max(0, usedPercent)) / 100) * width);
  return "█".repeat(filled) + "░".repeat(Math.max(0, width - filled));
}

/**
 * What is used, as a whole number. 100 only when nothing at all is left: 99.6 stays 99, so "100%" always means used up.
 *
 * @param {number} usedPercent
 * @returns {number}
 */
export function wholeUsed(usedPercent) {
  if (usedPercent >= 100) return 100;
  return Math.min(99, Math.max(0, Math.round(usedPercent)));
}

/**
 * What is used, for display, tolerating missing values.
 *
 * @param {number | null} value
 * @returns {string}
 */
export function percentText(value) {
  if (value === null || !Number.isFinite(value)) return "  n/a";
  return `${wholeUsed(value)}%`.padStart(5);
}

const ANSI = {
  ok: "\u001b[32m",
  warn: "\u001b[33m",
  danger: "\u001b[31m",
  unknown: "\u001b[90m",
  dim: "\u001b[2m",
  bold: "\u001b[1m",
  accent: "\u001b[36m",
  reset: "\u001b[0m",
};

/**
 * ANSI palette used by the terminal CLI.
 *
 * @param {{ color?: boolean, env?: Record<string, string | undefined>, isTty?: boolean }} [options]
 * @returns {Paint}
 */
export function ansiPalette(options = {}) {
  const env = options.env ?? process.env;
  const isTty = options.isTty ?? Boolean(process.stdout?.isTTY);
  const enabled =
    options.color ?? (isTty && env.NO_COLOR === undefined && env.TERM !== "dumb");
  if (!enabled) return (_key, text) => text;
  return (key, text) => `${ANSI[key] ?? ""}${text}${ANSI.reset}`;
}

/**
 * Identity palette used when the caller already styles its own output
 * (for example the Pi TUI, which paints through its theme).
 *
 * @returns {Paint}
 */
export function plainPalette() {
  return (_key, text) => text;
}
