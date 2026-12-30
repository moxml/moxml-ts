import { describe, expect, it } from "vitest";
import { AttributeLimitError, ParseError, parse } from "../src/index.js";

describe("parse error positions", () => {
  it("carries 1-based line/column and byte offset", async () => {
    const xml = "<a>\n  <b>\n</a>";
    let caught: unknown;
    try {
      await parse(xml);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ParseError);
    const error = caught as ParseError;
    expect(error.name).toBe("ParseError");
    expect(error.line).toBe(3);
    expect(error.column).toBe(5);
    expect(error.offset).toBe(14);
    expect(error.message.length).toBeGreaterThan(0);
  });

  it("reports character columns for multi-byte UTF-8", async () => {
    const xml = "<a>é</b>";
    let caught: unknown;
    try {
      await parse(xml);
    } catch (err) {
      caught = err;
    }
    const error = caught as ParseError;
    expect(error).toBeInstanceOf(ParseError);
    expect(error.line).toBe(1);
    // `<a>é</b>` is 9 UTF-8 bytes / 8 characters; the engine records
    // the end-of-input position (byte offset 9, byte column 10), which
    // the model converts to the 1-based character column 9.
    expect(error.offset).toBe(9);
    expect(error.column).toBe(9);
  });

  it("keeps the non-parse error classes intact", async () => {
    await expect(parse("<r><c></r>")).rejects.toBeInstanceOf(ParseError);
    const wide = `<r ${Array.from({ length: 300 }, (_, i) => `a${i}="1"`).join(" ")}/>`;
    await expect(parse(wide)).rejects.toBeInstanceOf(AttributeLimitError);
  });
});
