# moxml

The moxml XML processing model — TypeScript implementation.

moxml is a *correct/harmonized* XML model engine: it does not parse XML itself. Engines parse and evaluate; moxml owns the single committed answer to every semantic question — node identity and document order, namespaces, XPath 1.0 result semantics, serialization, XSD validation semantics, error shapes — so that *which engine is running* is a deployment decision, never an API decision.

## The contract

The normative contract is the moxml processing model: [`docs/_references/processing-model.adoc`](https://github.com/moxml/moxml-ruby/blob/main/docs/_references/processing-model.adoc) in moxml/moxml-ruby, pinned executable expectations in `spec/consistency/`. It is living and versioned — not a frozen interface snapshot. Every face implemented here carries mirrored conformance pins so cross-language agreement is tested, never assumed.

## Engine family interface

moxml-ts is the full TypeScript interface for the engine bindings:

- **leptris-ts** — XML/HTML (`leptris` npm package)
- **yeptris-ts** — YAML and JSON (`yeptris` npm package)
- **teptris-ts** — TOML (`teptris` npm package)

`parseJson`/`serializeJson`, `parseYaml`/`parseYamlAll`/`serializeYaml` and
`parseToml`/`serializeToml` delegate directly to those engines; the
re-exported `leptris`, `yeptris` and `teptris` namespaces expose their full
bindings.

## Scope of this package

- **Engine backend (v1, only)**: leptris-ts — the same engine everywhere, no browser-vs-Node divergence. Runs in browsers and Node.
- **Model faces mirrored from moxml-rs**: document order, error taxonomy, validation semantics, serialization contracts.
- **HTML**: WHATWG HTML parsing through the engine tier (`parseHtml`); no second parser.
- **Acceptance baseline**: the faces the legacy Opal surface pinned (parse, XPath, serialize, builder, entities) — the Opal suite's expectations become this package's acceptance tests.

Non-goals (v1): DOM / xmldom alternate backends (later, only behind the same cross-backend conformance gates).

## Install

```
npm install @moxml/moxml
```

Works in Node.js 22+, Bun, and browsers (the wasm engine is bundled in the package).

## Quick start

```ts
import { parse, canonicalizeXml } from "@moxml/moxml";

const doc = await parse('<record id="1042"><name>Ada</name></record>');
console.log(doc.rootName());             // "record"
console.log(doc.xpathCount("//record")); // 1
console.log(doc.toXml());

console.log(canonicalizeXml('<r b="2" a="1"/>')); // <r a="1" b="2"></r>
```

## Initialization

The wasm engine starts on first use, or explicitly with `initEngine()` / `initModel()`:

- **Node and Bun**: automatic. The bytes are read through `process.getBuiltinModule("fs/promises")`, so no `node:*` import appears in the module graph.
- **Browsers**: automatic. The bundler resolves the `.wasm` URL from `import.meta.url`.
- **Edge runtimes (workerd and similar)**: pass the compiled `WebAssembly.Module` to `initEngine(module)` / `initModel(module)` (module-based init, see #41).

The module graph reachable from the main entry contains no `node:*` imports, so bundling for the browser or an edge runtime never pulls in a Node builtin. `test/module-graph.test.ts` guards this.

## Roadmap

See [docs/architecture.md](docs/architecture.md) for the layered architecture and phased plan (shared across moxml, moxml-rs, moxml-ts).

## Team

Permissions mirror [moxml/moxml-ruby](https://github.com/moxml/moxml-ruby) (staff admin; developers/ci/editors push). All changes via PRs.

## Gaps that need a wasm export (not shimmed here)

These need a change in moxml-rs / leptris, so they are not faked in TypeScript.

- Parse options: `WasmParseOptions` does not expose a configurable
  max-entity-expansion cap yet; the engine enforces its default expansion
  budget (1 MB amplification, detected as an excess-amplification parse
  error), so an entity bomb is refused rather than expanding in full.

Comment, CDATA and processing-instruction constructors, attribute removal
and parse-error positions shipped in leptris-ts 1.6.16; the Document face
exposes `createComment`, `createCData` and `createProcessingInstruction`.
