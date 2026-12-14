// pi-usage, the bb half's app source (bb bundles it at install and at load).
//
// The full view is bb's OWN Provider usage card (the sidebar footer's chart
// icon, and Settings, Installed plugins, Provider usage): this plugin's server
// publishes the slice's model relay as a provider-usage.v1 source, so the card
// draws the plan's windows with bb's own bars and reset times. This file adds
// the home's one line (the tightest window, so a person sees it before they
// run out, without opening anything) and the Provider usage page the Featured
// card opens (/plugins/pi-usage/usage): every window with its bar and reset.
import { createElement as h, useEffect, useState } from "react";
import { definePluginApp, experimental_usePluginId } from "@get-bb/plugin-sdk/app";
import { humanReset } from "./lib/src/model.js";

const POLL_MS = 60_000;

function resetText(w) {
  if (!w.resetsAt) return "";
  const left = Math.max(0, Math.round((Date.parse(w.resetsAt) - Date.now()) / 1000));
  return humanReset(left).replace(/^reset/, "resets");
}

function tightest(quota) {
  const windows = (quota?.windows || []).filter((w) => typeof w.usedPercent === "number");
  if (windows.length === 0) return null;
  return windows.reduce((a, b) => (b.usedPercent > a.usedPercent ? b : a));
}

export function homeLine(usage, reasonText) {
  if (!usage || usage.provider === "") return null;
  const who = (usage.quota && usage.quota.label) || usage.label || usage.provider;
  if (reasonText) return who + ": " + reasonText;
  if (usage.quota && !usage.quota.ok && usage.quota.error) return who + ": " + usage.quota.error;
  const w = tightest(usage.quota);
  if (w) {
    const reset = resetText(w);
    return who + ": " + w.label + " " + Math.round(w.usedPercent) + "% used" + (reset ? ", " + reset : "");
  }
  return who + ": " + usage.calls + (usage.calls === 1 ? " model call" : " model calls") + " through your relay";
}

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
    void load();
    const timer = setInterval(load, POLL_MS);
    return () => { cancelled = true; clearInterval(timer); };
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
  return h("div", { className: "mx-auto flex w-full max-w-2xl flex-col gap-4 p-4", "data-pc-usage-page": "" },
    h("h1", { className: "text-xl font-semibold" }, "Provider usage"),
    payload === null
      ? h("p", { className: "text-muted-foreground" }, "Reading your model relay…")
      : !usage || usage.provider === ""
        ? h("p", { className: "text-muted-foreground" }, reason || "No AI is connected yet. Connect one in Settings, Model.")
        : h("section", { className: "flex flex-col gap-3" },
            h("p", { className: "text-sm" }, who + (quota?.plan ? " · " + quota.plan : "") + (usage.account ? " · " + usage.account : "")),
            reason ? h("p", { className: "text-sm text-muted-foreground" }, reason) : null,
            quota && !quota.ok && quota.error ? h("p", { className: "text-sm text-destructive" }, quota.error) : null,
            windows.length ? h("ul", { className: "flex flex-col gap-3" }, windows.map((w) => h(WindowRow, { key: w.id, w }))) : null,
            quota?.note ? h("p", { className: "text-sm text-muted-foreground" }, quota.note) : null,
            h("p", { className: "text-xs text-muted-foreground" },
              usage.calls + (usage.calls === 1 ? " model call" : " model calls") + " through your relay since it started. Your relay reads these numbers from your provider; this page never sees your key or your sign-in.")));
}

function UsageHome() {
  const pluginId = experimental_usePluginId();
  const [line, setLine] = useState(null);
  const [tone, setTone] = useState("");
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const answer = await fetch("/api/v1/plugins/" + pluginId + "/http/usage", { credentials: "same-origin" });
        if (!answer.ok) return;
        const payload = await answer.json();
        if (cancelled) return;
        setLine(homeLine(payload?.usage, typeof payload?.reasonText === "string" ? payload.reasonText : ""));
        const w = tightest(payload?.usage?.quota);
        setTone(w && w.usedPercent >= 90 ? "text-destructive" : "");
      } catch {
        // No line is a valid answer: the card in the footer still shows why.
      }
    };
    void load();
    const timer = setInterval(load, POLL_MS);
    return () => { cancelled = true; clearInterval(timer); };
  }, [pluginId]);
  if (line === null) return null;
  return h("p", { className: "text-sm " + tone, "data-pc-usage-line": "" }, line);
}

export default definePluginApp((app) => {
  app.slots.homepageSection({ id: "usage", title: "Usage", component: UsageHome });
  app.slots.navPanel({ id: "usage", title: "Provider usage", icon: "Gauge", path: "usage", component: UsagePage });
});
