// One read of this machine's accounts, in a process of its own: the pi CLI's engine waits for other programs and ends its
// process on a signal, and neither may happen to Pi Roam's server. reading.ts starts it; what the last read left comes in
// on stdin, and the answer goes out on stdout. The engine is the package's own src/, three folders up from dist/pc/usage.
import { text } from "node:stream/consumers";
import { refreshed } from "../../../src/plain-usage.js";

const { last, fresh } = JSON.parse(await text(process.stdin));
const answer = JSON.stringify(await refreshed(last, fresh));
process.stdout.write(answer, () => process.exit());
