// Which account the open chat uses. Pi Roam draws a composer part inside every chat and tells it the chat; this one draws
// nothing and tells the ring (latest.ts) what the chat's model provider is called.
import { ConversationChoice } from "@earendil-works/pi-roam/v1/sessions";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect } from "react";
import { publish } from "./latest.ts";

const MODEL = ["model"] as const;

export function ChatAccount({ where }: ComposerButtonProps) {
	const { session, conversation } = where;
	return session === undefined || conversation === undefined ? null : <Tell conversation={conversation} session={session} />;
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
