import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { PageId } from "./contract.ts";
import { pagesPlugin } from "./plugin.ts";

export const FRAME_PATH = pagesPlugin.route("frame");

export function framePath(workspace: WorkspaceId, page: PageId, version: number): string {
	return `${FRAME_PATH}/${encodeURIComponent(workspace)}/${encodeURIComponent(page)}/${version}`;
}
