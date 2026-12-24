// Which account the open chat uses. Pi Roam draws a composer part inside every chat and tells it the chat; this one draws
// nothing and tells the ring (latest.ts) what the chat's model provider is called. On the start page that is the account
// a new chat gets there: of the model picked by hand, else of the default one.
import { ConversationChoice } from "@earendil-works/pi-roam/v1/sessions";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import { firstOffered, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useMainConversation, useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useSyncExternalStore } from "react";
import { publish } from "./latest.ts";

const MODEL = ["model"] as const;

export function ChatAccount({ where }: ComposerButtonProps) {
	const { workspace, session, conversation } = where;
	if (session === undefined) return <TellNew workspace={workspace} />;
	return conversation === undefined ? null : <Tell conversation={conversation} session={session} />;
}

/**
 * The provider of the model picked by hand on the start page, "" for none. Pi Roam tells a plugin nothing about it, but
 * pc-tenant's patch 0039 keeps the pick in this tab's storage under the page's place. Without that patch there is
 * nothing to read and the default model's account shows.
 */
function pickedIn(workspace: WorkspaceId): string {
	const place = document.querySelector("[data-coding-start-composer]")?.getAttribute("data-coding-start-composer") ?? workspace;
	try {
		const pick = JSON.parse(sessionStorage.getItem(`pc-roam.start-model.${place}`) ?? "null") as { provider?: unknown } | null;
		return typeof pick?.provider === "string" ? pick.provider : "";
	} catch {
		return "";
	}
}

/** A tab's own storage tells it no change, so it is read again while the start page shows. */
function everyMoment(tell: () => void): () => void {
	const timer = setInterval(tell, 500);
	return () => clearInterval(timer);
}

/** The start page: the model a new chat there gets, by the start page's own rule (Pi Roam's start-composer.tsx). */
function TellNew({ workspace }: { readonly workspace: WorkspaceId }) {
	const nearest = useNearestDefaults(workspace);
	const offered = useSessionModels(workspace, "new");
	const rows = offered.kind === "ready" ? offered.rows : undefined;
	const picked = useSyncExternalStore(everyMoment, () => pickedIn(workspace));
	const usual = nearest.kind === "ready" ? (nearest.defaults?.model ?? firstOffered(rows))?.provider : undefined;
	const provider = picked === "" ? usual : picked;
	const name = rows?.find((row) => row.provider === provider)?.name;
	useEffect(() => {
		if (name !== undefined) publish({ chat: name });
	}, [name]);
	return null;
}

function Tell({ session, conversation }: { readonly session: SessionId; readonly conversation: ConversationKey }) {
	const main = useMainConversation(session);
	const choice = useHeld(ConversationChoice, { session, conversation }, MODEL);
	const offered = useSessionModels(session, "own");
	const provider = choice.kind === "ready" ? choice.held.data.model?.provider : undefined;
	const name = offered.kind === "ready" ? offered.rows.find((row) => row.provider === provider)?.name : undefined;
	// A subagent's own pane has a composer too: the ring stays with the chat.
	const isMain = main.kind === "ready" && main.main === conversation;
	useEffect(() => {
		if (isMain && name !== undefined) publish({ chat: name });
	}, [isMain, name]);
	return null;
}
