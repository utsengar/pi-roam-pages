// Page serving, sandboxed preview routes, and the people-only htmlbin publishing boundary. The things layer
// handles admission. Remote mutations run only from Publish-tick methods, never from agent tools or background jobs.

import {
	type Ctx,
	checkValue,
	contribute,
	defineFacet,
	type EpochMs,
	epochNow,
	forbidden,
	invalid,
	isChordError,
	NO_TIME,
	type PersonId,
	type PiRoamPrincipal,
	type Reference,
	type Self,
	uuidv7,
	WorkspaceId,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import {
	abortWhenLost,
	callerKey,
	Http,
	type HttpRequest,
	type HttpResponse,
	OneThing,
	Things,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import {
	HtmlbinConnectionKind,
	PAGE_TITLE_MAX,
	PageId,
	PageKind,
	type Publication,
	type PublishResult,
	type VersionRow,
} from "./contract.ts";
import { frameHeaders } from "./frame.ts";
import { HtmlbinClient, HtmlbinError } from "./htmlbin-client.ts";
import { messages } from "./messages.ts";
import { FRAME_PATH, framePath } from "./own.ts";
import { pagesPlugin } from "./plugin.ts";
import { type ConnectionRow, type FlowRow, PagesStore, type PublicationRow, serveStore } from "./store.ts";

// `fetch` is looked up at each call, so tests can stand in for htmlbin.
const htmlbin = new HtmlbinClient({ fetch: (input, init) => globalThis.fetch(input, init) });

/** Pages with a remote change running: a second one would create a second public copy. */
const busy = new Set<PageId>();

async function alone<T>(page: PageId, run: () => Promise<T>): Promise<T> {
	if (busy.has(page)) throw refusal("publishBusy");
	busy.add(page);
	try {
		return await run();
	} finally {
		busy.delete(page);
	}
}
const NO_VERSION: VersionRow = { version: 1, writtenAt: NO_TIME };

export default defineFacet((host) => {
	serveStore(host);
	thingServer(host, HtmlbinConnectionKind, { implement: () => ({}) });
	thingServer(host, PageKind, {
		implement: ({ thing, workspace, self }) => {
			const store = self.get(PagesStore, {});
			const newest = newestOf(self, store, thing);
			const publications = self.liveQuery(store.publications.ofPage, { page: thing }, { first: 1 });
			const publication = self.derive([newest, publications], ([current, { rows }]): Publication => {
				const row = rows[0];
				if (row === undefined) return { status: "unpublished" };
				return {
					status: "published",
					provider: "htmlbin",
					slug: row.slug,
					url: row.url,
					sourceVersion: row.sourceVersion,
					remoteVersion: row.remoteVersion,
					publishedAt: row.publishedAt,
					stale: row.sourceVersion !== current.version,
				};
			});
			return {
				newest: () => newest,
				publication: () => publication,
				readVersion: ({ version }, ctx) =>
					store.read({ page: thing, ...(version === undefined ? {} : { version }) }, ctx),
				writeVersion: ({ html }, ctx) => store.write({ page: thing, html }, ctx),
				edit: ({ edits }, ctx) => store.edit({ page: thing, edits }, ctx),
				publishFor: async ({ person, version }, ctx) => {
					await mayPublish(workspace, thing, person, ctx);
					const shown = version ?? newest.value.version;
					return alone(thing, async () => {
						// An approval the person was sent earlier is completed first.
						const flow = await store.readFlow({ page: thing }, ctx);
						if (
							flow !== null &&
							flow.person === person &&
							flow.version === shown &&
							flow.expiresAt > Date.now()
						) {
							const polled = await pollAuthorization(store, thing, flow.operation, person, ctx);
							if (polled.status === "authorization") return polled;
						}
						return publishSnapshot(store, thing, shown, person, ctx);
					});
				},
				unpublishFor: async ({ person }, ctx) => {
					await mayPublish(workspace, thing, person, ctx);
					return alone(thing, () => unpublish(store, thing, person, ctx));
				},
				frame: async ({ version }, ctx) => {
					const shown =
						version === undefined
							? newest.value.version
							: (await store.versions.one.page({ page: thing, version }, 1, ctx)).items.length === 1
								? version
								: missing();
					return {
						version: shown,
						url: await signedUrl(
							await ctx.get(SignIns, {}),
							ctx.principal,
							framePath(workspace, thing, shown),
							ctx,
						),
					};
				},
				publish: ({ version }, ctx) => {
					return alone(thing, () => publishSnapshot(store, thing, version, personOnly(ctx), ctx));
				},
				pollPublish: ({ operation }, ctx) => {
					return alone(thing, () => pollAuthorization(store, thing, operation, personOnly(ctx), ctx));
				},
				unpublish: (ctx: Ctx<PiRoamPrincipal>) => {
					return alone(thing, () => unpublish(store, thing, personOnly(ctx), ctx));
				},
			};
		},
		making: async ({ thing, input }, ctx) => {
			await (await ctx.get(PagesStore, {})).write({ page: thing, html: input.html }, ctx);
		},
		deleted: async (thing, ctx) => {
			const store = await ctx.get(PagesStore, {});
			const flow = await store.readFlow({ page: thing }, ctx);
			if (flow !== null) await removeSecret(flow.pollSecret, ctx).catch(() => undefined);
			await store.clear({ page: thing }, ctx);
		},
	});
	serveFrames(host);
});

async function publishSnapshot(
	store: Reference<typeof PagesStore>,
	page: PageId,
	version: number,
	person: string,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<PublishResult> {
	await store.read({ page, version }, ctx); // refuses a version that is not there
	const connection = await store.readConnection({ id: person }, ctx);
	if (connection !== null) {
		try {
			return await performPublish(store, page, version, connection, ctx);
		} catch (error) {
			if (!(error instanceof HtmlbinError) || error.status !== 401) throw publicError(error);
			await disconnect(store, connection, ctx);
		}
	}
	// A pending approval is reused only for the very snapshot and person it was started for.
	const flow = await store.readFlow({ page }, ctx);
	if (flow !== null) {
		if (flow.expiresAt > Date.now() && flow.version === version && flow.person === person) return authorization(flow);
		await clearFlow(store, flow, ctx);
	}
	return startAuthorization(store, page, version, person, ctx);
}

async function startAuthorization(
	store: Reference<typeof PagesStore>,
	page: PageId,
	version: number,
	person: string,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<PublishResult> {
	const started = await htmlbin.startAuthorization("Pi Roam Pages").catch((error: unknown) => {
		throw publicError(error);
	});
	const flow: FlowRow = {
		page,
		operation: uuidv7(),
		person,
		version,
		code: started.code,
		verificationUrl: started.verification_url,
		pollSecret: await putSecret(started.poll_token, ctx),
		expiresAt: later(started.expires_in),
		nextPollAt: epochNow(),
		pollInterval: started.poll_interval,
	};
	await store.putFlow(flow, ctx);
	return authorization(flow);
}

/** Completes the sign-in only: the page then publishes the same version, so a failed upload can be tried again. */
async function pollAuthorization(
	store: Reference<typeof PagesStore>,
	page: PageId,
	operation: string,
	person: string,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<PublishResult> {
	const flow = await store.readFlow({ page }, ctx);
	if (flow === null || flow.operation !== operation || flow.person !== person) return { status: "expired" };
	if (flow.expiresAt <= Date.now()) {
		await clearFlow(store, flow, ctx);
		return { status: "expired" };
	}
	if (flow.nextPollAt > Date.now()) return authorization(flow);
	const pollToken = await secretText(flow.pollSecret, ctx);
	const answer = await htmlbin.pollAuthorization(pollToken).catch((error: unknown) => {
		throw publicError(error);
	});
	if (answer.status === "pending") {
		const next = { ...flow, nextPollAt: later(flow.pollInterval) };
		await store.putFlow(next, ctx);
		return authorization(next);
	}
	if (answer.status !== "verified") {
		await clearFlow(store, flow, ctx);
		return { status: "expired" };
	}
	const previous = await store.readConnection({ id: person }, ctx);
	const apiSecret = await putSecret(answer.api_token, ctx);
	await store.putConnection({ id: person, apiSecret, userId: answer.user_id }, ctx);
	if (previous !== null) await removeSecret(previous.apiSecret, ctx).catch(() => undefined);
	await clearFlow(store, flow, ctx);
	return { status: "connected", sourceVersion: flow.version };
}

async function performPublish(
	store: Reference<typeof PagesStore>,
	page: PageId,
	version: number,
	connection: ConnectionRow,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<PublishResult> {
	const things = await ctx.get(Things, {});
	const [snapshot, existing, name] = await Promise.all([
		store.read({ page, version }, ctx),
		currentPublication(store, page, ctx),
		things.nameOf({ thing: page }, ctx),
	]);
	if (existing !== null && existing.userId !== connection.userId) throw refusal("publishOtherAccount");
	const token = await secretText(connection.apiSecret, ctx);
	const body = { token, title: (name ?? "Page").slice(0, PAGE_TITLE_MAX), html: snapshot.html };
	const slug = existing?.slug ?? (await htmlbin.findDrop(token, "pi_page", page))?.slug;
	const drop = await (slug === undefined
		? htmlbin.createDrop({ ...body, metadata: { pi_page: page } })
		: htmlbin.updateDrop({ ...body, slug }));
	// Deleted while it uploaded: a page just made for it would have no way to be removed.
	if ((await things.nameOf({ thing: page }, ctx)) === null) {
		if (slug === undefined) await htmlbin.deleteDrop({ token, slug: drop.slug });
		throw refusal("publishFailed");
	}
	const publication: PublicationRow = {
		page,
		provider: "htmlbin",
		slug: drop.slug,
		url: drop.url,
		userId: connection.userId,
		sourceVersion: version,
		remoteVersion: drop.latest_version,
		publishedAt: epochNow(),
	};
	await store.putPublication(publication, ctx);
	return { status: "published", url: drop.url, sourceVersion: version, remoteVersion: drop.latest_version };
}

async function unpublish(
	store: Reference<typeof PagesStore>,
	page: PageId,
	person: string,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<null> {
	const existing = await currentPublication(store, page, ctx);
	if (existing === null) return null;
	const connection = await store.readConnection({ id: person }, ctx);
	if (connection === null) throw refusal("publishSignIn");
	// Another account can't remove it, and forgetting it here would leave it public.
	if (existing.userId !== connection.userId) throw refusal("publishOtherAccount");
	try {
		await htmlbin.deleteDrop({ token: await secretText(connection.apiSecret, ctx), slug: existing.slug });
	} catch (error) {
		if (error instanceof HtmlbinError && error.status === 401) await disconnect(store, connection, ctx);
		if (!(error instanceof HtmlbinError) || error.status !== 404) throw publicError(error);
	}
	await store.clearPublication({ page }, ctx);
	return null;
}

async function disconnect(store: Reference<typeof PagesStore>, connection: ConnectionRow, ctx: Ctx): Promise<void> {
	await store.clearConnection({ id: connection.id, apiSecret: connection.apiSecret }, ctx);
	await removeSecret(connection.apiSecret, ctx).catch(() => undefined);
}

async function currentPublication(store: Reference<typeof PagesStore>, page: PageId, ctx: Ctx) {
	return (await store.publications.ofPage.page({ page }, 1, ctx)).items[0] ?? null;
}

function later(seconds: number): EpochMs {
	return (Date.now() + seconds * 1000) as EpochMs;
}

/** What an agent reads for each refusal: what happened and what to do next. People read `messages.ts`. */
const AGENT_SAYS: Partial<Record<string, string>> = {
	publishBusy: "a publish of this page is already running. Wait for it, then read the page for its link.",
	publishFailed: "htmlbin refused the request. Tell the person; do not retry.",
	publishUnknown:
		"htmlbin did not answer, so the change may or may not have happened. Read the page, tell the person, and " +
		"retry only if they ask.",
	publishLimited: "htmlbin's rate or usage limit was reached. Tell the person to try later; do not retry now.",
	publishSignIn:
		"htmlbin no longer accepts this person's connection. Call publish once: it answers with a new sign-in link to " +
		"give them.",
	publishGone:
		"the public copy no longer exists on htmlbin. If the person wants it again, call unpublish, then publish.",
	publishOtherAccount:
		"this page was published from another htmlbin account. Only that account's owner can change or remove it.",
	mayNotPublish: "the person asking may not publish this page: it takes the Publish permission (Admin).",
};

function refusal(key: Parameters<typeof messages.message>[0]) {
	return invalid("args", `pages: ${AGENT_SAYS[key] ?? key}`, { message: messages.message(key as "publishBusy") });
}

function authorization(flow: FlowRow): PublishResult {
	return {
		status: "authorization",
		operation: flow.operation,
		code: flow.code,
		verificationUrl: flow.verificationUrl,
		expiresIn: Math.max(1, Math.ceil((flow.expiresAt - Date.now()) / 1000)),
		pollInterval: flow.pollInterval,
	};
}

async function clearFlow(store: Reference<typeof PagesStore>, flow: FlowRow, ctx: Ctx): Promise<void> {
	await store.clearFlow({ page: flow.page }, ctx);
	await removeSecret(flow.pollSecret, ctx).catch(() => undefined);
}

async function connectionThing(ctx: Ctx): Promise<PageId> {
	const thing = (await ctx.get(OneThing, { kind: HtmlbinConnectionKind.name })).thing.value;
	if (thing === "") throw invalid("args", "pages: htmlbin connection is not ready");
	return thing as PageId;
}

async function putSecret(value: string, ctx: Ctx): Promise<string> {
	return (await ctx.get(Secrets, {})).put(
		{ thing: await connectionThing(ctx), value: new TextEncoder().encode(value) },
		ctx,
	);
}

async function secretText(token: string, ctx: Ctx): Promise<string> {
	return withSecret(
		await ctx.get(Secrets, {}),
		{ thing: await connectionThing(ctx), token },
		(bytes) => new TextDecoder().decode(bytes),
		ctx,
	);
}

async function removeSecret(token: string, ctx: Ctx): Promise<void> {
	await (await ctx.get(Secrets, {})).remove({ thing: await connectionThing(ctx), token }, ctx);
}

/** An agent publishes only for a person who could press Publish themselves. */
async function mayPublish(workspace: WorkspaceId, thing: PageId, person: PersonId, ctx: Ctx<PiRoamPrincipal>) {
	const answer = await (await ctx.get(Things, {})).answerOf(
		{ workspace, thing, callerKey: callerKey({ kind: "person", person } as PiRoamPrincipal) },
		ctx,
	);
	if (!answer?.ticks.includes("publishing")) throw refusal("mayNotPublish");
}

/** The person publishing: each uses their own htmlbin account. */
function personOnly(ctx: Ctx<PiRoamPrincipal>): string {
	if (ctx.principal?.kind !== "person") throw forbidden("pages: publishing needs a person");
	return ctx.principal.person;
}

function publicError(error: unknown): Error {
	if (!(error instanceof HtmlbinError)) return error instanceof Error ? error : new Error(String(error));
	if (error.status === 401) return refusal("publishSignIn");
	if (error.status === 404) return refusal("publishGone");
	if (error.status === 429) return refusal("publishLimited");
	// No answer, or one we couldn't read: the change may have happened. Never retried.
	if (error.status === undefined || error.status >= 500 || error.code === "invalid_response") {
		return refusal("publishUnknown");
	}
	return refusal("publishFailed");
}

function missing(): never {
	throw invalid("args", "pages: no such version");
}

function newestOf(self: Self<PiRoamPrincipal>, store: Reference<typeof PagesStore>, page: PageId) {
	const rows = self.liveQuery(store.versions.ofPage, { page }, { first: 1 });
	return self.derive([rows], ([{ rows }]) => rows[0] ?? NO_VERSION);
}

async function signedUrl(
	signIns: Reference<typeof SignIns>,
	principal: PiRoamPrincipal | undefined,
	path: string,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<string> {
	if (principal?.kind !== "person" || principal.signIn === undefined) {
		throw forbidden("pages: framing needs a person's sign-in");
	}
	return (await signIns.urlToken({ signIn: principal.signIn, path }, ctx)).url;
}

function serveFrames(host: Parameters<typeof contribute>[0]): void {
	contribute(host, pagesPlugin.id("frames"), (self) => {
		self.contribute(Http, {
			csp: { "frame-src": ["'self'"] },
			routes: {
				[`GET ${FRAME_PATH}/:workspace/:page/:version`]: { handler: (request, ctx) => framed(request, ctx) },
			},
		});
	});
}

async function framed(request: HttpRequest, ctx: Ctx): Promise<HttpResponse> {
	const { workspace: asked, page: named, version: number } = request.params;
	const version = Number(number);
	if (checkValue(WorkspaceId, asked) !== undefined || checkValue(PageId, named) !== undefined) {
		return { kind: "error", status: 400 };
	}
	if (!Number.isSafeInteger(version) || version < 1) return { kind: "error", status: 400 };
	const workspace = asked as WorkspaceId;
	const page = named as PageId;
	let held: Reference<typeof PageKind.contract>;
	try {
		held = await ctx.get(PageKind.contract, { workspace, thing: page });
	} catch (error) {
		if (isChordError(error) && error.code === "forbidden") return { kind: "error", status: 403 };
		throw error;
	}
	const lost = new AbortController();
	try {
		if (held.frame === undefined) return { kind: "error", status: 403 };
		abortWhenLost(held, "frame", lost, ctx);
		const read = await (await ctx.get(PagesStore, {})).read({ page, version }, withAbortSignal(lost.signal, ctx));
		if (lost.signal.aborted) return { kind: "error", status: 403 };
		return { kind: "html", body: read.html, headers: frameHeaders(request.framer) };
	} catch (error) {
		if (lost.signal.aborted) return { kind: "error", status: 403 };
		if (isChordError(error) && error.code === "invalid") return { kind: "error", status: 404 };
		throw error;
	} finally {
		lost.abort();
		held.release();
	}
}
