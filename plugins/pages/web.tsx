import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CodeIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { thingMention } from "@earendil-works/pi-roam/v1/web/mentions";
import { PageKind, PageView } from "./contract.ts";
import { messages } from "./messages.ts";
import { PageMake } from "./page-make.tsx";
import { PageRoute } from "./page-route.ts";
import { PAGE_READ, PageScreen } from "./page-view.tsx";
import { pageToolCards } from "./tool-cards.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, PageKind, {
		title: messages.message("kindTitle"),
		icon: CodeIcon,
		make: { component: PageMake },
		views: [
			{
				id: PageView,
				title: messages.message("view"),
				area: "main",
				component: PageScreen,
				read: PAGE_READ,
				route: PageRoute,
				keepMounted: true,
			},
		],
	});
	thingMention(self, PageKind, { title: messages.message("kindTitle"), icon: CodeIcon });
	pageToolCards(self);
	self.contribute(Translations, messages.translations);
});
