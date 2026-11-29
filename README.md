# SmartShift for Codex

**English** · [Português](README.pt-BR.md)

[![Marketplace](https://vsmarketplacebadges.dev/version-short/almirgouvea.smartshift-for-codex.svg)](https://marketplace.visualstudio.com/items?itemName=almirgouvea.smartshift-for-codex) [![CI](https://img.shields.io/github/actions/workflow/status/almirgouvea/smartshift-for-codex/ci.yml?branch=main&label=CI)](https://github.com/almirgouvea/smartshift-for-codex/actions/workflows/ci.yml) [![Open VSX](https://img.shields.io/open-vsx/v/almirgouvea/smartshift-for-codex?label=Open%20VSX)](https://open-vsx.org/extension/almirgouvea/smartshift-for-codex) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Picks the Codex model and reasoning effort for **each request** based on how complex it is, **without spending tokens to decide**.

Simple questions go to a light model. Big tasks go to a strong model, which writes a plan first and hands execution to a mid-tier model. You don't have to switch models by hand.

> **Unofficial** extension, not affiliated with OpenAI. "Codex" is a trademark of OpenAI.

## Install

- **VS Code:** [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=almirgouvea.smartshift-for-codex), or search for *SmartShift for Codex* in the Extensions view.
- **Cursor, Windsurf, VSCodium and other editors that use Open VSX:** [Open VSX](https://open-vsx.org/extension/almirgouvea/smartshift-for-codex), or search for *SmartShift for Codex* in your editor's Extensions view.

## Requirements

- **Codex** installed: the official Codex extension for VS Code or the CLI (`npm i -g @openai/codex`). If neither is found, SmartShift offers to install it.
- A ChatGPT account with Codex access. On first use, click **Sign in with ChatGPT** in the panel. The login is stored in `~/.codex` and is shared with the official extension and the CLI.
- A folder open in VS Code.

## How to use

1. Click the **SmartShift** icon in the activity bar.
2. Type your request. While you type, **"Will use: …"** at the top of the text box shows which model will run it and why.
3. Send with **Enter** (Shift+Enter for a new line).

After each request you see the model used, the number of model calls, the tokens spent and how much of the input came from the cache.

Conversations are saved in the regular Codex history, so you can also continue one in the official Codex chat.

The panel follows the VS Code display language (English or Portuguese). To force one, set `smartShift.language`.

## How much it saves

The same medium-complexity request, measured in the Codex session logs on Windows:

| | Without SmartShift's rules | With SmartShift |
|---|---|---|
| Model calls | 40 | 5 |
| Tokens | 935k | 88k |

Most of the difference came from one instruction that makes Codex wait for commands to finish instead of polling every second (see `smartShift.developerInstructions`).

Every manual test and its numbers are in [docs/TESTING.md](docs/TESTING.md).

## How it decides

Every decision is local: rules on the request text and on events Codex already sends. No extra model calls.

1. **Request classification.** Adds up points for:
   - request length;
   - words such as *architecture, migrate, race condition, refactor, implement, debug* (up) and *explain, rename, comment, format* (down), in English and Portuguese;
   - a list with several steps, several files mentioned, a pasted stack trace, a large selection in the editor.

   Score ≥ 5 → **complex**, ≥ 2 → **medium**, below → **simple**.
2. **Conversation tier.** The tier only **goes up** within a conversation and resets to *simple* in a new conversation. Reason: the prompt cache is per model, and switching models makes Codex reprocess the whole history at full price. A simple request in the middle of a *medium* conversation stays on the *medium* model.
3. **Plan → execute.** When the request itself is *complex*, the strong model (`gpt-6-astra`) only writes the plan, in read-only mode. Then you click **Execute plan** and the mid-tier model (`gpt-6.1-sol`) carries it out. The plan is already in the history, so the cheaper model gets it at no extra cost.
4. **Signals after each request.** The **next** requests in the conversation go up one tier if the request:
   - failed;
   - ended with 2 or more failed commands in a row (errors Codex fixed later, like a search with no results, don't count);
   - failed to apply changes;
   - changed 8 or more files. When executing a plan this doesn't count, because the size was already planned.
5. **Your account's models.** The configured model is checked against the models on your account. If it doesn't exist, SmartShift uses the Codex default and shows a warning in the preview. If the effort isn't supported, it uses the model's default effort.
6. **Subagents.** When you ask Codex to use a subagent ("use a subagent to run the tests"), it runs on the model of the `smartShift.subagentTier` tier (default: *simple*), and its tokens count in the request's usage. Subagents start without cache, so Codex doesn't create them on its own: in a measured test, delegating one command cost 110k tokens against 32k without a subagent. They pay off when a task produces a lot of output that the main conversation doesn't need to keep.
7. **Waiting without spending tokens.** Codex normally wakes the model every 10 to 60 seconds to check whether a subagent or a long command has finished, and each check rereads the whole conversation (in measured runs, 4 to 5 checks rereading 86k to 141k tokens). SmartShift removes those checks:
   - **Subagents:** the main model waits at least `smartShift.subagentWaitMinutes` (default 10). The wait ends as soon as the subagent finishes, so it wakes up once, with the result.
   - **Long commands:** the model is told to end the request while a build or test is still running. SmartShift watches the command without using the model and, when it finishes, starts a new request in the same conversation with the exit code and the end of the output, on the same model (to keep the cache). While it waits, a strip above the text box shows the command and a **Cancel** button. With `smartShift.backgroundCommands: notify`, it shows the result with a **Continue** button instead.
   - After 5 automatic continuations in a row without a message from you, or when the command ran for more than 30 minutes (a server left running that stopped, for example), the next one waits for your click. **Cancel**, **New conversation** and ■ stop the waits; the command itself keeps running. If VS Code is closed, the wait is lost.
   - **Dependent steps:** the model is told to chain steps like "build, then test" so the sequence stops at the first step that fails (PowerShell form on Windows, `&&` on Linux and macOS), while each tool still reports all of its failures. In a test, a build failing after 5 s got an answer in about 10 s instead of 2 minutes of tests run on a broken build.
   - The idea of waking the conversation from outside Codex comes from [Tim-1e/codex-exec-completion-wake](https://github.com/Tim-1e/codex-exec-completion-wake).

In the panel:

- The top shows the **conversation tier**. Hover to see why it went up. A green dot means SmartShift is ready.
- Warnings such as **model switch (cache loss)** and **model not available** show in yellow at the top of the text box.
- The row under the text box works like Codex's:
  - **Access:** **Read-only**, **Ask for approval** (default) or **Full access**. Full access asks for confirmation. The choice applies from the next request. Planning is always read-only.
  - **Mode:** **Automatic**, **Plan → execute** or forcing a tier.
  - **Editor:** sends the code selected in the editor along with the request. Click to turn it off.
  - **Round button:** sends. During a request, it stops the request.
- A button retries the last request **one tier up**.
- **Usage limits:** next to the tier, how much is left of Codex's 5-hour and 7-day limits (`5h ▓▓▓░░░ 34%  7d ▓▓▓▓▓▓ 90%`); hover to see when each resets. It updates after each request, without model calls. Below 20% of the 5-hour limit the preview warns you; it turns yellow below 20% and red below 10%. SmartShift doesn't change the model because of the limit: you decide.
- **Attachments:** paste a screenshot with **Ctrl+V**, use **＋** to pick images or files, or drag files into the text box (from VS Code's Explorer, hold **Shift**). They show as chips above the text, with a thumbnail and **×**. Requests with an image go to at least the `smartShift.imageMinTier` tier (default *medium*), and the preview says "image attached". Up to 10 attachments, images up to 10 MB.
- **🕘 History** (or **SmartShift: Conversation history**) lists this folder's conversations, from SmartShift and from the official Codex chat, in VS Code's search box: title, date and model, 20 at a time. The button at the top of the list switches to all folders, like the official Codex chat; a conversation from another folder opens that folder in a VS Code window and continues there. Pick one to continue it: the panel shows its last 20 exchanges (**Load earlier messages** for more), the tier comes back from the last model used, so the cache is kept, and the conversation gets SmartShift's settings from the next request on.
- Commands and file changes that need approval open a dialog with **Allow / Allow for this session / Deny**.

## Default tiers

| Tier | Model | Effort |
|---|---|---|
| `simple` | `gpt-6-luna` | `low` |
| `medium` | `gpt-6.1-sol` | `medium` |
| `complex` | `gpt-6-astra` | `high` |
| planner | `gpt-6-astra` | `high` |

```json
"smartShift.tiers": {
  "simple":  { "model": "gpt-6-luna",  "effort": "low" },
  "medium":  { "model": "gpt-6.1-sol", "effort": "medium" },
  "complex": { "model": "gpt-6-astra", "effort": "high" }
},
"smartShift.planExecute": {
  "when": "complex",
  "planner": { "model": "gpt-6-astra", "effort": "high" },
  "executor": "medium",
  "autoExecute": false
},
"smartShift.signals": { "failedCommands": 2, "filesChanged": 8 }
```

## Settings

| Setting | Purpose |
|---|---|
| `smartShift.language` | Panel language: `auto` (same as VS Code), `en` or `pt-BR` |
| `smartShift.tiers` | Model and effort for each tier |
| `smartShift.planExecute` | `when`: `complex` or `never`. `planner`: who plans. `executor`: tier that executes. `autoExecute`: execute without asking. `explorer` (experimental): the planner delegates reading the files to a subagent |
| `smartShift.subagentTier` | Tier whose model subagents use: `simple` (default), `medium`, `complex` or `inherit` (same model as the conversation) |
| `smartShift.imageMinTier` | Minimum tier for requests with an image: `simple`, `medium` (default) or `complex`. A tier you force is kept, with a note |
| `smartShift.subagentWaitMinutes` | Minimum time the main model waits for a subagent before checking on it (default `10`, `0` = Codex default) |
| `smartShift.backgroundCommands` | When a long command outlives the request: `continue` (start a new request with the result, default), `notify` (show the result with a **Continue** button) or `off` |
| `smartShift.signals` | Limits that raise the conversation tier (`0` disables) |
| `smartShift.developerInstructions` | Extra instructions for Codex in every new conversation. Default on Windows: wait longer for commands instead of polling every second (each poll resends the history). `""` disables |
| `smartShift.thresholds` | Minimum score for each tier (`{ "medium": 2, "complex": 5 }`) |
| `smartShift.extraComplexKeywords` | Your own words that indicate a complex task (+3) |
| `smartShift.extraSimpleKeywords` | Your own words that indicate a simple task (−2) |
| `smartShift.codexPath` | Path to `codex`. Empty = the official Codex extension's binary if installed, otherwise `codex` on PATH |
| `smartShift.sandbox` | `read-only`, `workspace-write` (default) or `danger-full-access` |
| `smartShift.approvalPolicy` | `untrusted`, `on-request` (default) or `never` |

### Windows

On Windows, Codex can only edit files (`workspace-write`) after the **Windows sandbox** is set up. Without it, Codex is read-only. SmartShift checks this on startup and offers to set it up, with or without admin rights.

## Limitations

- The classifier uses fixed rules, not a model. Keywords are in English and Portuguese.
- A resumed conversation shows only the messages of earlier requests, not their commands and file changes. Don't keep the same conversation open in the official Codex chat at the same time.
- Server requests other than approving commands and file changes (questions to the user, MCP elicitation) are declined.
- Pasting a file that isn't an image with Ctrl+V isn't supported (VS Code doesn't give the panel its path): use **＋** or drag it.
- Waits for background commands live in memory: closing VS Code loses them, and **Cancel** doesn't stop the command itself.

## Development

```sh
npm install
npm test          # builds and runs the tests (the integration test starts the real codex app-server)
npm run package   # builds the .vsix
```

Project structure, how to add texts and classifier rules, and the release steps are in [CONTRIBUTING.md](CONTRIBUTING.md).

## Acknowledgments

- [Tim-1e/codex-exec-completion-wake](https://github.com/Tim-1e/codex-exec-completion-wake), for the idea of waking the conversation from outside Codex when a command finishes.
- Dmitriy Solodukha, whose question on LinkedIn ("on a long build that fails early, how much later does the agent notice?") led to the test that found the dependent-steps problem fixed in 1.4.1.

## License

MIT
