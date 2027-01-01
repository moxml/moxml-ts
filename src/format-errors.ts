// Uniform format-face errors and diagnostics (moxml-ts#80): an engine
// failure surfaces as the model's ParseError carrying the 1-based
// line/column and byte offset the engine reported; validation
// diagnostics keep the engine's structured rows.
import { ParseError } from "./document.js";

/** One structured format diagnostic — the yeptris validate.h Diagnostic
 * shape (the JSON Schema 2020-12 walk reports through the same rows). */
export interface FormatDiagnostic {
  /** The engine's YeptrisDiagCode (append-only). */
  code: number;
  /** The spec-spelled keyword: the violated JSON Schema keyword for
   * the 2020-12 walk, or the violated YAML rule for the family walk
   * ("tag", "keyType", "jsonType", "duplicateKey"). */
  keyword: string;
  /** The instance path as segments (~0/~1 unescaped); [] at the root. */
  path: string[];
  /** The raw JSON-pointer form of `path` ("" at the root). */
  pointer: string;
  /** The engine's bounded explanation. */
  message: string;
  /** 1-based line of the offending node (0 = unknown). */
  line: number;
  /** 1-based column of the offending node (0 = unknown). */
  col: number;
  /** The offending node's byte offset in the input. */
  offset: number;
}

/** A validation-report refusal: the first diagnostic's message and
 * position, plus the whole report (the strict duplicate-key face). */
export class FormatValidationError extends ParseError {
  readonly diagnostics: FormatDiagnostic[];
  readonly keyword: string | undefined;

  constructor(diagnostics: FormatDiagnostic[]) {
    const first = diagnostics[0];
    const line = first !== undefined && first.line > 0 ? first.line : undefined;
    const column = first !== undefined && first.col > 0 ? first.col : undefined;
    super(first?.message ?? "format validation failed", {
      line,
      column,
      offset: first?.offset,
    });
    this.name = "FormatValidationError";
    this.diagnostics = diagnostics;
    this.keyword = first?.keyword;
  }
}

interface EnginePositioned {
  line?: unknown;
  column?: unknown;
  span?: unknown;
}

/** Normalizes an engine-thrown failure into the model's ParseError:
 * 1-based line/column and byte offset where the engine reports them
 * (the error's own fields, the `at byte N` message form, or the
 * teptris point span `[start, end]`). The engine message is kept
 * verbatim. */
export function formatParseError(
  err: unknown,
  options: { line?: number; column?: number; offset?: number } = {},
): ParseError {
  if (err instanceof ParseError) return err;
  // Argument/type refusals (bad option, wrong input kind) are the
  // caller's programming error, not a parse failure: keep TypeError.
  if (err instanceof TypeError || err instanceof RangeError) throw err;
  const message = err instanceof Error ? err.message : String(err);
  const positioned = (err ?? {}) as EnginePositioned;
  const line =
    options.line ??
    (typeof positioned.line === "number" && positioned.line > 0 ? positioned.line : undefined);
  const column =
    options.column ??
    (typeof positioned.column === "number" && positioned.column > 0
      ? positioned.column
      : undefined);
  let offset = options.offset;
  if (offset === undefined) {
    const atByte = /at byte (\d+)/.exec(message);
    if (atByte !== null) {
      offset = Number(atByte[1]);
    } else if (Array.isArray(positioned.span) && typeof positioned.span[0] === "number") {
      offset = positioned.span[0];
    }
  }
  return new ParseError(message, { line, column, offset, cause: err });
}

/** Narrows an engine diagnostic to the public FormatDiagnostic shape
 * (one copy, so an engine row never leaks a mutable reference). */
export function toFormatDiagnostic(raw: FormatDiagnostic): FormatDiagnostic {
  return {
    code: raw.code,
    keyword: raw.keyword,
    path: [...raw.path],
    pointer: raw.pointer,
    message: raw.message,
    line: raw.line,
    col: raw.col,
    offset: raw.offset,
  };
}
