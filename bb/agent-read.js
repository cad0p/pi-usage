/**
 * pc-agentd's usage op: what the accounts on the slice's secret gate have left, asked by this package's own durable half,
 * and the account a new chat starts on. One pc-agent/1 frame each way: a big-endian length, then that much JSON.
 */
import net from "node:net";

const MAX_FRAME = 1 << 20;
const TIMEOUT_MS = 20_000;

/**
 * @param {string} socketPath
 * @param {boolean} fresh
 * @returns {Promise<{ version: number, accounts: any[], in_use?: string }>}
 */
export function readAgent(socketPath, fresh) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(socketPath);
    const over = (error, result) => {
      socket.destroy();
      if (error) reject(error);
      else resolve(result);
    };
    socket.setTimeout(TIMEOUT_MS, () => over(new Error("pc-agentd did not answer in time")));
    socket.on("error", over);
    socket.on("close", () => over(new Error("pc-agentd hung up")));
    socket.on("connect", () => {
      const body = Buffer.from(JSON.stringify({ v: "pc-agent/1", id: 1, op: "usage", fresh }));
      const head = Buffer.alloc(4);
      head.writeUInt32BE(body.length);
      socket.write(Buffer.concat([head, body]));
    });
    let held = Buffer.alloc(0);
    socket.on("data", (chunk) => {
      held = Buffer.concat([held, chunk]);
      if (held.length < 4) return;
      const length = held.readUInt32BE(0);
      if (length > MAX_FRAME) return over(new Error("pc-agentd's usage answer is over 1 MiB"));
      if (held.length < 4 + length) return;
      try {
        const frame = JSON.parse(held.subarray(4, 4 + length).toString("utf8"));
        if (frame.ok === true) over(undefined, frame.result);
        else over(new Error(frame.error?.message ?? "pc-agentd refused the usage read"));
      } catch (error) {
        over(error);
      }
    });
  });
}
