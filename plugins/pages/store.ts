// Private server store: immutable HTML versions, safe publication mappings, pending authorization flows, and the
// singleton htmlbin credential handle. Secret handles live here, never in PageKind's public state.

import {
	and,
	EpochMs,
	epochNow,
	eq,
	type FacetHost,
	int,
	invalid,
	method,
	nul,
	obj,
	opt,
	type PiRoamPrincipal,
	queries,
	query,
	type Static,
	str,
	type Tx,
	union,
} from "@earendil-works/pi-roam/v1";
import { PAGE_BYTES_MAX, PageEdits, PageHtml, PageId, PageVersion, VersionRead, VersionRow } from "./contract.ts";
import { messages } from "./messages.ts";
import { pagesPlugin } from "./plugin.ts";

export const PublicationRow = obj({
	page: PageId,
	provider: str(),
	slug: str(),
	url: str(),
	userId: str(),
	sourceVersion: PageVersion,
	remoteVersion: int({ min: 1 }),
	publishedAt: EpochMs,
});
export type PublicationRow = Static<typeof PublicationRow>;

export const FlowRow = obj({
	page: PageId,
	operation: str(),
	person: str(),
	version: PageVersion,
	code: str(),
	verificationUrl: str(),
	pollSecret: str(),
	expiresAt: EpochMs,
	nextPollAt: EpochMs,
	pollInterval: int({ min: 1 }),
});
export type FlowRow = Static<typeof FlowRow>;

export const ConnectionRow = obj({ id: str(), apiSecret: str(), userId: str() });
export type ConnectionRow = Static<typeof ConnectionRow>;

export const PagesStore = pagesPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		versions: queries(VersionRow, {
			ofPage: obj({ page: PageId }),
			one: obj({ page: PageId, version: PageVersion }),
		}),
		publications: queries(PublicationRow, { ofPage: obj({ page: PageId }) }),
		write: method(obj({ page: PageId, html: PageHtml }), PageVersion),
		edit: method(obj({ page: PageId, edits: PageEdits }), PageVersion),
		read: method(obj({ page: PageId, version: opt(PageVersion) }), VersionRead),
		putPublication: method(PublicationRow),
		clearPublication: method(obj({ page: PageId })),
		putFlow: method(FlowRow),
		readFlow: method(obj({ page: PageId }), union([FlowRow, nul()])),
		clearFlow: method(obj({ page: PageId })),
		readConnection: method(obj({ id: str() }), union([ConnectionRow, nul()])),
		putConnection: method(ConnectionRow),
		clearConnection: method(obj({ id: str(), apiSecret: str() })),
		clear: method(obj({ page: PageId })),
	},
});

const Versions = pagesPlugin.table("versions", {
	version: 1,
	columns: { page: PageId, version: int(), html: str(), writtenAt: EpochMs },
	key: ["page", "version"],
});
const Publications = pagesPlugin.table("publications", {
	version: 1,
	columns: {
		page: PageId,
		provider: str(),
		slug: str(),
		url: str(),
		userId: str(),
		sourceVersion: int(),
		remoteVersion: int(),
		publishedAt: EpochMs,
	},
	key: ["page"],
});
const Flows = pagesPlugin.table("publish-flows", {
	version: 1,
	columns: {
		page: PageId,
		operation: str(),
		person: str(),
		version: int(),
		code: str(),
		verificationUrl: str(),
		pollSecret: str(),
		expiresAt: EpochMs,
		nextPollAt: EpochMs,
		pollInterval: int(),
	},
	key: ["page"],
});
const Connections = pagesPlugin.table("connections", {
	version: 1,
	columns: { id: str(), apiSecret: str(), userId: str() },
	key: ["id"],
});

export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(PagesStore, (_params, self) => {
		const versions = self.table(Versions);
		const publications = self.table(Publications);
		const flows = self.table(Flows);
		const connections = self.table(Connections);
		const newestFirst = (page: PageId) =>
			query(Versions)
				.where((row) => eq(row.page, page))
				.orderBy((row) => row.version, "desc");
		const newestIn = async (tx: Tx, page: PageId) => (await tx.page(versions, newestFirst(page), 1)).items[0];
		const putNext = (tx: Tx, page: PageId, newest: number, html: string): number => {
			const bytes = Buffer.byteLength(html, "utf8");
			if (bytes > PAGE_BYTES_MAX)
				throw invalid("args", "pages: HTML exceeds 2 MiB", { message: messages.message("tooLarge") });
			const version = newest + 1;
			tx.put(versions, { page, version, html, writtenAt: epochNow() });
			return version;
		};
		return {
			versions: self.queries(
				versions,
				{ map: ({ version, writtenAt }) => ({ version, writtenAt }), reads: ["version", "writtenAt"] },
				{
					ofPage: ({ page }: { page: PageId }) => newestFirst(page),
					one: ({ page, version }: { page: PageId; version: number }) =>
						query(Versions).where((row) => and(eq(row.page, page), eq(row.version, version))),
				},
			),
			publications: self.queries(
				publications,
				{
					map: (row) => row,
					reads: ["page", "provider", "slug", "url", "userId", "sourceVersion", "remoteVersion", "publishedAt"],
				},
				{
					ofPage: ({ page }: { page: PageId }) => query(Publications).where((row) => eq(row.page, page)),
				},
			),
			write: ({ page, html }, ctx) =>
				self.tx(async (tx) => {
					const newest = await newestIn(tx, page);
					return putNext(tx, page, newest?.version ?? 0, html);
				}, ctx),
			edit: ({ page, edits }, ctx) =>
				self.tx(async (tx) => {
					const newest = await newestIn(tx, page);
					if (newest === undefined) throw noVersion();
					let html = newest.html;
					for (const { old: before, new: after } of edits) {
						const first = html.indexOf(before);
						if (first < 0 || html.indexOf(before, first + before.length) >= 0) {
							throw invalid("args", "pages: an edit's old text must occur exactly once", {
								message: messages.message("editNotUnique"),
							});
						}
						html = `${html.slice(0, first)}${after}${html.slice(first + before.length)}`;
					}
					return putNext(tx, page, newest.version, html);
				}, ctx),
			read: ({ page, version }, ctx) =>
				self.tx(async (tx) => {
					const row = version === undefined ? await newestIn(tx, page) : await tx.get(versions, { page, version });
					if (row === undefined) throw noVersion();
					return { version: row.version, writtenAt: row.writtenAt, html: row.html };
				}, ctx),
			putPublication: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(publications, row);
					return null;
				}, ctx),
			clearPublication: ({ page }, ctx) =>
				self.tx(async (tx) => {
					tx.delete(publications, { page });
					return null;
				}, ctx),
			putFlow: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(flows, row);
					return null;
				}, ctx),
			readFlow: ({ page }, ctx) => self.tx(async (tx) => (await tx.get(flows, { page })) ?? null, ctx),
			clearFlow: ({ page }, ctx) =>
				self.tx(async (tx) => {
					tx.delete(flows, { page });
					return null;
				}, ctx),
			readConnection: ({ id }, ctx) => self.tx(async (tx) => (await tx.get(connections, { id })) ?? null, ctx),
			putConnection: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(connections, row);
					return null;
				}, ctx),
			// Only the connection that failed: a newer one stays.
			clearConnection: ({ id, apiSecret }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(connections, { id }))?.apiSecret === apiSecret) tx.delete(connections, { id });
					return null;
				}, ctx),
			clear: ({ page }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(versions, (row) => eq(row.page, page));
					tx.delete(publications, { page });
					tx.delete(flows, { page });
					return null;
				}, ctx),
		};
	});
}

function noVersion() {
	return invalid("args", "pages: no such version", { message: messages.message("noVersion") });
}
