import { TextArea } from "@earendil-works/elanor-react";
import { type MakeProps, useMakeState, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { messages } from "./messages.ts";
import styles from "./pages.module.css";

export function PageMake({ onState, prefill }: MakeProps<{ html: string }>) {
	const { t } = useMessages(messages);
	const [html, setHtml] = useState(prefill?.html ?? "");
	useMakeState(
		onState,
		() => (html.trim() === "" ? { kind: "missing", line: t("makeMissing") } : { kind: "ready", input: { html } }),
		[html, t],
	);
	return (
		<div className={styles.make}>
			<TextArea aria-label={t("makeHtml")} onValueChange={(value: string) => setHtml(value)} value={html} />
		</div>
	);
}
