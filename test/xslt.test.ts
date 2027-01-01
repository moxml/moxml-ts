// The XSLT face on the wasm tier: API surface present, typed
// unsupported signal, deterministic extension-function table validation.
import { describe, expect, it } from "vitest";
import {
  Stylesheet,
  XSLT_MAX_ARITY,
  XsltUnsupportedError,
  validateExtensionFunctionTable,
  validateTransformOptions,
  xsltCapabilities,
  xsltTransform,
} from "../src/index.js";

describe("xslt capabilities", () => {
  it("reports every XSLT face unsupported on the wasm tier", () => {
    const caps = xsltCapabilities();
    expect(caps).toEqual({
      transform: false,
      params: false,
      extension_functions: false,
      result_streaming: false,
      record_window_streaming: false,
      schema_aware: false,
    });
  });
});

describe("xslt API surface", () => {
  it("rejects transforms with the typed unsupported error", async () => {
    await expect(
      xsltTransform("<root/>", "<xsl:stylesheet/>"),
    ).rejects.toBeInstanceOf(XsltUnsupportedError);
    try {
      await xsltTransform("<root/>", "<xsl:stylesheet/>");
    } catch (err) {
      expect(err).toBeInstanceOf(XsltUnsupportedError);
      expect((err as XsltUnsupportedError).reason).toBe("xslt_unavailable");
      expect((err as Error).message).toContain("wasm");
      expect((err as Error).message).toContain("moxml-rs");
    }
  });

  it("rejects stylesheet compilation with the typed unsupported error", async () => {
    await expect(Stylesheet.compile("<xsl:stylesheet/>")).rejects.toBeInstanceOf(
      XsltUnsupportedError,
    );
    await expect(Stylesheet.compile(42 as unknown as string)).rejects.toThrow(TypeError);
  });

  it("validates transform options before reporting the unsupported capability", async () => {
    await expect(
      xsltTransform("<root/>", "<xsl:stylesheet/>", { params: { label: 42 as unknown as string } }),
    ).rejects.toThrow(TypeError);
    await expect(
      xsltTransform("<root/>", "<xsl:stylesheet/>", {
        functions: { "bad name": { apply: (args) => args.join("") } },
      }),
    ).rejects.toThrow(TypeError);
    // A valid table still reports the unsupported capability.
    await expect(
      xsltTransform("<root/>", "<xsl:stylesheet/>", {
        params: { label: "x" },
        functions: { shout: { arity: 1, apply: (args) => (args[0] ?? "").toUpperCase() } },
      }),
    ).rejects.toBeInstanceOf(XsltUnsupportedError);
  });
});

describe("deterministic extension function table", () => {
  it("accepts valid names and arities", () => {
    const table = validateExtensionFunctionTable({
      shout: { arity: 1, apply: (args) => (args[0] ?? "").toUpperCase() },
      "my-fn_1.v2": { apply: (args) => args.join("+") },
      "arrolio:format": { arity: [1, 2], apply: (args) => args.join(":") },
      "flag": { arity: 0, apply: () => "1" },
    });
    expect(Object.keys(table)).toHaveLength(4);
    expect(table.shout?.apply(["hi"])).toBe("HI");
    // The table validator returns the same object (deterministic).
    expect(
      validateExtensionFunctionTable({ f: { apply: (args) => args.join("+") } }),
    ).toEqual({ f: { apply: expect.any(Function) } });
  });

  it("rejects invalid names", () => {
    for (const name of ["", "1fn", "a b", "a:b:c", "fn(", ":fn", "fn:"]) {
      expect(() =>
        validateExtensionFunctionTable({ [name]: { apply: (args) => args.join("") } }),
      ).toThrow(TypeError);
    }
  });

  it("rejects invalid arity declarations", () => {
    const apply = (args: readonly string[]) => args.join("");
    expect(() => validateExtensionFunctionTable({ f: { arity: -1, apply } })).toThrow(RangeError);
    expect(() => validateExtensionFunctionTable({ f: { arity: 33, apply } })).toThrow(RangeError);
    expect(() =>
      validateExtensionFunctionTable({ f: { arity: [2, 1], apply } }),
    ).toThrow(RangeError);
    expect(() => validateExtensionFunctionTable({ f: { arity: 1.5, apply } })).toThrow(RangeError);
    expect(() => validateExtensionFunctionTable({ f: { arity: 32, apply } })).not.toThrow();
    expect(() => validateExtensionFunctionTable({ f: { arity: 32 + 0, apply } })).not.toThrow();
    expect(XSLT_MAX_ARITY).toBe(32);
    expect(() =>
      validateExtensionFunctionTable({ f: { arity: [1] as unknown as number, apply } }),
    ).toThrow(TypeError);
  });

  it("rejects non-callable entries and non-object tables", () => {
    expect(() =>
      validateExtensionFunctionTable({ f: {} as unknown as { apply: () => string } }),
    ).toThrow(TypeError);
    expect(() =>
      validateExtensionFunctionTable({ f: null as unknown as { apply: () => string } }),
    ).toThrow(TypeError);
    expect(() =>
      validateExtensionFunctionTable(null as unknown as Record<string, never>),
    ).toThrow(TypeError);
    expect(() =>
      validateExtensionFunctionTable([] as unknown as Record<string, never>),
    ).toThrow(TypeError);
    expect(() => validateTransformOptions(null as unknown as object)).toThrow(TypeError);
    expect(() => validateTransformOptions({ params: [] as unknown as Record<string, string> })).toThrow(
      TypeError,
    );
  });
});
