// The transcript's cards of the agents' page tools: each call's words, and for a make the page itself, as the
// transcript's item card (icon, name, Open).

import { agentTool, type FacetSelf } from "@earendil-works/pi-roam/v1";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { type ItemCall, ThingItem, type ToolCard, toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { type PageId, PageKind } from "./contract.ts";
import { messages } from "./messages.ts";

const WORDS = {
	make: ["cardMade", "cardMaking"],
	read: ["cardRead", "cardReading"],
	write: ["cardUpdated", "cardUpdating"],
	edit: ["cardUpdated", "cardUpdating"],
	publish: ["cardPublished", "cardPublishing"],
	unpublish: ["cardUnpublished", "cardUnpublishing"],
} as const;

export function pageToolCards(self: FacetSelf): void {
	for (const [tool, [done, running]] of Object.entries(WORDS)) {
		const card: ToolCard = {
			describe: () => ({ kind: "tool", verb: messages.message(done) }),
			running: () => ({ kind: "tool", verb: messages.message(running) }),
			summary: (count) => ({ message: messages.message("cardSteps", count), count }),
		};
		toolCard(
			self,
			agentTool(PageKind.name, tool),
			tool === "make" ? { ...card, standalone: true, item: Made } : card,
		);
	}
}

function Made({ call }: { readonly call: ItemCall }) {
	const { t } = useMessages(messages);
	const page = madeOf(call);
	if (page === undefined) return null;
	return <ThingItem session={call.session} thing={page} said={t("cardMade")} unseen={t("cardMade")} />;
}

/** The page a make made: its call's subject once settled, else its answer. */
function madeOf(call: ItemCall): PageId | undefined {
	const kept = call.subject?.page;
	if (typeof kept === "string") return kept as PageId;
	if (call.output === undefined) return undefined;
	try {
		const answer = JSON.parse(call.output) as { page?: unknown };
		return typeof answer.page === "string" ? (answer.page as PageId) : undefined;
	} catch {
		return undefined;
	}
}
