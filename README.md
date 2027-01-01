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

The format faces are asserted in the cross-runtime identity corpus
(`test/identity.test.ts`, families `yaml`, `json` and `toml`, vendored
at `test/data/identity-corpus.json`). `parseJson` is strict RFC 8259
through the engine's strict-JSON door (YAML flow syntax is refused,
matching moxml-rs and moxml-py); `parseYaml` still materializes aliases
as `null` — the anchor/alias/tag/marker document model is the event
stream (`parseYamlEvents`), which preserves them.

### Format faces beyond the core wrappers (moxml-ts#80)

The engine wasm owns the format algorithms; these faces shape values
and errors only. Every parse failure is a `ParseError` carrying the
1-based `line`/`column` and byte `offset` the engine reported.

| Face | API |
|---|---|
| Strict JSON | `parseJson(input, { rejectDuplicateKeys? })`, `serializeJson(value, { pretty?, indent? })` |
| Format diagnostics | `validateFormat(input, { schema? \| jsonSchema? })`, `isValidFormat` |
| JSON Schema 2020-12 | `compileJsonSchema(schema)` → `JsonSchema` (`.validate`, `.isValid`, `.dispose`), `validateJsonSchema` |
| CBOR (RFC 8949) | `parseCbor` / `parseCborAll` (strict decode option), `serializeCbor` / `serializeCborAll` (canonical by default) |
| YAML document model | `parseYamlEvents(input)` — document markers, anchors/aliases, tags, styles, marks |
| YAML streaming | `eachYamlDocument(input)` (tolerant, one item per document), `parseYamlAllAsync`, `parseYamlAsync` |
| TOML document model | `parseTomlDocument(source, { strictToml10?, exact? })` → `TomlDocument` (`.get(path)`, `.span(path)`, `.sourcemap()`, `.dump()`, `.emitPreserving()`, `.setValue` / `.tableSet` / `.tableRemove` / `.arrayAppend` / `.renameKey` / `.removeTable`) |
| TOML diagnostics | `validateToml(source, options?)` |
| TOML ↔ JSON Schema | `compileTomlSchema(schema)` → `TomlSchema` (`.validate(toml)`, `.isValid(toml)`, `.dispose()`) |
| Engine introspection | `engineVersions()`, `formatFaces()` |

`formatFaces()` is the machine-readable inventory of served faces and
blocked faces with the owning issue (never shimmed here):

| Blocked face | Owning issue |
|---|---|
| JSON Lines multi-document stream | moxml/moxml-rs#107 (native-only in moxml-rs 0.1.30; not exported in the wasm bundle) |
| JSON-LD 1.1/1.2 processor | leptris/reptirs#2 |
| RDF dataset face | leptris/reptirs#1 |
| Package face (ZIP/OOXML/ODF/EPUB) | leptris/leptris#2689 |
| SHACL/ShEx | leptris/reptirs#3 |
| XSD/schema introspection, Schematron | moxml/moxml-rs#110 (native-only; no wasm export) |
| Engine selection registry / capability manifests | moxml/moxml-rs#106 (native-only in moxml-rs 0.1.30; not exported in the wasm bundle) |
| Conformance corpus pin + report | moxml/conformance#1–#2 (no format-face vectors or corpus tag yet) |

The wasm model bundle is pinned at moxml-rs v0.1.30
(`scripts/fetch-wasm.sh`); it carries the model faces (DocumentFace,
lexical table, wildcard, entity registry, strict admission, C14N +
digest) and none of the native-only format/schema faces above.

`rejectDuplicateKeys` runs the engine's validate door (schema `"json"`)
before the strict parse and raises `FormatValidationError` carrying the
whole diagnostic report; the default keeps the last value (the
moxml-rs/moxml-py engine law). The Rust/ABI validate face that brings
the option to every runtime is moxml/moxml-rs#107.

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

## Compatibility layer: @xmldom/xmldom

An opt-in, `@xmldom/xmldom`-compatible facade lives at the
`@moxml/moxml/compat/xmldom` subpath: `DOMParser` (`text/xml`,
`application/xml`, `text/html`, `image/svg+xml`), `XMLSerializer`,
`DOMImplementation`, and the DOM Level 2 node surface over the public
moxml-ts API (leptris parses; the model serializes).

```ts
import { DOMParser, XMLSerializer } from "@moxml/moxml/compat/xmldom";

const doc = new DOMParser().parseFromString("<r><a/></r>", "application/xml");
console.log(new XMLSerializer().serializeToString(doc)); // <r><a/></r>
```

See [docs/compat/xmldom.md](docs/compat/xmldom.md) for the covered API,
the migration guide and differences.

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
(`DocumentFace.parse_with_options`), carried by the pinned bundle
(`scripts/fetch-wasm.sh`, moxml-rs v0.1.30). Every parse consults the
reference reader first: a DOCTYPE is rejected by default, the policy
verdicts carry the model's clear errors ("DOCTYPE is forbidden by the
parser policy", "element nesting depth limit exceeded", "entity expansion
limit exceeded"), and the model's well-formedness violations the engine
tier does not make — undefined entities, unbound namespace prefixes,
duplicate expanded attributes, reserved/`xmlns` bindings — are refused.
Malformed input still surfaces the engine tier's line/column error shape.
The engine tier keeps its own 1 MB amplification budget, so a
`maxEntityExpansion` above it does not raise the engine's bound.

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

## Runtime capabilities and XSD schema sets

`capabilities()` reports the faces this package serves under the
model's capability names (the same key set every runtime reports).
Engine-backed faces are descriptor-authoritative: a face answers `true`
only when the engine's capability bitset serves it AND this binding
exposes it. `engineCapabilityDescriptor()` returns the raw bitset and
descriptor version. The engine-family format faces (`yaml`, `json`,
`toml`) are reported in the same report.

```ts
import { capabilities, compileXsdSet, parse } from "@moxml/moxml";

const report = await capabilities();
// { parse: true, dom: true, xpath: true, xsd: true, xsd_set: true,
//   html: true, c14n: true, digest: true, ...; relaxng: false, ... }

const schema = await compileXsdSet({
  "schemas/note.xsd": noteXsd,
  "schemas/types.xsd": typesXsd,
});
schema.validate(await parse("<note><to>x</to></note>"));
```

`compileXsdSet` compiles a schema set (every listed document's
declarations merge into one schema; `xsd:import` / `xsd:include`
`schemaLocation`s resolve relative to the referencing document's
directory, so `"schemas/note.xsd"` with `schemaLocation="types.xsd"`
registers `"schemas/types.xsd"`). Entries may be an array of
`{ path, content }` or a `path -> content` mapping; the virtual file
registry is cleared after the compile.

## XSLT

XSLT 1.0 through 3.0 is served on the wasm engine tier: the leptris-rs
wasm bundle exports compiled stylesheets, top-level param overrides,
transform-scoped extension functions, XSLT 3.0 streaming with a chunked
result sink, and schema-aware compile/source validation. `capabilities().xslt`
and `xsltCapabilities()` report the served faces:

```ts
import { Stylesheet, xsltTransform, xsltCapabilities } from "@moxml/moxml";

xsltCapabilities();
// { transform: true, params: true, extension_functions: true,
//   result_streaming: true, record_window_streaming: false,
//   schema_aware: true }

const sheet = await Stylesheet.compile(`
  <xsl:stylesheet xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
                  xmlns:my="urn:my" exclude-result-prefixes="my" version="1.0">
    <xsl:param name="label" select="'default'"/>
    <xsl:template match="/">
      <out label="{$label}"><xsl:value-of select="my:shout(//item)"/></out>
    </xsl:template>
  </xsl:stylesheet>`);

await sheet.applyToString("<r><item>hi</item></r>", {
  params: { label: "L" },
  functions: {
    "my:shout": { arity: 1, apply: (args) => args[0]!.toUpperCase() },
  },
});
// '<out label="L">HI</out>'

// or compile-and-apply in one call
await xsltTransform("<r><item>hi</item></r>", sheetSource);
```

- `Stylesheet.compile(source, options?)` compiles a stylesheet;
  `options.baseUri`, `options.xsd11` and `options.schemas` (virtual
  schema documents, same shape as `compileXsdSet`, registered for the
  compile and cleared afterwards) serve schema-aware stylesheets and
  relative `schema-location` resolution. `Stylesheet#applyToString`
  accepts an XML string or a moxml `Document` and returns the
  serialized output; `Stylesheet#applyTo` returns a parsed `Document`
  and rejects with `XsltError` (`xslt_non_xml_output`) for non-XML
  output methods. Top-level `xsl:param` values are plain strings, bound
  as XPath string literals (the libxslt/moxml convention).
- **Extension functions** (`options.functions`) are transform-scoped
  deterministic named tables: names are an XML NCName or
  `prefix:local` QName, each entry declares an optional arity (exact
  count or `[min, max]` within 0-32) and a synchronous
  `apply(args: readonly string[]) => string` handler receiving
  stringified XPath arguments. A prefixed name resolves its prefix
  through the stylesheet's namespace declarations (or the engine's
  pre-bound `fn`/`xs`/`math`/`map`/`array`/`err` namespaces); an
  unbound prefix rejects with `xslt_extension_prefix_unbound`. A thrown
  handler exception fails the transform through the XPath error
  channel (`xsl:try` can catch it). Registrations are installed for the
  one transform and released afterwards; `validateExtensionFunctionTable`
  and `validateTransformOptions` validate the contract up front.
- **XSLT 3.0 streaming**: `Stylesheet#checkStreamable()` runs the
  static streamability check (XTSE3430 diagnostics reject with
  `xslt_not_streamable`); `Stylesheet#streamToString(xml, options)`
  transforms in streaming mode; `Stylesheet#streamToSink(xml, sink,
  options)` delivers the result as consecutive `Uint8Array` chunks. A
  sink exception aborts the transform. `options` carries
  `requireStreamable`, `outputChunk` (flush threshold, default 64 KiB)
  and `captureLimit` (default 1 MiB). Streamable stylesheets declare
  `<xsl:mode streamable="yes"/>` and use grounded expressions.
- **Schema-aware**: stylesheets with `<xsl:import-schema>` (inline
  schema or a registered `schema-location`) compile schema-aware;
  `Stylesheet#isSchemaAware()` reports it and
  `Stylesheet#validateSource(xml)` validates a document/source against
  the imported schema(s), rejecting invalid sources with
  `XsltError` (`xslt_validation_failed`).
- **Errors**: every failure is a typed `XsltError` carrying a stable
  `reason` (`xslt_compile_failed`, `xslt_transform_failed`,
  `xslt_not_streamable`, `xslt_validation_failed`,
  `xslt_non_xml_output`, `xslt_extension_prefix_unbound`).
- **Record-window streaming** (`Stylesheet#streamRecords`) is the one
  native-only XSLT face (it rides moxml's incremental streaming reader,
  absent from the wasm bundle); it rejects with `XsltUnsupportedError`
  (`reason: "record_window_streaming_unavailable"`).
  `xsltCapabilities().record_window_streaming` reports `false`.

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
| Validation findings | XSD `line`/`column`/`path`/`span`; Schematron `location`; RELAX NG `line`/`column` | XSD/RELAX NG/Schematron dicts `line`/`column`/`path` | XSD `line`/`column`/`path` where engine reports | `Schema.validate` returns string rows only |

Cross-runtime feature matrix (moxml#922):

| Face | moxml-rs | moxml-py | moxml-ruby | moxml-ts |
|---|---|---|---|---|
| XPath 1.0 evaluation | `Document::xpath` / `XPathEvaluator` | `Document.xpath` / `xpath()` | `Document#xpath` | `Document.xpath` / `xpathTyped` |
| XPath 2.0 / 3.1 lane | gap | gap | `Moxml::XPath2` (#897) | gap |
| CSS selectors | `at_css` / `css` | `Document.css` / `css_to_xpath` | `Moxml::Css` / `#at_css` | `cssToXPath` / `querySelector` |
| XSD validation | `xsd::Schema` | `XsdSchema` / `xsd_validate` | `Context#xsd` / `Moxml::XSD` | `compileXsd` / `Schema` |
| XSD schema sets | `Schema::compile_set` | `XsdSchema.from_set` / `from_file` | `Context#xsd_set` / `xsd_file` | `compileXsdSet` |
| RELAX NG | `relaxng::Schema` | `RelaxNgSchema` / `relaxng_validate` / `from_file` | `Context#relaxng` | gap (wasm export) |
| ISO Schematron | `schematron::SchematronSchema` | `SchematronSchema` / `schematron_validate` | gap | gap |
| Streaming C14N + digest | `pipeline::Pipeline` | `Streaming.canonicalize` / `Streaming.digest` | `Moxml::Streaming` (#894) | gap |
| HTML5 parse | `Document::parse_html` | `parse_html` | `Context#parse_html` | `parseHtml` (engine tier) |
| Source spans | `Document::node_span` etc. | `Document.node_span` etc. | gap (`source_spans: false`) | gap |
| Parse error positions | `Error::line_column` | `MoxmlError.line` / `.column` / `.offset` | `ParseError#line` etc. | `ParseError.line` / `.column` / `.offset` |
| Recover diagnostics | `ParseDiagnostic` | gap | `parse_diagnostics` | gap |
| Untrusted-document profile | `ParserPolicy` | `parse(..., allow_doctype, max_entity_expansion, max_depth)` | `ParsePolicy` (#896) | `parse(xml, options)` (#64/#68) |
| XML Signature | `signature::*` (#72) | `sign_xml` / `verify_signature` / `Key` | `Moxml::Signature` | gap |
| XSLT | `xslt::Stylesheet` | `Stylesheet` / `xslt_transform` | `Context#xslt` | `Stylesheet` / `xsltTransform` (params, extension functions, streaming sink, schema-aware) |
| Runtime capability report | `moxml::capabilities()` | `moxml.capabilities()` | `Adapter.capabilities` (#493) | `capabilities()` |
| Data plane rows | `Document::element_rows` | `Document.element_rows()` | row contract / `lazy_bulk_rows` | `Document.elementRows()` |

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

Comment, CDATA and processing-instruction constructors, attribute removal
and parse-error positions shipped in leptris-ts 1.6.16; the Document face
exposes `createComment`, `createCData` and `createProcessingInstruction`.

The remaining cross-runtime faces (#922) are reported `false` by
`capabilities()` until the pinned wasm bundles export them:

| Face | missing export |
|---|---|
| RELAX NG validation | leptris-ts wasm face (engine bit served, binding not bridged) |
| ISO Schematron | leptris-ts / moxml-ts wasm face (engine is native-only in moxml-rs) |
| Streaming C14N / digest | streaming pipeline face (moxml-rs pipeline is native-only) |
| XML Signature | moxml-rs signature is native-only (not in the wasm bundle) |
| Node source spans | leptris-ts `WasmNode` / `WasmDocument` expose no byte offsets or spans |
| Recover diagnostics | no WASM parse-diagnostics accessor |
| XSD/schema introspection | no wasm export from the leptris-rs bundle (moxml-rs#110) |
| JSONL, JSON-LD, RDF, package faces | engine tier does not expose them (moxml-rs#107–#109) |

The format-face blockers are reported programmatically by
`formatFaces()`; see "Format faces beyond the core wrappers" above.
