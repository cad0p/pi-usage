/**
 * Provider tests. Every response is a fixture; no network call is made and no
 * real credential is used.
 */

import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { fetchQuota as fetchClaude } from "../src/providers/claude.js";
import { fetchQuota as fetchCodex } from "../src/providers/codex.js";
import { fetchQuota as fetchAntigravity } from "../src/providers/antigravity.js";
import { fetchQuota as fetchOpenCodeGo } from "../src/providers/opencode-go.js";
import { errorKind } from "../src/providers/error-kind.js";
import { normalizeCredential } from "../src/auth/pi-auth.js";
import { redact } from "../src/http.js";
import {
  antigravityUsageBody,
  claudeUsageBody,
  codexUsageBody,
  jsonResponse,
  makeFakeJwt,
  routedFetch,
} from "./helpers.mjs";

const NOW = 1_800_000_000_000;

test("claude: reads five_hour and seven_day and formats the overage with its decimal scale", async () => {
  const { fetchFn, calls } = routedFetch([["api.anthropic.com", () => jsonResponse(claudeUsageBody())]]);
  const credential = normalizeCredential("anthropic", { type: "oauth", access: "sk-ant-oat01-FAKE" }, "/tmp/auth.json");
  assert.ok(credential);

  const result = await fetchClaude(credential, { now: NOW, fetchFn });
  assert.equal(result.ok, true);
  assert.equal(result.label, "Claude (Pi)");
  assert.deepEqual(result.windows.map((window) => window.id), ["5h", "weekly"]);
  assert.equal(result.windows[0].remainingPercent, 96);
  assert.match(result.windows[1].note ?? "", /29\.08 USD/);

  const headers = /** @type {Record<string, string>} */ (calls[0].init.headers);
  assert.equal(headers["anthropic-beta"], "oauth-2025-04-20");
  assert.equal(headers.Authorization, "Bearer sk-ant-oat01-FAKE");
});

test("claude: the resets page names the account only where the answer is the owner's alone", async () => {
  // The relay's own answer names the account, and only on the admin socket (the owner's); a laptop's store holds no
  // address at all, and a slice's model socket is answered without one. So the address is taken from that source only.
  const body = () => ({
    five_hour: { utilization: 4, resets_at: "2030-01-01T10:00:00.000Z" },
    seven_day: { utilization: 11, resets_at: "2030-01-08T10:00:00.000Z" },
    cedar_ember: { eligible: false, ineligible_reason: "tenure", grants: [] },
  });
  const base = { family: "claude", label: "Claude (Pi)", kind: "oauth", access: "sk-ant-oat01-FAKE", source: "try", slot: null };
  const ask = async (more) => {
    const { fetchFn } = routedFetch([["api.anthropic.com", () => jsonResponse(body())]]);
    return fetchClaude({ ...base, ...more }, { now: NOW, fetchFn });
  };

  const owners = await ask({ source: "pc-model-relay", email: "person@example.com" });
  assert.equal(owners.resets.page, "https://claude.ai/login?email=person%40example.com&returnTo=%2Fsettings%2Fusage");
  assert.equal(owners.resets.address, "person@example.com");

  // A guest, or this machine: the plain page, and nothing naming the account.
  for (const plain of [{ source: "pc-model-relay" }, { source: "/home/person/.pi/agent/auth.json", email: "person@example.com" }]) {
    const quota = await ask(plain);
    assert.equal(quota.resets.page, "https://claude.ai/settings/usage");
    assert.equal(quota.resets.address, undefined);
  }
});

test("claude: a 401 degrades with a re-login hint instead of throwing", async () => {
  const { fetchFn } = routedFetch([["api.anthropic.com", () => jsonResponse({}, { status: 401 })]]);
  const credential = normalizeCredential("anthropic", { type: "oauth", access: "sk-ant-oat01-FAKE" }, "/tmp/auth.json");
  assert.ok(credential);
  const result = await fetchClaude(credential, { now: NOW, fetchFn });
  assert.equal(result.ok, false);
  assert.match(result.error ?? "", /use any Claude model in Pi/);
});

test("claude: an api_key sibling is a working account with no plan windows and no request", async () => {
  const { fetchFn, calls } = routedFetch([["api.anthropic.com", () => jsonResponse(claudeUsageBody())]]);
  const credential = normalizeCredential("anthropic-1-api", { type: "api_key", key: "sk-ant-FAKE" }, "/tmp/auth.json");
  assert.ok(credential);
  assert.equal(credential.kind, "api_key");
  assert.equal(credential.slot, "1-api");

  const result = await fetchClaude(credential, { now: NOW, fetchFn });
  assert.equal(result.ok, true);
  assert.equal(result.error, null);
  assert.equal(result.plan, null);
  assert.deepEqual(result.windows, []);
  assert.equal(result.note, "API key · pay-as-you-go, no plan windows (Anthropic shows API keys no balance)");
  assert.equal(calls.length, 0, "the key is never sent to the usage endpoint");
});

test("codex: an api_key sibling is a working account with no plan windows and no request", async () => {
  const { fetchFn, calls } = routedFetch([["chatgpt.com", () => jsonResponse(codexUsageBody())]]);
  const credential = normalizeCredential("openai-codex-1-api", { type: "api_key", key: "sk-FAKE" }, "/tmp/auth.json");
  assert.ok(credential);
  assert.equal(credential.kind, "api_key");
  assert.equal(credential.slot, "1-api");

  const result = await fetchCodex(credential, { now: NOW, fetchFn });
  assert.equal(result.ok, true);
  assert.equal(result.error, null);
  assert.equal(result.plan, null);
  assert.deepEqual(result.windows, []);
  assert.equal(result.note, "API key · pay-as-you-go, no plan windows (OpenAI shows API keys no balance)");
  assert.equal(calls.length, 0, "the key is never sent to the usage endpoint");
});

test("codex: maps primary/secondary windows by their real length and sends chatgpt-account-id", async () => {
  const access = makeFakeJwt({
    "https://api.openai.com/auth": { chatgpt_account_id: "acct_fixture", chatgpt_plan_type: "plus" },
    exp: 1_900_000_000,
  });
  const { fetchFn, calls } = routedFetch([["chatgpt.com", () => jsonResponse(codexUsageBody())]]);
  const credential = normalizeCredential("openai-codex", { type: "oauth", access, refresh: "rt.1.fake" }, "/tmp/auth.json");
  assert.ok(credential);

  const result = await fetchCodex(credential, { now: NOW, fetchFn });
  assert.equal(result.ok, true);
  assert.equal(result.plan, "plus");
  assert.deepEqual(result.windows.map((window) => window.id), ["5h", "weekly"]);
  assert.deepEqual(result.windows.map((window) => window.windowSeconds), [18000, 604800]);

  const headers = /** @type {Record<string, string>} */ (calls[0].init.headers);
  assert.equal(headers["chatgpt-account-id"], "acct_fixture");
  assert.equal(headers.originator, "codex_cli_rs");
});

test("codex: an unrecognized body degrades rather than reporting empty windows", async () => {
  const { fetchFn } = routedFetch([["chatgpt.com", () => jsonResponse({ plan_type: "plus" })]]);
  const credential = normalizeCredential("openai-codex", { type: "oauth", access: "a.b.c", refresh: "rt.1.fake" }, "/tmp/auth.json");
  assert.ok(credential);
  const result = await fetchCodex(credential, { now: NOW, fetchFn });
  assert.equal(result.ok, false);
  assert.match(result.error ?? "", /no primary\/secondary window/);
});

test("antigravity: labels multi-group buckets and always sends the CLI user agent", async () => {
  const { fetchFn, calls } = routedFetch([["cloudcode", () => jsonResponse(antigravityUsageBody())]]);
  const credential = normalizeCredential("antigravity", {
    type: "oauth",
    access: "ya29.FAKE",
    refresh: "1//FAKE",
    projectId: "fixture-project",
    email: "fixture@example.com",
  }, "/tmp/auth.json");
  assert.ok(credential);

  const result = await fetchAntigravity(credential, { now: NOW, fetchFn, refresh: false });
  assert.equal(result.ok, true);
  assert.equal(result.account, "fixture@example.com · fixture-…", "an account with an identity keeps the project beside it");
  const labels = result.windows.map((window) => window.label);
  assert.equal(labels.some((label) => label.startsWith("Gemini · ")), true);
  assert.equal(labels.some((label) => label.startsWith("Claude/GPT · ")), true);
  assert.equal(new Set(result.windows.map((window) => window.id)).size, result.windows.length);

  const window = result.windows.find((entry) => entry.label === "Gemini · weekly");
  assert.ok(window);
  assert.ok(Math.abs((window.usedPercent ?? 0) - 1.77) < 0.001, `usedPercent was ${window.usedPercent}`);
  assert.equal(window.resetsAt, new Date("2030-01-08T08:06:47Z").toISOString());
  assert.equal(window.windowSeconds, 604_800);

  const headers = /** @type {Record<string, string>} */ (calls[0].init.headers);
  assert.match(headers["User-Agent"], /^antigravity\/cli\//);
  assert.equal(JSON.parse(/** @type {string} */ (calls[0].init.body)).project, "fixture-project");
});

test("antigravity: the project prints once and a token renewed in memory is not expired", async () => {
  const { fetchFn, calls } = routedFetch([
    ["oauth2.googleapis.com", () => jsonResponse({ access_token: "ya29.RENEWED", expires_in: 3600 })],
    ["cloudcode", () => jsonResponse(antigravityUsageBody())],
  ]);
  // Pi's stored copy: no e-mail, so the project id is the whole identity, and an
  // access token that expired long ago. pi-usage renews it in memory for the run.
  const credential = normalizeCredential("antigravity", {
    type: "oauth",
    access: "ya29.STALE",
    refresh: "1//FAKE",
    projectId: "rising-fixture-project",
    expires: 1_700_000_000_000,
  }, "/tmp/auth.json");
  assert.ok(credential);

  const result = await fetchAntigravity(credential, {
    now: NOW,
    fetchFn,
    expiresInMin: -271_316,
    refresh: true,
    env: { ANTIGRAVITY_CLIENT_ID: "id-fixture", ANTIGRAVITY_CLIENT_SECRET: "secret-fixture" },
  });

  assert.equal(result.ok, true);
  assert.equal(result.account, "project rising-f…", "the project id is one identity, so it prints once");
  assert.equal(result.expiresInMin, null, "the token this run used was renewed, so nothing is expiring");
  assert.equal(result.tokenRenewedInMemory, true);
  const quota = calls.find((call) => call.url.includes("retrieveUserQuotaSummary"));
  assert.ok(quota);
  assert.equal(quota.init.headers.Authorization, "Bearer ya29.RENEWED", "the request used the renewed token");
  assert.equal(JSON.parse(/** @type {string} */ (quota.init.body)).project, "rising-fixture-project");
});

test("antigravity: a renewal is shared per account, never across accounts", async () => {
  // The renewal is in memory and keyed by the credential's own source and
  // identity, so two fetches of one account in a run cost one token request,
  // while a second account gets its own. Without that key every fetch either
  // renewed again or, worse, reused another account's token.
  let renewals = 0;
  const { fetchFn } = routedFetch([
    [
      "oauth2.googleapis.com",
      () => {
        renewals += 1;
        return jsonResponse({ access_token: `ya29.REUSED-${renewals}`, expires_in: 3600 });
      },
    ],
    ["cloudcode", () => jsonResponse(antigravityUsageBody())],
  ]);
  const credential = (source, projectId) => normalizeCredential("antigravity", {
    type: "oauth",
    access: "ya29.STALE",
    refresh: "1//FAKE",
    projectId,
    expires: 1_700_000_000_000,
  }, source);
  const account = credential("/tmp/auth-agy-process-cache.json", "process-cache-fixture");
  const sameAccount = credential("/tmp/auth-agy-process-cache.json", "process-cache-fixture");
  const otherAccount = credential("/tmp/auth-agy-process-cache.json", "process-cache-other-fixture");
  assert.ok(account && sameAccount && otherAccount);

  const options = (now) => ({
    now,
    fetchFn,
    refresh: true,
    expiresInMin: -271_316,
    env: { ANTIGRAVITY_CLIENT_ID: "id-fixture", ANTIGRAVITY_CLIENT_SECRET: "secret-fixture" },
  });
  const first = await fetchAntigravity(account, options(NOW));
  const second = await fetchAntigravity(sameAccount, options(NOW + 1_000));
  assert.equal(first.tokenRenewedInMemory, true);
  assert.equal(second.tokenRenewedInMemory, true);
  assert.equal(renewals, 1, "the same account reuses its renewal instead of asking Google again");

  const other = await fetchAntigravity(otherAccount, options(NOW + 2_000));
  assert.equal(other.tokenRenewedInMemory, true);
  assert.equal(renewals, 2, "another account's renewal is its own");
});

test("antigravity: a renewal that failed keeps the credential's expiry warning", async () => {
  const { fetchFn } = routedFetch([
    ["oauth2.googleapis.com", () => jsonResponse({ error: "invalid_grant" }, { status: 400 })],
    ["cloudcode", () => jsonResponse({ error: { code: 401, message: "Request had invalid authentication credentials" } }, { status: 401 })],
  ]);
  const credential = normalizeCredential("antigravity", {
    type: "oauth",
    access: "ya29.STALE",
    refresh: "1//FAKE",
    projectId: "rising-fixture-project",
    expires: 1_700_000_000_000,
  }, "/tmp/auth-expired-no-renewal.json");
  assert.ok(credential);

  const result = await fetchAntigravity(credential, {
    now: NOW,
    fetchFn,
    expiresInMin: -271_316,
    refresh: true,
    env: { ANTIGRAVITY_CLIENT_ID: "id-fixture", ANTIGRAVITY_CLIENT_SECRET: "secret-fixture" },
  });

  assert.equal(result.ok, false);
  assert.equal(result.account, "project rising-f…", "the same one-line identity on the failure path");
  assert.equal(result.expiresInMin, -271_316, "nothing was renewed, so the expiry claim stays");
  assert.equal(result.tokenRenewedInMemory, undefined, "no renewal claim when the renewal failed");
  assert.match(result.error ?? "", /Antigravity token rejected|quota request failed/);
});

test("antigravity: a renewal that succeeded still marks a failing result as renewed", async () => {
  // The renewal worked, then the quota call failed for its own reason. The
  // stored credential's expiry is still stale, so the result must keep saying
  // that this run used a renewed token — otherwise every surface falls back to
  // "token expired" as the explanation of an unrelated failure.
  const { fetchFn } = routedFetch([
    ["oauth2.googleapis.com", () => jsonResponse({ access_token: "ya29.RENEWED", expires_in: 3600 })],
    ["cloudcode", () => jsonResponse({ error: { code: 500, message: "backend error" } }, { status: 500 })],
  ]);
  const credential = normalizeCredential("antigravity", {
    type: "oauth",
    access: "ya29.STALE",
    refresh: "1//FAKE",
    projectId: "rising-fixture-project",
    expires: 1_700_000_000_000,
  }, "/tmp/auth.json");
  assert.ok(credential);

  const result = await fetchAntigravity(credential, {
    now: NOW,
    fetchFn,
    expiresInMin: -271_316,
    refresh: true,
    env: { ANTIGRAVITY_CLIENT_ID: "id-fixture", ANTIGRAVITY_CLIENT_SECRET: "secret-fixture" },
  });

  assert.equal(result.ok, false);
  assert.equal(result.expiresInMin, null, "the token in hand is fresh, whatever the call said");
  assert.equal(result.tokenRenewedInMemory, true, "the renewed-token claim survives the failure path");
  assert.match(result.error ?? "", /Antigravity quota request failed/);
});

test("antigravity: the license 403 becomes an actionable message", async () => {
  const { fetchFn } = routedFetch([
    ["cloudcode", () => jsonResponse({ error: { code: 403, message: "You do not have a valid license" } }, { status: 403 })],
  ]);
  const credential = normalizeCredential("antigravity", {
    type: "oauth",
    access: "ya29.FAKE",
    refresh: "1//FAKE",
    projectId: "fixture-project",
  }, "/tmp/auth.json");
  assert.ok(credential);
  const result = await fetchAntigravity(credential, { now: NOW, fetchFn, refresh: false });
  assert.equal(result.ok, false);
  assert.match(result.error ?? "", /Antigravity token rejected|quota request failed/);
});

test("opencode-go: without dashboard credentials it degrades and explains the missing fields", async () => {
  const { fetchFn } = routedFetch([
    ["zen/go/v1/usage", () => jsonResponse({}, { status: 404 })],
    ["opencode.ai/zen", () => jsonResponse({ object: "list", data: [{ id: "m1" }] })],
  ]);
  const credential = normalizeCredential("opencode-go", { type: "api_key", key: "sk-FAKE-zen" }, "/tmp/auth.json");
  assert.ok(credential);

  const result = await fetchOpenCodeGo(credential, { now: NOW, fetchFn, env: {}, stores: [], allowBrowser: false });
  assert.equal(result.ok, false);
  assert.match(result.error ?? "", /Pi OpenCode key is valid \(1 Zen models visible\)/);
  assert.match(result.error ?? "", /no auth cookie/);
  assert.match(result.error ?? "", /piquota auth opencode/);
});

test("opencode-go: a rejected Zen key is reported as a credential problem", async () => {
  const { fetchFn } = routedFetch([
    ["zen/go/v1/usage", () => jsonResponse({}, { status: 404 })],
    ["opencode.ai/zen", () => jsonResponse({}, { status: 401 })],
  ]);
  const credential = normalizeCredential("opencode-go", { type: "api_key", key: "sk-FAKE-zen" }, "/tmp/auth.json");
  assert.ok(credential);
  const result = await fetchOpenCodeGo(credential, { now: NOW, fetchFn, env: {}, stores: [], allowBrowser: false });
  assert.equal(result.ok, false);
  assert.match(result.error ?? "", /rejected by OpenCode Zen/);
});

/** The verbatim shape of /zen/go/v1/usage, including a rate-limited month. */
function goUsageBody() {
  return {
    usage: {
      rolling: { status: "ok", percent: 0, resetsAt: "2026-11-02T23:44:34.385Z" },
      weekly: { status: "ok", percent: 9, resetsAt: "2026-11-09T00:00:00.000Z" },
      monthly: { status: "rate-limited", percent: 100, resetsAt: "2026-11-21T15:22:17.000Z" },
    },
  };
}

test("opencode-go: the API key reads its own 5h/weekly/monthly windows", async () => {
  const { fetchFn, calls } = routedFetch([["zen/go/v1/usage", () => jsonResponse(goUsageBody())]]);
  const base = normalizeCredential("opencode-go", { type: "api_key", key: "sk-FAKE-base" }, "/tmp/auth.json");
  const sibling = normalizeCredential("opencode-go-2", { type: "api_key", key: "sk-FAKE-two" }, "/tmp/auth.json");
  assert.ok(base && sibling);

  const first = await fetchOpenCodeGo(base, { now: NOW, fetchFn, env: {}, stores: [], allowBrowser: false });
  assert.equal(first.ok, true);
  assert.equal(first.account, "#1", "the base entry is the family's first account");
  assert.equal(first.plan, "Go plan");
  assert.deepEqual(first.windows.map((window) => window.id), ["5h", "weekly", "monthly"]);
  assert.deepEqual(first.windows.map((window) => window.usedPercent), [0, 9, 100]);
  assert.deepEqual(first.windows.map((window) => window.windowSeconds), [18000, 604800, 2592000]);
  assert.equal(first.windows[2].note, "rate-limited");
  assert.equal(first.windows[1].resetsAt, "2026-11-09T00:00:00.000Z");

  const second = await fetchOpenCodeGo(sibling, { now: NOW, fetchFn, env: {}, stores: [], allowBrowser: false });
  assert.equal(second.ok, true);
  assert.equal(second.account, "#2");

  assert.equal(calls.length, 2, "the key path must not probe the dashboard or the Zen model list");
  const headers = /** @type {Record<string, string>} */ (calls[0].init.headers);
  assert.equal(headers.Authorization, "Bearer sk-FAKE-base");
});

test("opencode-go: a 401 is an auth failure, not a session fallback", async () => {
  const { fetchFn, calls } = routedFetch([
    ["zen/go/v1/usage", () => jsonResponse({ type: "error", error: { type: "AuthError", message: "Unauthorized" } }, { status: 401 })],
  ]);
  const credential = normalizeCredential("opencode-go-8", { type: "api_key", key: "sk-FAKE-revoked" }, "/tmp/auth.json");
  assert.ok(credential);

  const result = await fetchOpenCodeGo(credential, { now: NOW, fetchFn, env: {}, stores: [], allowBrowser: false });
  assert.equal(result.ok, false);
  assert.equal(result.account, "#8");
  assert.equal(errorKind(result.error), "auth");
  assert.match(result.error ?? "", /OpenCode Go key rejected \(401\)/);
  assert.equal(calls.length, 1);
});

test("opencode-go: a 403 says the workspace has no Go plan instead of claiming a bad key", async () => {
  const { fetchFn } = routedFetch([
    ["zen/go/v1/usage", () => jsonResponse({ type: "error", error: { type: "api_error", message: "Workspace access denied" } }, { status: 403 })],
  ]);
  const credential = normalizeCredential("opencode-go-11", { type: "api_key", key: "sk-FAKE-noplan" }, "/tmp/auth.json");
  assert.ok(credential);

  const result = await fetchOpenCodeGo(credential, { now: NOW, fetchFn, env: {}, stores: [], allowBrowser: false });
  assert.equal(result.ok, false);
  assert.equal(errorKind(result.error), "auth");
  assert.match(result.error ?? "", /Go plan not active for this key's workspace \(403 Workspace access denied\)/);
  assert.equal((result.error ?? "").includes("sk-FAKE"), false);
});

test("opencode-go: a 429 stays throttled so the family backs off", async () => {
  const { fetchFn } = routedFetch([["zen/go/v1/usage", () => jsonResponse({}, { status: 429 })]]);
  const credential = normalizeCredential("opencode-go", { type: "api_key", key: "sk-FAKE-zen" }, "/tmp/auth.json");
  assert.ok(credential);

  const result = await fetchOpenCodeGo(credential, { now: NOW, fetchFn, env: {}, stores: [], allowBrowser: false });
  assert.equal(result.ok, false);
  assert.equal(errorKind(result.error), "throttle");
  assert.match(result.error ?? "", /429/);
});

test("opencode-go: a 404 falls back to the dashboard for the base account only", async () => {
  const baseRoutes = [
    ["zen/go/v1/usage", () => jsonResponse({}, { status: 404 })],
    ["opencode.ai/zen", () => jsonResponse({ object: "list", data: [{ id: "m1" }] })],
  ];
  const { fetchFn, calls } = routedFetch(baseRoutes);
  const base = normalizeCredential("opencode-go", { type: "api_key", key: "sk-FAKE-zen" }, "/tmp/auth.json");
  const sibling = normalizeCredential("opencode-go-3", { type: "api_key", key: "sk-FAKE-three" }, "/tmp/auth.json");
  assert.ok(base && sibling);

  const baseResult = await fetchOpenCodeGo(base, { now: NOW, fetchFn, env: {}, stores: [], allowBrowser: false });
  assert.equal(baseResult.ok, false);
  assert.match(baseResult.error ?? "", /Pi OpenCode key is valid \(1 Zen models visible\)/);
  assert.match(baseResult.error ?? "", /piquota auth opencode/);
  const baseCalls = calls.length;
  assert.ok(baseCalls >= 2, "base falls back to the session path");

  const siblingResult = await fetchOpenCodeGo(sibling, { now: NOW, fetchFn, env: {}, stores: [], allowBrowser: false });
  assert.equal(siblingResult.ok, false);
  assert.match(siblingResult.error ?? "", /only covers the base account/);
  assert.equal(calls.length, baseCalls + 1, "a sibling must not reuse the base workspace session");
});

test("redact removes credentials and e-mails from any leaked text", () => {
  const text = "Bearer eyJhbGciOiJIUzI1NiJ9.payload.signature for user@example.com key sk-ant-oat01-abcdef token ya29.abcdef";
  const cleaned = redact(text);
  assert.equal(cleaned.includes("user@example.com"), false);
  assert.equal(cleaned.includes("abcdef"), false);
  assert.equal(cleaned.includes("<email>"), true);

  const cookieText = "Cookie: __Host-console_session=s%3Asecret123; auth=secret456; other=ok";
  const cleanedCookies = redact(cookieText);
  assert.equal(cleanedCookies.includes("secret123"), false);
  assert.equal(cleanedCookies.includes("secret456"), false);
  assert.equal(cleanedCookies.includes("__Host-console_session=<redacted>"), true);
  assert.equal(cleanedCookies.includes("auth=<redacted>"), true);
  assert.equal(cleanedCookies.includes("other=ok"), true);

  const bearerText = "Authorization: Bearer my-secret-token-12345";
  const cleanedBearer = redact(bearerText);
  assert.equal(cleanedBearer.includes("my-secret-token-12345"), false);
  assert.equal(cleanedBearer.includes("Bearer <redacted>"), true);
});

test("a throttled family is paused instead of hammered, and recovers", async () => {
  const { backoffState, clearBackoff, isThrottled, recordBackoff, retryAfterFromError, resolveBackoffPath } =
    await import("../src/providers/backoff.js");
  const { collectQuota } = await import("../src/engine.js");
  const { fileURLToPath } = await import("node:url");
  const FIXTURE = fileURLToPath(new URL("./fixtures/fake-auth.json", import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), "pi-quota-backoff-"));
  const NOW = 1_800_000_000_000;

  assert.equal(isThrottled("Claude usage request failed: rate limited (HTTP 429); retry in 12s"), true);
  assert.equal(isThrottled("Claude usage request failed: HTTP 500"), false);
  assert.equal(retryAfterFromError("rate limited (HTTP 429); retry in 212s"), 212);
  assert.equal(retryAfterFromError("no hint"), null);

  // A short retry-after is floored so we never retry immediately.
  const recorded = recordBackoff("claude", { retryAfterSec: 5, now: NOW, home: dir });
  assert.match(resolveBackoffPath({ home: dir }), /backoff\.json$/);
  assert.ok(recorded.seconds >= 300, `floor was not applied: ${recorded.seconds}`);
  assert.equal(backoffState("claude", { now: NOW, home: dir }).active, true);
  assert.equal(backoffState("claude", { now: NOW + 400_000, home: dir }).active, false);

  // While paused, the engine skips the network call entirely.
  const calls = [];
  const fetchFn = /** @type {typeof fetch} */ (async (url) => {
    calls.push(String(url));
    return jsonResponse({ five_hour: { utilization: 4 }, seven_day: { utilization: 11 } });
  });
  const paused = await collectQuota({
    paths: [FIXTURE], claudeCodePaths: [], families: ["claude"], now: NOW, fetchFn, env: {}, stores: [], allowBrowser: false,
    home: dir,
  });
  assert.equal(paused.providers[0].ok, false);
  assert.match(paused.providers[0].error ?? "", /backing off/);
  assert.equal(calls.length, 0, "the throttled family must not be called");

  const after = await collectQuota({
    paths: [FIXTURE], claudeCodePaths: [], families: ["claude"], now: NOW + 400_000, fetchFn, env: {}, stores: [], allowBrowser: false,
    home: dir,
  });
  assert.equal(after.providers[0].ok, true);
  assert.equal(calls.length, 1);
  // A successful fetch clears the backoff itself, so there is nothing left to clear.
  assert.equal(backoffState("claude", { now: NOW + 400_000, home: dir }).active, false);
  assert.equal(clearBackoff("claude", { home: dir }), false);
});

test("auth failures supersede throttling: isAuthFailure and backoff clearing", async () => {
  const { isAuthFailure, recordBackoff, backoffState } = await import("../src/providers/backoff.js");
  const { collectQuota } = await import("../src/engine.js");
  const { fileURLToPath } = await import("node:url");
  const FIXTURE = fileURLToPath(new URL("./fixtures/fake-auth.json", import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), "pi-quota-auth-priority-"));
  const NOW = 1_800_000_000_000;

  assert.equal(isAuthFailure("sign-in expired (HTTP 401)"), true);
  assert.equal(isAuthFailure("Claude Code token expired or rejected; run `claude` once to refresh it"), true);
  assert.equal(isAuthFailure("HTTP 403: Forbidden"), true);
  assert.equal(isAuthFailure("rate limited (HTTP 429)"), false);
  assert.equal(isAuthFailure("timed out after 15000ms"), false);
  assert.equal(isAuthFailure(null), false);

  // Set an active backoff for claude
  recordBackoff("claude", { retryAfterSec: 600, now: NOW, home: dir });
  assert.equal(backoffState("claude", { now: NOW, home: dir }).active, true);

  // When fetch encounters a 401 (auth failure), backoff must be cleared immediately
  const fetchFn = /** @type {typeof fetch} */ (async () => {
    return new Response(JSON.stringify({ error: { message: "OAuth token expired" } }), {
      status: 401,
      statusText: "Unauthorized",
      headers: { "content-type": "application/json" },
    });
  });

  // Call with now = 1_900_000_000_000 where the token in FIXTURE (expires 1_893_456_000_000) is expired:
  // it must clear the throttle upfront and run the check
  const EXPIRED_NOW = 1_900_000_000_000;
  recordBackoff("claude", { retryAfterSec: 600, now: EXPIRED_NOW, home: dir });
  assert.equal(backoffState("claude", { now: EXPIRED_NOW, home: dir }).active, true);

  const result = await collectQuota({
    paths: [FIXTURE],
    claudeCodePaths: [],
    families: ["claude"],
    now: EXPIRED_NOW,
    fetchFn,
    env: {},
    stores: [],
    allowBrowser: false,
    home: dir,
  });

  // Backoff must now be inactive because expired credential cleared it upfront
  assert.equal(backoffState("claude", { now: EXPIRED_NOW, home: dir }).active, false);
  assert.equal(result.providers[0].ok, false);
  assert.match(result.providers[0].error ?? "", /expired|rejected/i);
});
