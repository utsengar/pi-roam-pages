import { Button, IconButton, Text } from "@earendil-works/elanor-react";
import {
	type Access,
	ChevronLeftIcon,
	ChevronRightIcon,
	ErrorLine,
	type ThingViewProps,
	useAction,
	useMessages,
	useSheet,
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
	return (
		<div className={styles.view} data-page-view={shown}>
			<div className={styles.bar}>
				<div className={styles.modes}>
					<Button hierarchy={mode === "preview" ? "secondary" : "tertiary"} onClick={() => go(shown, "preview")}>
						{t("preview")}
					</Button>
					<Button hierarchy={mode === "code" ? "secondary" : "tertiary"} onClick={() => go(shown, "code")}>
						{t("code")}
					</Button>
				</div>
				<div className={styles.versions}>
					<IconButton aria-label={t("version", shown - 1)} disabled={shown <= 1} onClick={() => go(shown - 1)}>
						<ChevronLeftIcon />
					</IconButton>
					<Text>{t("version", shown)}</Text>
					<IconButton
						aria-label={t("version", shown + 1)}
						disabled={shown >= newest.version}
						onClick={() => go(shown + 1)}
					>
						<ChevronRightIcon />
					</IconButton>
					{shown === newest.version ? null : (
						<Button hierarchy="tertiary" onClick={() => go(newest.version)}>
							{t("goToNewest")}
						</Button>
					)}
				</div>
				{read === undefined ? null : <Download read={read} version={shown} />}
				{publish === undefined ? null : (
					<Button onClick={() => sheet.open("publish")}>
						{publication.status === "published" && publication.stale ? t("publishUpdate") : t("publish")}
					</Button>
				)}
			</div>
			{read === undefined ? null : mode === "code" ? (
				<SourceCode read={read} version={shown} />
			) : (
				<PageFrame read={read} version={shown} />
			)}
			<div className={styles.status}>
				{publication.status === "unpublished" ? (
					<Text>{t("local")}</Text>
				) : (
					<>
						<Text>
							{publication.stale
								? t("unpublishedChanges", newest.version)
								: t("publishedFrom", publication.sourceVersion)}
						</Text>
						<a href={publication.url} target="_blank" rel="noreferrer">
							{t("openLink")}
						</a>
						<Button hierarchy="tertiary" onClick={() => void navigator.clipboard.writeText(publication.url)}>
							{t("copyLink")}
						</Button>
					</>
				)}
			</div>
			{publish !== undefined && sheet.isOpen("publish") ? (
				<PublishSheet
					publish={publish}
					version={shown}
					published={
						publication.status === "published" && publication.sourceVersion === shown ? publication : undefined
					}
					canUnpublish={publication.status === "published"}
					onClose={sheet.close}
				/>
			) : null}
		</div>
	);
}

function Download({ read, version }: { read: Read; version: number }) {
	const { t } = useMessages(messages);
	const action = useAction(read);
	const save = async () => {
		const answer = await action.run((ctx) => read.readVersion({ version }, ctx));
		if (answer.kind !== "done") return;
		const link = document.createElement("a");
		link.href = URL.createObjectURL(new Blob([answer.value.html], { type: "text/html" }));
		link.download = `page-v${version}.html`;
		link.click();
		setTimeout(() => URL.revokeObjectURL(link.href), 0);
	};
	return (
		<Button hierarchy="tertiary" pending={action.pending} onClick={() => void save()}>
			{t("download")}
		</Button>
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
