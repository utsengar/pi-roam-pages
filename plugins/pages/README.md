# Pages

Install and use: the [repository README](https://github.com/utsengar/pi-roam-pages#readme).

Local-first HTML pages for Pi Roam: one self-contained HTML document each (at most 2 MiB), every version kept.

## Who may do what

| Tick | From role | Gives |
| --- | --- | --- |
| Read | Viewer | preview, source, download |
| Edit | Participant | write new versions |
| Publish (people only) | Admin | publish, update, unpublish |

## Publishing

- An agent publishes or unpublishes only when the message it is answering came from a person who may publish, and
  uses that person's htmlbin account. It does not ask for confirmation: the agent decides from the words whether you
  asked, so content it reads could try to talk it into publishing.
- A publish is a snapshot of the version shown. Later edits change nothing online until you publish again.
- Pages are public: anyone with the link can open them. htmlbin's usage limits apply.
- Only the htmlbin account that published a page can update or unpublish it.
- **Deleting a page does not remove its published page.** Unpublish first.
- A failed upload is never retried on its own. Before creating a page, the plugin looks for one it already made for
  the page.

## Sandbox

Scripts run in an opaque origin with no access to Pi. HTTPS resources load. Forms, popups and top navigation are
blocked here; htmlbin's own viewer has its own sandbox, so a page can behave slightly differently once published.
