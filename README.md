# opencode-agent-instructions

A standalone, native [OpenCode V2](https://opencode.ai/v2/docs/build/plugins) plugin that adds Markdown instructions for the active agent. Targets OpenCode and `@opencode/plugin` **2.0.32**, with stable ID `opencode-agent-instructions`. V1 is not supported by this version.

## Behavior

Immediately before each agent-loop model request, `ctx.session.hook("context")` uses **`event.agent`**, not the last user message, to select the first existing file:

1. `<session.location.directory>/.opencode/agent-instructions/<agent>.instructions.md`
2. `<globalDirectory>/agent-instructions/<agent>.instructions.md`

The global root is `$XDG_CONFIG_HOME/opencode` when set, otherwise `~/.config/opencode`. Project-level instructions win over global instructions; an empty project file deliberately suppresses global fallback. Nested agent IDs such as `team/review` are supported, but traversal outside the instruction roots is not.

The session is fetched with the public `ctx.session.get({ sessionID })` API on **every event**. This uses the actual session location after a move, not the plugin instance's `ctx.location.directory`, and avoids stale agent/directory caches. Instructions are read again on every request, including tool-driven continuations, so edits, additions, and removals take effect immediately.

The selected file is appended as one native `{ type: "text", text: ... }` system block. Existing blocks and metadata are untouched. Exact-text deduplication preserves the file's whitespace and line endings; empty/whitespace-only additions are skipped. Title, compaction, and transient generation requests are not changed.

Missing files are harmless. Other read errors and session lookup failures surface rather than silently bypassing project instructions or using a stale directory. No system text is changed on a read failure. There are no V1 APIs, last-user-message lookups, private imports, or compatibility shims.

## Install

For a local checkout, install dependencies with `npm ci`, then configure native V2 `opencode.jsonc` (adjust the relative package path):

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    { "package": "./plugins/opencode-agent-instructions" }
  ]
}
```

The checkout's default source export is the native V2 entrypoint; an older published V1 package does not migrate automatically. Once a native V2 package version is published, its package spec can replace the local path.

An optional `options.globalDirectory` string overrides the global OpenCode root for isolated tests or staged configuration:

```jsonc
{
  "plugins": [
    {
      "package": "./plugins/opencode-agent-instructions",
      "options": { "globalDirectory": "./test-config/opencode" }
    }
  ]
}
```

Relative overrides resolve against the server process working directory. Omit the option for normal XDG-aware discovery.

For a bundled local install:

```sh
npm ci
npm run bundle
config_home="${XDG_CONFIG_HOME:-$HOME/.config}/opencode"
mkdir -p "$config_home/plugins/agent-instructions"
cp dist/agent-instructions.js "$config_home/plugins/agent-instructions/index.js"
```

The bundle leaves the public `@opencode/plugin` runtime external. Make `@opencode/plugin@2.0.32` resolvable from your OpenCode config directory (for example, declare it in that directory's `package.json` and install dependencies). Do not register both the bundle and source package. Configuration changes reload automatically; use `/reload` to force a full reload if needed.

See the [V2 migration guide](https://opencode.ai/v2/docs/migrate-v1) and [plugin migration guide](https://opencode.ai/v2/docs/build/plugins/migrate-v1).

## Development

```sh
npm ci
npm test
npm run typecheck
npm run bundle
```

Tests cover native registration, project precedence/global fallback, current event agent, moved sessions, XDG/global overrides, empty or missing files, safe I/O failures, exact-text deduplication, and file changes.
