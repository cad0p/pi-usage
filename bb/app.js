// pi-usage, the bb half's app source (bb bundles it at install and at load).
//
// The full view is bb's OWN Provider usage card (the sidebar footer's chart
// icon, and Settings, Installed plugins, Provider usage): this plugin's server
// publishes the slice's model relay as a provider-usage.v1 source, so the card
// draws the plan's windows with bb's own bars and reset times. This file adds
// only the home's one line: the tightest window, so a person sees it before
// they run out, without opening anything.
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
});
