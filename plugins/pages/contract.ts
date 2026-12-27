// Public data and capabilities for Pages. HTML is read only on demand; live holds carry small version and
// publication records. Publishing is deliberately a separate, people-only tick: agents never receive it.

import {
	admin,
	arr,
	bool,
	EpochMs,
	editor,
	type IdOf,
	int,
	lit,
	method,
	obj,
	opt,
	PersonId,
	participant,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { pagesPlugin } from "./plugin.ts";

export const PAGE_BYTES_MAX = 2 * 1024 * 1024;
export const PAGE_TITLE_MAX = 200;
export const PageHtml = str({ min: 1, max: PAGE_BYTES_MAX });
export const PageVersion = int({ min: 1 });
export const PageEdit = obj({
	old: str({ min: 1, max: PAGE_BYTES_MAX }),
	new: str({ max: PAGE_BYTES_MAX }),
});
export type PageEdit = Static<typeof PageEdit>;
export const PageEdits = arr(PageEdit, { min: 1, max: 100 });

export const VersionRow = obj({ version: PageVersion, writtenAt: EpochMs });
export type VersionRow = Static<typeof VersionRow>;
export const VersionRead = obj({ version: PageVersion, writtenAt: EpochMs, html: str() });
export type VersionRead = Static<typeof VersionRead>;

export const Publication = union([
	obj({ status: lit("unpublished") }),
	obj({
		status: lit("published"),
		provider: lit("htmlbin"),
		slug: str(),
		url: str(),
		sourceVersion: PageVersion,
		remoteVersion: int({ min: 1 }),
		publishedAt: EpochMs,
		stale: bool(),
	}),
]);
export type Publication = Static<typeof Publication>;

export const PublishResult = union([
	obj({
		status: lit("authorization"),
		operation: str(),
		code: str(),
		verificationUrl: str(),
		expiresIn: int({ min: 1 }),
		pollInterval: int({ min: 1 }),
	}),
	obj({ status: lit("published"), url: str(), sourceVersion: PageVersion, remoteVersion: int({ min: 1 }) }),
	obj({ status: lit("expired") }),
	obj({ status: lit("connected"), sourceVersion: PageVersion }),
]);
export type PublishResult = Static<typeof PublishResult>;

export const PageView = pagesPlugin.view("page");

export const PageKind = pagesPlugin.thing("page", {
	version: 1,
	make: { atLeast: editor },
	state: { newest: VersionRow, publication: Publication },
	methods: {
		readVersion: method(obj({ version: opt(PageVersion) }), VersionRead),
		frame: method(obj({ version: opt(PageVersion) }), obj({ version: PageVersion, url: str() })),
		writeVersion: method(obj({ html: PageHtml }), PageVersion),
		edit: method(obj({ edits: PageEdits }), PageVersion),
		publish: method(obj({ version: PageVersion }), PublishResult),
		pollPublish: method(obj({ operation: str() }), PublishResult),
		unpublish: method(),
		/** The same, by an agent for the person who asked it to; refused unless that person may publish. */
		publishFor: method(obj({ person: PersonId, version: opt(PageVersion) }), PublishResult),
		unpublishFor: method(obj({ person: PersonId })),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["newest", "publication", "readVersion", "frame"],
			atLeast: viewer,
		},
		write: {
			label: messages.message("tickWrite"),
			gives: ["read", "writeVersion", "edit"],
			atLeast: participant,
		},
		agentPublishing: {
			label: messages.message("tickPublishAsked"),
			for: "agents",
			gives: ["read", "publishFor", "unpublishFor"],
			atLeast: participant,
		},
		publishing: {
			label: messages.message("tickPublish"),
			for: "people",
			gives: ["read", "publish", "pollPublish", "unpublish"],
			atLeast: admin,
		},
	},
	input: obj({ html: PageHtml }),
});

export type PageId = IdOf<typeof PageKind>;
export const PageId = str<PageId>();

/** A fixed internal thing gives Pi's vault a stable owner for the one htmlbin connection per Pi. */
export const HtmlbinConnectionKind = pagesPlugin.thing("htmlbin-connection", {
	version: 1,
	state: {},
	methods: {},
	ticks: {},
	seed: { name: "htmlbin connection", input: {} },
});

export const MAKE_TOOL = pagesPlugin.id("make");
