import { Button, Stack, Text } from "@earendil-works/elanor-react";
import { type Access, ErrorLine, SheetFrame, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { PageKind, PublishResult } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./pages.module.css";

type Publish = Access<typeof PageKind.contract, "publishing">;

/** Publishes `version` as it opens (pressing Publish was the yes), then shows one card and one thing to do. */
export function PublishSheet({
	publish,
	version,
	onClose,
}: {
	publish: Publish;
	version: number;
	onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction(publish);
	const poll = useEffectEvent((operation: string) => action.run((ctx) => publish.pollPublish({ operation }, ctx)));
	const [result, setResult] = useState<PublishResult>();
	const [error, setError] = useState<string>();
	const [copied, setCopied] = useState(false);
	const start = async (snapshot: number) => {
		setError(undefined);
		const answer = await action.run((ctx) => publish.publish({ version: snapshot }, ctx));
		if (answer.kind === "done") setResult(answer.value);
		else if (answer.kind === "failed") {
			setResult(undefined);
			setError(answer.error);
		}
	};

	const send = useEffectEvent(start);
	const opened = useRef(false);
	useEffect(() => {
		if (opened.current) return;
		opened.current = true;
		void send(version);
	}, [version]);
	const [attempt, setAttempt] = useState(0);
	useEffect(() => {
		if (result?.status === "connected") void send(result.sourceVersion);
		if (result?.status !== "authorization") return;
		let current = true;
		const timer = setTimeout(() => {
			void poll(result.operation).then((answer) => {
				if (!current) return;
				if (answer.kind === "done") {
					setError(undefined);
					setResult(answer.value);
				} else {
					// A blip or another tab's call: keep waiting until the code expires.
					if (answer.kind === "failed") setError(answer.error);
					setAttempt(attempt + 1);
				}
			});
		}, result.pollInterval * 1000);
		return () => {
			current = false;
			clearTimeout(timer);
		};
	}, [result, attempt]);

	const [title, line] =
		result?.status === "published"
			? [t("publicOn"), result.url]
			: result?.status === "authorization"
				? [t("approveTitle"), t("approveCode", result.code)]
				: result?.status === "expired"
					? [t("authExpired"), t("local")]
					: error === undefined
						? [t("publishing"), t("publicHint")]
						: [t("notPublished"), t("local")];
	return (
		<SheetFrame onClose={onClose} title={t("publishTitle")}>
			<Stack gap="medium">
				<div className={styles.card} data-page-publish={result?.status ?? "starting"}>
					<Text>{title}</Text>
					{result?.status === "published" ? (
						<a className={styles.cardLine} href={result.url} rel="noreferrer" target="_blank">
							{line}
						</a>
					) : (
						<span className={styles.cardLine}>{line}</span>
					)}
				</div>
				<ErrorLine text={error} />
				<div className={styles.actions}>
					{result?.status === "published" ? (
						<Button onClick={() => void navigator.clipboard.writeText(result.url).then(() => setCopied(true))}>
							{copied ? t("copied") : t("copyLink")}
						</Button>
					) : result?.status === "authorization" ? (
						<a className={styles.approve} href={result.verificationUrl} rel="noreferrer" target="_blank">
							{t("openVerification")}
						</a>
					) : result?.status === "expired" || error !== undefined ? (
						<Button pending={action.pending} onClick={() => void start(version)}>
							{t("tryAgain")}
						</Button>
					) : null}
				</div>
			</Stack>
		</SheetFrame>
	);
}
