// What this suite covers, and deliberately does not.
//
// It does NOT test Mermaid syntax validation — that is mermaid's own parser
// and mermaid tests it. Re-testing it here would be maintaining a second copy
// of someone else's grammar.
//
// It tests the parts this skill actually owns:
//   1. the renderer-parity check (the one failure mode mermaid cannot see)
//   2. frontmatter stripping, which beautiful-mermaid needs and mermaid does not
//   3. that valid diagrams of every renderable type survive the whole pipeline
//   4. that an invalid diagram exits 1 rather than drawing something wrong
//
// Lives outside skills/ on purpose: installers copy the skill directory
// verbatim, and a skill ships what it IS, not what proves it works.
// render.mjs runs as a subprocess, so its dependencies still resolve from
// skills/mermaid-loop/node_modules.
//
// Run: npm test   (from the repo root)

import { writeFileSync, mkdtempSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = join(REPO, "skills", "mermaid-loop", "scripts", "render.mjs");
const DIR = mkdtempSync(join(tmpdir(), "mermaid-loop-test-"));

// [name, expected exit, source]
const cases = [
	// valid, every type the renderer supports
	["flowchart", 0, `flowchart TD\n  A[start] --> B{check}\n  B -->|yes| C[go]\n`],
	["subgraph", 0, `flowchart TD\n  subgraph S [phase]\n    A --> B\n  end\n  B --> C\n`],
	["nested-subgraph", 0, `flowchart TD\n  subgraph O [outer]\n    subgraph I [inner]\n      A --> B\n    end\n  end\n`],
	["state", 0, `stateDiagram-v2\n  [*] --> Idle\n  Idle --> Running: go\n`],
	["sequence", 0, `sequenceDiagram\n  Alice-->>Bob: hi\n`],
	["class", 0, `classDiagram\n  Animal <|-- Duck\n`],
	["er", 0, `erDiagram\n  CUSTOMER ||--o{ ORDER : places\n`],

	// shorthand that must not trip parity
	["ampersand-fanout", 0, `flowchart TD\n  A --> B & C\n`],
	["chained", 0, `flowchart LR\n  A --> B --> C\n`],
	["invisible-link", 0, `flowchart TD\n  A --> B\n  B ~~~ C\n`],
	["dashes-in-labels", 0, `flowchart TD\n  A[read a-b-c] -->|re-run now| B["a --> b in text"]\n`],

	// frontmatter: mermaid accepts it, beautiful-mermaid chokes without stripping
	["frontmatter", 0, `---\ntitle: My Flow\n---\nflowchart TD\n  A --> B\n`],
	["directive", 0, `%%{init: {"theme":"dark"}}%%\nflowchart TD\n  A --> B\n`],

	// the parity failure this skill exists to catch: legal Mermaid that
	// beautiful-mermaid reads as a different graph
	["continuation-drop", 1, `flowchart TD\n  A -->\n  B --> C\n`],

	// invalid: mermaid's parser must reject before anything is drawn
	["bad-syntax", 1, `flowchart TD\n  A --> ]]B[\n`],
	["unclosed-subgraph", 1, `flowchart TD\n  subgraph S [x]\n    A --> B\n`],
	["single-dash-arrow", 1, `flowchart TD\n  A -> B\n`],
	["misspelled-keyword", 1, `flowchart TD\n  A --> B\n  stylee A fill:#fff\n`],
];

let pass = 0;
let fail = 0;

for (const [name, expect, src] of cases) {
	const file = join(DIR, `${name}.mmd`);
	writeFileSync(file, src);
	const r = spawnSync("node", [SCRIPT, file, "--no-ascii"], { encoding: "utf8" });
	const ok = r.status === expect;
	ok ? pass++ : fail++;
	console.log(`${ok ? "PASS" : "FAIL"}  ${name.padEnd(20)} exit=${r.status} want=${expect}`);
	if (!ok) {
		for (const stream of [r.stdout, r.stderr]) {
			const text = (stream || "").trim();
			if (text) console.log(text.split("\n").slice(0, 5).map((l) => `        ${l}`).join("\n"));
		}
	}
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
