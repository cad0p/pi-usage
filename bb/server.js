// pi-usage, the bb half's server artifact (runs inside pc-bb in a piercloud
// slice; bb builds this file into its own cache at load).
//
// One route, GET /usage: the model relay's usage read, parsed by pi-usage's own
// provider parsers (lib/, vendored from src/ by scripts/vendor-pc.mjs).
//
// Where the numbers come from, and what this file never holds: pc-model-relay
// is the slice's only reader of the model credential (an API key, or the
// Claude / ChatGPT / GitHub Copilot sign-in the "Which AI do you already use?"
// step stored in the slice's OpenBao). The relay makes the provider's usage
// request itself, to a code-constant URL per row, and answers a filtered copy
// of the provider's numbers on its admin socket (GET /v1/usage). pc-bb reaches
// that socket because it is in pc-model-admin, the group that may already set
// and delete the key; the socket has no verb that reads a credential, and this
// one does not either. Nothing here can name a URL, a provider or a header.
import http from "node:http";
import { quotaFromRelay, REASON_TEXT } from "./lib/src/pc/relay-usage.js";
import { noPlanLine } from "./home-line.js";

const ADMIN_SOCKET = process.env.PC_MODEL_RELAY_ADMIN_SOCKET || "/run/pc-model-relay/admin.sock";
const MAX_ANSWER = 256 << 10;
const TIMEOUT_MS = 20_000;
// The relay caches its provider reads for a minute; a page that polls faster
// still asks the relay at most this often.
const MIN_INTERVAL_MS = 15_000;

function readRelayUsage(force) {
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        agent: false,
        socketPath: ADMIN_SOCKET,
        method: "GET",
        path: force ? "/v1/usage?refresh=1" : "/v1/usage",
        headers: { accept: "application/json" },
        timeout: TIMEOUT_MS,
      },
      (response) => {
        const chunks = [];
        let size = 0;
        response.on("data", (chunk) => {
          size += chunk.length;
          if (size > MAX_ANSWER) {
            request.destroy(new Error("over 256 KiB"));
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", () => {
          if (response.statusCode !== 200) {
            reject(new Error("HTTP " + response.statusCode));
            return;
          }
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
          } catch {
            reject(new Error("not JSON"));
          }
        });
        response.on("error", reject);
      },
    );
    request.on("timeout", () => request.destroy(new Error("timeout")));
    request.on("error", reject);
    request.end();
  });
}

// bb's own Provider usage card (the built-in bb--provider-usage plugin: the
// sidebar footer's chart icon and Settings, Installed plugins, Provider usage)
// reads every plugin that publishes the provider-usage.v1 rpc contract. This
// plugin publishes one shared resource, the slice's model relay, so the person
// sees their plan's windows in bb's own card, not in a second one of ours.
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
  if (usage.reason === "expired") return { status: "expired", ...common };
  if (usage.reason === "none") return { status: "unauthenticated", ...common };
  if (usage.reason === "unreachable" || usage.reason === "unreadable") return { status: "error", ...common, message: REASON_TEXT[usage.reason] };
  if (usage.reason !== "" && usage.reason !== "unsupported") return { status: "error", ...common, message: REASON_TEXT[usage.reason] ?? usage.reason };
  if (quota && !quota.ok) {
    if (/sign-in/i.test(quota.error ?? "") && usage.kind === "subscription") return { status: "expired", ...common };
    return { status: "error", ...common, message: quota.error ?? "Usage could not be read." };
  }
  const windows = (quota?.windows ?? [])
    .filter((w) => typeof w.usedPercent === "number")
    .map((w) => ({ kind: WINDOW_KIND[w.id] ?? "custom", id: w.id, label: w.note ? w.label + " (" + w.note + ")" : w.label, usedPercent: w.usedPercent, resetsAt: w.resetsAt ?? null, model: null, cost: null }));
  return { status: "ok", ...common, planLabel: noPlan || [planLabel, quota?.note].filter(Boolean).join(" · "), windows };
}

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
      try {
        const answer = await readRelayUsage(force);
        last = await quotaFromRelay(answer);
      } catch {
        last = { provider: "", label: "", kind: "", account: "", reason: "unreachable", fetchedAt: null, calls: 0, callsBy: {}, lastStatus: 0, quota: null };
      }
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
        const usage = await current(false);
        return {
          label: "Your piercloud",
          resources: [{
            accountKey: null,
            id: RESOURCE_ID,
            // The slice's one bb provider, so the card draws the agent's own
            // name and mark; the AI behind it is in the label and the plan line.
            providerId: "pi-durable",
            label: (usage.quota?.label || usage.label || "Model relay") + (usage.kind === "subscription" ? " subscription" : usage.kind === "key" ? " API key" : ""),
            scope: { kind: "shared" },
          }],
        };
      },
      async [GET]({ resourceId, refresh }) {
        if (resourceId !== RESOURCE_ID) throw new Error("Usage resource no longer exists.");
        const usage = await current(refresh);
        const observed = usage.fetchedAt ? Date.parse(usage.fetchedAt) : NaN;
        return { accountKey: null, observedAt: Number.isFinite(observed) ? observed : null, usage: usageV1(usage) };
      },
    },
    { experimental_discoverable: true, experimental_description: "The piercloud model relay's usage: the plan windows of the AI it uses. Reads the relay only." },
  );

  bb.http.route("GET", "/usage", async (context) => {
    let force = false;
    try {
      force = new URL(context.req.url, "http://bb.invalid").searchParams.get("refresh") === "1";
    } catch {
      force = false;
    }
    const usage = await current(force);
    return context.json({ usage, reasonText: usage.reason ? REASON_TEXT[usage.reason] ?? "" : "" });
  });
}
