# opencode-agent-instructions

An [opencode](https://opencode.ai) plugin that appends markdown instructions for the active agent.

## Behavior

When a session has an active agent, the plugin appends the first matching instruction file to the system prompt:

1. `.opencode/agent-instructions/<agent>.instructions.md`
2. `~/.config/opencode/agent-instructions/<agent>.instructions.md`

Project-level instructions win over global instructions.

## Install

With `opencode-plugin-manager`:

```jsonc
{
  "plugins": [
    {
      "source": "git",
      "repo": "https://github.com/optix2000/opencode-agent-instructions.git"
    }
  ]
}
```

For local bundled install:

```sh
bun install
bun run bundle
cp dist/agent-instructions.js ~/.config/opencode/plugins/agent-instructions.js
```

Restart opencode after changing plugin registrations.

## Development

```sh
bun install
bun test
bunx tsc --noEmit
bun run bundle
```
