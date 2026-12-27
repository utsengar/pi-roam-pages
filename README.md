# Pages for Pi Roam

**Ask for a web page. It opens beside the chat. Say "publish" and get a link.**

> **Publishing uses [htmlbin.dev](https://htmlbin.dev)**, a hosted service run by the author of this plugin. When you
> publish, a copy of your page is uploaded there and is **public to anyone with the link**. Until then, it stays in your
> Pi. htmlbin is currently the only publishing destination.

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Pi Roam plugin](https://img.shields.io/badge/Pi%20Roam-plugin-2a6580.svg)](https://github.com/earendil-works/pi/tree/main/apps/roam)
[![Publishes to htmlbin](https://img.shields.io/badge/publishes%20to-htmlbin.dev-D93025.svg)](https://htmlbin.dev)

![A pricing calculator page open in Pi Roam, with a preview and code switch and a Publish button](docs/demo.png)

```text
You:    make me a seat pricing calculator
Agent:  (opens it beside the chat, saved in your Pi)
You:    publish it
Agent:  https://htmlbin.dev/p/…
```

Pages is a plugin for [Pi Roam](https://github.com/earendil-works/pi/tree/main/apps/roam), the self-hosted agent platform. It gives agents a
good way to *make something you can look at*: a calculator, a report, a mockup, an explainer. The page is yours, kept in
your own Pi with every version. When someone else needs to see it, publish a copy to
[htmlbin.dev](https://htmlbin.dev).

- **Local first.** Making, editing, previewing and downloading need no account and send nothing anywhere.
- **Agentic.** Ask in chat, or click. Publishing, updating and taking down work both ways.
- **One address.** Publish again and the same link shows the new version.
- **Free to publish.** htmlbin is a free hosting service, with [usage limits](#limits).

## Install

Needs Pi Roam 1.10 or newer. On your Pi's **Plugins** page choose **Add plugin**, or run:

```sh
pi-roam plugin install git:github.com/utsengar/pi-roam-pages
```

## Quickstart

1. Ask your agent for a page: *"make me a page comparing these three plans"*.
2. Switch between preview and code, step back through versions, or download it from the **⋯** menu.
3. Say *"publish it"* or click **Publish**. The first time, approve with GitHub in your browser.
4. Change it as often as you like. The public copy changes only when you publish again.
5. Say *"take it down"* or choose **Unpublish** in the **⋯** menu. The page stays in your Pi.

## Publishing with htmlbin

[htmlbin](https://htmlbin.dev) hosts self-contained HTML for agents: one request to publish, a plain URL back. It is
[open source](https://github.com/utsengar/htmlbin), has a [command line](https://github.com/utsengar/htmlbin-cli) of its
own, and describes its API at [`/openapi.json`](https://htmlbin.dev/openapi.json).

It is a **hosted service run by this plugin's author**, not part of Pi Roam. What that means for you:

| | |
| --- | --- |
| **Visibility** | Public. Anyone with the link can open the page. |
| **What is sent** | The page's HTML, its name and its id in your Pi. No conversation, no files. |
| **Sign-in** | GitHub, once per person, to tie pages to an account. It asks for your public profile only. |
| **Your token** | Kept in Pi's vault. Never in a page, a tool result or the browser. |
| **Cost** | Free, within the limits below. |

Don't publish anything you would not put on the public web.

## For agents

The tools, listed with their rules by `api("utsengar__pages__page")`:

| Tool | Does |
| --- | --- |
| `make({ name, html, workspace? })` | a new page |
| `read({ page, version? })` | the HTML, and the public link if there is one |
| `write({ page, html })` | the next version, whole |
| `edit({ page, edits })` | the next version, by exact replacements |
| `publish({ page, version? })` | publishes or updates; may answer a sign-in link to hand to the person |
| `unpublish({ page })` | takes the public copy down |

`publish` and `unpublish` work only when the message being answered came from a person who may publish. A request from
another agent or a webhook is refused. Errors say what happened and what to do next.

## How it fits

```text
 chat ──▶ agent ──▶ Pages (in your Pi) ──publish──▶ htmlbin.dev ──▶ anyone with the link
                     every version kept              one snapshot
```

Pages is not the same as Pi Roam's built-in HTML widgets, which are interactive tools with live shared state that stay
in your Pi. It is also separate from Radius Artifacts.

## Security

- A page runs in a sandboxed frame with its own origin: no access to your Pi, its sign-in or its data. It can load
  HTTPS resources, which see your request as any website would.
- **Publishing by request asks for no confirmation.** The agent judges from your words whether you asked, so content it
  reads could try to talk it into publishing. Click-only is not yet a setting.
- **Deleting a page does not remove its public copy.** Unpublish first.

Found a problem? Please use a
[private security advisory](https://github.com/utsengar/pi-roam-pages/security/advisories/new), not a public issue.

## Limits

2 MiB a page. On htmlbin: 500 pages an account, 500 writes a day, 200 versions a page.

## Roadmap

Ideas, not promises:

- Warn before deleting a page that is still public
- An optional one-tap confirm the first time a page goes public
- Passcode-protected pages
- Other publishing destinations

## Contributing

Issues and pull requests are welcome. [AGENTS.md](AGENTS.md) has the layout, commands and rules, for people and agents
alike.

```sh
git clone https://github.com/utsengar/pi-roam-pages && cd pi-roam-pages
npm install --ignore-scripts
npm run check
npm test          # a real Pi server with a stand-in htmlbin
```

## License

[MIT](LICENSE)
