// Format faces over the engine bindings (moxml-ts#80): the strict
// JSON validation/JSON Schema 2020-12 face, CBOR (RFC 8949), the YAML
// document event stream and streaming document walks, and the TOML
// document model with source spans, format-preserving edits and the
// TOML↔JSON Schema mapping. Every face is a thin binding over the
// engine wasm exports (yeptris-ts, teptris-ts) — the engine owns the
// format algorithms; this module shapes values and errors only.
//
// Blockers (recorded in `formatFaces()`): JSON-LD/RDF (reptirs),
// package/ZIP (ziptris), JSON Lines and default duplicate-key
// rejection (moxml-rs#107), canonical CBOR in the native runtimes
// (moxml-rs#108), engine selection registry (moxml-rs#106).
import { ParseError } from "./document.js";
import { loadLeptrisEngine, loadTeptrisEngine, loadYeptrisEngine } from "./engines.js";
import {
  formatParseError,
  toFormatDiagnostic,
  type FormatDiagnostic,
} from "./format-errors.js";
import type { Diagnostic, Schema as NativeJsonSchema, ValidateOptions, YamlEvent } from "yeptris";
import type {
  Schema as NativeTomlSchema,
  SchemaViolation,
  TeptrisApi,
  TeptrisDiagnostic,
  TeptrisDoc,
  TeptrisSpan,
  TomlTable,
} from "teptris";
import type { StreamSource, EachDocumentOptions } from "yeptris";

export type { FormatDiagnostic } from "./format-errors.js";
export { FormatValidationError } from "./format-errors.js";
export type { TeptrisSpan as TomlSpan, TeptrisDiagnostic as TomlDiagnostic } from "teptris";
export type { YamlEvent } from "yeptris";

// -- Format validation (YAML core/json family walk + JSON Schema) --------

/** Options for `validateFormat`/`isValidFormat` (the engine's validate
 * door): `schema: "core"` runs the YAML 1.2 core-schema family walk
 * (tag consistency, canonical-form key uniqueness — `duplicateKey`),
 * `schema: "json"` runs the spec 10.2 JSON productions (every plain
 * scalar a JSON type, string mapping keys, duplicate keys);
 * `jsonSchema` validates against a JSON Schema 2020-12 document
 * (object or JSON/YAML text). The two doors are alternatives. */
export interface ValidateFormatOptions {
  schema?: "core" | "json";
  jsonSchema?: object | string;
}

function validateOptions(options: ValidateFormatOptions | undefined): ValidateOptions {
  if (options === undefined) return {};
  if (typeof options !== "object" || options === null) {
    throw new TypeError("validateFormat options must be an object");
  }
  for (const key of Object.keys(options)) {
    if (key !== "schema" && key !== "jsonSchema") {
      throw new TypeError(`validateFormat option "${key}" is not supported`);
    }
  }
  const { schema, jsonSchema } = options;
  if (schema !== undefined && schema !== "core" && schema !== "json") {
    throw new TypeError('validateFormat option schema must be "core" or "json"');
  }
  if (schema !== undefined && jsonSchema !== undefined) {
    throw new TypeError("validateFormat options: schema and jsonSchema are alternatives");
  }
  if (
    jsonSchema !== undefined &&
    typeof jsonSchema !== "string" &&
    (typeof jsonSchema !== "object" || jsonSchema === null)
  ) {
    throw new TypeError("validateFormat option jsonSchema must be an object or string");
  }
  if (schema !== undefined) return { schema };
  if (jsonSchema !== undefined) return { jsonSchema };
  return {};
}

/** The whole validation report for a YAML/JSON stream: every diagnostic
 * in engine order, `[]` when valid. Includes `duplicateKey` rows for
 * repeated mapping keys (`keyword: "duplicateKey"`, with the offending
 * key's position). Throws ParseError when the stream does not parse. */
export async function validateFormat(
  input: string,
  options?: ValidateFormatOptions,
): Promise<FormatDiagnostic[]> {
  const yeptris = await loadYeptrisEngine();
  let diagnostics: Diagnostic[];
  try {
    diagnostics = await yeptris.validate(input, validateOptions(options));
  } catch (err) {
    throw formatParseError(err);
  }
  return diagnostics.map((row) => toFormatDiagnostic(row));
}

/** True when `validateFormat` answers no diagnostics. */
export async function isValidFormat(
  input: string,
  options?: ValidateFormatOptions,
): Promise<boolean> {
  const yeptris = await loadYeptrisEngine();
  try {
    return await yeptris.isValid(input, validateOptions(options));
  } catch (err) {
    throw formatParseError(err);
  }
}

// -- JSON Schema 2020-12 ---------------------------------------------------

/** A compiled JSON Schema (draft 2020-12 practical subset): compile
 * once, validate many (yeptris `Schema`). Instances are YAML/JSON text
 * (JSON is YAML flow) or a JSON-serializable value. */
export class JsonSchema {
  constructor(private readonly native: NativeJsonSchema) {}

  /** Every diagnostic for the instance (`[]` = valid): the failed JSON
   * Schema keyword, the instance path/pointer, the message and the
   * offending node's position. Throws ParseError when the instance does
   * not parse. */
  validate(instance: string | unknown): FormatDiagnostic[] {
    const text = typeof instance === "string" ? instance : JSON.stringify(instance);
    if (text === undefined) {
      throw new TypeError("JsonSchema.validate needs a JSON-serializable instance");
    }
    try {
      return this.native.validate(text).map((row) => toFormatDiagnostic(row));
    } catch (err) {
      throw formatParseError(err);
    }
  }

  /** True when the instance parses and carries no violation. */
  isValid(instance: string | unknown): boolean {
    const text = typeof instance === "string" ? instance : JSON.stringify(instance);
    if (text === undefined) return false;
    try {
      return this.native.isValid(text);
    } catch {
      return false;
    }
  }

  dispose(): void {
    this.native.free();
  }
}

/** Compiles a JSON Schema document (object or JSON/YAML text) into a
 * reusable `JsonSchema` handle. Throws ParseError for bytes that do not
 * parse or a schema the engine refuses. */
export async function compileJsonSchema(schema: object | string): Promise<JsonSchema> {
  const yeptris = await loadYeptrisEngine();
  try {
    return new JsonSchema(await yeptris.compileSchema(schema));
  } catch (err) {
    throw formatParseError(err);
  }
}

/** Compiles `schema` and validates `instance`, returning the
 * violation list (the one-call convenience form). */
export async function validateJsonSchema(
  instance: string | unknown,
  schema: object | string | JsonSchema,
): Promise<FormatDiagnostic[]> {
  if (schema instanceof JsonSchema) return schema.validate(instance);
  const compiled = await compileJsonSchema(schema);
  try {
    return compiled.validate(instance);
  } finally {
    compiled.dispose();
  }
}

// -- CBOR (RFC 8949) -------------------------------------------------------

export type CborBytes = Uint8Array | ArrayBuffer | ArrayBufferView;

/** Options for `parseCbor` / `parseCborAll`: `strict` selects the
 * engine's STRICT profile (rejects non-minimal length arguments and
 * non-text map keys). Default false. */
export interface CborLoadOptions {
  strict?: boolean;
}

/** Options for `serializeCbor` / `serializeCborAll`: `canonical`
 * (default TRUE) selects RFC 8949 §4.2.1 core deterministic encoding —
 * minimal lengths, definite lengths, preferred floats, map keys sorted
 * bytewise on their encoded forms; false keeps insertion order. */
export interface CborDumpOptions {
  canonical?: boolean;
}

/** Decodes ONE CBOR data item (RFC 8949) into a JavaScript value.
 * Input is bytes (`Uint8Array`/`Buffer`/`ArrayBuffer`/typed view) —
 * CBOR carries every byte value, so strings are refused. Malformed
 * input raises ParseError carrying the engine's byte `offset` (CBOR
 * has no line/column). */
export async function parseCbor(
  input: CborBytes,
  options?: CborLoadOptions,
): Promise<unknown> {
  const yeptris = await loadYeptrisEngine();
  try {
    return await yeptris.loadCbor(input, options);
  } catch (err) {
    throw formatParseError(err);
  }
}

/** Decodes a CBOR Sequence (RFC 8742): every concatenated data item, in
 * stream order (an empty sequence answers `[]`). */
export async function parseCborAll(
  input: CborBytes,
  options?: CborLoadOptions,
): Promise<unknown[]> {
  const yeptris = await loadYeptrisEngine();
  try {
    return await yeptris.loadCborAll(input, options);
  } catch (err) {
    throw formatParseError(err);
  }
}

/** Encodes one JSON-serializable value (or JSON text) as ONE CBOR data
 * item; answers a fresh `Uint8Array`. Canonical by default (RFC 8949
 * §4.2.1). */
export async function serializeCbor(
  value: string | unknown,
  options?: CborDumpOptions,
): Promise<Uint8Array> {
  const yeptris = await loadYeptrisEngine();
  try {
    return await yeptris.dumpCbor(value, options);
  } catch (err) {
    throw formatParseError(err);
  }
}

/** Encodes an array of values as a CBOR Sequence (the concatenation of
 * the items, each riding `serializeCbor`'s profile). */
export async function serializeCborAll(
  values: unknown[],
  options?: CborDumpOptions,
): Promise<Uint8Array> {
  const yeptris = await loadYeptrisEngine();
  try {
    return await yeptris.dumpCborAll(values, options);
  } catch (err) {
    throw formatParseError(err);
  }
}

// -- YAML document events and streaming document walks ---------------------

/** The YAML event stream (yeptris `events()`): every event of every
 * document in stream order — document markers (`type: "document-start"`
 * with `explicit: true` for a `---` marker), anchors/aliases (`anchor`,
 * `type: "alias"` value = the alias name), tags (`tag`, `tagId`),
 * scalar `style`, and 1-based start/end marks. The YAML document model
 * no-value face: `parseYaml` resolves aliases to null; the event
 * stream preserves them. Throws ParseError on malformed input. */
export async function parseYamlEvents(input: string): Promise<YamlEvent[]> {
  const yeptris = await loadYeptrisEngine();
  try {
    return await yeptris.events(input);
  } catch (err) {
    throw formatParseError(err);
  }
}

/** One step of the tolerant multi-document YAML walk (`eachYamlDocument`):
 * `document` is present exactly when the frame parsed; `error` carries
 * the failed document's own positioned ParseError, and the walk
 * continues at the next `---` marker. */
export type YamlStreamItem =
  | { document: unknown; index: number; error?: undefined }
  | { document?: undefined; index: number; error: ParseError };

/** Walks a multi-document YAML stream one document at a time,
 * tolerantly: an async generator of `{document}` or `{error}` items in
 * stream order. `input` is a string, bytes, a WHATWG ReadableStream or
 * any (async) iterable of Uint8Array/string chunks — chunked streams
 * are parsed chunk by chunk without buffering the whole stream. */
export async function* eachYamlDocument(
  input: string | StreamSource,
  options?: EachDocumentOptions,
): AsyncGenerator<YamlStreamItem, void, undefined> {
  const yeptris = await loadYeptrisEngine();
  for await (const item of yeptris.eachDocument(input, options)) {
    if (item.error !== undefined) {
      yield { index: item.index, error: formatParseError(item.error) };
    } else {
      yield { document: item.document, index: item.index };
    }
  }
}

/** Every document of a stream (string, bytes, ReadableStream or
 * chunk iterable), parsed chunk by chunk with one document buffered at
 * a time; all-or-nothing (ParseError on the first failed document). */
export async function parseYamlAllAsync(input: StreamSource): Promise<unknown[]> {
  const yeptris = await loadYeptrisEngine();
  try {
    return await yeptris.loadAllAsync(input);
  } catch (err) {
    throw formatParseError(err);
  }
}

/** The first document of a stream, releasing the stream the moment its
 * boundary is sealed (a malformed later document is never read). */
export async function parseYamlAsync(input: StreamSource): Promise<unknown> {
  const yeptris = await loadYeptrisEngine();
  try {
    return await yeptris.loadAsync(input);
  } catch (err) {
    throw formatParseError(err);
  }
}

// -- TOML document model ---------------------------------------------------

export interface TomlParseOptions {
  /** Strict TOML 1.0 grammar: reject the constructs TOML 1.1 legalized
   * (`\e`/`\xNN` escapes, optional seconds, newlines/comments/trailing
   * commas in inline tables). Default false: the TOML 1.1 superset. */
  strictToml10?: boolean;
  /** Exact numeric model: TOML integers load as BigInt across the full
   * int64 range; floats stay JS numbers (including NaN/±Infinity). */
  exact?: boolean;
}

export interface TomlDumpOptions {
  /** Exact numeric model: `bigint` emits as an integer literal and
   * `number` as a float literal even when integral. */
  exact?: boolean;
}

/** A parsed TOML document with statement source spans and
 * format-preserving edits (the teptris `loadsDoc` / `dumpDoc` /
 * `emitPreserving` face).
 *
 * The engine keeps ONE retained document slot at a time: a later
 * `loadsDoc` replaces the held document. This wrapper therefore keeps
 * the source text and re-establishes the engine document per call, so
 * two `TomlDocument` instances never invalidate each other. */
export class TomlDocument {
  private constructor(
    private readonly api: TeptrisApi,
    private source: string,
    private readonly options: TomlParseOptions,
  ) {}

  /** Parses TOML into a retained document; `options.strictToml10`
   * selects the strict TOML 1.0 grammar. A malformed source throws
   * ParseError with the engine's line/column/offset. */
  static async parse(source: string, options: TomlParseOptions = {}): Promise<TomlDocument> {
    const api = await (await loadTeptrisEngine()).init();
    try {
      api.loads(source, options);
    } catch (err) {
      throw formatParseError(err);
    }
    return new TomlDocument(api, source, options);
  }

  /** The current TOML source text (after any applied edits). */
  get text(): string {
    return this.source;
  }

  private document(): TeptrisDoc {
    return this.api.loadsDoc(this.source);
  }

  private parseError(err: unknown): ParseError {
    return formatParseError(err);
  }

  /** The value at a TOML key path (`"server.port"`, `"items.0.sku"`)
   * in the natural shapes of `loads()`; `undefined` when the path does
   * not resolve. */
  get(path: string): unknown {
    try {
      return this.document().get(path);
    } catch (err) {
      throw this.parseError(err);
    }
  }

  /** The document as a JS table (natural shapes; `exact: true` in the
   * parse options lifts the integer/float floors). */
  value(): TomlTable {
    try {
      return this.api.loads(this.source, this.options);
    } catch (err) {
      throw this.parseError(err);
    }
  }

  /** The byte span `[valueStart, valueEnd]` of the statement that
   * directly defines the node a TOML path resolves to, or `null` when
   * the path does not resolve or the node has no statement of its own
   * (inline-array/t-table members, implicit tables, `[[..]]` array
   * nodes). */
  span(path: string): [number, number] | null {
    try {
      return this.document().span(path);
    } catch (err) {
      throw this.parseError(err);
    }
  }

  /** The statement source map in source order: one entry per key/value
   * line, `[table]` / `[[array-of-tables]]` header and comment. */
  sourcemap(): TeptrisSpan[] {
    try {
      return this.document().sourcemap();
    } catch (err) {
      throw this.parseError(err);
    }
  }

  /** Canonical TOML emitted by the retained engine document (lossless
   * int/float distinction). */
  dump(): string {
    try {
      return this.api.dumpDoc(this.document());
    } catch (err) {
      throw this.parseError(err);
    }
  }

  /** The source bytes with only the edits so far rewritten (comments,
   * blank lines, formatting and CRLF endings preserved). */
  emitPreserving(): string {
    try {
      return this.document().emitPreserving();
    } catch (err) {
      throw this.parseError(err);
    }
  }

  private apply(edit: (document: TeptrisDoc) => void): this {
    const document = this.document();
    edit(document);
    this.source = document.emitPreserving();
    return this;
  }

  /** Format-preserving edit: replace the value at a TOML key path with
   * TOML value text (`"42"`, `'"s"'`, `"[1, 2]"`). */
  setValue(path: string, text: string): this {
    return this.apply((document) => document.setValue(path, text));
  }

  /** Set or insert `key` in the table a TOML path addresses (`""` is
   * the root table). */
  tableSet(path: string, key: string, text: string): this {
    return this.apply((document) => document.tableSet(path, key, text));
  }

  /** Remove `key` from the table a TOML path addresses. */
  tableRemove(path: string, key: string): this {
    return this.apply((document) => document.tableRemove(path, key));
  }

  /** Append one element (TOML value text) to the array at a path. */
  arrayAppend(path: string, text: string): this {
    return this.apply((document) => document.arrayAppend(path, text));
  }

  /** Rename `key` in place in the table a path addresses. */
  renameKey(tablePath: string, key: string, newKey: string): this {
    return this.apply((document) => document.renameKey(tablePath, key, newKey));
  }

  /** Remove a `[table]` / `[[array-of-tables]]` section and its
   * contents. */
  removeTable(path: string): this {
    return this.apply((document) => document.removeTable(path));
  }
}

/** Parses `source` into a retained TOML document (see `TomlDocument`). */
export async function parseTomlDocument(
  source: string,
  options?: TomlParseOptions,
): Promise<TomlDocument> {
  return TomlDocument.parse(source, options);
}

/** Multi-error TOML diagnostics: every error the statement-recovery
 * pass confirms, in source order (`[]` for a valid document). Each row
 * carries `status`, 1-based `line`/`column`, `message` and the byte
 * `span` `[start, end]`. */
export async function validateToml(
  source: string,
  options?: TomlParseOptions,
): Promise<TeptrisDiagnostic[]> {
  const api = await (await loadTeptrisEngine()).init();
  if (typeof source !== "string") {
    throw new TypeError("validateToml expects a TOML string");
  }
  try {
    return api.validate(source, options);
  } catch (err) {
    throw formatParseError(err);
  }
}

/** A compiled JSON Schema over TOML (the teptris 2020-12 practical
 * subset and the documented TOML↔JSON Schema mapping: tables→objects,
 * arrays-of-tables→arrays, datetimes→RFC 3339 strings). */
export class TomlSchema {
  constructor(private readonly native: NativeTomlSchema) {}

  /** Every violation for raw TOML text (`[]` = valid): `path` is the
   * materialized TOML path, `schemaPath` the schema position, `message`
   * the reason. Throws ParseError when the document does not parse. */
  validate(toml: string): SchemaViolation[] {
    try {
      return this.native.validate(toml);
    } catch (err) {
      throw formatParseError(err);
    }
  }

  /** True when the document parses and carries no violation. */
  isValid(toml: string): boolean {
    if (typeof toml !== "string") return false;
    return this.native.isValid(toml);
  }

  dispose(): void {
    this.native.free();
  }
}

/** Compiles a JSON Schema document (object or JSON text) for TOML
 * validation. Unsupported keywords and malformed JSON are refused with
 * the engine's diagnostic. */
export async function compileTomlSchema(schema: object | string): Promise<TomlSchema> {
  const api = await (await loadTeptrisEngine()).init();
  const text = typeof schema === "string" ? schema : JSON.stringify(schema);
  try {
    return new TomlSchema(api.compileSchema(text));
  } catch (err) {
    throw formatParseError(err);
  }
}

// -- Engine and format-face introspection ----------------------------------

/** The versions of the three engine bindings this package loads
 * (leptris-ts, yeptris-ts, teptris-ts), read from the engines
 * themselves. Engine selection remains a deployment decision; the
 * capability-manifest registry and `MOXML_ENGINE_*` override are
 * moxml-rs#106. */
export interface EngineVersions {
  leptris: string;
  yeptris: string;
  teptris: string;
}

export async function engineVersions(): Promise<EngineVersions> {
  const leptris = await loadLeptrisEngine();
  const yeptris = await loadYeptrisEngine();
  const teptris = await loadTeptrisEngine();
  const [leptrisVersion, yeptrisVersion, teptrisApi] = await Promise.all([
    leptris.version(),
    yeptris.version(),
    teptris.init(),
  ]);
  return {
    leptris: leptrisVersion,
    yeptris: yeptrisVersion,
    teptris: teptrisApi.engineVersion(),
  };
}

/** One format-face inventory entry: `served` is what this runtime
 * serves; `blocker` names the owning issue when false. */
export interface FormatFaceStatus {
  served: boolean;
  blocker?: string;
  note?: string;
}

/** The format-face inventory: the faces this package serves over the
 * engine bindings, and the faces that are blocked with the owning
 * issue (never shimmed here). Mirrors moxml-py's `format_faces()`. */
export function formatFaces(): Record<string, FormatFaceStatus> {
  return {
    json: {
      served: true,
      note: "strict RFC 8259 parse and engine JSON writer; duplicate keys fold to the last value",
    },
    json_duplicate_key_rejection: {
      served: true,
      note: "parseJson(input, { rejectDuplicateKeys: true }) over the engine validate door (TS engine-tier; moxml-rs#107 adds the Rust/ABI face)",
    },
    jsonl: {
      served: false,
      blocker: "moxml/moxml-rs#107",
      note: "moxml-rs 0.1.28 exposes JSON Lines natively (moxml::json::parse_lines), but the wasm bundle does not export it; the TS engine tier has no JSONL face",
    },
    yaml: {
      served: true,
      note: "YAML 1.2 parse/serialize and multi-document streams",
    },
    yaml_document_model: {
      served: true,
      note: "parseYamlEvents(): document markers, anchors/aliases, tags, styles and marks; load() aliases resolve to null",
    },
    yaml_streaming: {
      served: true,
      note: "eachYamlDocument()/parseYamlAllAsync() over chunked streams (one document buffered at a time)",
    },
    toml: {
      served: true,
      note: "TOML 1.1 parse/serialize with the optional strict TOML 1.0 grammar and exact numeric model",
    },
    toml_document_model: {
      served: true,
      note: "TomlDocument: key-path lookup, sourcemap/spans, canonical re-emit, format-preserving edits",
    },
    toml_schema: {
      served: true,
      note: "JSON Schema 2020-12 over TOML (teptris compileSchema/validate)",
    },
    cbor: {
      served: true,
      note: "RFC 8949 decode/encode, CBOR sequences, strict decode and canonical encode (default)",
    },
    cbor_canonical_encode: {
      served: true,
      note: "yeptris dumpCbor defaults canonical true (RFC 8949 §4.2.1)",
    },
    jsonschema: {
      served: true,
      note: "JSON Schema draft 2020-12 compile/validate (yeptris compileSchema/validate)",
    },
    jsonld: {
      served: false,
      blocker: "leptris/reptirs#2",
      note: "moxml-rs 0.1.28 lands the JSON-LD models and the reptirs capability (supported=false) native-only; the engine is not implemented and the face is not exported in the wasm bundle",
    },
    rdf: {
      served: false,
      blocker: "leptris/reptirs#1",
      note: "moxml-rs 0.1.28 lands the RDF dataset models and the reptirs capability (supported=false) native-only; the engine is not implemented and the face is not exported in the wasm bundle",
    },
    package: {
      served: false,
      blocker: "leptris/leptris#2689",
      note: "moxml-rs 0.1.28 lands the OPC/OOXML/ODF/EPUB models and the package capability (supported=false) native-only; no package engine exists yet and the face is not exported in the wasm bundle",
    },
    shacl: {
      served: false,
      blocker: "leptris/reptirs#3",
      note: "moxml-rs 0.1.28 lands the SHACL/ShEx models and the capability (supported=false) native-only; the engine is not implemented and the face is not exported in the wasm bundle",
    },
    schema_introspection: {
      served: false,
      blocker: "moxml/moxml-rs#110",
      note: "moxml-rs 0.1.28 lands moxml::introspection and moxml::dtd native-only; the wasm bundle does not export them and Schematron/XSLT are not bridged (moxml-rs#111)",
    },
    engine_selection_registry: {
      served: false,
      blocker: "moxml/moxml-rs#106",
      note: "moxml-rs 0.1.28 lands moxml::engine_registry (manifests, priority selection, MOXML_ENGINE_* override, ABI check) native-only; the wasm bundle does not export it; engineVersions() reports the available discovery",
    },
  };
}
