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

## Parsing untrusted XML (parse policy)

`parse(xml, options?)` (and `parseLive` / `parseToDOM`) accepts the parser
safety policy — the untrusted-document profile. The defaults mirror
`ParserPolicy::default()` in moxml-rs:

| option | default | meaning |
|---|---|---|
| `allowDoctype` | `false` | accept a DOCTYPE with an internal subset; external entities, external DTD subsets and parameter entities are always rejected |
| `maxEntityExpansion` | `1 << 20` (1 MiB) | cap on total bytes produced by entity expansion; exceeding it is a parse error |
| `maxDepth` | `256` | cap on element nesting levels, root included |

```ts
const doc = await parse("<r><a/></r>", { maxDepth: 8 });
const dtd = await parse(
  '<!DOCTYPE r [<!ENTITY e "hi">]><r>&e;</r>',
  { allowDoctype: true },
);
```

The policy is enforced by the moxml-rs wasm model face
(`DocumentFace.parse_with_options`). The bundle pinned in
`scripts/fetch-wasm.sh` (v0.1.17) predates that export; until the pin rides
the moxml-rs wasm release that carries it:

- `maxDepth` is enforced by the engine tier (`WasmParseOptions.max_depth`,
  default 256); the engine counts open elements, so an empty leaf at the
  boundary is not counted (`<a><b/></a>` passes `maxDepth: 1`) until the
  policy face is present;
- an explicit `allowDoctype` or `maxEntityExpansion` throws
  `ParsePolicyUnavailableError` instead of being silently dropped;
- an entity bomb is still refused by the engine's default 1 MB expansion
  budget, and the DOCTYPE itself is not rejected yet.

Once the policy face is present, every parse consults the reference reader
first: a DOCTYPE is rejected by default, the policy verdicts carry the
model's clear errors ("DOCTYPE is forbidden by the parser policy",
"element nesting depth limit exceeded", "entity expansion limit
exceeded"), and the model's well-formedness violations the engine tier
does not make — undefined entities, unbound namespace prefixes, duplicate
expanded attributes, reserved/`xmlns` bindings — are refused. Malformed
input still surfaces the engine tier's line/column error shape. The
engine tier keeps its own 1 MB amplification budget, so a `maxEntityExpansion`
above it does not raise the engine's bound.

### Attack corpus

`test/attack-corpus.test.ts` drives every row of the vendored
untrusted-document attack corpus (`test/data/attack-corpus.json`,
mirrored from `moxml/moxml-testsuite`) through `parse(xml, options)` and
asserts the required decision and reason code. While the pinned bundle
predates the policy face, the policy-dependent rows are skipped and the
engine-tier rows and default bomb bounds still run. Two rows are pinned
as documented moxml-ts divergences:

- `huge-attribute-count`: moxml-ts refuses an element past its
  255-attribute representation limit (`AttributeLimitError`) before the
  engine parse (the corpus note acknowledges a tighter per-element
  attribute limit);
- `malformed-encoding-utf8`: `parse` takes a JavaScript string, so
  invalid UTF-8 bytes are rejected at the JS UTF-8 boundary and never
  reach the parser.

## Initialization

The wasm engine starts on first use, or explicitly with `initEngine()` / `initModel()`:

- **Node and Bun**: automatic. The bytes are read through `process.getBuiltinModule("fs/promises")`, so no `node:*` import appears in the module graph.
- **Browsers**: automatic. The bundler resolves the `.wasm` URL from `import.meta.url`.
- **Edge runtimes (workerd and similar)**: pass the compiled `WebAssembly.Module` to `initEngine(module)` / `initModel(module)` (module-based init, see #41).

The module graph reachable from the main entry contains no `node:*` imports, so bundling for the browser or an edge runtime never pulls in a Node builtin. `test/module-graph.test.ts` guards this.

## Supply chain

- Releases publish to npm with OIDC provenance (`.github/workflows/publish.yml`, `id-token: write`, npm >= 11.5.1; no `_authToken`).
- `.github/workflows/sbom.yml` generates a CycloneDX SBOM (`sbom.cdx.json`, Syft) weekly, on demand and on releases, uploads it as the `sbom-cyclonedx` workflow artifact and attaches it to GitHub releases.
- `.github/workflows/scorecard.yml` runs OpenSSF Scorecard weekly and on default-branch pushes, publishes results to [api.scorecard.dev](https://scorecard.dev/viewer/?uri=github.com/moxml/moxml-ts) and uploads SARIF to GitHub code scanning.
- The full supply-chain story and reporting policy are in [moxml/moxml-ruby SECURITY.md](https://github.com/moxml/moxml-ruby/blob/main/SECURITY.md).

## Source spans and diagnostics

`parse()` throws a named `ParseError` for malformed input; the
position fields are populated from the engine's structured parse error
(leptris-ts ≥ 1.6.16). `line` and `column` are 1-based and `column`
counts Unicode scalar values (the engine's byte column is converted);
`offset` is the byte offset in the UTF-8 encoding of the source. Fields
the engine could not report stay `undefined`.

```ts
import { parse, ParseError } from "@moxml/moxml";

try {
  await parse("<a>\n  <b>\n</a>");
} catch (err) {
  if (err instanceof ParseError) {
    console.log(err.line, err.column, err.offset); // 3 5 14
  }
}
```

Cross-runtime capability matrix (1-based line/column; byte spans are
half-open ranges into the bytes passed to the parser):

| Location face | moxml-rs | moxml-py | moxml-ruby | moxml-ts |
|---|---|---|---|---|
| Parse error line/column | `Error::line_column(source)` | `MoxmlError.line` / `.column` | `ParseError#line` / `#column` where engine reports | `ParseError.line` / `.column` |
| Parse error byte offset | `Error::offset()` | `MoxmlError.offset` | `ParseError#offset` where engine reports | `ParseError.offset` |
| Recover diagnostics | `ParseDiagnostic.line` / `.column` | — | `parse_diagnostics` entries with `:line` / `:column` where engine reports | — |
| Node full byte spans | `Document::node_span` / `node_source_span` / `attribute_spans`; `ElementRow.span` | `Document.node_span` / `node_source_span` / `attribute_spans`; `element_rows()` `span` / `attribute_spans` | `Node#source_span` nil (`source_spans: false` capability gate) | not exposed |
| Node start byte offset | `Document::start_tag_span` | `Document.start_tag_span` | `Node#byte_offset` (leptris only) | not exposed |
| Validation findings | XSD `line`/`column`/`path`/`span`; Schematron `location`; RELAX NG `line`/`column` | XSD/RELAX NG dicts `line`/`column`/`path` | XSD `line`/`column`/`path` where engine reports | `Schema.validate` returns string rows only |

Gaps on this tier (not shimmed here — the vendored leptris-ts
`WasmDocument` / `WasmNode` faces expose no node offsets, lines or byte
spans, and `WasmSchema.last_errors()` returns strings without
structured positions): node-level spans, `Node` line numbers, and
structured XSD finding positions are unavailable; parse-error positions
are the implemented location face.

## Roadmap

See [docs/architecture.md](docs/architecture.md) for the layered architecture and phased plan (shared across moxml, moxml-rs, moxml-ts).

## Team

Permissions mirror [moxml/moxml-ruby](https://github.com/moxml/moxml-ruby) (staff admin; developers/ci/editors push). All changes via PRs.

## Gaps that need a wasm export (not shimmed here)

These need a change in moxml-rs / leptris, so they are not faked in TypeScript.

- Parse options: the moxml-rs wasm bundle exports the parser policy
  (`DocumentFace.parse_with_options`) in the release after the pinned
  v0.1.17 bundle; moxml-ts wires `parse(xml, options?)` to it (see
  Parsing untrusted XML). Until the pin rides that release, an explicit
  `allowDoctype` / `maxEntityExpansion` is refused loudly and the engine's
  default 1 MB expansion budget bounds an entity bomb; `maxDepth` already
  works through the engine tier.

Comment, CDATA and processing-instruction constructors, attribute removal
and parse-error positions shipped in leptris-ts 1.6.16; the Document face
exposes `createComment`, `createCData` and `createProcessingInstruction`.
