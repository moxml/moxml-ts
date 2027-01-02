// The cross-runtime identity gate (moxml/moxml-ruby#878): every row of
// the language-neutral identity corpus (tests/identity-corpus.json in
// moxml/moxml-testsuite, vendored at tests/data/identity-corpus.json)
// must answer through the model exactly as the committed model answers
// expect. Families this tier does not serve report "unsupported".
// Set IDENTITY_CORPUS to run against another copy of the corpus, and
// IDENTITY_RESULTS to write the per-family verdict JSON the testsuite
// certifier consumes.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { parse } from "../src/document.js";
import { canonicalDigestXml, canonicalizeXml, initModel, strict_admission_findings } from "../src/model.js";
import { parseHtml, serializeWithOptions } from "../src/engine.js";
import {
  parseJson,
  parseToml,
  parseYaml,
  parseYamlAll,
  serializeJson,
  serializeToml,
  serializeYaml,
} from "../src/engines.js";
import { compileXsd } from "../src/xsd.js";
import { Stylesheet } from "../src/xslt.js";

type Row = Record<string, any>;
type FamilyStatus = "pass" | "fail" | "unsupported";

const corpusPath =
  process.env.IDENTITY_CORPUS ??
  fileURLToPath(new URL("./data/identity-corpus.json", import.meta.url));
const corpus = JSON.parse(readFileSync(corpusPath, "utf8"));
const families: Record<string, Row[]> = corpus.cases;
const results: Record<string, FamilyStatus> = {};

const ELEMENT = 1;
const TEXT = 2;
const COMMENT = 3;
const CDATA = 4;
const PI = 5;

function nodePathFromWalk(parentPath: string, child: any, counters: Map<string, number>): string {
  const kind = child.kind();
  if (kind === ELEMENT) {
    const qname = child.qualifiedName();
    const key = `e:${qname}`;
    const index = (counters.get(key) ?? 0) + 1;
    counters.set(key, index);
    return `${parentPath}/${qname}[${index}]`;
  }
  if (kind === TEXT || kind === CDATA) {
    const index = (counters.get("t") ?? 0) + 1;
    counters.set("t", index);
    return `${parentPath}/text()[${index}]`;
  }
  if (kind === COMMENT) {
    const index = (counters.get("c") ?? 0) + 1;
    counters.set("c", index);
    return `${parentPath}/comment()[${index}]`;
  }
  if (kind === PI) {
    const index = (counters.get("p") ?? 0) + 1;
    counters.set("p", index);
    return `${parentPath}/processing-instruction()[${index}]`;
  }
  throw new Error(`unknown node kind ${kind}`);
}

function kindName(kind: number): string {
  if (kind === ELEMENT) return "element";
  if (kind === TEXT || kind === CDATA) return "text";
  if (kind === COMMENT) return "comment";
  if (kind === PI) return "processing_instruction";
  throw new Error(`unknown node kind ${kind}`);
}

/** Walk the document tree and index every node pointer by its
 * canonical corpus path and string value. */
function indexDocument(doc: any): {
  elements: Row[];
  attributes: Row[];
  byPtr: Map<number, { path: string; kind: string; value: string }>;
} {
  const root = doc.root();
  const elements: Row[] = [];
  const attributes: Row[] = [];
  const byPtr = new Map<number, { path: string; kind: string; value: string }>();
  if (root === undefined) return { elements, attributes, byPtr };

  const walk = (node: any, path: string, isRoot: boolean) => {
    const kind = node.kind();
    const value = (): string => node.text() ?? "";
    byPtr.set(node.internal().ptr(), { path, kind: kindName(kind), value: value() });
    if (kind === ELEMENT) {
      const ns = node.namespaceUri();
      elements.push({
        path,
        name: node.qualifiedName(),
        namespace: ns === undefined || ns === "" ? null : ns,
        text: value(),
      });
      for (const attr of node.attributes() ?? []) {
        attributes.push({
          owner: path,
          name: attr.localName,
          namespace:
            attr.namespaceUri === undefined || attr.namespaceUri === ""
              ? null
              : attr.namespaceUri,
          value: attr.value,
        });
      }
      const counters = new Map<string, number>();
      for (const child of node.children()) {
        const childPath = isRoot
          ? nodePathFromWalk(path, child, counters)
          : nodePathFromWalk(path, child, counters);
        walk(child, childPath, false);
      }
    }
  };
  walk(root, `/${root.qualifiedName()}`, true);
  return { elements, attributes, byPtr };
}

function mapError(message: string): string {
  const m = message.toLowerCase();
  if (
    m.includes("empty input") ||
    m.includes("input is empty") ||
    m.includes("empty document") ||
    m.includes("expected the document element")
  ) {
    return "empty_document";
  }
  if (
    m.includes("mismatch") ||
    m.includes("does not match") ||
    m.includes("missing end tag")
  ) {
    return "mismatched_tag";
  }
  return "malformed";
}

/** Canonical JSON text with object keys sorted, so structural equality
 * ignores key order (JS object equality is not defined for maps). */
function canonicalValue(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalValue).join(",")}]`;
  }
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalValue(record[k])}`).join(",")}}`;
  }
  return value === undefined ? "undefined" : JSON.stringify(value);
}

function showValue(value: unknown): string {
  try {
    return canonicalValue(value);
  } catch {
    return String(value);
  }
}

/** The yaml/json/toml families: `value` rows parse to the committed
 * JSON value (and round-trip through the serializer; bytes are not
 * pinned), `documents` rows answer the ordered YAML stream, `reject`
 * rows must throw. */
async function formatFailures(
  rows: Row[],
  parseRow: (input: string) => Promise<unknown>,
  serializeRow: (value: unknown) => Promise<string>,
  parseStreamRow?: (input: string) => Promise<unknown[]>,
): Promise<string[]> {
  const failures: string[] = [];
  for (const row of rows) {
    try {
      if (row.reject === true) {
        let accepted = true;
        try {
          await parseRow(row.input);
        } catch {
          accepted = false;
        }
        if (accepted) failures.push(`${row.id}: parsed without error, want rejection`);
        continue;
      }
      if (Object.prototype.hasOwnProperty.call(row, "documents")) {
        if (parseStreamRow === undefined) {
          failures.push(`${row.id}: no stream parser for a documents row`);
          continue;
        }
        const got = await parseStreamRow(row.input);
        if (canonicalValue(got) !== canonicalValue(row.documents)) {
          failures.push(`${row.id}: documents got ${showValue(got)}, want ${showValue(row.documents)}`);
        }
        continue;
      }
      const got = await parseRow(row.input);
      if (canonicalValue(got) !== canonicalValue(row.value)) {
        failures.push(`${row.id}: got ${showValue(got)}, want ${showValue(row.value)}`);
        continue;
      }
      const text = await serializeRow(got);
      const back = await parseRow(text);
      if (canonicalValue(back) !== canonicalValue(row.value)) {
        failures.push(`${row.id}: round-trip got ${showValue(back)}, want ${showValue(row.value)}`);
      }
    } catch (e: any) {
      failures.push(`${row.id}: errored ${String(e?.message ?? e)}`);
    }
  }
  return failures;
}

beforeAll(async () => {
  await initModel();
});

afterAll(() => {
  // Families this tier does not serve are recorded capability gaps,
  // never omitted (the certifier fails a missing family status).
  for (const family of Object.keys(families)) {
    if (results[family] === undefined) results[family] = "unsupported";
  }
  const out = process.env.IDENTITY_RESULTS;
  if (out !== undefined) {
    writeFileSync(out, JSON.stringify({ typescript: results }, null, 2));
  }
});

function recordFamily(family: string, failures: string[]): void {
  results[family] = failures.length === 0 ? "pass" : "fail";
  expect(failures, `${family} identity failures:\n${failures.join("\n")}`).toEqual([]);
}

describe("identity corpus: roundtrip", () => {
  it("serializes every document to the committed bytes", async () => {
    const failures: string[] = [];
    for (const row of families.roundtrip) {
      try {
        const got = await serializeWithOptions(row.input, 0, true);
        if (got !== row.output) {
          failures.push(`${row.id}: got ${JSON.stringify(got)}, want ${JSON.stringify(row.output)}`);
        }
      } catch (e: any) {
        failures.push(`${row.id}: errored ${String(e?.message ?? e)}`);
      }
    }
    recordFamily("roundtrip", failures);
  });
});

describe("identity corpus: xpath", () => {
  it("answers every XPath evaluation as the committed result", async () => {
    const failures: string[] = [];
    for (const row of families.xpath) {
      try {
        const doc = await parse(row.xml);
        const index = indexDocument(doc);
        const result = doc.xpathTyped(row.expression);
        const expected = row.result;
        if (expected.type === "nodeset") {
          if (!result.isNodeset()) {
            failures.push(`${row.id}: got kind ${result.kind()}, want nodeset`);
            continue;
          }
          const got = result.nodes().map((node: any) => {
            const ptr = node.internal().ptr();
            const entry = index.byPtr.get(ptr);
            if (entry === undefined) {
              throw new Error(`node ptr ${ptr} (kind ${node.kind()}) not in document index`);
            }
            return { path: entry.path, kind: entry.kind, value: entry.value };
          });
          if (JSON.stringify(got) !== JSON.stringify(expected.nodes)) {
            failures.push(`${row.id}: got ${JSON.stringify(got)}, want ${JSON.stringify(expected.nodes)}`);
          }
        } else if (expected.type === "boolean") {
          const got = result.kind() === 1 ? result.boolean() : `kind ${result.kind()}`;
          if (got !== expected.value) {
            failures.push(`${row.id}: got ${JSON.stringify(got)}, want ${JSON.stringify(expected.value)}`);
          }
        } else if (expected.type === "number") {
          const got = result.kind() === 2 ? result.number() : `kind ${result.kind()}`;
          if (got !== expected.value) {
            failures.push(`${row.id}: got ${JSON.stringify(got)}, want ${JSON.stringify(expected.value)}`);
          }
        } else if (expected.type === "string") {
          const got = result.kind() === 3 ? result.stringValue() : `kind ${result.kind()}`;
          if (got !== expected.value) {
            failures.push(`${row.id}: got ${JSON.stringify(got)}, want ${JSON.stringify(expected.value)}`);
          }
        } else {
          failures.push(`${row.id}: unknown expected type ${expected.type}`);
        }
        doc.dispose();
      } catch (e: any) {
        failures.push(`${row.id}: errored ${String(e?.message ?? e)}`);
      }
    }
    recordFamily("xpath", failures);
  });
});

describe("identity corpus: c14n", () => {
  it("canonicalizes and digests every row byte-identically", () => {
    const failures: string[] = [];
    for (const row of families.c14n) {
      try {
        const withComments = row.with_comments === true;
        const canonical = canonicalizeXml(row.input, withComments);
        if (canonical !== row.canonical) {
          failures.push(`${row.id}: canonical got ${JSON.stringify(canonical)}, want ${JSON.stringify(row.canonical)}`);
        }
        const digest = canonicalDigestXml(row.input, withComments);
        const sha = createHash("sha256").update(canonical, "utf8").digest("hex");
        if (digest !== row.digest || digest !== sha) {
          failures.push(`${row.id}: digest got ${digest}, want ${row.digest} (sha ${sha})`);
        }
      } catch (e: any) {
        failures.push(`${row.id}: errored ${String(e?.message ?? e)}`);
      }
    }
    recordFamily("c14n", failures);
  });
});

describe("identity corpus: error_taxonomy", () => {
  it("maps every malformed input to the committed model code", async () => {
    const failures: string[] = [];
    for (const row of families.error_taxonomy) {
      try {
        await parse(row.input);
        failures.push(`${row.id}: parsed without error, want code ${row.code}`);
      } catch (e: any) {
        const got = mapError(String(e?.message ?? e));
        if (got !== row.code) {
          failures.push(`${row.id}: got code ${got}, want ${row.code} (${String(e?.message ?? e)})`);
        }
      }
    }
    recordFamily("error_taxonomy", failures);
  });
});

describe("identity corpus: entity_namespace", () => {
  it("resolves namespaces and expands entities to the committed observations", async () => {
    const failures: string[] = [];
    for (const row of families.entity_namespace) {
      try {
        const doc = await parse(row.xml);
        const { elements, attributes } = indexDocument(doc);
        if (JSON.stringify(elements) !== JSON.stringify(row.elements)) {
          failures.push(`${row.id}: elements got ${JSON.stringify(elements)}, want ${JSON.stringify(row.elements)}`);
        }
        if (JSON.stringify(attributes) !== JSON.stringify(row.attributes)) {
          failures.push(`${row.id}: attributes got ${JSON.stringify(attributes)}, want ${JSON.stringify(row.attributes)}`);
        }
        doc.dispose();
      } catch (e: any) {
        failures.push(`${row.id}: errored ${String(e?.message ?? e)}`);
      }
    }
    recordFamily("entity_namespace", failures);
  });
});

describe("identity corpus: html5", () => {
  it("parses and serializes every HTML document to the committed bytes", async () => {
    const rows = families.html5;
    if (rows === undefined) return;
    const failures: string[] = [];
    for (const row of rows) {
      try {
        const doc = await parseHtml(row.input);
        const got = doc.to_xml();
        doc.free();
        if (got !== row.output) {
          failures.push(`${row.id}: got ${JSON.stringify(got)}, want ${JSON.stringify(row.output)}`);
        }
      } catch (e: any) {
        failures.push(`${row.id}: errored ${String(e?.message ?? e)}`);
      }
    }
    recordFamily("html5", failures);
  });
});

describe("identity corpus: xsd", () => {
  it("answers every schema/instance validity verdict", async () => {
    const rows = families.xsd;
    if (rows === undefined) return;
    const failures: string[] = [];
    for (const row of rows) {
      try {
        const schema = await compileXsd(row.schema);
        const doc = await parse(row.xml);
        const { valid } = schema.validate(doc);
        const facadeValid =
          valid && strict_admission_findings(row.schema, row.xml).length === 0;
        schema.dispose();
        doc.dispose();
        if (facadeValid !== row.valid) {
          failures.push(`${row.id}: valid got ${JSON.stringify(facadeValid)}, want ${JSON.stringify(row.valid)}`);
        }
      } catch (e: any) {
        failures.push(`${row.id}: errored ${String(e?.message ?? e)}`);
      }
    }
    recordFamily("xsd", failures);
  });
});

describe("identity corpus: xslt", () => {
  it("transforms every stylesheet/input to the committed output", async () => {
    const rows = families.xslt;
    if (rows === undefined) return;
    const failures: string[] = [];
    for (const row of rows) {
      try {
        const stylesheet = await Stylesheet.compile(row.stylesheet);
        try {
          const got = await stylesheet.applyToString(row.xml);
          if (got !== row.output) {
            failures.push(
              `${row.id}: got ${JSON.stringify(got)}, want ${JSON.stringify(row.output)}`,
            );
          }
        } finally {
          stylesheet.dispose();
        }
      } catch (e: any) {
        failures.push(`${row.id}: errored ${String(e?.message ?? e)}`);
      }
    }
    recordFamily("xslt", failures);
  });
});

describe("identity corpus: yaml", () => {
  it("answers every value, document stream and rejection row", async () => {
    const rows = families.yaml;
    if (rows === undefined) return;
    const failures = await formatFailures(rows, parseYaml, serializeYaml, parseYamlAll);
    recordFamily("yaml", failures);
  });
});

describe("identity corpus: json", () => {
  it("answers every value and rejection row", async () => {
    const rows = families.json;
    if (rows === undefined) return;
    const failures = await formatFailures(rows, parseJson, serializeJson);
    recordFamily("json", failures);
  });
});

describe("identity corpus: toml", () => {
  it("answers every value and rejection row", async () => {
    const rows = families.toml;
    if (rows === undefined) return;
    const failures = await formatFailures(rows, parseToml, (value) =>
      serializeToml(value as Record<string, unknown>),
    );
    recordFamily("toml", failures);
  });
});
