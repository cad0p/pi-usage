import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "pi-usage-bb-"));
process.env.PC_MODEL_RELAY_ADMIN_SOCKET = join(dir, "admin.sock");
process.env.PC_AGENT_SOCKET = join(dir, "agent.sock");
const { default: plugin } = await import("../bb/server.js");

const claude = (used) => ({ usage: { status: 200, body: { five_hour: { utilization: used } } } });
const account = (id, slot, number, reads, more = {}) => ({ provider: id, slot, number, nickname: "", label: slot, kind: "subscription", reason: "", reads, ...more });

/** bb's side of the plugin: what its card lists, the numbers of one row, and the home page's account. */
async function bb() {
  let rpc;
  let route;
  await plugin({ rpc: { register: (_, handlers) => (rpc = handlers) }, http: { route: (_method, _path, handler) => (route = handler) } });
  const { resources } = await rpc["provider-usage.v1.listResources"]({});
  const used = async ({ id }) => (await rpc["provider-usage.v1.getResource"]({ resourceId: id, refresh: false })).usage.windows?.map((w) => w.usedPercent);
  const { usage } = await route({ req: { url: "/usage" }, json: (body) => body });
  return { rows: await Promise.all(resources.map(async (row) => [row.label, await used(row)])), home: usage.id ?? usage.reason };
}

test("bb lists the relay's accounts and the gate's, and its home page is about the one a new chat starts on", async (t) => {
  assert.deepEqual(await bb(), { rows: [["Model relay", undefined]], home: "unreachable" });

  const relay = http.createServer((_, response) => response.end(JSON.stringify({
    version: 1, provider: "anthropic", label: "Anthropic", kind: "subscription", reason: "", reads: claude(9),
    accounts: [account("anthropic", "anthropic", 1, claude(9)), account("deepseek", "deepseek", 1, {}, { kind: "key", reason: "unsupported" })],
  })));
  const frames = [];
  const agent = net.createServer((socket) => socket.on("data", (data) => {
    frames.push(JSON.parse(data.subarray(4)));
    const body = Buffer.from(JSON.stringify({ v: "pc-agent/1", id: 1, ok: true, result: { version: 1, in_use: "anthropic-2", accounts: [account("anthropic-2", "anthropic", 2, claude(41))] } }));
    const head = Buffer.alloc(4);
    head.writeUInt32BE(body.length);
    // In two pieces: a frame need not come in one.
    socket.write(head);
    setTimeout(() => socket.write(body), 20);
  }));
  t.after(() => (relay.close(), agent.close()));
  await new Promise((resolve) => relay.listen(process.env.PC_MODEL_RELAY_ADMIN_SOCKET, resolve));
  await new Promise((resolve) => agent.listen(process.env.PC_AGENT_SOCKET, resolve));

  assert.deepEqual(await bb(), { rows: [["Claude · 1 subscription", [9]], ["Claude · 2 subscription", [41]]], home: "anthropic-2" });
  assert.deepEqual(frames, [{ v: "pc-agent/1", id: 1, op: "usage", fresh: false }]);
});
