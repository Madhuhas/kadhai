<p align="center">
  <img src="desktop/build/icon.png" width="88" alt="Kadhai logo" />
</p>

<h1 align="center">Kadhai</h1>

<p align="center">
A crew of AI agents that plans, writes, checks and fixes code in a folder on your computer.
</p>

<div align="center">
<table>
<tbody>
<td align="center">
<a href="https://kadhai.pages.dev" target="_blank"><strong>Website</strong></a>
</td>
<td align="center">
<a href="https://kadhai.pages.dev/docs/" target="_blank"><strong>Docs</strong></a>
</td>
<td align="center">
<a href="https://kadhai.pages.dev/download/" target="_blank"><strong>Download</strong></a>
</td>
<td align="center">
<a href="https://github.com/Madhuhas/kadhai/discussions" target="_blank"><strong>Discussions</strong></a>
</td>
<td align="center">
<a href="https://kadhai.pages.dev/safety/" target="_blank"><strong>Safety</strong></a>
</td>
</tbody>
</table>
</div>

<p align="center">
<a href="https://github.com/Madhuhas/kadhai/actions/workflows/test.yml"><img src="https://github.com/Madhuhas/kadhai/actions/workflows/test.yml/badge.svg" alt="Tests"></a>
<a href="https://github.com/Madhuhas/kadhai/releases"><img src="https://img.shields.io/github/v/release/Madhuhas/kadhai?include_prereleases&label=release" alt="Release"></a>
<a href="LICENSE"><img src="https://img.shields.io/github/license/Madhuhas/kadhai" alt="License: AGPL-3.0"></a>
</p>

<br>

You describe what you want in plain words. A crew organised like a restaurant kitchen (a Chef who plans, cooks who write the code, a Taster who checks it and a Fixer who fixes what the Taster finds) does the work in a folder on your computer and reports back. You watch every step live, approve the commands it wants to run, and can undo any run. It runs on **free AI model tiers** (Gemini, Groq, Cerebras and seven more) and moves to the next provider whenever one hits its limit.

<div align="center">
<table>
<tr>
<td align="center" width="50%">

### Desktop app

Kadhai in a window of its own,
with everything it needs inside.
No Node.js to install.

<a href="https://kadhai.pages.dev/download/">Download for Windows, macOS or Linux</a>
<br><br>

</td>
<td align="center" width="50%">

### From the code

The same app on any system
with Node.js 20 or newer and Git,
in the browser at localhost:4747.

<a href="#running-from-the-code">Two commands and a free key</a>
<br><br>

</td>
</tr>
</table>
</div>

> **Beta.** Version 1.0.0-beta.8 is a pre-release. Kadhai works and is used every day, but expect rough edges, and please [tell us what breaks](https://github.com/Madhuhas/kadhai/issues/new?template=bug_report.yml).

---

## Index

| Part | What it is | Location |
|---|---|---|
| **Engine** | The crew, the orchestrator, model failover, files, commands, flows, connections. Plain Node.js, ESM, one required dependency. | [`src/core/`](src/core) |
| **Server** | The local web server and its API, and kitchens (more than one folder at once). | [`src/http/`](src/http) |
| **Dashboard** | Hand-written HTML, CSS and JavaScript modules, no build step and nothing loaded from the internet. | [`public/`](public) |
| **Command line, MCP and ACP** | The `kadhai` command, and Kadhai as a tool server and an agent for editors. | [`bin/`](bin), [`src/cli/`](src/cli), [`src/protocols/`](src/protocols) |
| **Desktop app** | Electron, kept apart so `npm start` never downloads it. Windows, macOS and Linux. | [`desktop/`](desktop/README.md) |
| **Skills** | The built-in skills agents can be given. | [`skills/`](skills) |
| **Docs** | The user guide, privacy, the developer guide and the code signing policy. | [`docs/`](docs) |
| **Website** | [kadhai.pages.dev](https://kadhai.pages.dev), kept in its own repository. | n/a |

## A crew, not a chatbot

Planning, coding, checking and fixing are separate agents with separate jobs, coordinated by plain code. Every step has a fixed budget of model calls, so runs are predictable. Hire your own specialists, or have the Chef write one for you, and switch off any agent a job does not need.

## Free by default

Kadhai runs on free model tiers and keeps going when one says "slow down". Paid keys and the subscriptions you already have (Claude Code, Codex, Gemini CLI) work too, when you want them, with a daily token limit. One small Node process, no GPU.

## You stay in charge

Kadhai listens only on your own computer, and the crew cannot leave its folder. Commands wait for your approval, every secret is encrypted on disk, and every run can be compared and undone.

## Flows

Draw automations on a canvas (schedules, feeds, webhooks, AI, logic, HTTP and fifteen built-in services), or describe one in words and let the Chef draw it. Try any flow first: reads run for real, and anything that would send or change something is held back and shown.

## Connections

More than sixty services the crew can use while it works (web search, a browser, GitHub, Notion, Linear and more), plus Google Drive, Gmail and Calendar, read-only.

## Works with your editor

Kadhai is an MCP server and client and an ACP agent, so Claude Desktop, Claude Code, Cursor or Zed can hand it work, and it can use their tools. The `kadhai` command brings the same crew to your terminal.

## A kitchen you can watch

A 3D kadhai and 3D cooks drawn entirely in text characters: the Chef hands out tickets, cooks walk up to the pot, dishes go to the Taster, and the crew cheer or slump when the run ends. Nine themes, each with its own fonts, shapes and effects.

## Safety at a glance

- The server listens on `localhost` only and refuses other machines and other websites.
- The crew reads and writes only inside its folder. Protected folders (`.git`, `.kadhai`, `node_modules`) and links leading outside are refused.
- Commands from the crew wait for your approval by default. **Commands are not sandboxed unless you turn on the optional Docker sandbox**: an approved command runs with your account's permissions.
- Keys, tokens and credentials are encrypted at rest (AES-256-GCM; on Windows the master key is tied to your account).
- Prompts, including the files a step needs, go to the AI providers you add keys for. Add only providers you are comfortable sharing your code with.
- Free models make mistakes. The review and the check command catch many of them, but not all: read what the crew wrote.

The details are in [Safety and privacy](docs/USER-GUIDE.md#15-safety-and-privacy) and [Privacy](docs/PRIVACY.md).

---

## Running from the code

You need [Node.js](https://nodejs.org) 20 or newer and [Git](https://git-scm.com).

```sh
git clone https://github.com/Madhuhas/kadhai.git
cd kadhai
npm install
npm run demo     # simulated models, no account needed
npm start        # real models: the keys dialog opens by itself
```

Open <http://localhost:4747> and type a request in the chat. For real work, paste a free key from [Google AI Studio](https://aistudio.google.com/apikey), [Groq](https://console.groq.com/keys) or [Cerebras](https://cloud.cerebras.ai); keys from two or more providers give the smoothest failover.

In the terminal: run `npm link` once, then `kadhai` in any project folder (`kadhai "add a dark mode"` for one task). If the dashboard has that folder open, the command joins it.

`npm test` runs the tests (offline, about 15 seconds). To build the desktop packages, see [desktop/README.md](desktop/README.md). The [developer guide](docs/DEVELOPERS.md) explains how it all fits together, and [CONTRIBUTING.md](CONTRIBUTING.md) how to send a change.

## Feedback

- **Found a bug?** [Open a bug report](https://github.com/Madhuhas/kadhai/issues/new?template=bug_report.yml). Paste the details from **settings > about** in Kadhai; they hold no keys.
- **Have an idea?** [Post it in Feature Requests](https://github.com/Madhuhas/kadhai/discussions/new?category=feature-requests), where others can upvote it.
- **Want to help?** [Open for Contribution](https://github.com/Madhuhas/kadhai/discussions/categories/open-for-contribution) lists work anyone may pick up.
- **Found a security problem?** Please do not open an issue: [report it privately](https://github.com/Madhuhas/kadhai/security/advisories/new). See [SECURITY.md](SECURITY.md).

## License

Copyright (C) 2026 Kotini Sai Madhuhas

Kadhai is free software: you can redistribute it and/or modify it under the terms of the [GNU Affero General Public License](LICENSE) as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the license for details.

In plain words: use it, change it and share it freely. If you run a changed version of Kadhai as a service other people use over a network, you must offer them the source code of your version under the same license. Contributors sign a short [agreement](CLA.md) once, keep their copyright, and are promised their work will always stay open source.

## Code signing policy

The desktop packages are built from this repository by GitHub Actions, and each release is approved by hand by the maintainer. Signing through the SignPath Foundation has been applied for; until it is in place the packages are unsigned. Signed releases: Free code signing provided by [SignPath.io](https://about.signpath.io/), certificate by [SignPath Foundation](https://signpath.org/). Team roles and the details are in the [code signing policy](docs/CODE-SIGNING.md).

## Credits

- **[Express](https://expressjs.com)** (MIT) is the one required dependency. **[node-pty](https://github.com/microsoft/node-pty)** (MIT) is optional and gives the terminal a real shell. The desktop app is built with **[Electron](https://www.electronjs.org)** and **[electron-builder](https://www.electron.build)** (MIT).
- **Logos** of the services Kadhai connects to are from [Simple Icons](https://simpleicons.org) (CC0). The names and logos are trademarks of their owners and are used only to show which service a connection or node talks to; Kadhai is not affiliated with or endorsed by any of them.
- **Theme palettes** follow [Dracula](https://draculatheme.com), [Nord](https://www.nordtheme.com), [Solarized](https://ethanschoonover.com/solarized/) and the Light and Dark Modern themes of [Visual Studio Code](https://github.com/microsoft/vscode), all MIT licensed. Kadhai uses their colours, not their files.
- **The idea of a skills library** came from [wshobson/agents](https://github.com/wshobson/agents) (MIT). Kadhai's built-in skills are written in its own words.
