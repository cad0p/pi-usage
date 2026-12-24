// The ring in the side panel's bottom row. Pi Roam draws that row and its own controls; pc-tenant's patch
// usage-ring-place gives it one place left of Inbox, filled here by name. Without the patch the ring isn't drawn.
import { IconButton, Tooltip } from "@earendil-works/elanor-react";
import { plugin } from "@earendil-works/pi-roam/v1/web";
import { Ring, sentenceOf } from "./accounts.tsx";
import { sheet, useLatest } from "./latest.ts";
import { LOOK } from "./look.ts";
import { useOpen } from "./section.tsx";

type RingProps = { readonly compact: boolean; readonly side: "top" | "inline-end" };

/** The place the patch draws. */
export const RailRing = plugin("pc.usage").component<RingProps>("rail-ring");

export function RingButton({ compact, side }: RingProps) {
	const latest = useLatest();
	const [open, setOpen] = useOpen();
	if (!latest.allowed) return null;
	// The collapsed panel has no room for the accounts: there the ring opens the sheet.
	const expands = LOOK === "expanding" && !compact;
	const says = sentenceOf(latest);
	return (
		<Tooltip.Root>
			<Tooltip.Trigger
				render={
					<IconButton
						aria-expanded={expands ? open : undefined}
						aria-label={`Usage. ${says}`}
						aria-pressed={expands ? open : undefined}
						data-pc-usage-ring=""
						density="compact"
						onClick={expands ? () => setOpen(!open) : () => sheet.open()}
					/>
				}
			>
				<Ring latest={latest} />
			</Tooltip.Trigger>
			<Tooltip.Portal>
				<Tooltip.Positioner side={side}>
					<Tooltip.Popup data-coding-tip="">{says}</Tooltip.Popup>
				</Tooltip.Positioner>
			</Tooltip.Portal>
		</Tooltip.Root>
	);
}
