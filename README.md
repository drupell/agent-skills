# agent-skills

[Agent Skills](https://agentskills.io/specification) — portable across Claude Code, Codex,
Cursor, Gemini CLI, opencode, and Copilot.

**[mermaid-loop](skills/mermaid-loop)** — render a Mermaid diagram locally to terminal
ASCII, then critique the flow for missing error paths and unstated assumptions. Offline.

## Install

```bash
npx skills add drupell/agent-skills --skill mermaid-loop
# or, with gh 2.90+
gh skill install drupell/agent-skills mermaid-loop
```

`--pin <tag>` locks to a release.

Then once, in the installed skill directory:

```bash
npm install --ignore-scripts
```

## Developing

`npm test` from the repo root. `npm run validate` checks spec compliance.

## License

MIT
