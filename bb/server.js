// pi-usage, the bb half's server artifact (runs inside pc-bb in a piercloud
// slice; bb builds this file into its own cache at load).
//
// GET /usage and bb's own Provider usage card, each parsed by pi-usage's own provider parsers (lib/, vendored from src/
// by scripts/vendor-pc.mjs).
//
// Where the numbers come from, and what this file never holds: an account on the slice's secret gate is asked by this
// package's durable half inside pc-agentd (agent-read.js); the others by pc-model-relay, over its admin socket's
// GET /v1/usage. Both answer a filtered copy of the provider's numbers and neither has a verb that reads a credential.
// Nothing here can name a URL, a provider or a header.
import { existsSync } from "node:fs";
import { readAgent } from "./agent-read.js";
import { collectQuota } from "./lib/src/engine.js";
import { joined } from "./lib/src/pc/gate-usage.js";
import { plainRows } from "./lib/src/plain-usage.js";
import { readRelay } from "./lib/src/pc/relay-read.js";
import { agoText, lastKept, quotaFromRelay, REASON_TEXT, rowsFromRelay, staleLine } from "./lib/src/pc/relay-usage.js";
import { noPlanLine } from "./home-line.js";

const ADMIN_SOCKET = process.env.PC_MODEL_RELAY_ADMIN_SOCKET || "/run/pc-model-relay/admin.sock";
const AGENT_SOCKET = process.env.PC_AGENT_SOCKET || "/run/pc-agent/agent.sock";
// The relay caches its provider reads for a minute; a page that polls faster
// still asks the relay at most this often.
const MIN_INTERVAL_MS = 15_000;

function readRelayUsage(force) {
  return readRelay(ADMIN_SOCKET, force ? "/v1/usage?refresh=1" : "/v1/usage");
}

// bb's own Provider usage card (the built-in bb--provider-usage plugin: the
// sidebar footer's chart icon and Settings, Installed plugins, Provider usage)
// reads every plugin that publishes the provider-usage.v1 rpc contract. This
// plugin publishes every account that reports usage as a shared resource, as the
// pi CLI lists them, so the person sees their plans in bb's own card, not in a
// second one of ours. With no such account it publishes the one the slice uses.
const LIST = "provider-usage.v1.listResources";
const GET = "provider-usage.v1.getResource";
const RESOURCE_ID = "model-relay";

function standard(check, json = { type: "object" }) {
  return {
    "~standard": {
      version: 1,
      vendor: "pi-usage",
      jsonSchema: { input: () => json, output: () => json },
      validate(value) {
        const problem = check(value);
        return problem === null ? { value } : { issues: [{ message: problem }] };
      },
    },
  };
}
const anyObject = standard((v) => (v !== null && typeof v === "object" && !Array.isArray(v) ? null : "expected an object"));
const emptyInput = standard((v) => (v === undefined || v === null || (typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 0) ? null : "expected {}"), { type: "object", properties: {}, additionalProperties: false });
const getInput = standard((v) => {
  if (v === null || typeof v !== "object" || Array.isArray(v)) return "expected an object";
  if (typeof v.resourceId !== "string" || v.resourceId === "") return "resourceId must be a string";
  if (typeof v.refresh !== "boolean") return "refresh must be a boolean";
  return null;
}, { type: "object", properties: { resourceId: { type: "string", minLength: 1 }, refresh: { type: "boolean" } }, required: ["resourceId", "refresh"], additionalProperties: false });
const usageContract = {
  [LIST]: { input: emptyInput, output: anyObject },
  [GET]: { input: getInput, output: anyObject },
};

const WINDOW_KIND = { "5h": "five-hour", daily: "daily", weekly: "weekly" };

/** usageV1 maps pi-usage's reading onto bb's provider-usage.v1 usage state. */
export function usageV1(usage) {
  const quota = usage.quota;
  const who = quota?.label || usage.label || "";
  // No model-call count in the label: it is the relay's own number, since it
  // started, and bb draws it as if it measured the plan (pier, 2026-12-23). A
  // provider with no percentage to show gets the card's own sentence instead,
  // byte for byte, so the pane, the sidebar and the card agree.
  const noPlan = noPlanLine(usage, quota);
  const planLabel = noPlan || [who, quota?.plan ?? (usage.kind === "key" ? "API key" : null)].filter(Boolean).join(" · ");
  const common = { plan: null, accountEmail: usage.account || null, planLabel };
  // bb draws planLabel as a small badge beside the account's name, so earlier numbers get their age alone there.
  const stale = staleLine(usage);
  if (usage.reason === "expired") return { status: "expired", ...common };
  if (usage.reason === "none") return { status: "unauthenticated", ...common };
  if (usage.reason === "unreachable" || usage.reason === "unreadable") return { status: "error", ...common, message: REASON_TEXT[usage.reason] };
  if (usage.reason !== "" && usage.reason !== "unsupported" && !stale) return { status: "error", ...common, message: REASON_TEXT[usage.reason] ?? usage.reason };
  if (quota && !quota.ok) {
    if (/sign-in/i.test(quota.error ?? "") && usage.kind === "subscription") return { status: "expired", ...common };
    return { status: "error", ...common, message: quota.error ?? "Usage could not be read." };
  }
  const windows = (quota?.windows ?? [])
    .filter((w) => typeof w.usedPercent === "number")
    .map((w) => ({ kind: WINDOW_KIND[w.id] ?? "custom", id: w.id, label: w.note ? w.label + " (" + w.note + ")" : w.label, usedPercent: w.usedPercent, resetsAt: w.resetsAt ?? null, model: null, cost: null }));
  return { status: "ok", ...common, planLabel: noPlan || (stale && agoText(usage.fetchedAt)) || [planLabel, quota?.note].filter(Boolean).join(" · "), windows };
}

const UNREACHABLE = { provider: "", label: "", kind: "", account: "", reason: "unreachable", fetchedAt: null, calls: 0, callsBy: {}, lastStatus: 0, quota: null };
const NO_ACCOUNT = { ...UNREACHABLE, reason: "none" };
const PLAIN_REASON = "No account is connected yet. Sign in with Pi, or with Claude Code, and it shows here.";

/** A plain bb (nothing of piercloud around it): no relay or agent socket named by the environment or present on disk. */
function plainMode() {
  if (process.env.PC_MODEL_RELAY_ADMIN_SOCKET || process.env.PC_AGENT_SOCKET) return false;
  try {
    // A piercloud always has /etc/pi (or /etc/pc) even when a socket is missing: stays on the slice path.
    return !existsSync("/etc/pi") && !existsSync("/etc/pc") && !existsSync(ADMIN_SOCKET) && !existsSync(AGENT_SOCKET);
  } catch {
    return true;
  }
}

let plainLast = null;
let plainAt = 0;

/** The plain bb reading: the CLI's own quota collector on the credentials this machine already has. */
async function readPlain(force) {
  const now = Date.now();
  if (plainLast !== null && now - plainAt < (force ? 15_000 : 60_000)) return plainLast;
  let report;
  try {
    report = await collectQuota({ localStats: false, timeoutMs: 10_000, force });
  } catch {
    report = { providers: [] };
  }
  const rows = plainRows(report);
  const home = rows.find((row) => row.quota?.ok && row.quota.windows?.some((w) => typeof w.usedPercent === "number")) ?? rows[0] ?? NO_ACCOUNT;
  plainLast = { rows, home };
  plainAt = Date.now();
  return plainLast;
}

/** The accounts that report usage, and the one the home page's line is about: the account a new chat starts on. */
async function read(force) {
  if (plainMode()) return await readPlain(force);
  const silent = () => undefined;
  const [relayed, gate] = await Promise.all([readRelayUsage(force).then(withLast).catch(silent), readAgent(AGENT_SOCKET, force).catch(silent)]);
  if (relayed === undefined && !gate?.accounts.length) return { rows: [], home: UNREACHABLE };
  const all = await rowsFromRelay(joined(relayed, gate?.accounts ?? []));
  const used = all.find(({ shares }) => shares.some(({ id }) => id === gate?.in_use));
  const home = used ?? (relayed?.provider || all.length === 0 ? await quotaFromRelay(relayed) : all[0]);
  return { rows: all.filter(({ reason }) => reason !== "unsupported"), home };
}

const withLast = lastKept();

const kindWord = ({ kind }) => (kind === "subscription" ? " subscription" : kind === "key" ? " API key" : "");

export default async function plugin(bb) {
  let last = null;
  let lastAt = 0;
  let inflight = null;

  async function current(force) {
    const now = Date.now();
    if (last !== null && now - lastAt < MIN_INTERVAL_MS) return last;
    if (!force && last !== null && now - lastAt < 60_000) return last;
    if (inflight) return inflight;
    inflight = (async () => {
      last = await read(force).catch(() => ({ rows: [], home: UNREACHABLE }));
      lastAt = Date.now();
      return last;
    })();
    try {
      return await inflight;
    } finally {
      inflight = null;
    }
  }

  bb.rpc.register(
    usageContract,
    {
      async [LIST]() {
        const { rows, home } = await current(false);
        const resource = (id, label) => ({
          accountKey: null,
          id,
          // The slice's one bb provider, so the card draws the agent's own
          // name and mark; the AI behind it is in the label and the plan line.
          providerId: "pi-durable",
          label,
          scope: { kind: "shared" },
        });
        return {
          label: "Your piercloud",
          resources: rows.length > 0
            ? rows.map((row) => resource(row.id, row.title + kindWord(row)))
            : [resource(RESOURCE_ID, (home.quota?.label || home.label || "Model relay") + kindWord(home))],
        };
      },
      async [GET]({ resourceId, refresh }) {
        const { rows, home } = await current(refresh);
        const usage = resourceId === RESOURCE_ID ? home : rows.find(({ id }) => id === resourceId);
        if (usage === undefined) throw new Error("Usage resource no longer exists.");
        const observed = usage.fetchedAt ? Date.parse(usage.fetchedAt) : NaN;
        return { accountKey: null, observedAt: Number.isFinite(observed) ? observed : null, usage: usageV1(usage) };
      },
    },
    { experimental_discoverable: true, experimental_description: "What is left of the plan of each AI account on this piercloud." },
  );

  bb.http.route("GET", "/usage", async (context) => {
    let force = false;
    try {
      force = new URL(context.req.url, "http://bb.invalid").searchParams.get("refresh") === "1";
    } catch {
      force = false;
    }
    const { rows, home: usage } = await current(force);
    const stale = staleLine(usage);
    const reasonText = rows.length === 0 && plainMode() ? PLAIN_REASON : usage.reason && !stale ? REASON_TEXT[usage.reason] ?? "" : "";
    return context.json({ usage, stale, reasonText });
  });
}
