# Changelog

## 1.1.0

- Codex subagents run on the model of a tier you choose (`smartShift.subagentTier`, default `simple`) instead of the conversation's model. Codex creates subagents when you ask for them, for example "use a subagent to run the tests".
- The panel counts subagent tokens and calls in the request's usage, with their share shown separately, and shows when a subagent is working.
- Experimental `smartShift.planExecute.explorer`: the planner delegates reading the project files to one subagent and plans from its summary. Off by default until measured.
- Codex-style panel: one text box with the preview on top and a row of controls underneath (access, mode, editor context, round send/stop button). Enter sends, Shift+Enter adds a new line.
- Access modes like Codex: Read-only, Ask for approval (default) and Full access, which asks for confirmation. They are saved in `smartShift.sandbox` and `smartShift.approvalPolicy`.
- **Editor** toggle to stop sending the code selected in the editor.
- Open VSX badge and install instructions.

## 1.0.0

First public release.

- Automatic model and reasoning effort per request (simple, medium, complex), using local rules and no extra model calls.
- Conversation tier that only goes up, to keep the model's prompt cache.
- Plan → execute: the strong model plans in read-only mode and the mid-tier model executes after you confirm.
- Signals after each request (failure, failed commands at the end, failed changes, many files) raise the tier for the next requests. When executing a plan, the number of files doesn't count.
- "Will use: …" preview with visible warnings for model switches and unavailable models.
- Token usage, model calls and cache hit rate after each request.
- English and Portuguese, following the VS Code language or the `smartShift.language` setting.
- On Windows: sandbox check and an instruction that makes Codex wait for commands instead of polling every second.
- Finds Codex from the official extension, the CLI or portable VS Code, and offers to install it if missing.
