// pi-usage, the bb half's app source (bb bundles it at install and at load).
//
// The full view is bb's OWN Provider usage card (the sidebar footer's chart
// icon, and Settings, Installed plugins, Provider usage): this plugin's server
// publishes the slice's model relay as a provider-usage.v1 source, so the card
// draws the plan's windows with bb's own bars and reset times. This file adds
// the home's one line (the tightest window, so a person sees it before they
// run out, without opening anything) and the Provider usage page the Featured
// card opens (/plugins/pi-usage/usage): every window with its bar and reset.
//
// The card's one line and every empty state it can answer with live in
// ./home-line.js: a card that draws nothing is indistinguishable from a card
// that broke (NW51-4), so no state here is allowed to be silence.
import { createElement as h, useEffect, useState } from "react";
import { definePluginApp, experimental_usePluginId } from "@get-bb/plugin-sdk/app";
import { homeLine, noPlanLine, resetText, tightest, UNREADABLE_LINE, WAITING_LINE } from "./home-line.js";

const POLL_MS = 60_000;

/** Reads at once, then every minute while the page is on the screen, and when it comes back to it. */
function whileShown(load) {
  const again = () => {
    if (document.visibilityState === "visible") void load();
  };
  again();
  const timer = setInterval(again, POLL_MS);
  document.addEventListener("visibilitychange", again);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", again);
  };
}

// The build exported homeLine from this module before it had its own file, and
// the installed bundle still carries that name: keep it exported.
export { homeLine } from "./home-line.js";

function useUsage() {
  const pluginId = experimental_usePluginId();
  const [state, setState] = useState(null);
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const answer = await fetch("/api/v1/plugins/" + pluginId + "/http/usage", { credentials: "same-origin" });
        const payload = answer.ok ? await answer.json() : null;
        if (!cancelled) setState(payload);
      } catch {
        if (!cancelled) setState(null);
      }
    };
    const stop = whileShown(load);
    return () => { cancelled = true; stop(); };
  }, [pluginId]);
  return state;
}

function WindowRow({ w }) {
  const used = typeof w.usedPercent === "number" ? Math.round(w.usedPercent) : null;
  const reset = resetText(w);
  return h("li", { className: "flex flex-col gap-1", "data-pc-usage-window": w.id },
    h("div", { className: "flex justify-between text-sm" },
      h("span", {}, w.label),
      h("span", { className: used !== null && used >= 90 ? "text-destructive" : "text-muted-foreground" },
        used === null ? (w.note || "") : used + "% used" + (reset ? " · " + reset : ""))),
    used === null ? null : h("div", { className: "h-2 w-full rounded bg-muted overflow-hidden" },
      h("div", { className: "h-full " + (used >= 90 ? "bg-destructive" : "bg-primary"), style: { width: used + "%" } })));
}

function UsagePage() {
  const payload = useUsage();
  const usage = payload?.usage;
  const quota = usage?.quota;
  const reason = typeof payload?.reasonText === "string" ? payload.reasonText : "";
  const who = (quota && quota.label) || usage?.label || usage?.provider || "";
  const windows = (quota?.windows || []);
  // One sentence for a provider with no percentage to show, and it replaces the
  // relay's model-call count rather than sitting beside it: the count measures
  // the relay's own uptime, not the plan.
  const noPlan = noPlanLine(usage, quota);
  return h("div", { className: "mx-auto flex w-full max-w-2xl flex-col gap-4 p-4", "data-pc-usage-page": "" },
    h("h1", { className: "text-xl font-semibold" }, "Provider usage"),
    payload === null
      ? h("p", { className: "text-muted-foreground" }, WAITING_LINE)
      : !usage || usage.provider === ""
        ? h("p", { className: "text-muted-foreground" }, reason || "No AI is connected yet. Connect one in Settings, Model.")
        : h("section", { className: "flex flex-col gap-3" },
            h("p", { className: "text-sm" }, who + (quota?.plan ? " · " + quota.plan : "") + (usage.account ? " · " + usage.account : "")),
            reason || payload.stale ? h("p", { className: "text-sm text-muted-foreground" }, reason || payload.stale) : null,
            quota && !quota.ok && quota.error ? h("p", { className: "text-sm text-destructive" }, quota.error) : null,
            windows.length ? h("ul", { className: "flex flex-col gap-3" }, windows.map((w) => h(WindowRow, { key: w.id, w }))) : null,
            noPlan ? h("p", { className: "text-sm" }, noPlan) : quota?.note ? h("p", { className: "text-sm text-muted-foreground" }, quota.note) : null));
}

function UsageHome() {
  const pluginId = experimental_usePluginId();
  // The card starts at "reading" and every later state is a sentence too: a
  // route that answers nothing, a body that is not a usage answer, and an
  // empty answer are all things a person must be able to read.
  const [line, setLine] = useState(WAITING_LINE);
  const [tone, setTone] = useState("");
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      let payload = null;
      let ok = false;
      try {
        const answer = await fetch("/api/v1/plugins/" + pluginId + "/http/usage", { credentials: "same-origin" });
        ok = answer.ok;
        payload = ok ? await answer.json() : null;
      } catch {
        ok = false;
      }
      if (cancelled) return;
      if (!ok || payload === null) {
        setLine(UNREADABLE_LINE);
        setTone("text-muted-foreground");
        return;
      }
      setLine(homeLine(payload?.usage, typeof payload?.reasonText === "string" ? payload.reasonText : "", payload?.stale ?? ""));
      const w = tightest(payload?.usage?.quota);
      setTone(w && w.usedPercent >= 90 ? "text-destructive" : "");
    };
    const stop = whileShown(load);
    return () => { cancelled = true; stop(); };
  }, [pluginId]);
  return h("p", { className: "text-sm " + tone, "data-pc-usage-line": "" }, line);
}

export default definePluginApp((app) => {
  app.slots.homepageSection({ id: "usage", title: "Usage", component: UsageHome });
  app.slots.navPanel({ id: "usage", title: "Provider usage", icon: "Gauge", path: "usage", component: UsagePage });
});
