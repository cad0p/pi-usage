// pi-usage, the durable half (a piercloud slice's pc-agentd loads this file).
//
// It tells how much of the plan of each account is used, twice: to the agent (the tool provider_usage) and to bb's
// pages, which ask pc-agentd for it (the op "usage"). Both are parsed by pi-usage's own provider parsers, so they say
// what the laptop's /usage would.
//
// What it holds: nothing. An account on the slice's secret gate is asked at its provider through the host
// (host.gate), which puts the stand-in in and lets a read go to that provider alone. The others are asked by
// pc-model-relay, over the model socket's reserved read. Neither answer has a key or an e-mail address in it, and the
// tool takes no input, so a prompt can't name a URL, a provider or a header.
//
// Loaded by pc-agentd from /opt/pc-extensions/<name>/ (the release tarball's
// root): it imports node builtins and this package's own src/ only.
import { readRelay } from "../src/pc/relay-read.js";
import { gateUsage, wordsOf } from "../src/pc/gate-usage.js";
import { lastKept, quotaFromRelay, REASON_TEXT, ROWS, rowsFromRelay, usageText } from "../src/pc/relay-usage.js";

const SOCKET = process.env.PC_MODEL_RELAY_SOCKET || "/run/pc-model-relay/model.sock";
const USAGE_PATH = "/.pc-model-relay/usage";

/** readRelayUsage asks the model socket once and answers its JSON. */
export function readRelayUsage(socketPath = SOCKET) {
  return readRelay(socketPath, USAGE_PATH);
}

export default function piUsage(host) {
  const withLast = lastKept();
  const log = typeof host?.log === "function" ? host.log : () => undefined;
  const withGate = gateUsage({ fetchFn: (url, init, { id }) => host.gate.read(id, url, init) });
  const onGate = () =>
    (host?.gate?.accounts() ?? []).map(({ id, provider, kind, placeholder, version }) => {
      const words = wordsOf(id, provider, ROWS[provider]?.label);
      return { id, slot: provider, ...words, kind, standIn: placeholder, version };
    });
  host?.serveUsage?.((fresh) => withGate(undefined, onGate(), fresh));
  return {
    name: "pi-usage",
    tools: [
      {
        name: "provider_usage",
        description: [
          "How much of the AI subscription or the API budget behind this piercloud is used, and when it resets.",
          "Answers each account that reports it (Claude, ChatGPT, GitHub Copilot, Mistral): its plan windows (5-hour, weekly, monthly) with the percent used and the time to reset.",
          "Call it when the person asks about usage, quota, limits, or why a model call was refused with a rate limit. It takes no arguments and costs no model tokens.",
        ].join(" "),
        parameters: { type: "object", properties: {}, additionalProperties: false },
        async execute() {
          const accounts = onGate();
          let failed = false;
          const relayed = readRelayUsage().then(withLast).catch((error) => {
            failed = true;
            log(`pi-usage: the relay usage read failed: ${error?.message ?? error}`);
          });
          const answer = await withGate(relayed, accounts);
          if (failed && accounts.length === 0) return { output: [{ type: "text", text: REASON_TEXT.unreachable }], isError: true };
          const rows = (await rowsFromRelay(answer)).filter(({ reason }) => reason !== "unsupported");
          const said = rows.length > 0 ? rows : [await quotaFromRelay(failed ? answer.accounts[0] : answer)];
          return { output: [{ type: "text", text: said.map(usageText).join("\n\n") }] };
        },
      },
    ],
  };
}
