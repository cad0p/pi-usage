/**
 * One GET on a unix socket of pc-model-relay, answered as JSON. The three halves of the slice extension (durable/, bb/,
 * roam/) read the relay with it; each names its own socket and path.
 */
import http from "node:http";

const MAX_ANSWER = 256 << 10;
const TIMEOUT_MS = 20_000;

/**
 * A read that did not answer. `noAnswer` is true when the RELAY itself never
 * answered (no headers: no socket, a refused connection, the timeout) and false
 * when it did answer and the answer could not be read. The page says one thing
 * or the other, so the relay's own fault is named only when it is the relay's:
 * its usage read is now bounded well below TIMEOUT_MS and reads its accounts at
 * the same time (pc-tenant agent/internal/modelrelay/usage.go, usageCallBudget),
 * so a slow provider must never read as a relay that is down.
 *
 * @param {string} message
 * @param {boolean} noAnswer
 * @returns {Error & { noAnswer: boolean }}
 */
function failure(message, noAnswer) {
  return Object.assign(new Error(message), { noAnswer });
}

/**
 * @param {string} socketPath
 * @param {string} path
 * @returns {Promise<unknown>}
 */
export function readRelay(socketPath, path) {
  return new Promise((resolve, reject) => {
    // answered is set the moment the relay's own headers arrive: from then on this
    // is an answer, whatever it says.
    let answered = false;
    const failed = (message) => reject(failure(message, !answered));
    const request = http.request(
      { agent: false, socketPath, method: "GET", path, headers: { accept: "application/json" }, timeout: TIMEOUT_MS },
      (response) => {
        answered = true;
        const chunks = [];
        let size = 0;
        response.on("data", (chunk) => {
          size += chunk.length;
          if (size > MAX_ANSWER) {
            request.destroy(failure("the relay's usage answer is over 256 KiB", false));
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", () => {
          if (response.statusCode !== 200) {
            failed(`the relay answered HTTP ${response.statusCode}`);
            return;
          }
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
          } catch {
            failed("the relay's usage answer is not JSON");
          }
        });
        response.on("error", (error) => reject(failure(String(error?.message ?? error), false)));
      },
    );
    request.on("timeout", () => request.destroy(failure("the relay did not answer in time", !answered)));
    request.on("error", (error) =>
      reject(error?.noAnswer === undefined ? failure(String(error?.message ?? error), !answered) : error),
    );
    request.end();
  });
}
