import assert from "node:assert/strict";
import { it } from "node:test";
import { DEFAULT_HTMLBIN_ORIGIN, HtmlbinClient, type HtmlbinClientOptions, HtmlbinError } from "../htmlbin-client.ts";

type FetchCall = { url: string; init: RequestInit };

function mockClient(
	handler: (call: FetchCall, index: number) => Response | Promise<Response>,
	options: Partial<HtmlbinClientOptions> = {},
) {
	const calls: FetchCall[] = [];
	const fetcher = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
		const call = { url: String(input), init: init ?? {} };
		calls.push(call);
		return await handler(call, calls.length - 1);
	};
	const client = new HtmlbinClient({ fetch: fetcher as typeof fetch, ...options });
	return { client, calls };
}

function json(value: unknown, status = 200, headers: Record<string, string> = {}): Response {
	return new Response(JSON.stringify(value), {
		status,
		headers: { "Content-Type": "application/json", ...headers },
	});
}

function drop() {
	return {
		slug: "abc123",
		title: "Roadmap",
		url: "https://htmlbin.dev/p/abc123",
		latest_version: 1,
		description: "ignored by this client",
	};
}

async function expectHtmlbinError(
	promise: Promise<unknown>,
	check: (error: HtmlbinError) => void,
): Promise<HtmlbinError> {
	let caught: unknown;
	try {
		await promise;
	} catch (error) {
		caught = error;
	}
	assert.ok(caught instanceof HtmlbinError, `Expected HtmlbinError, got ${String(caught)}`);
	check(caught);
	return caught;
}

it("starts authorization at the fixed default origin and validates the response", async () => {
	const { client, calls } = mockClient(() =>
		json({
			code: "ABCD-1234",
			verification_url: "https://htmlbin.dev/verify?code=ABCD-1234",
			poll_token: "poll-secret",
			expires_in: 600,
			poll_interval: 2,
			extra: true,
		}),
	);

	assert.deepEqual(await client.startAuthorization("Pi Roam"), {
		code: "ABCD-1234",
		verification_url: "https://htmlbin.dev/verify?code=ABCD-1234",
		poll_token: "poll-secret",
		expires_in: 600,
		poll_interval: 2,
	});
	assert.equal(calls.length, 1);
	assert.equal(calls[0]?.url, `${DEFAULT_HTMLBIN_ORIGIN}/api/auth/start`);
	assert.equal(calls[0]?.init.method, "POST");
	assert.equal(new Headers(calls[0]?.init.headers).get("Accept"), "application/json");
	assert.equal(new Headers(calls[0]?.init.headers).get("Content-Type"), "application/json");
	assert.deepEqual(JSON.parse(String(calls[0]?.init.body)), { label: "Pi Roam" });
});

it("polls authorization with an encoded token and parses every status", async () => {
	const responses = [
		{ status: "pending" },
		{ status: "verified", api_token: "hb_secret", user_id: "user_1" },
		{ status: "claimed" },
		{ status: "expired" },
	];
	const { client, calls } = mockClient((_, index) => json(responses[index]));

	for (const expected of responses) {
		assert.deepEqual(await client.pollAuthorization("poll secret/+"), expected);
	}
	assert.equal(calls.length, 4);
	for (const call of calls) {
		const url = new URL(call.url);
		assert.equal(url.origin, DEFAULT_HTMLBIN_ORIGIN);
		assert.equal(url.pathname, "/api/auth/poll");
		assert.equal(url.searchParams.get("token"), "poll secret/+");
		assert.equal(call.init.method, "GET");
		assert.equal(call.init.body, undefined);
		assert.equal(new Headers(call.init.headers).get("Authorization"), null);
	}
});

it("creates a drop with the bearer header and exact create body", async () => {
	const { client, calls } = mockClient(() => json(drop(), 201), { origin: "https://htmlbin.test" });
	assert.deepEqual(await client.createDrop({ token: "hb_create", title: "Roadmap", html: "<h1>Plan</h1>" }), {
		slug: "abc123",
		title: "Roadmap",
		url: "https://htmlbin.dev/p/abc123",
		latest_version: 1,
	});
	assert.equal(calls.length, 1);
	assert.equal(calls[0]?.url, "https://htmlbin.test/api/drops");
	assert.equal(calls[0]?.init.method, "POST");
	assert.equal(new Headers(calls[0]?.init.headers).get("Authorization"), "Bearer hb_create");
	assert.equal(new Headers(calls[0]?.init.headers).get("Content-Type"), "application/json");
	assert.deepEqual(JSON.parse(String(calls[0]?.init.body)), { title: "Roadmap", html: "<h1>Plan</h1>" });
});

it("updates a drop with PUT and returns the validated drop fields", async () => {
	const { client, calls } = mockClient(() => json({ ...drop(), latest_version: 2 }), {
		origin: "https://htmlbin.test/",
	});
	const result = await client.updateDrop({
		token: "hb_update",
		slug: "abc/123",
		title: "Roadmap v2",
		html: "<h1>Revised</h1>",
	});
	assert.equal(result.latest_version, 2);
	assert.equal(calls.length, 1);
	assert.equal(calls[0]?.url, "https://htmlbin.test/api/drops/abc%2F123");
	assert.equal(calls[0]?.init.method, "PUT");
	assert.equal(new Headers(calls[0]?.init.headers).get("Authorization"), "Bearer hb_update");
	assert.deepEqual(JSON.parse(String(calls[0]?.init.body)), {
		title: "Roadmap v2",
		html: "<h1>Revised</h1>",
	});
});

it("deletes a drop without reading or requiring a response body", async () => {
	const { client, calls } = mockClient(() => new Response(null, { status: 204 }), {
		origin: "https://htmlbin.test",
	});
	assert.equal(await client.deleteDrop({ token: "hb_delete", slug: "abc/123" }), undefined);
	assert.equal(calls.length, 1);
	assert.equal(calls[0]?.url, "https://htmlbin.test/api/drops/abc%2F123");
	assert.equal(calls[0]?.init.method, "DELETE");
	assert.equal(calls[0]?.init.body, undefined);
	assert.equal(new Headers(calls[0]?.init.headers).get("Authorization"), "Bearer hb_delete");
	assert.equal(new Headers(calls[0]?.init.headers).get("Content-Type"), null);
});

it("throws sanitized API errors with status, code, and Retry-After seconds", async () => {
	const bearer = "hb_do_not_leak";
	const { client, calls } = mockClient(() =>
		json(
			{
				error: {
					code: "rate_limited",
					message: `Slow down ${bearer} and polling-secret`,
					details: { retry_after_seconds: 99 },
				},
			},
			429,
			{ "Retry-After": "17" },
		),
	);
	const error = await expectHtmlbinError(
		client.createDrop({ token: bearer, title: "Roadmap", html: "<h1>Plan</h1>" }),
		(caught) => {
			assert.equal(caught.status, 429);
			assert.equal(caught.code, "rate_limited");
			assert.equal(caught.retryAfterSeconds, 17);
		},
	);
	assert.equal(error.message, "htmlbin request failed with HTTP 429.");
	assert.doesNotMatch(error.message, /hb_do_not_leak|polling-secret|Slow down/);
	assert.equal(calls.length, 1);
});

it("uses a valid retry_after_seconds detail when the header is absent", async () => {
	const { client } = mockClient(() =>
		json({ error: { code: "daily_quota_exceeded", message: "secret", details: { retry_after_seconds: 30 } } }, 429),
	);
	await expectHtmlbinError(client.pollAuthorization("polling-secret"), (error) => {
		assert.equal(error.status, 429);
		assert.equal(error.code, "daily_quota_exceeded");
		assert.equal(error.retryAfterSeconds, 30);
		assert.doesNotMatch(error.message, /polling-secret|secret/);
	});
});

it("sanitizes non-JSON API errors and ignores malformed error metadata", async () => {
	const { client } = mockClient(() => new Response("hb_leaked", { status: 503 }));
	await expectHtmlbinError(client.deleteDrop({ token: "hb_leaked", slug: "abc123" }), (error) => {
		assert.equal(error.status, 503);
		assert.equal(error.code, undefined);
		assert.equal(error.retryAfterSeconds, undefined);
		assert.equal(error.message, "htmlbin request failed with HTTP 503.");
		assert.doesNotMatch(error.message, /hb_leaked/);
	});
});

it("rejects malformed success JSON for every response shape", async () => {
	const cases: { run: (client: HtmlbinClient) => Promise<unknown>; body: unknown }[] = [
		{
			run: (client) => client.startAuthorization("Pi"),
			body: {
				code: "ABC",
				verification_url: "https://htmlbin.dev/verify",
				poll_token: 7,
				expires_in: 600,
				poll_interval: 2,
			},
		},
		{ run: (client) => client.pollAuthorization("poll-secret"), body: { status: "verified", user_id: "user_1" } },
		{ run: (client) => client.pollAuthorization("poll-secret"), body: { status: "unknown" } },
		{
			run: (client) => client.createDrop({ token: "hb_x", title: "T", html: "H" }),
			body: { ...drop(), latest_version: "1" },
		},
		{
			run: (client) => client.updateDrop({ token: "hb_x", slug: "abc123", title: "T", html: "H" }),
			body: { ...drop(), title: null },
		},
	];
	for (const testCase of cases) {
		const { client, calls } = mockClient(() => json(testCase.body));
		await expectHtmlbinError(testCase.run(client), (error) => {
			assert.equal(error.code, "invalid_response");
			assert.equal(error.message, "htmlbin returned an invalid response.");
			assert.doesNotMatch(error.message, /poll-secret|hb_x/);
		});
		assert.equal(calls.length, 1);
	}
});

it("rejects non-JSON success responses", async () => {
	const { client } = mockClient(() => new Response("not json", { status: 200 }));
	await expectHtmlbinError(client.pollAuthorization("poll-secret"), (error) => {
		assert.equal(error.code, "invalid_response");
		assert.equal(error.status, 200);
		assert.doesNotMatch(error.message, /poll-secret|not json/);
	});
});

it("times out a request and never retries it", async () => {
	const { client, calls } = mockClient(
		({ init }) =>
			new Promise<Response>((_resolve, reject) => {
				init.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
			}),
		{ timeoutMs: 5 },
	);
	await expectHtmlbinError(client.createDrop({ token: "hb_timeout", title: "T", html: "H" }), (error) => {
		assert.equal(error.code, "timeout");
		assert.equal(error.message, "htmlbin request timed out.");
		assert.doesNotMatch(error.message, /hb_timeout/);
	});
	assert.equal(calls.length, 1);
});

it("honors a caller AbortSignal without retrying", async () => {
	const controller = new AbortController();
	const { client, calls } = mockClient(
		({ init }) =>
			new Promise<Response>((_resolve, reject) => {
				init.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
				controller.abort();
			}),
	);
	await expectHtmlbinError(client.pollAuthorization("poll-abort-secret", { signal: controller.signal }), (error) => {
		assert.equal(error.code, "aborted");
		assert.equal(error.message, "htmlbin request was aborted.");
		assert.doesNotMatch(error.message, /poll-abort-secret/);
	});
	assert.equal(calls.length, 1);
});

it("does not automatically retry any mutation on server failures", async () => {
	const { client, calls } = mockClient(() => json({ error: { code: "server_misconfigured", message: "no" } }, 500));
	await expectHtmlbinError(client.createDrop({ token: "hb_x", title: "T", html: "H" }), () => {});
	await expectHtmlbinError(client.updateDrop({ token: "hb_x", slug: "abc123", title: "T", html: "H" }), () => {});
	await expectHtmlbinError(client.deleteDrop({ token: "hb_x", slug: "abc123" }), () => {});
	assert.equal(calls.length, 3);
});

it("does not retry network failures or expose their messages", async () => {
	const { client, calls } = mockClient(() => {
		throw new Error("fetch failed for hb_network and poll-network");
	});
	await expectHtmlbinError(
		client.updateDrop({ token: "hb_network", slug: "abc123", title: "T", html: "H" }),
		(error) => {
			assert.equal(error.code, "network_error");
			assert.equal(error.message, "htmlbin request failed.");
			assert.doesNotMatch(error.message, /hb_network|poll-network|fetch failed/);
		},
	);
	assert.equal(calls.length, 1);
});
