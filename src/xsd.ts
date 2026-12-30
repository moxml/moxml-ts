// The XSD validation face: compile a schema and validate documents
// through the engine tier. Compile and validate expose together —
// compile-without-validate is a half-face and never ships.
import {
  clear_registered_files,
  compile_xsd,
  compile_xsd_set,
  register_file,
  type WasmDocument,
  WasmSchema,
} from "../vendor/leptris-ts/leptris.js";
import type { Document } from "./document.js";
import { engine } from "./engine.js";

export class Schema {
  constructor(private readonly native: WasmSchema) {}

  /** Validate a document: the validity answer plus the engine's
   * structured error rows of this run (empty when valid). */
  validate(doc: Document): { valid: boolean; errors: string[] } {
    const valid = this.native.validate_doc(doc.internal());
    return { valid, errors: valid ? [] : this.native.last_errors() };
  }

  dispose(): void {
    this.native.free();
  }
}

/** Compile an XSD schema (tier-1 subset; pass the head document —
 * schema-set compilation is not served by the wasm face yet). */
export async function compileXsd(xsd: string): Promise<Schema> {
  await engine();
  return new Schema(compile_xsd(xsd));
}

/** One document of an XSD schema set. `path` is the virtual path the
 * engine resolves `xsd:import` / `xsd:include` / `schemaLocation`
 * against: a schemaLocation resolves relative to the referencing
 * document's own directory, so a set whose head is
 * `"schemas/note.xsd"` with `schemaLocation="types.xsd"` registers
 * `"schemas/types.xsd"`. */
export interface SchemaSetEntry {
  path: string;
  content: string;
}

/** A schema set as either entries or a `path -> content` mapping. */
export type SchemaSetInput = SchemaSetEntry[] | Record<string, string>;

/**
 * Compile an XSD schema SET: every listed document's declarations
 * merge into ONE schema (imports resolve across the set; the first
 * document's targetNamespace is the schema's). Every file the set
 * touches (heads and imported members) is registered under its exact
 * virtual path for the compile; the registry is cleared afterwards.
 */
export async function compileXsdSet(input: SchemaSetInput): Promise<Schema> {
  await engine();
  const entries: SchemaSetEntry[] = Array.isArray(input)
    ? input
    : Object.entries(input).map(([path, content]) => ({ path, content }));
  if (entries.length === 0) {
    throw new Error("compileXsdSet requires at least one schema document");
  }
  const encoder = new TextEncoder();
  try {
    for (const entry of entries) {
      register_file(entry.path, encoder.encode(entry.content));
    }
    return new Schema(compile_xsd_set(entries.map((entry) => entry.path)));
  } finally {
    clear_registered_files();
  }
}
