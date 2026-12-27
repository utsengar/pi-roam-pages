// Standalone client for htmlbin's HTTP API. Tokens are accepted only as arguments and are never included in errors.

export const DEFAULT_HTMLBIN_ORIGIN = "https://htmlbin.dev";

const DEFAULT_TIMEOUT_MS = 10_000;
const UPLOAD_TIMEOUT_MS = 60_000;

export type HtmlbinDrop = {
	slug: string;
	title: string;
	url: string;
	latest_version: number;
};

export type HtmlbinAuthorizationStart = {
	code: string;
	verification_url: string;
	poll_token: string;
	expires_in: number;
	poll_interval: number;
};

export type HtmlbinAuthorizationPoll =
	| { status: "pending" }
	| { status: "verified"; api_token: string; user_id: string }
	| { status: "claimed" }
	| { status: "expired" };

export type HtmlbinClientOptions = {
	fetch: typeof fetch;
	origin?: string;
	timeoutMs?: number;
};

export type HtmlbinRequestOptions = {
	signal?: AbortSignal;
};

export type CreateDropArgs = {
	token: string;
	title: string;
	html: string;
	metadata?: Record<string, string>;
};

export type UpdateDropArgs = Omit<CreateDropArgs, "metadata"> & {
	slug: string;
};

export type DeleteDropArgs = {
	token: string;
	slug: string;
};

type HtmlbinErrorFields = {
	status?: number;
	code?: string;
	retryAfterSeconds?: number;
};

/** A safe error from an htmlbin request. Its message never contains response text, URLs, or credentials. */
export class HtmlbinError extends Error {
	readonly status: number | undefined;
	readonly code: string | undefined;
	readonly retryAfterSeconds: number | undefined;

	constructor(message: string, fields: HtmlbinErrorFields = {}) {
		super(message);
		this.name = "HtmlbinError";
		this.status = fields.status;
		this.code = fields.code;
		this.retryAfterSeconds = fields.retryAfterSeconds;
	}
}

/** A small, retry-free htmlbin API client. */
export class HtmlbinClient {
	readonly #fetch: typeof fetch;
	readonly #origin: string;
	readonly #timeoutMs: number;
	readonly #uploadTimeoutMs: number;

	constructor(options: HtmlbinClientOptions) {
		this.#fetch = options.fetch;
		this.#origin = normalizeOrigin(options.origin ?? DEFAULT_HTMLBIN_ORIGIN);
		this.#timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
		this.#uploadTimeoutMs = options.timeoutMs ?? UPLOAD_TIMEOUT_MS;
		if (!Number.isFinite(this.#timeoutMs) || this.#timeoutMs <= 0) {
			throw new RangeError("timeoutMs must be a positive finite number.");
		}
	}

	async startAuthorization(label: string, options: HtmlbinRequestOptions = {}): Promise<HtmlbinAuthorizationStart> {
		const response = await this.#request(
			"/api/auth/start",
			{
				method: "POST",
				headers: jsonHeaders(),
				body: JSON.stringify({ label }),
			},
			options.signal,
		);
		return parseAuthorizationStart(await successJson(response), response.status);
	}

	async pollAuthorization(pollToken: string, options: HtmlbinRequestOptions = {}): Promise<HtmlbinAuthorizationPoll> {
		const query = new URLSearchParams({ token: pollToken });
		const response = await this.#request(
			`/api/auth/poll?${query.toString()}`,
			{ method: "GET", headers: { Accept: "application/json" } },
			options.signal,
		);
		return parseAuthorizationPoll(await successJson(response), response.status);
	}

	async createDrop(args: CreateDropArgs, options: HtmlbinRequestOptions = {}): Promise<HtmlbinDrop> {
		const response = await this.#request(
			"/api/drops",
			{
				method: "POST",
				headers: authorizedJsonHeaders(args.token),
				body: JSON.stringify({ title: args.title, html: args.html, metadata: args.metadata }),
			},
			options.signal,
			this.#uploadTimeoutMs,
		);
		return parseDrop(await successJson(response), response.status);
	}

	/** The account's newest drop tagged `key: value`, so a create whose answer was lost isn't made twice. */
	async findDrop(token: string, key: string, value: string): Promise<HtmlbinDrop | undefined> {
		const query = new URLSearchParams({ [`metadata.${key}`]: value, pageSize: "1" });
		const response = await this.#request(
			`/api/drops?${query.toString()}`,
			{ method: "GET", headers: { Accept: "application/json", Authorization: `Bearer ${token}` } },
			undefined,
		);
		const list = await successJson(response);
		if (!isRecord(list) || !Array.isArray(list.data)) throw invalidResponse(response.status);
		return list.data.length === 0 ? undefined : parseDrop(list.data[0], response.status);
	}

	async updateDrop(args: UpdateDropArgs, options: HtmlbinRequestOptions = {}): Promise<HtmlbinDrop> {
		const response = await this.#request(
			`/api/drops/${encodeURIComponent(args.slug)}`,
			{
				method: "PUT",
				headers: authorizedJsonHeaders(args.token),
				body: JSON.stringify({ title: args.title, html: args.html }),
			},
			options.signal,
			this.#uploadTimeoutMs,
		);
		return parseDrop(await successJson(response), response.status);
	}

	async deleteDrop(args: DeleteDropArgs, options: HtmlbinRequestOptions = {}): Promise<void> {
		await this.#request(
			`/api/drops/${encodeURIComponent(args.slug)}`,
			{
				method: "DELETE",
				headers: { Accept: "application/json", Authorization: `Bearer ${args.token}` },
			},
			options.signal,
		);
	}

	async #request(
		path: string,
		init: RequestInit,
		callerSignal: AbortSignal | undefined,
		timeoutMs = this.#timeoutMs,
	): Promise<Response> {
		if (callerSignal?.aborted) {
			throw new HtmlbinError("htmlbin request was aborted.", { code: "aborted" });
		}
		const timeoutSignal = AbortSignal.timeout(timeoutMs);
		const signal = callerSignal === undefined ? timeoutSignal : AbortSignal.any([callerSignal, timeoutSignal]);
		try {
			const fetcher = this.#fetch;
			const response = await fetcher(`${this.#origin}${path}`, { ...init, signal });
			if (!response.ok) {
				throw await responseError(response);
			}
			return response;
		} catch (error) {
			if (error instanceof HtmlbinError) throw error;
			if (callerSignal?.aborted) {
				throw new HtmlbinError("htmlbin request was aborted.", { code: "aborted" });
			}
			if (signal.aborted) {
				throw new HtmlbinError("htmlbin request timed out.", { code: "timeout" });
			}
			throw new HtmlbinError("htmlbin request failed.", { code: "network_error" });
		}
	}
}

function normalizeOrigin(value: string): string {
	const url = new URL(value);
	if ((url.protocol !== "https:" && url.protocol !== "http:") || url.origin !== value.replace(/\/+$/, "")) {
		throw new TypeError("origin must be an HTTP(S) origin without a path, query, or fragment.");
	}
	return url.origin;
}

function jsonHeaders(): Record<string, string> {
	return { Accept: "application/json", "Content-Type": "application/json" };
}

function authorizedJsonHeaders(token: string): Record<string, string> {
	return { ...jsonHeaders(), Authorization: `Bearer ${token}` };
}

async function successJson(response: Response): Promise<unknown> {
	const body = await readJson(response);
	if (!body.ok) throw invalidResponse(response.status);
	return body.value;
}

async function responseError(response: Response): Promise<HtmlbinError> {
	const body = await readJson(response);
	const details = body.ok ? readErrorDetails(body.value) : {};
	const headerRetry = readRetryAfter(response.headers.get("Retry-After"));
	const retryAfterSeconds = headerRetry ?? details.retryAfterSeconds;
	return new HtmlbinError(`htmlbin request failed with HTTP ${response.status}.`, {
		status: response.status,
		...(details.code === undefined ? {} : { code: details.code }),
		...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
	});
}

function invalidResponse(status: number): HtmlbinError {
	return new HtmlbinError("htmlbin returned an invalid response.", { status, code: "invalid_response" });
}

async function readJson(response: Response): Promise<{ ok: true; value: unknown } | { ok: false }> {
	try {
		return { ok: true, value: await response.json() };
	} catch {
		return { ok: false };
	}
}

function readErrorDetails(value: unknown): { code?: string; retryAfterSeconds?: number } {
	if (!isRecord(value) || !isRecord(value.error)) return {};
	const code =
		typeof value.error.code === "string" && /^[a-z][a-z0-9_]{0,63}$/.test(value.error.code)
			? value.error.code
			: undefined;
	const nested = isRecord(value.error.details) ? value.error.details.retry_after_seconds : undefined;
	const retryAfterSeconds = typeof nested === "number" && Number.isFinite(nested) && nested >= 0 ? nested : undefined;
	return {
		...(code === undefined ? {} : { code }),
		...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
	};
}

function readRetryAfter(value: string | null): number | undefined {
	if (value === null) return undefined;
	const seconds = Number(value);
	return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
}

function parseDrop(value: unknown, status: number): HtmlbinDrop {
	if (
		!isRecord(value) ||
		!isNonEmptyString(value.slug) ||
		typeof value.title !== "string" ||
		!isWebUrl(value.url) ||
		!isPositiveInteger(value.latest_version)
	) {
		throw invalidResponse(status);
	}
	return { slug: value.slug, title: value.title, url: value.url, latest_version: value.latest_version };
}

function parseAuthorizationStart(value: unknown, status: number): HtmlbinAuthorizationStart {
	if (
		!isRecord(value) ||
		!isNonEmptyString(value.code) ||
		!isWebUrl(value.verification_url) ||
		!isNonEmptyString(value.poll_token) ||
		!isPositiveNumber(value.expires_in) ||
		!isPositiveNumber(value.poll_interval)
	) {
		throw invalidResponse(status);
	}
	return {
		code: value.code,
		verification_url: value.verification_url,
		poll_token: value.poll_token,
		expires_in: value.expires_in,
		poll_interval: value.poll_interval,
	};
}

function parseAuthorizationPoll(value: unknown, status: number): HtmlbinAuthorizationPoll {
	if (!isRecord(value) || typeof value.status !== "string") throw invalidResponse(status);
	if (value.status === "verified") {
		if (!isNonEmptyString(value.api_token) || !isNonEmptyString(value.user_id)) throw invalidResponse(status);
		return { status: "verified", api_token: value.api_token, user_id: value.user_id };
	}
	if (value.status === "pending" || value.status === "claimed" || value.status === "expired") {
		return { status: value.status };
	}
	throw invalidResponse(status);
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
	return typeof value === "string" && value.length > 0;
}

// These become links on the page: never a `javascript:` or other scheme.
function isWebUrl(value: unknown): value is string {
	return typeof value === "string" && /^https?:\/\/[^\s]+$/.test(value);
}

function isPositiveInteger(value: unknown): value is number {
	return typeof value === "number" && Number.isInteger(value) && value >= 1;
}

function isPositiveNumber(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value) && value > 0;
}
