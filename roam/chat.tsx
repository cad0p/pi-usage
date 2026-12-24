// Which account the open chat uses. Pi Roam draws a composer part inside every chat and tells it the chat; this one draws
// nothing and tells the ring (latest.ts) what the chat's model provider is called. On the start page that is the account
// a new chat gets there; a model picked by hand counts once the chat is made, because Pi Roam doesn't tell it before.
import { ConversationChoice } from "@earendil-works/pi-roam/v1/sessions";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import { firstOffered, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useMainConversation, useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect } from "react";
import { publish } from "./latest.ts";

const MODEL = ["model"] as const;

export function ChatAccount({ where }: ComposerButtonProps) {
	const { workspace, session, conversation } = where;
	if (session === undefined) return <TellNew workspace={workspace} />;
	return conversation === undefined ? null : <Tell conversation={conversation} session={session} />;
}

/** The start page: the model a new chat there gets, by the start page's own rule (Pi Roam's start-composer.tsx). */
function TellNew({ workspace }: { readonly workspace: WorkspaceId }) {
	const nearest = useNearestDefaults(workspace);
	const offered = useSessionModels(workspace, "new");
	const rows = offered.kind === "ready" ? offered.rows : undefined;
	const model = nearest.kind === "ready" ? (nearest.defaults?.model ?? firstOffered(rows)) : undefined;
	const name = rows?.find((row) => row.provider === model?.provider)?.name;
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
