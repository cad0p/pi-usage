// The plugin's one name: every other name in this folder is `pc.usage.<short>` off it.
import { plugin } from "@earendil-works/pi-roam/v1";

/** The maker of this plugin's names. */
export const usagePlugin = plugin("pc.usage");

/** The texts people read. The key is the sentence, so a language without a catalog still draws the right words. */
export const messages = usagePlugin.messages({
	en: {
		Usage: "Usage",
		Home: "Home",
		"Expand sidebar": "Expand sidebar",
		"Collapse sidebar": "Collapse sidebar",
		Settings: "Settings",
		"Show content": "Show content",
		"Show all things": "Show all things",
		"Hide things": "Hide things",
		"How much of each account is used, and when it resets": "How much of each account is used, and when it resets",
	},
});
