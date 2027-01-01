// The XSLT face: compile/apply, top-level params, transform-scoped
// extension functions, XSLT 3.0 streaming with a chunked output sink,
// and schema-aware compile/source validation — served by the wasm
// engine tier (leptris-rs wasmface XSLT exports).

import {
  WasmDocument,
  WasmStylesheet,
  WasmXsltCompileOptions,
  WasmXsltStreamOptions,
  clear_registered_files,
  compile_xslt,
  compile_xslt_with_options,
  register_file,
} from "../vendor/leptris-ts/leptris.js";
import { Document, Node, parse } from "./document.js";
import { engine } from "./engine.js";
import type { SchemaSetInput } from "./xsd.js";

/** Maximum argument count accepted by the engine's extension function
 * face (the C registration face fixes the range at 0-32). */
export const XSLT_MAX_ARITY = 32;

/** A typed XSLT failure. `reason` is a stable code (`xslt_compile_failed`,
 * `xslt_transform_failed`, `xslt_not_streamable`, `xslt_validation_failed`,
 * `xslt_non_xml_output`, `xslt_extension_prefix_unbound`). */
export class XsltError extends Error {
  readonly reason: string;

  constructor(message: string, reason = "xslt_error", options?: { cause?: unknown }) {
    super(message, options);
    this.name = "XsltError";
    this.reason = reason;
  }
}

/** The typed unsupported signal for the one XSLT face the wasm tier does
 * not serve: record-window streaming (a moxml-level streaming reader
 * facility, native-only). Result-tree streaming is served through
 * {@link Stylesheet.streamToString} / {@link Stylesheet.streamToSink}. */
export class XsltUnsupportedError extends XsltError {
  override readonly reason = "record_window_streaming_unavailable";

  constructor(
    message = "XSLT record-window streaming is not available in this wasm build: it requires the native moxml streaming reader (moxml-rs / moxml-ruby). Use Stylesheet.streamToString / streamToSink for result-streaming transforms, or a native runtime for record windows.",
  ) {
    super(message, "record_window_streaming_unavailable");
    this.name = "XsltUnsupportedError";
  }
}

/** Declared arity of an extension function: an exact count, or an
 * inclusive `[min, max]` range (0 through XSLT_MAX_ARITY). Omitted
 * means any arity in 0-32. */
export type ExtensionArity = number | readonly [min: number, max: number];

/** One deterministic named extension function. `apply` receives the
 * stringified XPath arguments and returns the string result; throwing
 * fails the transform with the thrown message. */
export interface ExtensionFunctionSpec {
  readonly arity?: ExtensionArity;
  readonly apply: (args: readonly string[]) => string;
}

/** A named function table: function name (XML NCName or `prefix:local`
 * QName) to declaration. */
export type ExtensionFunctionTable = Readonly<Record<string, ExtensionFunctionSpec>>;

/** Options for one XSLT transform: top-level stylesheet parameters and
 * deterministic extension functions. */
export interface TransformOptions {
  readonly params?: Readonly<Record<string, string>>;
  readonly functions?: ExtensionFunctionTable;
}

/** Options for {@link Stylesheet.compile}. */
export interface XsltCompileOptions {
  /** Base URI for relative `schema-location` resolution (schema-aware
   * stylesheets and `xsl:import`/`include`). */
  readonly baseUri?: string;
  /** Compile imported schemas with the XSD 1.1 dialect. */
  readonly xsd11?: boolean;
  /** Schema documents registered under their virtual paths for the
   * compile (same shape as `compileXsdSet`); cleared after the compile. */
  readonly schemas?: SchemaSetInput;
}

/** Options for streaming XSLT 3.0 transforms. */
export interface XsltStreamOptions {
  /** Fail unless some `xsl:mode` declares `streamable="yes"`. */
  readonly requireStreamable?: boolean;
  /** Output sink flush threshold in bytes (0 = engine default 64 KiB). */
  readonly outputChunk?: number;
  /** Materialized-subtree capture limit in bytes (0 = engine default
   * 1 MiB). */
  readonly captureLimit?: number;
}

/** The XSLT capabilities this runtime serves. */
export interface XsltCapabilities {
  transform: boolean;
  params: boolean;
  extension_functions: boolean;
  result_streaming: boolean;
  record_window_streaming: boolean;
  schema_aware: boolean;
}

/** Reports the XSLT capabilities of this runtime. Never throws. */
export function xsltCapabilities(): XsltCapabilities {
  return {
    transform: true,
    params: true,
    extension_functions: true,
    result_streaming: true,
    record_window_streaming: false,
    schema_aware: true,
  };
}

function validNcName(name: string): boolean {
  return /^[_\p{L}][_\p{L}\p{N}.\-]*$/u.test(name);
}

function validFunctionName(name: string): boolean {
  const parts = name.split(":");
  if (parts.length === 1) return validNcName(parts[0] ?? "");
  if (parts.length === 2) {
    return validNcName(parts[0] ?? "") && validNcName(parts[1] ?? "");
  }
  return false;
}

function checkArity(name: string, arity: ExtensionArity | undefined): void {
  if (arity === undefined) return;
  if (typeof arity === "number") {
    if (!Number.isInteger(arity) || arity < 0 || arity > XSLT_MAX_ARITY) {
      throw new RangeError(
        `extension function ${JSON.stringify(name)} arity must be an integer between 0 and ${XSLT_MAX_ARITY}`,
      );
    }
    return;
  }
  if (!Array.isArray(arity) || arity.length !== 2) {
    throw new TypeError(
      `extension function ${JSON.stringify(name)} arity must be an integer or a [min, max] pair`,
    );
  }
  const [min, max] = arity as readonly [number, number];
  if (
    !Number.isInteger(min) ||
    !Number.isInteger(max) ||
    min < 0 ||
    max > XSLT_MAX_ARITY ||
    min > max
  ) {
    throw new RangeError(
      `extension function ${JSON.stringify(name)} arity range must satisfy 0 <= min <= max <= ${XSLT_MAX_ARITY}`,
    );
  }
}

/** Validates a named extension function table against the cross-runtime
 * registration contract (XML NCName / `prefix:local` names, synchronous
 * `apply`, arity in 0-32). Returns the table unchanged; throws
 * `TypeError` / `RangeError` on an invalid declaration. */
export function validateExtensionFunctionTable(table: ExtensionFunctionTable): ExtensionFunctionTable {
  if (table === null || typeof table !== "object" || Array.isArray(table)) {
    throw new TypeError(
      "extension function table must be a mapping of function name to specification",
    );
  }
  for (const [name, spec] of Object.entries(table)) {
    if (!validFunctionName(name)) {
      throw new TypeError(
        `invalid extension function name ${JSON.stringify(name)}: must be an XML NCName or prefix:local QName`,
      );
    }
    if (spec === null || typeof spec !== "object") {
      throw new TypeError(
        `extension function ${JSON.stringify(name)} must be an object with apply(args)`,
      );
    }
    if (typeof spec.apply !== "function") {
      throw new TypeError(
        `extension function ${JSON.stringify(name)} must provide an apply(args) function`,
      );
    }
    checkArity(name, spec.arity);
  }
  return table;
}

/** Validates transform options using the same contract as the native
 * runtimes (string parameter values; deterministic extension table). */
export function validateTransformOptions(options: TransformOptions | undefined): void {
  if (options === undefined) return;
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("transform options must be an object");
  }
  if (options.params !== undefined) {
    if (
      options.params === null ||
      typeof options.params !== "object" ||
      Array.isArray(options.params)
    ) {
      throw new TypeError(
        "options.params must be a mapping of parameter name to string value",
      );
    }
    for (const [name, value] of Object.entries(options.params)) {
      if (typeof value !== "string") {
        throw new TypeError(`parameter ${JSON.stringify(name)} must be a string`);
      }
    }
  }
  if (options.functions !== undefined) {
    validateExtensionFunctionTable(options.functions);
  }
}

function validateCompileOptions(options: XsltCompileOptions | undefined): {
  baseUri?: string;
  xsd11: boolean;
  schemas?: Array<[string, string]>;
} {
  if (options === undefined) return { xsd11: false };
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("compile options must be an object");
  }
  let baseUri: string | undefined;
  if (options.baseUri !== undefined) {
    if (typeof options.baseUri !== "string") {
      throw new TypeError("compile options: baseUri must be a string");
    }
    baseUri = options.baseUri;
  }
  let xsd11 = false;
  if (options.xsd11 !== undefined) {
    if (typeof options.xsd11 !== "boolean") {
      throw new TypeError("compile options: xsd11 must be a boolean");
    }
    xsd11 = options.xsd11;
  }
  let schemas: Array<[string, string]> | undefined;
  if (options.schemas !== undefined) {
    const entries: Array<[string, string]> = Array.isArray(options.schemas)
      ? options.schemas.map((entry) => {
          if (
            entry === null ||
            typeof entry !== "object" ||
            typeof entry.path !== "string" ||
            typeof entry.content !== "string"
          ) {
            throw new TypeError("compile options: schemas entries need string path and content");
          }
          return [entry.path, entry.content];
        })
      : Object.entries(options.schemas);
    for (const [path, content] of entries) {
      if (typeof content !== "string") {
        throw new TypeError(`compile options: schema ${JSON.stringify(path)} content must be a string`);
      }
    }
    if (entries.length > 0) schemas = entries;
  }
  return { baseUri, xsd11, schemas };
}

function validateStreamOptions(options: XsltStreamOptions | undefined): {
  requireStreamable: boolean;
  outputChunk: number;
  captureLimit: number;
} {
  if (options === undefined) {
    return { requireStreamable: false, outputChunk: 0, captureLimit: 0 };
  }
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("stream options must be an object");
  }
  let requireStreamable = false;
  if (options.requireStreamable !== undefined) {
    if (typeof options.requireStreamable !== "boolean") {
      throw new TypeError("stream options: requireStreamable must be a boolean");
    }
    requireStreamable = options.requireStreamable;
  }
  const readSize = (name: string, value: unknown): number => {
    if (value === undefined) return 0;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 0xffffffff) {
      throw new TypeError(`stream options: ${name} must be a non-negative integer`);
    }
    return value;
  };
  return {
    requireStreamable,
    outputChunk: readSize("outputChunk", options.outputChunk),
    captureLimit: readSize("captureLimit", options.captureLimit),
  };
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function xsltError(reason: string, cause: unknown): XsltError {
  return new XsltError(errorMessage(cause), reason, { cause });
}

function isElement(node: Node): boolean {
  return node.kind() === 1;
}

function collectNamespaceBindings(node: Node, out: Map<string, Set<string>>): void {
  const declared = node.declaredNamespaces();
  if (declared !== undefined) {
    for (const binding of declared) {
      if (binding.prefix === "") continue;
      let uris = out.get(binding.prefix);
      if (uris === undefined) {
        uris = new Set();
        out.set(binding.prefix, uris);
      }
      uris.add(binding.uri);
    }
  }
  for (const child of node.children()) {
    if (isElement(child)) collectNamespaceBindings(child, out);
  }
}

// XPath function namespaces the engine pre-binds without a stylesheet
// declaration (XQuery/QName prefixes).
const PREBOUND_FUNCTION_NAMESPACES: Readonly<Record<string, string>> = {
  fn: "http://www.w3.org/2005/xpath-functions",
  xs: "http://www.w3.org/2001/XMLSchema",
  math: "http://www.w3.org/2005/xpath-functions/math",
  map: "http://www.w3.org/2005/xpath-functions/map",
  array: "http://www.w3.org/2005/xpath-functions/array",
  err: "http://www.w3.org/2005/xqt-errors",
};

function splitFunctionName(name: string): { prefix?: string; local: string } {
  const colon = name.indexOf(":");
  if (colon < 0) return { local: name };
  return { prefix: name.slice(0, colon), local: name.slice(colon + 1) };
}

function arityBounds(arity: ExtensionArity | undefined): { min: number; max: number } {
  if (arity === undefined) return { min: 0, max: XSLT_MAX_ARITY };
  if (typeof arity === "number") return { min: arity, max: arity };
  return { min: arity[0], max: arity[1] };
}

/** A compiled XSLT stylesheet. */
export class Stylesheet {
  private disposed = false;
  private namespaces?: Map<string, Set<string>>;

  private constructor(
    private readonly native: WasmStylesheet,
    private readonly source: string,
  ) {}

  /** Compiles a stylesheet from XML source. */
  static async compile(source: string, options?: XsltCompileOptions): Promise<Stylesheet> {
    if (typeof source !== "string") {
      throw new TypeError("stylesheet source must be a string");
    }
    const opts = validateCompileOptions(options);
    await engine();
    const encoder = new TextEncoder();
    let handle: WasmStylesheet;
    try {
      if (opts.schemas !== undefined) {
        for (const [path, content] of opts.schemas) {
          register_file(path, encoder.encode(content));
        }
      }
      if (opts.baseUri === undefined && !opts.xsd11 && opts.schemas === undefined) {
        handle = compile_xslt(source);
      } else {
        const compileOptions = new WasmXsltCompileOptions();
        try {
          compileOptions.base_uri = opts.baseUri ?? "";
          compileOptions.xsd11 = opts.xsd11;
          handle = compile_xslt_with_options(source, compileOptions);
        } finally {
          compileOptions.free();
        }
      }
    } catch (err) {
      throw xsltError("xslt_compile_failed", err);
    } finally {
      if (opts.schemas !== undefined) clear_registered_files();
    }
    return new Stylesheet(handle, source);
  }

  private assertAlive(): void {
    if (this.disposed) {
      throw new XsltError("stylesheet has been disposed", "xslt_disposed");
    }
  }

  /** Frees the compiled stylesheet handle; the object is unusable
   * afterwards. */
  dispose(): void {
    if (!this.disposed) {
      this.disposed = true;
      this.native.free();
    }
  }

  private async namespaceBindings(): Promise<Map<string, Set<string>>> {
    if (this.namespaces !== undefined) return this.namespaces;
    const map = new Map<string, Set<string>>();
    try {
      const doc = await parse(this.source, { allowDoctype: true });
      const root = doc.root();
      if (root !== undefined) collectNamespaceBindings(root, map);
    } catch {
      // The engine compiled the stylesheet; if moxml's reader refuses
      // it, prefixed extension functions cannot be resolved (reported
      // when a prefixed function is requested).
    }
    this.namespaces = map;
    return map;
  }

  private async withFunctions<T>(
    options: TransformOptions | undefined,
    run: () => Promise<T>,
  ): Promise<T> {
    const table = options?.functions;
    if (table === undefined) return run();
    const entries = Object.entries(table);
    if (entries.length === 0) return run();
    validateExtensionFunctionTable(table);
    const needsNamespaces = entries.some(([name]) => name.includes(":"));
    const namespaces = needsNamespaces ? await this.namespaceBindings() : new Map<string, Set<string>>();
    const registrations: Array<{ nsUri: string; localName: string }> = [];
    try {
      for (const [name, spec] of entries) {
        const { prefix, local } = splitFunctionName(name);
        let uris: string[];
        if (prefix === undefined) {
          uris = [""];
        } else {
          const bound = namespaces.get(prefix);
          if (bound !== undefined && bound.size > 0) {
            uris = [...bound];
          } else {
            const prebound = PREBOUND_FUNCTION_NAMESPACES[prefix];
            if (prebound === undefined) {
              throw new XsltError(
                `extension function prefix ${JSON.stringify(prefix)} is not bound in the stylesheet`,
                "xslt_extension_prefix_unbound",
              );
            }
            uris = [prebound];
          }
        }
        const bounds = arityBounds(spec.arity);
        for (const nsUri of uris) {
          const callback = (args: readonly string[]): string => spec.apply(args);
          this.native.register_function(nsUri, local, bounds.min, bounds.max, callback);
          registrations.push({ nsUri, localName: local });
        }
      }
      return await run();
    } catch (err) {
      if (err instanceof XsltError) throw err;
      throw xsltError("xslt_transform_failed", err);
    } finally {
      for (const reg of registrations) {
        try {
          this.native.unregister_function(reg.nsUri, reg.localName);
        } catch {
          // Already unregistered or stylesheet disposed.
        }
      }
    }
  }

  /** Transforms a document or XML source and returns the serialized
   * output. Options are validated before any engine call. */
  async applyToString(
    xml: string | Document,
    options?: TransformOptions,
  ): Promise<string> {
    validateTransformOptions(options);
    this.assertAlive();
    await engine();
    const sourceXml = xml instanceof Document ? xml.toXml() : xml;
    if (typeof sourceXml !== "string") {
      throw new TypeError("transform input must be a string or Document");
    }
    return this.withFunctions(options, async () => {
      const params = options?.params;
      try {
        if (params !== undefined && Object.keys(params).length > 0) {
          return this.native.apply_string_with_params(sourceXml, { ...params });
        }
        return this.native.apply_string(sourceXml);
      } catch (err) {
        throw xsltError("xslt_transform_failed", err);
      }
    });
  }

  /** Transforms a document or XML source and parses the result. Non-XML
   * output (e.g. method="text") rejects with `XsltError`; use
   * `applyToString` for that. */
  async applyTo(xml: string | Document, options?: TransformOptions): Promise<Document> {
    validateTransformOptions(options);
    const output = await this.applyToString(xml, options);
    try {
      return new Document(new WasmDocument(output), true);
    } catch (err) {
      throw new XsltError(
        "transform output is not XML (output method text?); use applyToString",
        "xslt_non_xml_output",
        { cause: err },
      );
    }
  }

  /** Static streamability check (XSLT 3.0 §19). Rejects with
   * `XsltError` (`xslt_not_streamable`) carrying the XTSE3430
   * diagnostic when a streamable mode holds a non-grounded construct. */
  async checkStreamable(): Promise<void> {
    this.assertAlive();
    await engine();
    try {
      this.native.check_streamable();
    } catch (err) {
      throw xsltError("xslt_not_streamable", err);
    }
  }

  private streamOptions(options: XsltStreamOptions | undefined): WasmXsltStreamOptions {
    const normalized = validateStreamOptions(options);
    const native = new WasmXsltStreamOptions();
    native.require_streamable = normalized.requireStreamable;
    native.output_chunk = normalized.outputChunk;
    native.capture_limit = normalized.captureLimit;
    return native;
  }

  /** Applies the stylesheet in streaming mode (XSLT 3.0 §19) and
   * returns the serialized result. */
  async streamToString(xml: string | Document, options?: XsltStreamOptions): Promise<string> {
    this.assertAlive();
    await engine();
    const sourceXml = xml instanceof Document ? xml.toXml() : xml;
    if (typeof sourceXml !== "string") {
      throw new TypeError("transform input must be a string or Document");
    }
    const native = this.streamOptions(options);
    try {
      return this.native.apply_stream_with_options(sourceXml, native);
    } catch (err) {
      throw xsltError("xslt_transform_failed", err);
    } finally {
      native.free();
    }
  }

  /** Applies the stylesheet in streaming mode and delivers the result to
   * `sink` as consecutive `Uint8Array` chunks. A JS exception thrown by
   * the sink aborts the transform and rejects this call with
   * `XsltError`. */
  async streamToSink(
    xml: string | Document,
    sink: (chunk: Uint8Array) => void,
    options?: XsltStreamOptions,
  ): Promise<void> {
    this.assertAlive();
    if (typeof sink !== "function") {
      throw new TypeError("stream sink must be a function");
    }
    await engine();
    const sourceXml = xml instanceof Document ? xml.toXml() : xml;
    if (typeof sourceXml !== "string") {
      throw new TypeError("transform input must be a string or Document");
    }
    const native = this.streamOptions(options);
    try {
      this.native.apply_stream_to_sink(sourceXml, native, (chunk: Uint8Array) => {
        sink(chunk);
      });
    } catch (err) {
      throw xsltError("xslt_transform_failed", err);
    } finally {
      native.free();
    }
  }

  /** Record-window streaming transform (native runtimes only). */
  async streamRecords(
    _source: string | Uint8Array | Document,
    _record: string,
    options?: TransformOptions,
  ): Promise<never> {
    validateTransformOptions(options);
    throw new XsltUnsupportedError();
  }

  /** Whether the compiled stylesheet is schema-aware (`xsl:import-schema`
   * or a default mode with `typed="yes"`). */
  async isSchemaAware(): Promise<boolean> {
    this.assertAlive();
    await engine();
    return this.native.is_schema_aware();
  }

  /** Validates a document or XML source against the schema(s) the
   * stylesheet imported with `xsl:import-schema`. Rejects with
   * `XsltError` (`xslt_validation_failed`) when invalid or when the
   * stylesheet imported no schema. */
  async validateSource(xml: string | Document): Promise<void> {
    this.assertAlive();
    await engine();
    const sourceXml = xml instanceof Document ? xml.toXml() : xml;
    if (typeof sourceXml !== "string") {
      throw new TypeError("validation input must be a string or Document");
    }
    try {
      this.native.validate_source(sourceXml);
    } catch (err) {
      throw xsltError("xslt_validation_failed", err);
    }
  }

  /** The stylesheet source this handle compiled. */
  get sourceXml(): string {
    return this.source;
  }
}

/** Compiles `stylesheet` (XSLT source or a Stylesheet) and transforms
 * `xml`; returns the serialized output string. */
export async function xsltTransform(
  xml: string | Document,
  stylesheet: string | Stylesheet,
  options?: TransformOptions,
): Promise<string> {
  validateTransformOptions(options);
  const sheet = typeof stylesheet === "string" ? await Stylesheet.compile(stylesheet) : stylesheet;
  return sheet.applyToString(xml, options);
}
