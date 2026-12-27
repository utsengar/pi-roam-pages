import { type Access, ErrorLine, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PageKind } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./pages.module.css";

type Read = Access<typeof PageKind.contract, "read">;
type Request = { read: Read; version: number; reload: number };
type Loaded = {
	request: Request;
	answer: { kind: "url"; url: string } | { kind: "failed"; error: string };
};

export function PageFrame({ read, version }: { read: Read; version: number }) {
	const { t } = useMessages(messages);
	const [loaded, setLoaded] = useState<Loaded>();
	const [reload, setReload] = useState(0);
	const action = useAction(read);
	const run = useEffectEvent(action.overlap);
	const request = useMemo(() => ({ read, version, reload }), [read, version, reload]);
	useEffect(() => {
		let current = true;
		void run((ctx) => request.read.frame({ version: request.version }, ctx)).then((answer) => {
			if (current)
				setLoaded({ request, answer: answer.kind === "done" ? { kind: "url", url: answer.value.url } : answer });
		});
		return () => {
			current = false;
		};
	}, [request]);
	const answer = loaded?.request === request ? loaded.answer : undefined;
	const loads = useRef(0);
	useLayoutEffect(() => {
		if (answer?.kind === "url") loads.current = 0;
	}, [answer]);
	if (answer === undefined) return <div className={styles.fill} data-page-loading="" />;
	if (answer.kind === "failed") return <ErrorLine text={answer.error} />;
	return (
		<iframe
			className={`${styles.frame} ${styles.fill}`}
			data-page-frame={version}
			key={answer.url}
			onLoad={() => {
				loads.current += 1;
				// A page that reloads itself on load would ask for addresses forever.
				if (loads.current > 1 && reload < 5) setReload((n) => n + 1);
			}}
			referrerPolicy="no-referrer"
			sandbox="allow-scripts allow-modals"
			src={answer.url}
			title={t("preview")}
		/>
	);
}
