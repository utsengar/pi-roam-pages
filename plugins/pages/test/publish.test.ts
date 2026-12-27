// biome-ignore-all lint/suspicious/noExplicitAny: the held reference is driven loosely here
// The whole path on a real server with a stand-in htmlbin: local versions, the sign-in kept in the vault, publish of
// one snapshot, update at the same address, unpublish, and who may do what.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { type Ctx, BACKGROUND_CONTEXT as context, type PiRoamPrincipal, until } from "@earendil-works/pi-roam/v1";
import { FileVaultKind } from "@earendil-works/pi-roam/v1/secrets";
import { OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	ids,
	owner as machineOwner,
	type PagePerson,
	person,
	type TestServer,
	testServer,
	thingsStore,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { HtmlbinConnectionKind, PageKind, type PublishResult } from "../contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const realFetch = globalThis.fetch;

let t: TestServer;
let owner: PagePerson;
/** What the stand-in htmlbin was asked: `METHOD path`, and each body. */
let calls: { call: string; body: { html?: string; title?: string } }[];
let remote: number;
/** While set, creating a drop waits for it. */
let gate: Promise<void> | undefined;

beforeEach(async () => {
	calls = [];
	remote = 0;
	gate = undefined;
	globalThis.fetch = async (input, init) => {
		const url = new URL(String(input));
		if (url.origin !== "https://htmlbin.dev") return realFetch(input, init);
		const call = `${init?.method} ${url.pathname}`;
		calls.push({ call, body: JSON.parse(String(init?.body ?? "{}")) });
		if (url.pathname === "/api/auth/start") {
			return Response.json({
				code: "ABCD-1234",
				verification_url: "https://htmlbin.dev/verify?code=ABCD-1234",
				poll_token: "poll-secret",
				expires_in: 600,
				poll_interval: 1,
			});
		}
		if (url.pathname === "/api/auth/poll") {
			return Response.json({ status: "verified", api_token: "hb_secret", user_id: "u1" });
		}
		if (init?.method === "DELETE") return new Response(null, { status: 204 });
		if (init?.method === "GET") return Response.json({ data: [] });
		await gate;
		remote += 1;
		return Response.json({ slug: "abc", title: "Demo", url: "https://htmlbin.dev/p/abc", latest_version: remote });
	};
	t = await testServer({ plugins: [ROOT] }, context);
	owner = await machineOwner(t, context);
});
afterEach(async () => {
	globalThis.fetch = realFetch;
	await t?.close(context);
});

async function held(who: PagePerson) {
	const server = <T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>) => t.host.root(fn, context);
	const { pi, thing } = await server(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		await until((await ctx.get(OneThing, { kind: FileVaultKind.name })).thing, (id) => id !== "", ctx);
		await until((await ctx.get(OneThing, { kind: HtmlbinConnectionKind.name })).thing, (id) => id !== "", ctx);
		const made = await things.make(
			{
				kind: PageKind.name,
				workspace: pi,
				name: "Demo",
				input: { html: "<h1>one</h1>" },
				by: { kind: "person", person: owner.person },
			},
			ctx,
		);
		return { pi, thing: made.thing };
	});
	const client = await t.client(who, context);
	return {
		pi,
		thing,
		run: <T>(fn: (ref: any, ctx: Ctx<PiRoamPrincipal>) => Promise<T>) =>
			client.root(
				async (ctx) => fn(await ctx.get(PageKind.contract, { workspace: pi, thing } as never), ctx),
				context,
			),
	};
}

it("publishes the chosen snapshot after sign-in, updates the same page, and unpublishes", async () => {
	const { run } = await held(owner);
	await run(async (ref, ctx) => {
		const first = (await ref.publish({ version: 1 }, ctx)) as PublishResult;
		assert.equal(first.status, "authorization");
		if (first.status !== "authorization") return;
		// An edit while the person approves doesn't change what goes up.
		assert.equal(await ref.edit({ edits: [{ old: "one", new: "two" }] }, ctx), 2);
		assert.deepEqual(await ref.pollPublish({ operation: first.operation }, ctx), {
			status: "connected",
			sourceVersion: 1,
		});
		const done = await ref.publish({ version: 1 }, ctx);
		assert.deepEqual(done, {
			status: "published",
			url: "https://htmlbin.dev/p/abc",
			sourceVersion: 1,
			remoteVersion: 1,
		});
		const stale: any = await until(ref.publication, (p: any) => p.status === "published", within("published", ctx));
		assert.equal(stale.stale, true);
		assert.equal((await ref.publish({ version: 2 }, ctx)).remoteVersion, 2);
		await until(ref.publication, (p: any) => p.stale === false, within("fresh", ctx));
		await ref.unpublish(ctx);
		await until(ref.publication, (p: any) => p.status === "unpublished", within("unpublished", ctx));
		assert.equal((await ref.readVersion({}, ctx)).html, "<h1>two</h1>");
		// Nothing secret reaches the page.
		assert.doesNotMatch(JSON.stringify([first, done, stale]), /hb_secret|poll-secret/);
	});
	assert.deepEqual(
		calls.map(({ call }) => call),
		[
			"POST /api/auth/start",
			"GET /api/auth/poll",
			"GET /api/drops",
			"POST /api/drops",
			"PUT /api/drops/abc",
			"DELETE /api/drops/abc",
		],
	);
	assert.equal(calls[3]?.body.html, "<h1>one</h1>");
	assert.equal(calls[3]?.body.title, "Demo");
});

it("creates one public copy when Publish is pressed twice", async () => {
	const { run } = await held(owner);
	await run(async (ref, ctx) => {
		const first = await ref.publish({ version: 1 }, ctx);
		await ref.pollPublish({ operation: first.operation }, ctx);
		await ref.publish({ version: 1 }, ctx);
		await ref.unpublish(ctx);
		let release = () => {};
		gate = new Promise((resolve) => {
			release = resolve;
		});
		const one = ref.publish({ version: 1 }, ctx);
		const two = ref.publish({ version: 1 }, ctx);
		await assert.rejects(Promise.race([one, two]));
		release();
		await Promise.allSettled([one, two]);
	});
	assert.equal(calls.filter(({ call }) => call === "POST /api/drops").length, 2);
});

it("never publishes an older version than the one asked for", async () => {
	const { run } = await held(owner);
	await run(async (ref, ctx) => {
		const first = await ref.publish({ version: 1 }, ctx);
		await ref.writeVersion({ html: "<h1>two</h1>" }, ctx);
		const second = await ref.publish({ version: 2 }, ctx);
		assert.notEqual(second.operation, first.operation);
		assert.deepEqual(await ref.pollPublish({ operation: first.operation }, ctx), { status: "expired" });
		assert.deepEqual(await ref.pollPublish({ operation: second.operation }, ctx), {
			status: "connected",
			sourceVersion: 2,
		});
	});
});

it("publishes for an agent only on behalf of a person who may", async () => {
	const { pi, thing } = await held(owner);
	const ann = await person(t, { name: "Ann", in: [pi], role: "editor" }, context);
	const session = ids.session("s1");
	const things = await thingsStore(t.host, context);
	await t.host.root(
		(ctx) =>
			things.setRole(
				{
					workspace: pi,
					party: { kind: "agent", session },
					role: "editor",
					source: { kind: "manual" },
					by: { kind: "person", person: owner.person },
				} as never,
				ctx,
			),
		context,
	);
	const agent = await t.client({ kind: "worker", session }, context);
	await agent.root(async (ctx) => {
		const ref: any = await ctx.get(PageKind.contract, { workspace: pi, thing } as never);
		assert.equal(ref.publish, undefined);
		await assert.rejects(ref.publishFor({ person: ann.person }, ctx), /takes the Publish permission/);
		assert.equal((await ref.publishFor({ person: owner.person }, ctx)).status, "authorization");
		assert.equal((await ref.publishFor({ person: owner.person }, ctx)).status, "published");
		await ref.unpublishFor({ person: owner.person }, ctx);
	}, context);
});

it("gives an Editor no way to publish", async () => {
	const { pi } = await held(owner);
	const ann = await person(t, { name: "Ann", in: [pi], role: "editor" }, context);
	const { run } = await held(ann);
	await run(async (ref) => {
		assert.ok(ref.writeVersion);
		assert.equal(ref.publish, undefined);
		assert.equal(ref.unpublish, undefined);
	});
});
