// The XSLT face on the wasm tier: compile/apply, params, transform-scoped
// extension functions, XSLT 3.0 streaming with a result sink, and
// schema-aware compile/source validation.
import { beforeAll, describe, expect, it } from "vitest";
import {
  Document,
  Stylesheet,
  XSLT_MAX_ARITY,
  XsltError,
  XsltUnsupportedError,
  initEngine,
  parse,
  validateExtensionFunctionTable,
  validateTransformOptions,
  xsltCapabilities,
  xsltTransform,
} from "../src/index.js";

beforeAll(async () => {
  await initEngine();
});

const OMIT_DECL = '<xsl:output omit-xml-declaration="yes"/>';

function sheet(body: string, attrs = ""): string {
  return `<xsl:stylesheet xmlns:xsl="http://www.w3.org/1999/XSL/Transform" version="1.0" ${attrs}>${OMIT_DECL}${body}</xsl:stylesheet>`;
}

describe("xslt capabilities", () => {
  it("reports the wasm-served XSLT faces", () => {
    expect(xsltCapabilities()).toEqual({
      transform: true,
      params: true,
      extension_functions: true,
      result_streaming: true,
      record_window_streaming: false,
      schema_aware: true,
    });
  });
});

describe("xslt compile and apply", () => {
  it("transforms a string and a Document, with top-level params", async () => {
    const src = sheet(
      `<xsl:param name="label" select="'default'"/>` +
        `<xsl:template match="/"><out label="{$label}"><xsl:value-of select="count(//item)"/></out></xsl:template>`,
    );
    const stylesheet = await Stylesheet.compile(src);
    expect(await stylesheet.applyToString("<r><item/><item/></r>")).toBe(
      '<out label="default">2</out>',
    );
    expect(
      await stylesheet.applyToString("<r><item/></r>", { params: { label: "X" } }),
    ).toBe('<out label="X">1</out>');

    const doc = await parse("<r><item/><item/><item/></r>");
    expect(await stylesheet.applyToString(doc)).toBe('<out label="default">3</out>');
    expect(await stylesheet.applyToString(doc, { params: { label: "Y" } })).toBe(
      '<out label="Y">3</out>',
    );

    const result = await stylesheet.applyTo("<r><item/></r>", { params: { label: "Z" } });
    expect(result).toBeInstanceOf(Document);
    expect(result.rootName()).toBe("out");
    expect(result.root()?.getAttribute("label")).toBe("Z");
    expect(result.root()?.text()).toBe("1");
  });

  it("xsltTransform compiles a source stylesheet and applies it", async () => {
    const out = await xsltTransform(
      "<r><item>hi</item></r>",
      sheet(`<xsl:template match="/"><out><xsl:value-of select="//item"/></out></xsl:template>`),
    );
    expect(out).toBe("<out>hi</out>");
  });

  it("rejects malformed stylesheets with a typed XsltError", async () => {
    await expect(Stylesheet.compile("<xsl:stylesheet")).rejects.toSatisfy(
      (err: unknown) => err instanceof XsltError && err.reason === "xslt_compile_failed",
    );
    await expect(Stylesheet.compile(42 as unknown as string)).rejects.toThrow(TypeError);
  });

  it("rejects non-XML output from applyTo with xslt_non_xml_output", async () => {
    const stylesheet = await Stylesheet.compile(
      `<xsl:stylesheet xmlns:xsl="http://www.w3.org/1999/XSL/Transform" version="1.0">` +
        `<xsl:output method="text"/>` +
        `<xsl:template match="/">plain text</xsl:template></xsl:stylesheet>`,
    );
    expect(await stylesheet.applyToString("<r/>")).toBe("plain text");
    await expect(stylesheet.applyTo("<r/>")).rejects.toSatisfy(
      (err: unknown) => err instanceof XsltError && err.reason === "xslt_non_xml_output",
    );
  });

  it("validates transform options before any engine call", async () => {
    await expect(
      xsltTransform("<root/>", "<xsl:stylesheet/>", { params: { label: 42 as unknown as string } }),
    ).rejects.toThrow(TypeError);
    await expect(
      xsltTransform("<root/>", "<xsl:stylesheet/>", {
        functions: { "bad name": { apply: (args) => args.join("") } },
      }),
    ).rejects.toThrow(TypeError);
  });
});

describe("transform-scoped extension functions", () => {
  it("runs unprefixed and prefixed functions in select, predicate and AVT", async () => {
    const stylesheet = await Stylesheet.compile(
      sheet(
        `<xsl:template match="/"><out a="{my:shout('avt')}" b="{up('b')}">` +
          `<xsl:value-of select="my:shout('hi')"/>` +
          `<xsl:if test="my:shout('yes') = 'YES'">!</xsl:if>` +
          `<xsl:for-each select="//item[my:shout(.) = 'OK']"><hit/></xsl:for-each>` +
          `</out></xsl:template>`,
        'xmlns:my="urn:my"',
      ),
    );
    const functions = {
      "my:shout": { arity: 1 as const, apply: (args: readonly string[]) => (args[0] ?? "").toUpperCase() },
      up: { arity: 1 as const, apply: (args: readonly string[]) => (args[0] ?? "").toUpperCase() },
    };
    const out = await stylesheet.applyToString("<r><item>ok</item><item>no</item></r>", {
      functions,
    });
    expect(out).toContain('a="AVT"');
    expect(out).toContain('b="B"');
    expect(out).toContain(">HI!");
    expect(out).toContain("<hit/>");
    expect(out.match(/<hit\/>/g)).toHaveLength(1);
  });

  it("registers only for the transform that declares them", async () => {
    const stylesheet = await Stylesheet.compile(
      sheet(
        `<xsl:template match="/"><out><xsl:value-of select="my:shout('hi')"/></out></xsl:template>`,
        'xmlns:my="urn:my" exclude-result-prefixes="my"',
      ),
    );
    expect(
      await stylesheet.applyToString("<r/>", {
        functions: { "my:shout": { apply: (args) => (args[0] ?? "").toUpperCase() } },
      }),
    ).toBe("<out>HI</out>");
    await expect(stylesheet.applyToString("<r/>")).rejects.toSatisfy(
      (err: unknown) => err instanceof XsltError && err.reason === "xslt_transform_failed",
    );
  });

  it("propagates callback errors as transform failures", async () => {
    const stylesheet = await Stylesheet.compile(
      sheet(
        `<xsl:template match="/"><out><xsl:value-of select="my:boom()"/></out></xsl:template>`,
        'xmlns:my="urn:my"',
      ),
    );
    await expect(
      stylesheet.applyToString("<r/>", {
        functions: {
          "my:boom": {
            apply: () => {
              throw new Error("kaboom");
            },
          },
        },
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof XsltError &&
        err.reason === "xslt_transform_failed" &&
        /kaboom/.test(err.message),
    );
  });

  it("enforces the declared arity", async () => {
    const stylesheet = await Stylesheet.compile(
      sheet(
        `<xsl:template match="/"><out><xsl:value-of select="my:pair(1)"/></out></xsl:template>`,
        'xmlns:my="urn:my"',
      ),
    );
    await expect(
      stylesheet.applyToString("<r/>", {
        functions: { "my:pair": { arity: 2, apply: (args) => args.join("-") } },
      }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof XsltError && err.reason === "xslt_transform_failed",
    );
  });

  it("rejects a prefixed function whose prefix is not bound in the stylesheet", async () => {
    const stylesheet = await Stylesheet.compile(
      sheet(`<xsl:template match="/"><out/></xsl:template>`),
    );
    await expect(
      stylesheet.applyToString("<r/>", {
        functions: { "nope:fn": { apply: () => "x" } },
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof XsltError && err.reason === "xslt_extension_prefix_unbound",
    );
  });
});

describe("XSLT 3.0 streaming", () => {
  const streamable = `<xsl:stylesheet xmlns:xsl="http://www.w3.org/1999/XSL/Transform" version="3.0">${OMIT_DECL}` +
    `<xsl:mode streamable="yes"/>` +
    `<xsl:template match="item"><row id="{@id}"><xsl:value-of select="name"/></row></xsl:template>` +
    `<xsl:template match="/"><out><xsl:apply-templates select="r/item"/></out></xsl:template>` +
    `</xsl:stylesheet>`;
  const input = '<r><item id="a"><name>x</name></item><item id="b"><name>y</name></item></r>';
  const expected = '<out><row id="a">x</row><row id="b">y</row></out>';

  it("checks streamability and transforms with a string result", async () => {
    const stylesheet = await Stylesheet.compile(streamable);
    await expect(stylesheet.checkStreamable()).resolves.toBeUndefined();
    expect(await stylesheet.streamToString(input)).toBe(expected);
    expect(
      await stylesheet.streamToString(input, { requireStreamable: true, outputChunk: 1024 }),
    ).toBe(expected);
  });

  it("rejects a non-streamable stylesheet at compile time with XTSE3430", async () => {
    await expect(
      Stylesheet.compile(
        `<xsl:stylesheet xmlns:xsl="http://www.w3.org/1999/XSL/Transform" version="3.0">` +
          `<xsl:mode streamable="yes"/>` +
          `<xsl:template match="/"><out><xsl:value-of select="//x"/></out></xsl:template>` +
          `</xsl:stylesheet>`,
      ),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof XsltError &&
        err.reason === "xslt_compile_failed" &&
        /XTSE3430/.test(err.message),
    );
  });

  it("requires a streamable mode when requireStreamable is set", async () => {
    const stylesheet = await Stylesheet.compile(
      sheet(`<xsl:template match="/"><out><xsl:value-of select="//x"/></out></xsl:template>`),
    );
    await expect(stylesheet.checkStreamable()).resolves.toBeUndefined();
    await expect(
      stylesheet.streamToString("<r><x/></r>", { requireStreamable: true }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof XsltError && err.reason === "xslt_transform_failed",
    );
  });

  it("delivers the result to a chunked sink", async () => {
    const stylesheet = await Stylesheet.compile(streamable);
    const chunks: Uint8Array[] = [];
    await stylesheet.streamToSink(
      input,
      (chunk) => {
        chunks.push(chunk);
      },
      { requireStreamable: true, outputChunk: 8 },
    );
    expect(chunks.length).toBeGreaterThan(0);
    const text = Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf8");
    expect(text).toBe(expected);
  });

  it("aborts when the sink throws", async () => {
    const stylesheet = await Stylesheet.compile(streamable);
    await expect(
      stylesheet.streamToSink(input, () => {
        throw new Error("sink refused");
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof XsltError &&
        err.reason === "xslt_transform_failed" &&
        /sink refused/.test(err.message),
    );
  });
});

describe("schema-aware XSLT", () => {
  const schemaAwareSheet =
    `<xsl:stylesheet xmlns:xsl="http://www.w3.org/1999/XSL/Transform" ` +
    `xmlns:xs="http://www.w3.org/2001/XMLSchema" exclude-result-prefixes="xs" version="3.0">${OMIT_DECL}` +
    `<xsl:import-schema><xs:schema>` +
    `<xs:element name="doc"><xs:complexType><xs:sequence>` +
    `<xs:element name="n" type="xs:integer"/>` +
    `</xs:sequence></xs:complexType></xs:element>` +
    `<xs:element name="n" type="xs:integer"/>` +
    `</xs:schema></xsl:import-schema>` +
    `<xsl:template match="/"><out><xsl:value-of select="data(/doc/n) instance of xs:integer"/>` +
    `<xsl:value-of select="data(/doc/n) + 1"/></out></xsl:template>` +
    `</xsl:stylesheet>`;

  it("compiles an inline schema, types values and validates sources", async () => {
    const stylesheet = await Stylesheet.compile(schemaAwareSheet);
    expect(await stylesheet.isSchemaAware()).toBe(true);
    expect(await stylesheet.applyToString("<doc><n>7</n></doc>")).toBe("<out>true8</out>");
    await expect(stylesheet.validateSource("<doc><n>7</n></doc>")).resolves.toBeUndefined();
    await expect(stylesheet.validateSource("<doc><n>oops</n></doc>")).rejects.toSatisfy(
      (err: unknown) => err instanceof XsltError && err.reason === "xslt_validation_failed",
    );
    const good = await parse("<doc><n>5</n></doc>");
    await expect(stylesheet.validateSource(good)).resolves.toBeUndefined();
  });

  it("reports non-schema-aware stylesheets and rejects source validation", async () => {
    const stylesheet = await Stylesheet.compile(
      sheet(`<xsl:template match="/"><out/></xsl:template>`),
    );
    expect(await stylesheet.isSchemaAware()).toBe(false);
    await expect(stylesheet.validateSource("<a/>")).rejects.toSatisfy(
      (err: unknown) => err instanceof XsltError && err.reason === "xslt_validation_failed",
    );
  });
});

describe("record-window streaming and deterministic extension table", () => {
  it("rejects record-window streaming with the typed unsupported error", async () => {
    const stylesheet = await Stylesheet.compile(
      sheet(`<xsl:template match="/"><out/></xsl:template>`),
    );
    await expect(stylesheet.streamRecords("<r/>", "item")).rejects.toBeInstanceOf(
      XsltUnsupportedError,
    );
    try {
      await stylesheet.streamRecords("<r/>", "item");
    } catch (err) {
      expect(err).toBeInstanceOf(XsltUnsupportedError);
      expect((err as XsltUnsupportedError).reason).toBe(
        "record_window_streaming_unavailable",
      );
    }
  });

  it("accepts valid names and arities", () => {
    const table = validateExtensionFunctionTable({
      shout: { arity: 1, apply: (args) => (args[0] ?? "").toUpperCase() },
      "my-fn_1.v2": { apply: (args) => args.join("+") },
      "arrolio:format": { arity: [1, 2], apply: (args) => args.join(":") },
      flag: { arity: 0, apply: () => "1" },
    });
    expect(Object.keys(table)).toHaveLength(4);
    expect(table.shout?.apply(["hi"])).toBe("HI");
    expect(validateExtensionFunctionTable({ f: { apply: (args) => args.join("+") } })).toEqual({
      f: { apply: expect.any(Function) },
    });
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
    expect(() => validateExtensionFunctionTable({ f: { arity: [2, 1], apply } })).toThrow(
      RangeError,
    );
    expect(() => validateExtensionFunctionTable({ f: { arity: 1.5, apply } })).toThrow(RangeError);
    expect(() => validateExtensionFunctionTable({ f: { arity: 32, apply } })).not.toThrow();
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
    expect(() => validateExtensionFunctionTable([] as unknown as Record<string, never>)).toThrow(
      TypeError,
    );
    expect(() => validateTransformOptions(null as unknown as object)).toThrow(TypeError);
    expect(() => validateTransformOptions({ params: [] as unknown as Record<string, string> })).toThrow(
      TypeError,
    );
  });
});
