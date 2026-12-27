import { Button, Stack, Text } from "@earendil-works/elanor-react";
import { type Access, ErrorLine, SheetFrame, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { PageKind, PublishResult } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./pages.module.css";

type Publish = Access<typeof PageKind.contract, "publishing">;

export function PublishSheet({
	publish,
	version,
	published,
	canUnpublish,
	onClose,
}: {
	publish: Publish;
	version: number;
	/** The page already showing this very version, if any. */
	published: { url: string; sourceVersion: number; remoteVersion: number } | undefined;
	canUnpublish: boolean;
	onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction(publish);
	const poll = useEffectEvent((operation: string) => action.run((ctx) => publish.pollPublish({ operation }, ctx)));
	const [result, setResult] = useState<PublishResult | undefined>(
		published === undefined ? undefined : { status: "published", ...published },
	);
	const [error, setError] = useState<string>();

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
	// Pressing Publish was the yes: publish as the sheet opens.
	const opened = useRef(false);
	useEffect(() => {
		if (opened.current) return;
		opened.current = true;
		if (published === undefined) void send(version);
	}, [published, version]);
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

	const unpublish = async () => {
		setError(undefined);
		const answer = await action.run((ctx) => publish.unpublish(ctx));
		if (answer.kind === "done") onClose();
		else if (answer.kind === "failed") setError(answer.error);
	};

	return (
		<SheetFrame title={t("publishTitle")} onClose={onClose}>
			<Stack gap="medium">
				{result?.status === "published" ? (
					<Stack gap="small">
						<Text>{t("publishedFrom", result.sourceVersion)}</Text>
						<Text>{t("visibility")}</Text>
						<a className={styles.publicLink} href={result.url} target="_blank" rel="noreferrer">
							{result.url}
						</a>
						<div className={styles.actions}>
							<Button onClick={() => void navigator.clipboard.writeText(result.url)}>{t("copyLink")}</Button>
							<a href={result.url} target="_blank" rel="noreferrer">
								{t("openLink")}
							</a>
						</div>
					</Stack>
				) : result?.status === "authorization" ? (
					<Stack gap="small">
						<Text>{t("verify")}</Text>
						<code className={styles.verificationCode}>{result.code}</code>
						<a href={result.verificationUrl} target="_blank" rel="noreferrer">
							{t("openVerification")}
						</a>
						<Text>{t("waiting")}</Text>
					</Stack>
				) : result?.status === "connected" ? (
					<Text>{t("publishing")}</Text>
				) : result?.status === "expired" ? (
					<Stack gap="small">
						<Text>{t("authExpired")}</Text>
						<Button onClick={() => void start(version)}>{t("tryAgain")}</Button>
					</Stack>
				) : (
					<>
						<div className={styles.disclosure}>
							<Text>{t("destination")}</Text>
							<Text>{t("htmlbinFree")}</Text>
							<Text>{t("visibility")}</Text>
							<Text>{t("snapshot", version)}</Text>
							<Text>{t("disclosure")}</Text>
							<Text>{t("sharedAccount")}</Text>
						</div>
						<div className={styles.actions}>
							<Button hierarchy="tertiary" onClick={onClose}>
								{t("cancel")}
							</Button>
							<Button pending={action.pending} onClick={() => void start(version)}>
								{t("tryAgain")}
							</Button>
						</div>
					</>
				)}
				<ErrorLine text={error} />
				{(result === undefined || result.status === "published") && canUnpublish ? (
					<Button hierarchy="tertiary" pending={action.pending} onClick={() => void unpublish()}>
						{t("unpublish")}
					</Button>
				) : null}
			</Stack>
		</SheetFrame>
	);
}
