// How tall the open Usage is in the side panel, as the person drags its top edge: kept per person on this device, set once
// a drag ends, not at every move. Pi Roam's own borders (its plugins' coding/rail-width.ts, terminals/list-width.ts) work
// the same way but aren't offered to plugins. The stylesheet clamps what is set: never more than the accounts need, never
// under three rows, and the chats keep theirs.
import { nullable, num } from "@earendil-works/pi-roam/v1";
import { plugin, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { type KeyboardEvent, type MouseEvent, type PointerEvent, useLayoutEffect, useRef, useState } from "react";

/** The height the person set (px; `null`: the default). */
const Height = plugin("pc.usage").pageSlot<number | null>("section-height", { initial: null, stored: { version: 1, schema: nullable(num()) } });

/** How far an arrow key moves the edge (px), as on Pi Roam's own borders. */
const KEY_STEP = 16;

/** From this far (px) on a press is a drag; under it, it still opens or closes Usage. */
const DRAG = 5;

/** Two presses on the edge within this time (ms) give the default back. A finger's never come as `dblclick` everywhere. */
const TWICE = 400;

/** The section's height and what its top row does with it; `edge` is the separator in that row, for the double press. */
export function useSectionHeight(open: boolean) {
	const [kept, keep] = usePageSlot(Height);
	const [section, setSection] = useState<HTMLElement | null>(null);
	const [dragged, setDragged] = useState<number | undefined>(undefined);
	const [share, setShare] = useState(0);
	const edge = useRef<HTMLDivElement>(null);
	const wasDrag = useRef(false);
	const pressedAt = useRef(0);
	// What the separator says: how much of the window's height the section has, laid out.
	useLayoutEffect(() => {
		if (section === null) return;
		const measure = () => setShare(Math.round((section.getBoundingClientRect().height / window.innerHeight) * 100));
		const observer = new ResizeObserver(measure);
		observer.observe(section);
		measure();
		return () => observer.disconnect();
	}, [section]);

	const onPointerDown = (event: PointerEvent<HTMLElement>) => {
		// A second finger changes nothing about the drag of the first.
		if (!event.isPrimary) return;
		wasDrag.current = false;
		if (!open || event.button !== 0 || section === null) return;
		const row = event.currentTarget;
		const { pointerId, clientY: from, timeStamp } = event;
		const onEdge = edge.current?.contains(event.target as Node) === true;
		const start = section.getBoundingClientRect().height;
		const heightAt = (y: number) => Math.max(0, Math.round(start + from - y));
		let last = from;
		const move = (moved: globalThis.PointerEvent) => {
			if (moved.pointerId !== pointerId) return;
			// The release went elsewhere (a system menu took it): the drag ended there.
			if (moved.buttons === 0) return end(moved);
			if (!wasDrag.current) {
				if (Math.abs(moved.clientY - from) < DRAG) return;
				wasDrag.current = true;
				// Only now: a press captured by the row would never reach the button in it.
				row.setPointerCapture(pointerId);
			}
			last = moved.clientY;
			setDragged(heightAt(last));
		};
		const end = (ended: globalThis.PointerEvent) => {
			if (ended.pointerId !== pointerId) return;
			window.removeEventListener("pointermove", move);
			window.removeEventListener("pointerup", end);
			window.removeEventListener("pointercancel", end);
			if (wasDrag.current) {
				pressedAt.current = 0;
				keep(heightAt(last));
				setDragged(undefined);
			} else if (onEdge) {
				const twice = timeStamp - pressedAt.current < TWICE;
				pressedAt.current = twice ? 0 : timeStamp;
				if (twice) keep(null);
			}
		};
		window.addEventListener("pointermove", move);
		window.addEventListener("pointerup", end);
		window.addEventListener("pointercancel", end);
	};
	/** The click a drag ends with is not a press on Usage; one from the keyboard (`detail` 0) always is. */
	const onClickCapture = (event: MouseEvent<HTMLElement>) => {
		if (!wasDrag.current || event.detail === 0) return;
		wasDrag.current = false;
		event.preventDefault();
		event.stopPropagation();
	};
	/** The arrows move the edge; Enter gives the default back, as the double press does. */
	const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
		if (event.key === "Enter") return keep(null);
		const step = { ArrowUp: KEY_STEP, ArrowDown: -KEY_STEP }[event.key];
		if (step === undefined || section === null) return;
		event.preventDefault();
		keep(Math.max(0, Math.round(section.getBoundingClientRect().height + step)));
	};
	return { height: dragged ?? kept ?? undefined, share, setSection, edge, row: { onPointerDown, onClickCapture }, onKeyDown };
}
