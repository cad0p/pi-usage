// The server half: the facet, and nothing else. Every answer is made in reading.ts — which asks the gate's accounts at
// their own providers, and the relay for the rest only on a piercloud that has one (switch.ts is the switch file) — so
// the try runs the shipped reader without this framework in the way. The history is the second door beside it: its own
// table of spend (history-server.ts), filled from the chats the caller may read.
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { admitOwner } from "@earendil-works/pi-roam/v1/server";
import { Usage } from "./contract.ts";
import { serveHistory } from "./history-server.ts";
import { read } from "./reading.ts";

export default defineFacet((host) => {
	host.serve(Usage, () => ({ read }), { admit: admitOwner });
	serveHistory(host);
});
