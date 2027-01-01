# Acceptance gap (moxml-ts#1, slice 2)

The acceptance baseline is the faces the legacy Opal surface pinned:
parse, XPath, serialize, builder, entities. The package binds two
wasm tiers: the **engine** (leptris-ts, pinned in
`scripts/fetch-wasm.sh` for parse/nodes/XPath/builder/serialize/HTML),
and the **model faces** (moxml-rs wasm bundle, pinned in the same
script) for the pure-logic model — one implementation of the model,
bound per language, never re-ported.

## Engine-tier faces (leptris-ts)

| served | face |
|---|---|
| yes | parse to document, root name, node handles (`Node`: name/text/kind/children in document order) |
| yes | serialize round-trip (namespaces, CDATA, comments, PIs) |
| yes | builder (`createElement`/`createText`/`addChild`/`setAttribute`/`setRoot` — the placeholder root is replaced) |
| yes | XPath 1.0 — string-value (`xpath`), count (`xpathCount`), and the FULL typed result (`xpathTyped`: nodeset/boolean/number/string) |
| yes | XSD validation (`compileXsd` + `Schema.validate` — compile and validate expose together; no half-faces) |

**The Opal acceptance baseline is covered.** Phase 4 (deleting the
Opal surface from moxml/moxml-ruby) is unblocked pending owner sign-off.

## Model-tier faces (moxml-rs wasm bundle)

| served | face |
|---|---|
| yes | builtin lexical table (`validLexical`, `lexicalNames`) |
| yes | XSD-regex translation to the JS dialect (`translateRegexJs` — compile with `u`, test through the JS engine) |
| yes | wildcard admission + exclusion (`WildcardFace`) |
| yes | entity registry (`RegistryFace`) |
| yes | parser safety policy (`DocumentFace.parse_with_options` — `parse(xml, { allowDoctype, maxEntityExpansion, maxDepth })`) |

The conformance runner (`test/conformance.test.ts`) drives **every
row of all four families** of the vendored dataset (fetched at the
moxml-rs pin) through these faces — 0 divergences; missing rows are
failures.

## Capability matrix — explicit unsupported decisions

The runtime capability report (`src/capabilities.ts`, asserted by
`test/parity.test.ts`) reports the 24 model capability keys. The `false` cells below
are **explicit decisions**, not unexplained gaps (`moxml/moxml-ruby#983`):

| Capability | Decision | Rationale |
|---|---|---|
| `xpath2` | Not supported (intentional) | XPath 2.0/3.1 is the Ruby reference lane by design (`moxml/moxml-ruby#897`); this package serves XPath 1.0 through leptris-ts. |
| `relaxng` | Not exported | RELAX NG validation is a native-engine lane; the shipped WASM bundles do not export the schemas/validation objects. Use the native Rust/Python/Ruby runtime or MCP/CLI. |
| `schematron` | Not exported | ISO Schematron is a native-engine lane (XPath 2.0/3.1) not available in the WASM bundle. |
| `xslt` | Not exported | XSLT transform is a native-engine lane: the libleptris XSLT C sources are compiled into the wasm engine bundles, but neither the leptris-ts wasm bridge nor `moxml-rs`'s native-only `xslt` module exports a wasm wrapper. `src/xslt.ts` exposes the cross-runtime API surface (`Stylesheet`, `xsltTransform`, `xsltCapabilities`, deterministic `ExtensionFunctionTable` validation) and rejects with `XsltUnsupportedError` rather than simulating output. Use the native runtimes. Upstream route: arrolio/arrolio-rs#219 (open) reaches wasm XSLT by calling `leptris::xslt` (`Stylesheet::compile` / `apply_string_with_params`, leptris 1.10.40, libleptris v1.10.37) directly and exporting `xslt_transform` / `render_xslt_pdf*`, while `moxml-rs` still cfg-excludes XSLT on wasm; moxml-ts stays unsupported until the pinned bundles export a wasm XSLT face (#81 stays open). Tracked by moxml/moxml-ts#81 / moxml/moxml-rs#111; blockers leptris/leptris#2693 (wasm XSLT exports), #2691 (streaming) and #2692 (schema-aware). |
| `streaming` | Not supported | Bounded-memory streaming C14N/digest needs the native IO pipeline; browser/Node WASM string APIs are not a streaming substrate. Use native bindings. |
| `signature` | Not exported | XML Signature/XML Encryption/XAdES live in the native moxml-rs signature module (non-WASM crypto dependencies) and are not bridged into WASM. |
| `source_spans` | Not exported | Node/attribute byte spans are not exposed by the shipped WASM engine tier; use native moxml-rs/moxml-py/moxml-ruby. |
| `recover_diagnostics` | Not exported | Recover-mode parse diagnostics (`Document.parse_diagnostics`) exist in moxml-rs and moxml-py; `DocumentFace.parse_with_options` exports policy options only. |
| `unified` | Deferred | The unified five-format model (`moxml-rs::unified`) is not exported by the WASM bundle; the TS package serves dedicated YAML/JSON/TOML format faces instead. |

These decisions are also recorded in the generated capability-matrix
rationales in `moxml/moxml-testsuite`; changing a decision requires
updating this table, `src/capabilities.ts`, `test/parity.test.ts` and the
matrix probes together.

## Format faces (moxml-ts#80)

The format faces over the engine wasm are covered by
`test/formats.test.ts` and enumerated by `formatFaces()`:

| served | face |
|---|---|
| yes | strict RFC 8259 `parseJson` (with `rejectDuplicateKeys`), engine `serializeJson` |
| yes | `validateFormat` / `isValidFormat` diagnostics (duplicate keys, JSON Schema 2020-12) |
| yes | `JsonSchema` (compile once, validate many) |
| yes | CBOR `parseCbor` / `parseCborAll` / `serializeCbor` / `serializeCborAll` (canonical encode by default) |
| yes | YAML event stream (`parseYamlEvents`) and streaming document walk (`eachYamlDocument`, `parseYamlAllAsync`, `parseYamlAsync`) |
| yes | TOML document model (`TomlDocument`: key-path lookup, sourcemap/spans, format-preserving edits), `validateToml`, `TomlSchema` |
| yes | `engineVersions()` from the engine bindings |

Blocked here (never shimmed), with the owning issue in `formatFaces()`:
JSON Lines (moxml-rs#107, native-only in 0.1.28), JSON-LD and RDF
(leptris/reptirs#1–#2), package/ZIP (leptris/leptris#2689), SHACL/ShEx
(leptris/reptirs#3), schema introspection / Schematron / XSLT
(moxml-rs#110–#111: native-only in 0.1.28, no wasm export), engine
selection registry (moxml-rs#106: native-only in 0.1.28). The model
wasm bundle is pinned at moxml-rs v0.1.28.

`engineVersions()` reads the engine bindings; the moxml-rs
`moxml::engine_registry` report and capability manifests are
native-only (Rust/Python runtimes).
