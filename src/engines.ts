// The full engine-family interface: leptris-ts (XML), yeptris-ts
// (YAML/JSON) and teptris-ts (TOML) — the binding packages behind
// moxml. Format helpers delegate directly to their engines; the
// engine namespaces are loaded on demand so the browser entry does
// not statically pull Node-oriented binding loaders.

type LeptrisBinding = typeof import("leptris");
type YeptrisBinding = typeof import("yeptris");
type TeptrisBinding = typeof import("teptris");

export type { TomlTable, TomlValue, TeptrisApi } from "teptris";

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

/** Parse JSON through the yeptris-ts engine (JSON is a YAML 1.2 subset). */
export async function parseJson(input: string): Promise<unknown> {
  return (await loadYeptris()).load(input);
}

/** Serialize a JS value to JSON (byte-minimal engine output). */
export async function serializeJson(value: unknown): Promise<string> {
  return JSON.stringify(value);
}

/** Parse YAML through the yeptris-ts engine. */
export async function parseYaml(input: string): Promise<unknown> {
  return (await loadYeptris()).load(input);
}

/** Parse a multi-document YAML stream through yeptris-ts. */
export async function parseYamlAll(input: string): Promise<unknown[]> {
  return (await loadYeptris()).loadAll(input);
}

/** Serialize a JS value to YAML through the yeptris-ts engine. */
export async function serializeYaml(value: unknown): Promise<string> {
  return (await loadYeptris()).dump(value);
}

/** Parse TOML through the teptris-ts engine. */
export async function parseToml(input: string): Promise<Record<string, unknown>> {
  const api = await (await loadTeptris()).init();
  return api.loads(input) as unknown as Record<string, unknown>;
}

/** Serialize a table to TOML through the teptris-ts engine. */
export async function serializeToml(value: Record<string, unknown>): Promise<string> {
  const api = await (await loadTeptris()).init();
  return api.dump(value as import("teptris").TomlTable);
}
