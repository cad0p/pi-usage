// pi-usage, the durable half (a piercloud slice's pc-agentd loads this file).
//
// One tool, provider_usage: what the slice's model costs so far. It asks
// pc-model-relay's model socket for its reserved usage read
// (/.pc-model-relay/usage) and parses the answer with pi-usage's own provider
// parsers (src/piercloud/relay-usage.js), so the agent says the same numbers
// the bb panel shows and the laptop's /usage would.
//
// What it holds: nothing. The relay is the slice's only reader of the model
// credential (an API key or a Claude/ChatGPT/Copilot sign-in); it makes the
// provider's usage request itself and answers numbers. The model socket's
// answer carries no account label either (the agent side is the side a prompt
// can steer), and this tool has no input that reaches the relay: it cannot
// name a URL, a provider or a header.
//
// Loaded by pc-agentd from /opt/pc-extensions/<name>/ (the release tarball's
// root): it imports node builtins and this package's own src/ only.
import http from "node:http";
import { quotaFromRelay, usageText, REASON_TEXT } from "../src/piercloud/relay-usage.js";

const SOCKET = process.env.PC_MODEL_RELAY_SOCKET || "/run/pc-model-relay/model.sock";
const USAGE_PATH = "/.pc-model-relay/usage";
const MAX_ANSWER = 256 << 10;
const TIMEOUT_MS = 20_000;

/** readRelayUsage asks the model socket once and answers its JSON. */
export function readRelayUsage(socketPath = SOCKET) {
  return new Promise((resolve, reject) => {
    const request = http.request(
      { agent: false, socketPath, method: "GET", path: USAGE_PATH, headers: { accept: "application/json" }, timeout: TIMEOUT_MS },
      (response) => {
        const chunks = [];
        let size = 0;
        response.on("data", (chunk) => {
          size += chunk.length;
          if (size > MAX_ANSWER) {
            request.destroy(new Error("the relay's usage answer is over 256 KiB"));
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", () => {
          if (response.statusCode !== 200) {
            reject(new Error(`the relay answered HTTP ${response.statusCode}`));
            return;
          }
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
          } catch {
            reject(new Error("the relay's usage answer is not JSON"));
          }
        });
        response.on("error", reject);
      },
    );
    request.on("timeout", () => request.destroy(new Error("the relay did not answer in time")));
    request.on("error", reject);
    request.end();
  });
}

export default function piUsage(host) {
  const log = typeof host?.log === "function" ? host.log : () => undefined;
  return {
    name: "pi-usage",
    tools: [
      {
        name: "provider_usage",
        description: [
          "How much of the AI subscription or the API budget behind this piercloud is used, and when it resets.",
          "Answers the provider the model relay uses (Claude, ChatGPT, GitHub Copilot, Mistral, or an API key), its plan windows (5-hour, weekly, monthly) with the percent used and the time to reset, and the model calls the relay has served since it started.",
          "Call it when the person asks about usage, quota, limits, or why a model call was refused with a rate limit. It takes no arguments and costs no model tokens.",
        ].join(" "),
        parameters: { type: "object", properties: {}, additionalProperties: false },
        async execute() {
          let answer;
          try {
            answer = await readRelayUsage();
          } catch (error) {
            log(`pi-usage: the relay usage read failed: ${error?.message ?? error}`);
            return { output: [{ type: "text", text: REASON_TEXT.unreachable }], isError: true };
          }
          const usage = await quotaFromRelay(answer);
          return { output: [{ type: "text", text: usageText(usage) }] };
        },
      },
    ],
  };
}
