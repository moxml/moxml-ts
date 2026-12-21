// The full engine-family interface: leptris-ts (XML), yeptris-ts
// (YAML/JSON) and teptris-ts (TOML) — the binding packages behind
// moxml. The engine namespaces are re-exported intact plus format
// helpers that delegate directly to their engines.

import * as leptrisBinding from "leptris";
import * as yeptrisBinding from "yeptris";
import * as teptrisBinding from "teptris";

export { leptrisBinding as leptris, yeptrisBinding as yeptris, teptrisBinding as teptris };

export type { TomlTable, TomlValue, TeptrisApi } from "teptris";

/** Parse JSON through the yeptris-ts engine (JSON is a YAML 1.2 subset). */
export async function parseJson(input: string): Promise<unknown> {
  return yeptrisBinding.load(input);
}

/** Serialize a JS value to JSON (byte-minimal engine output). */
export async function serializeJson(value: unknown): Promise<string> {
  return JSON.stringify(value);
}

/** Parse YAML through the yeptris-ts engine. */
export async function parseYaml(input: string): Promise<unknown> {
  return yeptrisBinding.load(input);
}

/** Parse a multi-document YAML stream through yeptris-ts. */
export async function parseYamlAll(input: string): Promise<unknown[]> {
  return yeptrisBinding.loadAll(input);
}

/** Serialize a JS value to YAML through the yeptris-ts engine. */
export async function serializeYaml(value: unknown): Promise<string> {
  return yeptrisBinding.dump(value);
}

/** Parse TOML through the teptris-ts engine. */
export async function parseToml(input: string): Promise<Record<string, unknown>> {
  const api = await teptrisBinding.init();
  return api.loads(input) as unknown as Record<string, unknown>;
}

/** Serialize a table to TOML through the teptris-ts engine. */
export async function serializeToml(value: Record<string, unknown>): Promise<string> {
  const api = await teptrisBinding.init();
  return api.dump(value as teptrisBinding.TomlTable);
}
