#!/usr/bin/env node
// Render a Mermaid file locally: validate, report, ASCII, optional SVG/PNG.
//
// No network at any point.
//
// Validation is mermaid's own parser — the authority on what mermaid.js and
// draw.io accept. There is deliberately no hand-written syntax linter here:
// a differential test over 16 malformed diagrams had the official grammar
// catching 10 that a custom structural lint missed, and the only case the
// custom lint won was renderer parity, which is checked below by comparing
// two ASTs rather than by parsing anything ourselves.
//
// mermaid needs a DOM even to parse (it sanitizes label text through
// DOMPurify), hence jsdom.
//
// Optional: `npm i -g @mermaid-js/mermaid-cli` enables --png.
//
// Usage:
//   node render.mjs <file.mmd> [--svg <out.svg>] [--png <out.png>]
//                              [--no-ascii] [--theme <name>] [--width <n>]
//   node render.mjs --themes | --check
//
// Exit codes: 0 ok, 1 invalid diagram, 2 bad usage / render error.

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";

import { JSDOM } from "jsdom";
import { parseMermaid, renderMermaidASCII, renderMermaidSVG, THEMES } from "beautiful-mermaid";

function die(msg, code = 2) {
	console.error(`render.mjs: ${msg}`);
	process.exit(code);
}

// ---------------------------------------------------------------- arguments

const argv = process.argv.slice(2);
if (argv.includes("--themes")) {
	console.log(Object.keys(THEMES).join("\n"));
	process.exit(0);
}

const opts = { ascii: true };
let input = null;
let checkOnly = false;

for (let i = 0; i < argv.length; i++) {
	const a = argv[i];
	if (["--svg", "--png", "--theme", "--width"].includes(a) && i + 1 >= argv.length) die(`${a} needs a value`);
	switch (a) {
		case "--svg": opts.svg = argv[++i]; break;
		case "--png": opts.png = argv[++i]; break;
		case "--theme": opts.theme = argv[++i]; break;
		case "--width": opts.width = Number(argv[++i]); break;
		case "--no-ascii": opts.ascii = false; break;
		case "--check": checkOnly = true; break;
		default:
			if (a.startsWith("-")) die(`unknown flag ${a}`);
			if (input) die("only one input file");
			input = a;
	}
}

// ------------------------------------------------------------ official setup

const dom = new JSDOM("<!doctype html><html><body></body></html>");
globalThis.window = dom.window;
for (const k of ["document", "DOMParser", "Node", "Element", "HTMLElement", "NodeFilter"]) {
	globalThis[k] = dom.window[k];
}
const mermaid = (await import("mermaid")).default;
mermaid.initialize({ startOnLoad: false });

if (checkOnly) {
	const mmdc = spawnSync("mmdc", ["--version"], { encoding: "utf8" });
	console.log("validation: mermaid's own parser (required, present)");
	console.log(`png output: ${!mmdc.error && mmdc.status === 0 ? `available (mmdc ${(mmdc.stdout || "").trim()})` : "NOT installed — npm i -g @mermaid-js/mermaid-cli"}`);
	process.exit(0);
}

if (!input) die("usage: render.mjs <file.mmd> [--svg out.svg] [--png out.png]");
if (!existsSync(input)) die(`no such file: ${input}`);
if (opts.theme && !THEMES[opts.theme]) die(`unknown theme ${opts.theme} (see --themes)`);

const raw = readFileSync(input, "utf8");

// beautiful-mermaid rejects YAML frontmatter outright; mermaid proper accepts
// it. Strip it for the renderer, keep the original for validation.
const source = raw.replace(/^\s*---\r?\n[\s\S]*?\r?\n---\r?\n/, "");

// --------------------------------------------------------------- validation

let diagram;
try {
	diagram = await mermaid.mermaidAPI.getDiagramFromText(raw);
} catch (e) {
	const detail = String(e.message).trim().split("\n").slice(0, 6).join("\n  ");
	console.error(`error ${input}: rejected by the mermaid parser:\n  ${detail}`);
	console.error("\nINVALID — this would fail in draw.io too. Fix, then re-render.");
	process.exit(1);
}

const type = diagram.type ?? "unknown";
const db = diagram.db ?? {};
const officialEdges = db.getEdges?.() ?? null;

// ------------------------------------------------------------ parity check
//
// The one thing mermaid cannot tell us: whether beautiful-mermaid — the thing
// that actually draws the picture — read the diagram the SAME way. It renders
// malformed or unusual input silently rather than failing, so a divergence
// shows up as a plausible-looking diagram with a connection missing.
//
// Compare the two edge lists. Known real case: an edge continued onto the next
// line (`A -->` / `B --> C`) is legal Mermaid that beautiful-mermaid reads as
// one edge, not two.
//
// mermaidAPI is a semi-internal surface. If a mermaid upgrade moves it, the
// check degrades to a warning rather than blocking a valid diagram.

let renderer = null;
try {
	renderer = parseMermaid(source);
} catch {
	// beautiful-mermaid models edges for flowchart and state only; its renderer
	// covers more types than its parser. Not fatal.
}

// `A ~~~ B` is an invisible layout hint, not a connection. mermaid returns it
// as an edge with stroke "invisible"; beautiful-mermaid does not model it at
// all. Both are right, so it is excluded from the comparison.
const connections = officialEdges?.filter((e) => e.stroke !== "invisible") ?? null;

if (connections && renderer) {
	const mine = renderer.edges?.length ?? 0;
	if (mine !== connections.length) {
		console.error(`error ${input}: renderer parity mismatch — mermaid reads ${connections.length} edges, the renderer reads ${mine}.`);
		console.error("  The picture would be missing connections. Usual cause: an edge continued");
		console.error("  across two lines — put it on one line.");
		process.exit(1);
	}
} else if (!officialEdges && type === "flowchart-v2") {
	console.error("warning: could not read the official edge list — parity unchecked (mermaid internals may have moved)");
}

// ------------------------------------------------------- what was understood
// Printed even when everything passes: this is what the diagram SAYS, for
// diffing against what it was meant to say. Entry points and terminals are
// where missing error paths show up.

console.log(`# ${type}, direction ${db.getDirection?.() ?? "?"}`);

const vertices = db.getVertices?.();
if (vertices) {
	const entries = vertices.entries ? [...vertices.entries()] : Object.entries(vertices);
	console.log(`# ${entries.length} nodes:`);
	for (const [id, v] of entries) console.log(`#   ${id} [${v.type ?? "square"}] ${v.text ?? ""}`);
}

if (officialEdges) {
	console.log(`# ${officialEdges.length} edges:`);
	for (const e of officialEdges) console.log(`#   ${e.start} ${e.text ? `-[${e.text}]->` : "-->"} ${e.end}`);

	const ids = new Set(officialEdges.flatMap((e) => [e.start, e.end]));
	const outgoing = new Set(officialEdges.map((e) => e.start));
	const incoming = new Set(officialEdges.map((e) => e.end));
	console.log(`# entry points (no inbound): ${[...ids].filter((n) => !incoming.has(n)).sort().join(", ") || "none"}`);
	console.log(`# terminals (no outbound):   ${[...ids].filter((n) => !outgoing.has(n)).sort().join(", ") || "none"}`);

	const isolated = (vertices ? [...(vertices.keys ? vertices.keys() : Object.keys(vertices))] : []).filter((n) => !ids.has(n));
	if (isolated.length) console.log(`# ISOLATED (unconnected):    ${isolated.sort().join(", ")}`);
}

for (const g of db.getSubGraphs?.() ?? []) {
	console.log(`# subgraph ${g.id}${g.title ? ` "${g.title}"` : ""}: ${(g.nodes ?? []).join(", ") || "(empty)"}`);
}
console.log("#");

// -------------------------------------------------------------------- output

const renderOpts = {};
if (opts.theme) Object.assign(renderOpts, THEMES[opts.theme]);
if (opts.width) renderOpts.width = opts.width;

if (opts.ascii) {
	try {
		console.log(renderMermaidASCII(source));
	} catch (e) {
		die(`ASCII render failed: ${e.message}`, 2);
	}
}

if (opts.svg) {
	try {
		writeFileSync(opts.svg, renderMermaidSVG(source, renderOpts));
		console.log(`# wrote ${opts.svg}`);
	} catch (e) {
		die(`SVG render failed: ${e.message}`, 2);
	}
}

if (opts.png) {
	const mmdc = spawnSync("mmdc", ["-i", input, "-o", opts.png], { encoding: "utf8" });
	if (mmdc.error || mmdc.status !== 0) {
		console.error("# PNG skipped: mmdc not on PATH (npm i -g @mermaid-js/mermaid-cli) or it failed:");
		console.error((mmdc.stderr || mmdc.error?.message || "").trim().split("\n").slice(0, 3).join("\n"));
	} else {
		console.log(`# wrote ${opts.png}`);
	}
}
