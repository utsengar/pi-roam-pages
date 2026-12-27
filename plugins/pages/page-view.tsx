import { Button, IconButton, Menu, SegmentedControl, Text, Tooltip } from "@earendil-works/elanor-react";
import {
	type Access,
	ChevronLeftIcon,
	ChevronRightIcon,
	CodeIcon,
	ErrorLine,
	MoreHorizIcon,
	PublicIcon,
	type ThingViewProps,
	useAction,
	useMessages,
	useSheet,
	VisibilityIcon,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useEffectEvent, useState } from "react";
import type { PageKind, VersionRead } from "./contract.ts";
import { messages } from "./messages.ts";
import { PageFrame } from "./page-frame.tsx";
import type { PageRoute as PageRouteValue } from "./page-route.ts";
import styles from "./pages.module.css";
import { PublishSheet } from "./publish-sheet.tsx";

export const PAGE_READ = ["newest", "publication"] as const;
type Read = Access<typeof PageKind.contract, "read">;
type Publish = Access<typeof PageKind.contract, "publishing">;

/**
 * The bar is the one agent tools share: preview or code at the start, one main action at the end (publish, update, or
 * copy the link), and everything else behind ⋯.
 */
export function PageScreen({ held, route }: ThingViewProps<typeof PageKind, typeof PAGE_READ, PageRouteValue>) {
	const { t } = useMessages(messages);
	const sheet = useSheet();
	const { newest, publication } = held.data;
	const read = held.can.read;
	const publish = held.can.publishing;
	const shown =
		route.value.version === "newest" || route.value.version >= newest.version ? newest.version : route.value.version;
	const mode = route.value.mode;
	const go = (version: number, nextMode = mode) =>
		route.go({ version: version === newest.version ? "newest" : version, mode: nextMode });
	const live = publication.status === "published" ? publication : undefined;
	// The public copy shows the version on screen: the thing left to do with it is share the link.
	const current = live !== undefined && live.sourceVersion === shown;
	return (
		<div className={styles.view} data-page-view={shown}>
			<div className={styles.bar}>
				<SegmentedControl.Root<PageRouteValue["mode"]>
					aria-label={t("viewModes")}
					onValueChange={([next]) => {
						if (next !== undefined) go(shown, next);
					}}
					value={[mode]}
				>
					<SegmentedControl.Item aria-label={t("preview")} title={t("preview")} value="preview">
						<VisibilityIcon />
					</SegmentedControl.Item>
					<SegmentedControl.Item aria-label={t("code")} title={t("code")} value="code">
						<CodeIcon />
					</SegmentedControl.Item>
				</SegmentedControl.Root>
				{newest.version === 1 ? null : (
					<div className={styles.versions}>
						<IconButton
							aria-label={t("version", shown - 1)}
							disabled={shown <= 1}
							hierarchy="tertiary"
							onClick={() => go(shown - 1)}
						>
							<ChevronLeftIcon />
						</IconButton>
						<Text>{t("versionShort", shown)}</Text>
						<IconButton
							aria-label={t("version", shown + 1)}
							disabled={shown >= newest.version}
							hierarchy="tertiary"
							onClick={() => go(shown + 1)}
						>
							<ChevronRightIcon />
						</IconButton>
					</div>
				)}
				<div className={styles.end}>
					{live === undefined ? null : (
						<a className={styles.live} href={live.url} rel="noreferrer" target="_blank">
							<PublicIcon />
							{current ? t("publicNow") : t("publicBehind", live.sourceVersion)}
						</a>
					)}
					{current ? (
						<CopyLink url={live.url} />
					) : publish === undefined ? null : (
						<Tooltip.Root>
							<Tooltip.Trigger render={<Button onClick={() => sheet.open("publish")} />}>
								{live === undefined ? t("publish") : t("update")}
							</Tooltip.Trigger>
							<Tooltip.Portal>
								<Tooltip.Positioner sideOffset={4}>
									<Tooltip.Popup>{t("publishHint")}</Tooltip.Popup>
								</Tooltip.Positioner>
							</Tooltip.Portal>
						</Tooltip.Root>
					)}
					{read === undefined ? null : <More publish={publish} read={read} url={live?.url} version={shown} />}
				</div>
			</div>
			{read === undefined ? null : mode === "code" ? (
				<SourceCode read={read} version={shown} />
			) : (
				<PageFrame read={read} version={shown} />
			)}
			{publish !== undefined && sheet.isOpen("publish") ? (
				<PublishSheet onClose={sheet.close} publish={publish} version={shown} />
			) : null}
		</div>
	);
}

function CopyLink({ url }: { url: string }) {
	const { t } = useMessages(messages);
	const [copied, setCopied] = useState(false);
	useEffect(() => {
		if (!copied) return;
		const timer = setTimeout(() => setCopied(false), 2000);
		return () => clearTimeout(timer);
	}, [copied]);
	return (
		<Button onClick={() => void navigator.clipboard.writeText(url).then(() => setCopied(true))}>
			{copied ? t("copied") : t("copyLink")}
		</Button>
	);
}

function More({
	read,
	publish,
	url,
	version,
}: {
	read: Read;
	publish: Publish | undefined;
	url: string | undefined;
	version: number;
}) {
	const { t } = useMessages(messages);
	const reading = useAction(read);
	const publishing = useAction(publish);
	const download = async () => {
		const answer = await reading.run((ctx) => read.readVersion({ version }, ctx));
		if (answer.kind !== "done") return;
		const link = document.createElement("a");
		link.href = URL.createObjectURL(new Blob([answer.value.html], { type: "text/html" }));
		link.download = `page-v${version}.html`;
		link.click();
		setTimeout(() => URL.revokeObjectURL(link.href), 0);
	};
	return (
		<>
			<Menu.Root>
				<Menu.Trigger render={<IconButton aria-label={t("more")} hierarchy="tertiary" />}>
					<MoreHorizIcon />
				</Menu.Trigger>
				<Menu.Portal>
					<Menu.Positioner align="end" sideOffset={4}>
						<Menu.Popup>
							<Menu.Item onClick={() => void download()}>{t("download")}</Menu.Item>
							{url === undefined ? null : (
								<>
									<Menu.LinkItem closeOnClick href={url} rel="noreferrer" target="_blank">
										{t("openPublic")}
									</Menu.LinkItem>
									{publish === undefined ? null : (
										<Menu.Item onClick={() => void publishing.run((ctx) => publish.unpublish(ctx))}>
											{t("unpublish")}
										</Menu.Item>
									)}
								</>
							)}
						</Menu.Popup>
					</Menu.Positioner>
				</Menu.Portal>
			</Menu.Root>
			<ErrorLine text={publishing.error ?? reading.error} />
		</>
	);
}

function SourceCode({ read, version }: { read: Read; version: number }) {
	const action = useAction(read);
	const load = useEffectEvent(action.overlap);
	const [source, setSource] = useState<VersionRead>();
	const [error, setError] = useState<string>();
	useEffect(() => {
		let current = true;
		setSource(undefined);
		setError(undefined);
		void load((ctx) => read.readVersion({ version }, ctx)).then((answer) => {
			if (!current) return;
			if (answer.kind === "done") setSource(answer.value);
			else setError(answer.error);
		});
		return () => {
			current = false;
		};
	}, [read, version]);
	if (error !== undefined) return <ErrorLine text={error} />;
	return (
		<pre className={styles.code} data-page-code={version}>
			<code>{source?.html ?? ""}</code>
		</pre>
	);
}
