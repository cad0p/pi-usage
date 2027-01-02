/**
 * Usage resets: what an account can use, once each, to empty a used-up window before its time. How many it has and when
 * they expire. Reading only: nothing in pi-usage can use one, because that can't be undone.
 *
 * Three states, never mixed up: a count (0 is one the provider said), a page (the provider says it shows them only
 * there), and no value at all, which is "unknown" and is drawn as nothing.
 */

import { finiteNumber, humanDuration, stringValue } from "./model.js";

/** Where Claude shows them, by its own help: support.claude.com/en/articles/17007452-what-is-a-limit-reset */
const CLAUDE_PAGE = "https://claude.ai/settings/usage";

/** An address, and not something that only looks like one. */
const ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * The usage page reached through Claude's sign-in form, with this account's own address filled in.
 *
 * Measured 2027-01-02 in a browser signed out of everything: `/login?email=<addr>` puts the address in the field, while the
 * usage link itself drops it (`/settings/usage?email=` bounces to the form with the field empty) and `next=` is thrown
 * away. `returnTo` is Claude's own landing key — what it asks for when it sends a signed-out person to sign in — so the
 * person lands on the usage page.
 *
 * It cannot choose the account: a browser already signed in as somebody else finishes as that account, the field filled
 * or not (Claude Code's own `auth login --email` has the same hole, anthropics/claude-code#87922). That is why the
 * address is said beside the link.
 */
function claudePage(address) {
  if (typeof address !== "string" || !ADDRESS.test(address)) return CLAUDE_PAGE;
  return `https://claude.ai/login?email=${encodeURIComponent(address)}&returnTo=${encodeURIComponent("/settings/usage")}`;
}


const DAY_MS = 86_400_000;

/**
 * @typedef {Object} Resets
 * @property {number} [count]        How many the account has now. Absent with `page`.
 * @property {string[]} [expiresAt]  ISO times, soonest first: of as many of them as the provider told.
 * @property {string} [page]         The provider answers that it shows them only on its own page: this one.
 * @property {string} [address]      Whose page it is, when the answer is that account's owner's alone: the address the
 *   link opens with, and the words beside it.
 * @property {string} [why]          Why the provider said the account has no resets to speak of ("tenure", "surface", …): it
 *   said no, and its reason is the difference between "none right now" and "it didn't say" (resetsText says which).
 */

/** @param {unknown} value @returns {Record<string, any>} */
const record = (value) => (value && typeof value === "object" && !Array.isArray(value) ? /** @type {Record<string, any>} */ (value) : {});

/** @param {unknown} value @returns {number | null} */
function countOf(value) {
  const count = finiteNumber(value);
  return count !== null && Number.isInteger(count) && count >= 0 ? count : null;
}

/**
 * An expiry that was told. NaN for one that can't be read, null for none.
 *
 * @param {unknown} value
 */
const timeOf = (value) => (value === null || value === undefined || value === "" ? null : Date.parse(stringValue(value) ?? ""));

/** @param {number[]} times */
const sorted = (times) => [...times].sort((a, b) => a - b).map((time) => new Date(time).toISOString());

/**
 * ChatGPT's resets. The usage answer has the count; the list (a read of its own) has the dates, and may be missing.
 * Dates that are past stay in, here and for Claude: a kept answer is read again later, and resetsLeft takes them off the count.
 *
 * @param {unknown} summary  `rate_limit_reset_credits` of the usage answer.
 * @param {unknown} list     The answer of `rate-limit-reset-credits`, if there is one.
 * @returns {Resets | undefined}
 */
export function chatgptResets(summary, list) {
  const count = countOf(record(summary).available_count);
  if (count === null) return undefined;
  const credits = record(list).credits;
  const times = (Array.isArray(credits) ? credits : [])
    .map(record)
    .filter((one) => one.reset_type === "codex_rate_limits" && one.status === "available")
    .map((one) => timeOf(one.expires_at))
    .filter((time) => time !== null && !Number.isNaN(time));
  // More dates than resets: the soonest are the ones that are gone.
  return { count, expiresAt: sorted(/** @type {number[]} */ (times)).slice(Math.max(0, times.length - count)) };
}

/**
 * Claude's resets, `cedar_ember` of its usage answer. Claude Code is told them; anything else used to be answered
 * "surface", which is not 0. Either way an account Claude says is not eligible keeps the page: that, or an error, is
 * today's line and nothing more.
 *
 * @param {unknown} answer
 * @param {string | null} [address]  The account's own address, given ONLY where the answer is the owner's alone (a
 *   piercloud's relay names it on the admin socket and nowhere else). Absent, the page is the plain one.
 * @returns {Resets | undefined}
 */
export function claudeResets(answer, address) {
  const { eligible, grants } = record(answer);
  // Claude said no, for whatever reason it gives ("surface", "tenure", …): the page, and no number. The reason travels so
  // the line can say which of the two it is: "No usage resets right now" (tenure, Claude's own words on its usage page
  // measured 2027-01-02: "No resets right now"), or that Claude didn't say.
  if (eligible === false)
    return {
      page: claudePage(address),
      ...(ADDRESS.test(address ?? "") ? { address } : {}),
      why: stringValue(answer.ineligible_reason) ?? "",
    };
  if (eligible !== true || !Array.isArray(grants)) return undefined;
  let count = 0;
  let unsure = false;
  /** @type {number[]} */
  const times = [];
  for (const grant of grants.map(record)) {
    const left = countOf(grant.resets_left);
    const ends = timeOf(grant.ends_at);
    if (left === 0) continue;
    // One it can't read, or can't be used at this moment, is neither one he has nor none.
    if (left === null || Number.isNaN(ends) || grant.paused === true || grant.usable_now === false) {
      unsure = true;
      continue;
    }
    count += left;
    if (ends !== null) for (let each = 0; each < Math.min(left, 32); each++) times.push(ends);
  }
  return count === 0 && unsure ? undefined : { count, expiresAt: sorted(times) };
}

/**
 * What is left of them now: earlier numbers can hold one that expired since. Undefined when that leaves none, because
 * the provider hasn't said 0.
 *
 * @param {Resets | null | undefined} resets
 * @param {number} [now]
 * @returns {{ count: number, expiresAt: string[] } | undefined}
 */
export function resetsLeft(resets, now = Date.now()) {
  if (typeof resets?.count !== "number") return undefined;
  const told = resets.expiresAt ?? [];
  const expiresAt = told.filter((time) => Date.parse(time) > now);
  const count = resets.count - (told.length - expiresAt.length);
  return count <= 0 && resets.count > 0 ? undefined : { count, expiresAt };
}

/**
 * Under a day the time that is left says more than a date: "in 5h 12m", "Jan 14", "Jan 14, 2028".
 *
 * @param {string} time
 * @param {number} now
 * @param {string | undefined} locale
 */
function expiryText(time, now, locale) {
  const at = Date.parse(time);
  if (at - now < DAY_MS) return `in ${humanDuration(Math.max(60, Math.round((at - now) / 1000)))}`;
  const far = at - now > 180 * DAY_MS && new Date(at).getFullYear() !== new Date(now).getFullYear();
  return new Date(at).toLocaleDateString(locale, { day: "numeric", month: "short", ...(far ? { year: "numeric" } : {}) });
}

/** Of more days than this the soonest are named: those are the ones that matter. */
const SHOWN = 3;

/**
 * How a line says it. `days` is "" when nobody told any, and one day when `all` is false: the first of them to expire.
 *
 * @param {number} count
 * @param {string} days
 * @param {boolean} all
 */
function english(count, days, all) {
  const what = count === 1 ? "1 usage reset" : `${count} usage resets`;
  if (days === "") return what;
  return all ? `${what}, ${count === 1 ? "expires" : "expire"} ${days}` : `${what}, the first expires ${days}`;
}

/**
 * "2 usage resets, expire Jan 14, Jan 20", for the pi CLI and Pi Roam alike. "" when it isn't known.
 *
 * A provider that said "not eligible" for a reason is never a count and never nothing: it is `none` where the reason is
 * that the account is too young (Claude's "tenure", and its own usage page says "No resets right now"), and `unsaid`
 * otherwise (Claude's "surface" is not a count of 0: it is Claude not saying).
 *
 * @param {Resets | null | undefined} resets
 * @param {{ now?: number, locale?: string, none?: string, unsaid?: string, say?: typeof english }} [options]
 *   `none`: what 0 is called; `unsaid`: what an answer with a reason but no number is called; `say`: the sentence in
 *   another language.
 * @returns {string}
 */
export function resetsText(resets, { now = Date.now(), locale, none = "", unsaid = "", say = english } = {}) {
  // A "no" with a reason, before any count: there is none to left() about.
  if (typeof resets?.why === "string") return resets.why === "tenure" ? none : unsaid;
  const left = resetsLeft(resets, now);
  if (left === undefined) return "";
  const { count, expiresAt } = left;
  if (count === 0) return none;
  const all = expiresAt.length === count;
  const days = [...new Set(expiresAt.map((time) => expiryText(time, now, locale)))];
  if (!all) return say(count, days[0] ?? "", false);
  return say(count, days.slice(0, SHOWN).join(", ") + (days.length > SHOWN ? ", …" : ""), true);
}
