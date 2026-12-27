import type { RouteShape } from "@earendil-works/pi-roam/v1/web";

export type PageRoute = { version: "newest" | number; mode: "preview" | "code" };

export const PageRoute: RouteShape<PageRoute> = {
	parse: (segments) => {
		if (segments.length > 2) return undefined;
		const [first, second] = segments;
		if (first === "code" && second === undefined) return { value: { version: "newest", mode: "code" }, inner: [] };
		if (first === undefined) return { value: { version: "newest", mode: "preview" }, inner: [] };
		if (!/^[1-9][0-9]{0,8}$/.test(first) || (second !== undefined && second !== "code")) return undefined;
		return { value: { version: Number(first), mode: second === "code" ? "code" : "preview" }, inner: [] };
	},
	format: ({ version, mode }) => [
		...(version === "newest" ? [] : [String(version)]),
		...(mode === "code" ? ["code"] : []),
	],
};
