// Format faces beyond the three core wrappers (moxml-ts#80): strict
// JSON + its duplicate-key option, format validation diagnostics,
// JSON Schema 2020-12, CBOR (RFC 8949), the YAML event stream and
// streaming document walks, and the TOML document model with source
// spans, edits and the TOML↔JSON Schema mapping. The engine wasm
// (yeptris-ts, teptris-ts) owns the format algorithms; every failure
// surfaces as a positioned ParseError.
import { describe, expect, it } from "vitest";
import {
  FormatValidationError,
  JsonSchema,
  ParseError,
  TomlDocument,
  TomlSchema,
  compileJsonSchema,
  compileTomlSchema,
  eachYamlDocument,
  engineVersions,
  formatFaces,
  isValidFormat,
  parseCbor,
  parseCborAll,
  parseJson,
  parseToml,
  parseTomlDocument,
  parseYaml,
  parseYamlAllAsync,
  parseYamlAsync,
  parseYamlEvents,
  serializeCbor,
  serializeCborAll,
  serializeJson,
  serializeToml,
  validateFormat,
  validateJsonSchema,
  validateToml,
} from "../src/index.js";

const bytes = (...values: number[]): Uint8Array => Uint8Array.from(values);

describe("strict JSON face", () => {
  it("parses RFC 8259 JSON and rejects YAML-only syntax", async () => {
    expect(await parseJson('{"name":"Ada","n":1,"a":[1,true,null]}')).toEqual({
      name: "Ada",
      n: 1,
      a: [1, true, null],
    });
    expect(await parseJson('"caf\\u00e9"')).toBe("café");
    expect(await parseJson(new TextEncoder().encode('{"a":1}'))).toEqual({ a: 1 });
    for (const bad of ["{a: 1}", '{"a":1,}', "NaN", "// c\n1", "\ufeff{}", '{"a":1} x']) {
      await expect(parseJson(bad)).rejects.toBeInstanceOf(ParseError);
    }
  });

  it("carries 1-based positions and the byte offset on strict JSON failures", async () => {
    const err = await parseJson('{\n "a": 1,\n "b" 2}').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ParseError);
    const positioned = err as ParseError;
    expect(positioned.line).toBe(3);
    expect(positioned.column).toBe(6);
    expect(positioned.offset).toBe(16);
  });

  it("folds duplicate keys to the last value by default", async () => {
    expect(await parseJson('{"a":1,"a":2}')).toEqual({ a: 2 });
  });

  it("rejects duplicate keys on request, carrying the whole report", async () => {
    const err = await parseJson('{"a":1,"a":2}', { rejectDuplicateKeys: true }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(FormatValidationError);
    expect(err).toBeInstanceOf(ParseError);
    const validation = err as FormatValidationError;
    expect(validation.keyword).toBe("duplicateKey");
    expect(validation.line).toBe(1);
    expect(validation.column).toBe(9);
    expect(validation.offset).toBe(8);
    expect(validation.diagnostics).toHaveLength(1);
    expect(validation.diagnostics[0]?.keyword).toBe("duplicateKey");
    expect(validation.diagnostics[0]?.message).toContain('duplicate mapping key ("a")');
    // unique keys pass the gate
    expect(await parseJson('{"a":1,"b":2}', { rejectDuplicateKeys: true })).toEqual({
      a: 1,
      b: 2,
    });
  });

  it("validates the parse options", async () => {
    await expect(parseJson("1", { bogus: true } as never)).rejects.toBeInstanceOf(TypeError);
    await expect(
      parseJson("1", { rejectDuplicateKeys: "yes" as never }),
    ).rejects.toBeInstanceOf(TypeError);
    await expect(
      parseJson(new TextEncoder().encode("1"), { rejectDuplicateKeys: true }),
    ).rejects.toBeInstanceOf(TypeError);
  });

  it("serializes through the engine writer (byte-minimal, json-gem floats)", async () => {
    expect(await serializeJson({ name: "Ada", n: 1 })).toBe('{"name":"Ada","n":1}');
    expect(await serializeJson({ x: 1e-7, y: 1.0, z: 1e14 })).toBe(
      '{"x":0.0000001,"y":1,"z":100000000000000}',
    );
    expect(await serializeJson([1, 2])).toBe("[1,2]");
    expect(await serializeJson({ a: [1, 2] }, { pretty: true, indent: 4 })).toBe(
      '{\n    "a": [\n        1,\n        2\n    ]\n}',
    );
    // the engine writer's round trip parses back under the strict reader
    expect(await parseJson(await serializeJson({ a: [1, "x", null] }))).toEqual({
      a: [1, "x", null],
    });
  });
});

describe("format validation diagnostics", () => {
  it("reports duplicate mapping keys with positions", async () => {
    const report = await validateFormat('{"a":1,"a":2}', { schema: "json" });
    expect(report).toEqual([
      {
        code: 4,
        keyword: "duplicateKey",
        path: [],
        pointer: "",
        message: 'duplicate mapping key ("a")',
        line: 1,
        col: 9,
        offset: 8,
      },
    ]);
    expect(await validateFormat('{"a":1}', { schema: "json" })).toEqual([]);
    expect(await isValidFormat('{"a":1,"a":2}', { schema: "json" })).toBe(false);
    expect(await isValidFormat("a: 1\n", { schema: "core" })).toBe(true);
  });

  it("reports the strict JSON family walk's own violations", async () => {
    const report = await validateFormat("1: a\n", { schema: "json" });
    expect(report).toHaveLength(1);
    expect(report[0]).toMatchObject({
      code: 2,
      keyword: "keyType",
      path: [],
      message: "mapping key is int (expected a string)",
    });
    const tag = await validateFormat("a: !!int x\n", { schema: "core" });
    expect(tag.map((row) => row.keyword)).toEqual(["tag"]);
  });

  it("runs the JSON Schema walk through the same door", async () => {
    const report = await validateFormat('{"b":1}', {
      jsonSchema: { type: "object", required: ["a"] },
    });
    expect(report).toHaveLength(1);
    expect(report[0]?.keyword).toBe("required");
    expect(report[0]?.path).toEqual(["a"]);
    expect(report[0]?.pointer).toBe("/a");
    expect(report[0]?.message).toContain("a");
  });

  it("refuses malformed options and alternatives", async () => {
    await expect(
      validateFormat("a: 1\n", { schema: "core", jsonSchema: {} } as never),
    ).rejects.toBeInstanceOf(TypeError);
    await expect(validateFormat("a: 1\n", { schema: "nope" as never })).rejects.toBeInstanceOf(
      TypeError,
    );
    await expect(validateFormat("a: 1\n", { bogus: 1 } as never)).rejects.toBeInstanceOf(TypeError);
  });

  it("wraps a malformed input as a positioned ParseError", async () => {
    const err = await validateFormat("a: [1\n").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ParseError);
    expect((err as ParseError).line).toBeGreaterThan(0);
  });
});

describe("JSON Schema 2020-12 face", () => {
  const schema = {
    type: "object",
    required: ["a"],
    properties: { port: { type: "integer", minimum: 1 } },
  };

  it("compiles once and validates many instances", async () => {
    const compiled = await compileJsonSchema(schema);
    expect(compiled.isValid('{"a":1,"port":8080}')).toBe(true);
    const invalid = compiled.validate({ a: 1, port: 0 });
    expect(invalid).toHaveLength(1);
    expect(invalid[0]).toMatchObject({
      keyword: "minimum",
      path: ["port"],
      pointer: "/port",
      line: 1,
    });
    expect(invalid[0]?.message).toContain("minimum");
    expect(compiled.validate('{"port":1}').map((row) => row.keyword)).toEqual(["required"]);
    compiled.dispose();
  });

  it("accepts a schema as a string, validates instances as text or values", async () => {
    const compiled = await compileJsonSchema(JSON.stringify(schema));
    expect(compiled.validate('{"a":1,"port":"x"}').map((row) => row.keyword)).toEqual(["type"]);
    expect(await validateJsonSchema('{"a":1}', compiled)).toEqual([]);
    expect((await validateJsonSchema({ a: 1, port: 5 }, schema)).length).toBe(0);
    compiled.dispose();
  });

  it("refuses a schema that does not parse", async () => {
    await expect(compileJsonSchema("{bad")).rejects.toBeInstanceOf(ParseError);
  });

  it("exposes JsonSchema as a class", async () => {
    const compiled = await compileJsonSchema(schema);
    expect(compiled).toBeInstanceOf(JsonSchema);
    compiled.dispose();
  });
});

describe("CBOR face (RFC 8949)", () => {
  it("decodes the RFC 8949 Appendix A data items", async () => {
    expect(await parseCbor(bytes(0xf6))).toBeNull();
    expect(await parseCbor(bytes(0xf5))).toBe(true);
    expect(await parseCbor(bytes(0x01))).toBe(1);
    expect(await parseCbor(bytes(0x24))).toBe(-5);
    expect(await parseCbor(bytes(0x61, 0x61))).toBe("a");
    expect(await parseCbor(bytes(0x82, 0x01, 0x02))).toEqual([1, 2]);
    expect(await parseCbor(bytes(0xa2, 0x61, 0x61, 0x01, 0x61, 0x62, 0x02))).toEqual({
      a: 1,
      b: 2,
    });
  });

  it("encodes canonical CBOR by default (map keys sorted on encoded bytes)", async () => {
    const canonical = await serializeCbor({ b: 2, a: 1 });
    expect(Array.from(canonical)).toEqual([0xa2, 0x61, 0x61, 0x01, 0x61, 0x62, 0x02]);
    expect(Array.from(await serializeCbor(null))).toEqual([0xf6]);
    expect(Array.from(await serializeCbor(true))).toEqual([0xf5]);
    expect(Array.from(await serializeCbor("a"))).toEqual([0x61, 0x61]);
    // canonical: false keeps insertion order
    const insertion = await serializeCbor({ b: 2, a: 1 }, { canonical: false });
    expect(Array.from(insertion)).toEqual([0xa2, 0x61, 0x62, 0x02, 0x61, 0x61, 0x01]);
  });

  it("round-trips through the canonical encoder", async () => {
    const value = { list: [1, 2.5, "x", null, true], nested: { b: "two", a: "one" } };
    expect(await parseCbor(await serializeCbor(value))).toEqual(value);
  });

  it("supports CBOR sequences (RFC 8742)", async () => {
    const sequence = await serializeCborAll([1, "two", { a: 3 }]);
    expect(await parseCborAll(sequence)).toEqual([1, "two", { a: 3 }]);
    expect(await parseCborAll(bytes(0x01, 0x02))).toEqual([1, 2]);
    expect(await parseCborAll(new Uint8Array())).toEqual([]);
  });

  it("rejects non-minimal arguments under strict decode", async () => {
    // 0x18 0x05 is a non-minimal uint 5 (0x05 is the minimal form)
    await expect(parseCbor(bytes(0x18, 0x05))).resolves.toBe(5);
    await expect(parseCbor(bytes(0x18, 0x05), { strict: true })).rejects.toBeInstanceOf(
      ParseError,
    );
  });

  it("refuses text input and malformed bytes with the byte offset", async () => {
    await expect(parseCbor("not bytes" as never)).rejects.toBeInstanceOf(TypeError);
    // a definite-length string header claiming 9 bytes with none
    const err = await parseCbor(bytes(0x69)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ParseError);
    expect((err as ParseError).offset).toBeDefined();
  });
});

describe("YAML document events and streaming walks", () => {
  it("exposes document markers, anchors/aliases, tags, styles and marks", async () => {
    const events = await parseYamlEvents("a: &x 1\nb: *x\n---\nc: !!str 3\n");
    expect(events[0]?.type).toBe("stream-start");
    expect(events.at(-1)?.type).toBe("stream-end");
    const anchored = events.find((event) => event.anchor === "x");
    expect(anchored).toMatchObject({
      type: "scalar",
      value: "1",
      anchor: "x",
      style: "plain",
      line: 1,
      column: 4,
      tagId: "int",
    });
    const alias = events.find((event) => event.type === "alias");
    expect(alias).toMatchObject({ value: "x", line: 2, column: 4 });
    const marked = events.find((event) => event.type === "document-start" && event.explicit);
    expect(marked?.line).toBe(3);
    const tagged = events.find((event) => event.type === "scalar" && event.value === "3");
    expect(tagged?.tag).toBe("tag:yaml.org,2002:str");
    expect(tagged?.tagId).toBe("str");
  });

  it("positions malformed event streams as ParseError", async () => {
    const err = await parseYamlEvents("a: [1\n").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ParseError);
    expect((err as ParseError).line).toBeGreaterThan(0);
  });

  it("walks a multi-document stream tolerantly, one item per document", async () => {
    const items = [];
    for await (const item of eachYamlDocument("---\na: 1\n---\n[bad\n---\nc: 3\n")) {
      items.push(item);
    }
    expect(items.map((item) => item.index)).toEqual([0, 1, 2]);
    expect(items[0]?.document).toEqual({ a: 1 });
    expect(items[1]?.document).toBeUndefined();
    expect(items[1]?.error).toBeInstanceOf(ParseError);
    expect(items[1]?.error?.line).toBe(3);
    expect(items[2]?.document).toEqual({ c: 3 });
  });

  it("parses streamed chunks without buffering the whole stream", async () => {
    const chunks = ["---\na: 1\n", "---\nb: 2\n"];
    async function* source(): AsyncGenerator<Uint8Array> {
      for (const chunk of chunks) yield new TextEncoder().encode(chunk);
    }
    expect(await parseYamlAllAsync(source())).toEqual([{ a: 1 }, { b: 2 }]);
    expect(await parseYamlAllAsync("---\na: 1\n---\nb: 2\n")).toEqual([{ a: 1 }, { b: 2 }]);
    expect(await parseYamlAsync("---\na: 1\n---\n[bad\n")).toEqual({ a: 1 });
  });

  it("wraps YAML parse failures as positioned ParseError", async () => {
    const err = await parseYaml("a:\n  b: 1\n c: 2\n").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ParseError);
    expect((err as ParseError).line).toBe(3);
    expect((err as ParseError).column).toBe(2);
  });
});

describe("TOML document model", () => {
  const SOURCE = '# comment\na = 1\n[server]\nport = 8080\nhost = "x" # tail\n';

  it("addresses values by TOML key path and reads statement spans", async () => {
    const document = await parseTomlDocument(SOURCE);
    expect(document).toBeInstanceOf(TomlDocument);
    expect(document.get("a")).toBe(1);
    expect(document.get("server.port")).toBe(8080);
    expect(document.get("server")).toEqual({ port: 8080, host: "x" });
    expect(document.get("missing")).toBeUndefined();
    expect(document.span("server.port")).toEqual([32, 36]);
    expect(document.span("missing")).toBeNull();
    expect(document.value()).toEqual({ a: 1, server: { port: 8080, host: "x" } });
  });

  it("maps every statement: key/value lines, table headers and comments", async () => {
    const document = await parseTomlDocument(SOURCE);
    const map = document.sourcemap();
    expect(map.map((span) => span.kind)).toEqual([
      "comment",
      "keyvalue",
      "table",
      "keyvalue",
      "keyvalue",
      "comment",
    ]);
    expect(map[1]).toMatchObject({ kind: "keyvalue", key: "a", start: 10, end: 15, line: 2 });
    expect(map[2]).toMatchObject({ kind: "table", key: "server", start: 16, end: 24, line: 3 });
    expect(map[3]).toMatchObject({
      kind: "keyvalue",
      key: "port",
      valueStart: 32,
      valueEnd: 36,
      line: 4,
      column: 1,
    });
  });

  it("edits format-preservingly and re-emits the original bytes with only the edits", async () => {
    const document = await parseTomlDocument(
      '# comment\na = 1\n[server]\nport = 8080\nhost = "x" # tail\n',
    );
    document.setValue("a", "42");
    document.tableSet("server", "host", "'y'");
    expect(document.text).toBe('# comment\na = 42\n[server]\nport = 8080\nhost = \'y\' # tail\n');
    expect(document.emitPreserving()).toBe(document.text);
    expect(document.get("a")).toBe(42);
    expect(document.get("server.host")).toBe("y");
    expect(document.dump()).toContain("a = 42");
  });

  it("supports table removal, key rename, array append and the edit() surface", async () => {
    const document = await parseTomlDocument(
      'a = 1\n[server]\nport = 8080\n[extra]\nx = 1\n',
    );
    document.renameKey("server", "port", "listen");
    expect(document.get("server.listen")).toBe(8080);
    document.removeTable("extra");
    expect(document.get("extra")).toBeUndefined();
    document.tableRemove("server", "listen");
    expect(document.get("server.listen")).toBeUndefined();
    const arrays = await parseTomlDocument('items = [1]\n');
    arrays.arrayAppend("items", "2");
    expect(arrays.get("items")).toEqual([1, 2]);
  });

  it("keeps two documents independent (engine single-slot handle never leaks)", async () => {
    const first = await parseTomlDocument("a = 1\n");
    const second = await parseTomlDocument("b = 2\n");
    expect(first.get("a")).toBe(1);
    expect(second.get("b")).toBe(2);
    expect(first.dump()).toBe("a = 1\n");
    expect(second.dump()).toBe("b = 2\n");
  });

  it("selects the strict TOML 1.0 grammar and the exact numeric model", async () => {
    await expect(parseToml('a = "\\e"')).resolves.toEqual({ a: "\u001b" });
    await expect(parseToml('a = "\\e"', { strictToml10: true })).rejects.toBeInstanceOf(
      ParseError,
    );
    const exact = (await parseToml("a = 9007199254740993\nb = 1.0\n", { exact: true })) as {
      a: bigint;
      b: number;
    };
    expect(exact.a).toBe(9007199254740993n);
    expect(exact.b).toBe(1);
    expect(await serializeToml({ a: 1 }, { exact: true })).toBe("a = 1.0\n");
  });

  it("carries 1-based positions and the byte offset on TOML parse failures", async () => {
    const err = await parseToml("a = \n").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ParseError);
    const positioned = err as ParseError;
    expect(positioned.line).toBe(1);
    expect(positioned.column).toBe(5);
    expect(positioned.offset).toBe(4);
    const strict = await parseToml('a = "\\e"', { strictToml10: true }).catch(
      (e: unknown) => e,
    );
    expect((strict as ParseError).line).toBe(1);
    expect((strict as ParseError).column).toBe(6);
  });

  it("reports every statement-recovery diagnostic", async () => {
    const diagnostics = await validateToml("a = 1\nb =\n");
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({ line: 2, column: 4, message: "expected value" });
    expect(diagnostics[0]?.span).toEqual([9, 9]);
    expect(await validateToml("a = 1\n")).toEqual([]);
  });
});

describe("TOML ↔ JSON Schema 2020-12 face", () => {
  it("compiles a schema and reports violations by TOML path", async () => {
    const compiled = await compileTomlSchema({
      properties: { port: { type: "integer" } },
    });
    expect(compiled).toBeInstanceOf(TomlSchema);
    expect(compiled.validate("port = 8080\n")).toEqual([]);
    expect(compiled.isValid("port = 8080\n")).toBe(true);
    const violations = compiled.validate('port = "x"\n');
    expect(violations).toHaveLength(1);
    expect(violations[0]).toMatchObject({
      path: "port",
      schemaPath: "#/properties.port",
      message: "expected a matching type, found string",
    });
    expect(compiled.isValid('port = "x"\n')).toBe(false);
    compiled.dispose();
  });

  it("refuses a malformed schema", async () => {
    await expect(compileTomlSchema("{bad")).rejects.toBeInstanceOf(ParseError);
  });
});

describe("engine and format-face introspection", () => {
  it("reports the three engine versions from the engines themselves", async () => {
    const versions = await engineVersions();
    expect(versions.leptris).toMatch(/\d+\.\d+/);
    expect(versions.yeptris).toMatch(/^0\.6\./);
    expect(versions.teptris).toMatch(/^0\.3\./);
  });

  it("reports the served faces and the explicit blockers", () => {
    const faces = formatFaces();
    expect(faces.json?.served).toBe(true);
    expect(faces.cbor?.served).toBe(true);
    expect(faces.toml_document_model?.served).toBe(true);
    expect(faces.jsonschema?.served).toBe(true);
    expect(faces.jsonld).toMatchObject({ served: false, blocker: "leptris/reptirs#2" });
    expect(faces.rdf).toMatchObject({ served: false, blocker: "leptris/reptirs#1" });
    expect(faces.package).toMatchObject({ served: false, blocker: "leptris/leptris#2689" });
    expect(faces.engine_selection_registry).toMatchObject({
      served: false,
      blocker: "moxml/moxml-rs#106",
    });
    expect(faces.shacl).toMatchObject({ served: false, blocker: "leptris/reptirs#3" });
    for (const entry of Object.values(faces)) {
      expect(typeof entry.served).toBe("boolean");
      if (!entry.served) expect(entry.blocker).toBeDefined();
    }
  });
});
