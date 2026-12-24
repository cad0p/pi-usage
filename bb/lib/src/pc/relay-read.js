/**
 * One GET on a unix socket of pc-model-relay, answered as JSON. The three halves of the slice extension (durable/, bb/,
 * roam/) read the relay with it; each names its own socket and path.
 */
import http from "node:http";

const MAX_ANSWER = 256 << 10;
const TIMEOUT_MS = 20_000;

/**
 * @param {string} socketPath
 * @param {string} path
 * @returns {Promise<unknown>}
 */
export function readRelay(socketPath, path) {
  return new Promise((resolve, reject) => {
    const request = http.request(
      { agent: false, socketPath, method: "GET", path, headers: { accept: "application/json" }, timeout: TIMEOUT_MS },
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
