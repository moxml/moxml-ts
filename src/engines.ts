// The full engine-family interface: leptris-ts (XML), yeptris-ts
// (YAML/JSON) and teptris-ts (TOML) — the binding packages behind
// moxml. Format helpers delegate directly to their engines; the
// engine namespaces are loaded on demand so the browser entry does
// not statically pull Node-oriented binding loaders.

type LeptrisBinding = typeof import("leptris");
type YeptrisBinding = typeof import("yeptris");
type TeptrisBinding = typeof import("teptris");

export type { TomlTable, TomlValue, TeptrisApi } from "teptris";

import {
  formatParseError,
  FormatValidationError,
  toFormatDiagnostic,
} from "./format-errors.js";

const runningInNode =
  typeof process !== "undefined" &&
  typeof process.versions === "object" &&
  typeof process.versions.node === "string";

let leptrisBinding: LeptrisBinding | undefined;
let yeptrisBinding: YeptrisBinding | undefined;
let teptrisBinding: TeptrisBinding | undefined;

export let leptris: LeptrisBinding | undefined;
export let yeptris: YeptrisBinding | undefined;
export let teptris: TeptrisBinding | undefined;

if (runningInNode) {
  leptris = await import("leptris");
  yeptris = await import("yeptris");
  teptris = await import("teptris");
  leptrisBinding = leptris;
  yeptrisBinding = yeptris;
  teptrisBinding = teptris;
}

async function loadLeptris(): Promise<LeptrisBinding> {
  if (!leptrisBinding) leptrisBinding = (leptris = await import("leptris"));
  return leptrisBinding;
}

async function loadYeptris(): Promise<YeptrisBinding> {
  if (!yeptrisBinding) yeptrisBinding = (yeptris = await import("yeptris"));
  return yeptrisBinding;
}

async function loadTeptris(): Promise<TeptrisBinding> {
  if (!teptrisBinding) teptrisBinding = (teptris = await import("teptris"));
  return teptrisBinding;
}

/** Load the leptris-ts binding (lazy; browser callers can initialize it
 * from their own wasm source). */
export async function loadLeptrisEngine(): Promise<LeptrisBinding> {
  return loadLeptris();
}

/** Load the yeptris-ts binding. */
export async function loadYeptrisEngine(): Promise<YeptrisBinding> {
  return loadYeptris();
}

/** Load the teptris-ts binding. */
export async function loadTeptrisEngine(): Promise<TeptrisBinding> {
  return loadTeptris();
}

/** Options for `parseJson` (moxml-ts#80). */
export interface ParseJsonOptions {
  /** Reject duplicate object keys instead of folding them: runs the
   * engine's validate door (schema "json") first and raises a
   * FormatValidationError carrying the full diagnostic report
   * (keyword "duplicateKey", the offending key's position) when a key
   * repeats. Default false: duplicates keep the LAST value, the
   * strict-DOM law of JSON.parse, moxml-rs and moxml-py. The option
   * needs a string input (the validate door reports source marks). */
  rejectDuplicateKeys?: boolean;
}

/** Parse strict JSON (RFC 8259) through yeptris-ts — the engine's
 * strict-JSON DOM door (parity with moxml-rs `moxml::json::parse`,
 * moxml-py `parse_json` and moxml-ruby `Moxml::JSON.parse`). Comments,
 * trailing commas, unquoted keys, NaN/Infinity, leading zeros, a BOM
 * and trailing garbage are rejected. Failures raise ParseError with the
 * violating byte's 1-based line/column and byte offset. */
export async function parseJson(
  input: string | Uint8Array,
  options: ParseJsonOptions = {},
): Promise<unknown> {
  if (typeof options !== "object" || options === null) {
    throw new TypeError("parseJson options must be an object");
  }
  for (const key of Object.keys(options)) {
    if (key !== "rejectDuplicateKeys") {
      throw new TypeError(`parseJson option "${key}" is not supported`);
    }
  }
  const { rejectDuplicateKeys } = options;
  if (rejectDuplicateKeys !== undefined && typeof rejectDuplicateKeys !== "boolean") {
    throw new TypeError("parseJson option rejectDuplicateKeys must be a boolean");
  }
  const yeptris = await loadYeptris();
  if (rejectDuplicateKeys === true) {
    if (typeof input !== "string") {
      throw new TypeError(
        "parseJson: rejectDuplicateKeys requires a string input (the validate door reports source marks)",
      );
    }
    let diagnostics;
    try {
      diagnostics = await yeptris.validate(input, { schema: "json" });
    } catch (err) {
      throw formatParseError(err);
    }
    const duplicates = diagnostics.filter((row) => row.keyword === "duplicateKey");
    if (duplicates.length > 0) {
      throw new FormatValidationError(duplicates.map(toFormatDiagnostic));
    }
  }
  try {
    return await yeptris.parseJson(input);
  } catch (err) {
    throw formatParseError(err);
  }
}

/** Options for `serializeJson` (the json gem's pretty/indent names). */
export interface SerializeJsonOptions {
  /** JSON.pretty_generate's shape — one entry per line, ": " after
   * keys, ",\n" + indent between entries, empty collections inline.
   * Default false: compact, byte-minimal. */
  pretty?: boolean;
  /** The pretty indent unit, written verbatim per depth: a string
   * (default two spaces) or a non-negative integer. Requires
   * `pretty: true`. */
  indent?: string | number;
}

/** Serialize a JS value to strict JSON through the engine's JSON writer
 * (`yeptris_serialize_json_ex` / `_pretty`): byte-minimal compact
 * output with the json gem's float spellings, or the pretty shape when
 * `pretty` is set. */
export async function serializeJson(
  value: unknown,
  options?: SerializeJsonOptions,
): Promise<string> {
  return (await loadYeptris()).serializeJson(value, options);
}

/** Parse YAML through the yeptris-ts engine. Failures raise ParseError
 * with the engine's 1-based line/column. */
export async function parseYaml(input: string): Promise<unknown> {
  try {
    return await (await loadYeptris()).load(input);
  } catch (err) {
    throw formatParseError(err);
  }
}

/** Parse a multi-document YAML stream through yeptris-ts. */
export async function parseYamlAll(input: string): Promise<unknown[]> {
  try {
    return await (await loadYeptris()).loadAll(input);
  } catch (err) {
    throw formatParseError(err);
  }
}

/** Serialize a JS value to YAML through the yeptris-ts engine. */
export async function serializeYaml(value: unknown): Promise<string> {
  return (await loadYeptris()).dump(value);
}

/** Options for `parseToml` / `serializeToml`. */
export interface ParseTomlOptions {
  /** Strict TOML 1.0 grammar: reject the constructs TOML 1.1 legalized
   * (`\e`/`\xNN` escapes, optional seconds, newlines/comments/trailing
   * commas in inline tables). Default false: the TOML 1.1 superset. */
  strictToml10?: boolean;
  /** Exact numeric model: TOML integers load as BigInt across the full
   * int64 range; floats stay JS numbers (including NaN/±Infinity). */
  exact?: boolean;
}

export interface SerializeTomlOptions {
  /** Exact numeric model: `bigint` emits as an integer literal and
   * `number` as a float literal even when integral. */
  exact?: boolean;
}

/** Parse TOML through the teptris-ts engine. Failures raise ParseError
 * with the engine's 1-based line/column and byte offset. */
export async function parseToml(
  input: string,
  options?: ParseTomlOptions,
): Promise<Record<string, unknown>> {
  const api = await (await loadTeptris()).init();
  try {
    return api.loads(input, options) as unknown as Record<string, unknown>;
  } catch (err) {
    throw formatParseError(err);
  }
}

/** Serialize a table to TOML through the teptris-ts engine. */
export async function serializeToml(
  value: Record<string, unknown>,
  options?: SerializeTomlOptions,
): Promise<string> {
  const api = await (await loadTeptris()).init();
  return api.dump(value as import("teptris").TomlTable, options);
}
