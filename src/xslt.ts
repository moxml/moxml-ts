// The XSLT face: cross-runtime API surface, deterministic extension
// function table validation, and capability report.
//
import type { Document } from "./document.js";

// XSLT is a native-engine lane. The pinned wasm bundles (leptris-ts and
// the moxml-wasm model bundle) export no XSLT symbols, so this package
// cannot compile or apply a stylesheet in wasm. The API surface below is
// implemented so callers can program against the cross-runtime contract
// and detect the limitation explicitly: every compile/transform call
// rejects (or throws) XsltUnsupportedError instead of simulating output.
//
// Extension functions cross-runtime contract: when the wasm XSLT face
// lands, host functions are registered through a deterministic named
// function table (ExtensionFunctionTable) rather than per-call JS
// closures that would have to re-enter wasm synchronously. Each entry
// declares its arity and a synchronous string-to-string handler. The
// table is validated here today so the same declaration is portable
// between the native runtimes and the future wasm binding.
//
// Feasibility note (checked 2027-01-01): the libleptris XSLT C sources
// are already compiled into the wasm engine bundles (leptris-rs
// build.rs collects src/leptris/xslt/*.c into the wasm32 build;
// leptris-ts build.sh compiles every leptris/*/*.c), but neither
// leptris-rs's wasmface nor leptris-ts's wasm bridge exports any
// leptris_xslt_* wrapper, and moxml-rs's xslt module is native-only.
// Enabling wasm XSLT needs wasm-bindgen wrappers in leptris-rs (and a
// bundle release), then the moxml-ts binding maps this API onto them.
// Upstream route (arrolio/arrolio-rs#219, open): wasm32 can call
// leptris::xslt::Stylesheet::compile / apply_string_with_params
// directly and export its own xslt_transform / render_xslt_pdf*
// entry points while moxml-rs's xslt module stays cfg-excluded on
// wasm. moxml-ts cannot bind that path until the pinned bundles export
// an XSLT face; moxml/moxml-ts#81 stays open until then.
// The named function table is also the callback mechanism that avoids
// unrestricted JS re-entry across the wasm boundary; a future
// wasm-bindgen face could additionally support js_sys::Function
// callbacks, but that is not assumed here.

/** Maximum argument count accepted by the engine's extension function
 * face (the C registration face fixes the range at 0-32). */
export const XSLT_MAX_ARITY = 32;

/** The pinned wasm bundles expose no XSLT face; this error is the
 * explicit unsupported signal for every XSLT operation on this tier. */
export class XsltUnsupportedError extends Error {
  readonly reason = "xslt_unavailable";

  constructor(
    message = "XSLT is not available in this wasm build: the pinned leptris-ts wasm bundle exports no XSLT face. Use the native moxml-rs, moxml-py, moxml-c or moxml-ruby runtime for XSLT (see docs/acceptance-gap.md).",
  ) {
    super(message);
    this.name = "XsltUnsupportedError";
  }
}

/** Declared arity of an extension function: an exact count, or an
 * inclusive `[min, max]` range (0 through XSLT_MAX_ARITY). Omitted
 * means any arity. */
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

/** The XSLT capabilities this runtime serves. Every flag is false on
 * the wasm tier until the wasm bundles export an XSLT face. */
export interface XsltCapabilities {
  transform: boolean;
  params: boolean;
  extension_functions: boolean;
  result_streaming: boolean;
  record_window_streaming: boolean;
  schema_aware: boolean;
}

/** Reports the XSLT capabilities of this runtime. Never throws: the
 * wasm tier reports every XSLT face unsupported. */
export function xsltCapabilities(): XsltCapabilities {
  return {
    transform: false,
    params: false,
    extension_functions: false,
    result_streaming: false,
    record_window_streaming: false,
    schema_aware: false,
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

/** A compiled XSLT stylesheet. On the wasm tier `compile` always rejects
 * with XsltUnsupportedError; the class carries the cross-runtime method
 * surface (`applyToString`, `applyTo`, `streamRecords`) so callers can
 * feature-detect via `xsltCapabilities()` or catch the typed error. */
export class Stylesheet {
  private constructor(private readonly source: string) {}

  /** Compiles an XSLT stylesheet from XML source. */
  static async compile(source: string): Promise<Stylesheet> {
    if (typeof source !== "string") {
      throw new TypeError("stylesheet source must be a string");
    }
    throw new XsltUnsupportedError();
  }

  /** Transforms a document or XML source and returns the serialized
   * output. Options are validated before the unsupported error. */
  async applyToString(
    _xml: string | Document,
    options?: TransformOptions,
  ): Promise<string> {
    validateTransformOptions(options);
    throw new XsltUnsupportedError();
  }

  /** Transforms a document or XML source and parses the result. */
  async applyTo(_xml: string | Document, options?: TransformOptions): Promise<never> {
    validateTransformOptions(options);
    throw new XsltUnsupportedError();
  }

  /** Record-window streaming transform (native runtimes only). */
  async streamRecords(
    _source: string | Uint8Array | Document,
    _record: string,
    _options?: TransformOptions,
  ): Promise<never> {
    throw new XsltUnsupportedError();
  }

  /** The stylesheet source this handle would have compiled. */
  get sourceXml(): string {
    return this.source;
  }
}

/** Compiles `stylesheet` (XSLT source or a Stylesheet) and transforms
 * `xml`; returns the serialized output string. On the wasm tier this
 * rejects with XsltUnsupportedError after validating the options. */
export async function xsltTransform(
  _xml: string | Document,
  _stylesheet: string | Stylesheet,
  options?: TransformOptions,
): Promise<string> {
  validateTransformOptions(options);
  throw new XsltUnsupportedError();
}
