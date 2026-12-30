// The untrusted-document attack corpus (moxml/moxml-ruby#879): every row
// of the language-neutral corpus (tests/attack-corpus.json in
// moxml/moxml-testsuite, vendored at test/data/attack-corpus.json) is
// parsed under the row's policy options and must answer the corpus's
// required decision.
//
// The policy is enforced by the moxml-rs wasm model face
// (DocumentFace.parse_with_options). The bundle pinned in
// scripts/fetch-wasm.sh (v0.1.17) predates that export: the rows that
// depend on it are skipped until the pin rides the moxml-rs wasm release,
// while the rows the engine tier can answer still run. The rows the
// moxml-ts API cannot answer identically are pinned as documented
// divergences below.
import { beforeAll, describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import {
  AttributeLimitError,
  hasParsePolicyFace,
  initEngine,
  initModel,
  parse,
  type ParseOptions,
} from "../src/index.js";

interface CorpusCase {
  id: string;
  kind: string;
  input?: string;
  input_hex?: string;
  policy?: {
    allow_doctype?: boolean;
    max_entity_expansion?: number;
    max_depth?: number;
  };
  decision: "allow" | "reject";
  reason?: string | null;
  expect?: {
    root_name?: string;
    element_count?: number;
    attribute_count?: number;
    text_length?: number;
  };
  notes: string;
}

interface Corpus {
  schema: string;
  profile: {
    name: string;
    allow_doctype: boolean;
    max_entity_expansion: number;
    max_depth: number;
  };
  cases: CorpusCase[];
}

const corpus = JSON.parse(
  await readFile(new URL("./data/attack-corpus.json", import.meta.url), "utf8"),
) as Corpus;

const faceAvailable = hasParsePolicyFace();

/**
 * Rows moxml-ts cannot answer identically whatever the wasm bundle:
 *
 * - `huge-attribute-count`: the TS parse refuses an element past
 *   `MAX_ATTRIBUTES` (255) before the engine parse (`AttributeLimitError`).
 *   The corpus note acknowledges a tighter per-element attribute
 *   representation limit; the 300-attribute row is refused, not allowed.
 * - `malformed-encoding-utf8`: `parse` takes a JavaScript string, so
 *   invalid UTF-8 bytes cannot cross the JS-to-wasm boundary (the JS UTF-8
 *   decoder rejects them before `parse`; the engine only ever sees valid
 *   UTF-8).
 */
const DIVERGENCES: Record<string, string> = {
  "huge-attribute-count": "moxml-ts caps elements at 255 attributes (MAX_ATTRIBUTES)",
  "malformed-encoding-utf8": "parse() takes a JS string; invalid UTF-8 is rejected at the JS boundary",
};

/** Reject rows that require the moxml-rs model face: either the row
 * carries a policy override (which the pinned bundle refuses loudly), or
 * the row's refusal is one the lenient engine tier does not make
 * (DOCTYPE/entity policy, depth typing, and namespace/entity
 * well-formedness). */
const POLICY_DEPENDENT_REASONS = new Set([
  "doctype_forbidden",
  "external_entity",
  "entity_limit",
  "depth_limit",
  "undefined_entity",
  "unbound_prefix",
  "duplicate_attribute",
  "namespace_violation",
]);

function needsPolicyFace(testCase: CorpusCase): boolean {
  if (testCase.policy && Object.keys(testCase.policy).length > 0) return true;
  return testCase.decision === "reject" && POLICY_DEPENDENT_REASONS.has(testCase.reason ?? "");
}

/** The corpus reason code for a parse error (moxml-rs `Error` display
 * strings; the mapping is shared with the wasm face and moxml-py).
 * `namespace_violation` is the reserved `xml` prefix/namespace binding
 * (and the other xmlns rules), which the XML reader reports as a
 * malformed-input error carrying the "reserved" message. */
const REASON_PATTERNS: Array<[RegExp, string]> = [
  [/DOCTYPE is forbidden by the parser policy/i, "doctype_forbidden"],
  [/external entities are never resolved/i, "external_entity"],
  [/entity expansion limit exceeded/i, "entity_limit"],
  [/element nesting depth limit exceeded/i, "depth_limit"],
  [/undefined entity &/i, "undefined_entity"],
  [/unbound namespace prefix/i, "unbound_prefix"],
  [/duplicate attribute/i, "duplicate_attribute"],
  [
    /the xml prefix and namespace are reserved|a reserved namespace cannot be the default namespace|invalid namespace declaration|the xmlns namespace cannot be declared/i,
    "namespace_violation",
  ],
  [/not valid UTF-8/i, "invalid_encoding"],
];

function reasonCode(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return REASON_PATTERNS.find(([pattern]) => pattern.test(message))?.[1] ?? "other";
}

function optionsFor(testCase: CorpusCase): ParseOptions | undefined {
  const policy = testCase.policy;
  if (!policy || Object.keys(policy).length === 0) return undefined;
  const options: ParseOptions = {};
  if (policy.allow_doctype !== undefined) options.allowDoctype = policy.allow_doctype;
  if (policy.max_entity_expansion !== undefined) {
    options.maxEntityExpansion = policy.max_entity_expansion;
  }
  if (policy.max_depth !== undefined) options.maxDepth = policy.max_depth;
  return options;
}

function inputFor(testCase: CorpusCase): string {
  if (testCase.input !== undefined) return testCase.input;
  return new TextDecoder("utf-8", { fatal: true }).decode(
    Uint8Array.from(Buffer.from(testCase.input_hex!, "hex")),
  );
}

function byId(id: string): CorpusCase {
  const found = corpus.cases.find((testCase) => testCase.id === id);
  expect(found, `corpus case ${id}`).toBeDefined();
  return found!;
}

beforeAll(async () => {
  await initEngine();
  await initModel();
});

describe("attack corpus: structure", () => {
  it("carries the untrusted profile and the full case set", () => {
    expect(corpus.schema).toBe("moxml-attack-corpus/1");
    expect(corpus.profile.name).toBe("untrusted");
    // Mirrors ParseOptions / moxml-rs ParserPolicy::default().
    expect(corpus.profile.allow_doctype).toBe(false);
    expect(corpus.profile.max_entity_expansion).toBe(1 << 20);
    expect(corpus.profile.max_depth).toBe(256);
    expect(corpus.cases.length).toBeGreaterThanOrEqual(26);
  });
});

describe("attack corpus: documented moxml-ts divergences", () => {
  it("huge-attribute-count is refused by the 255-attribute representation limit", async () => {
    const testCase = byId("huge-attribute-count");
    const error = await parse(testCase.input!).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AttributeLimitError);
    expect(error).toMatchObject({ reason: "attribute_limit", limit: 255 });
  });

  it("malformed-encoding-utf8 is refused at the JS string boundary", () => {
    const testCase = byId("malformed-encoding-utf8");
    const bytes = Uint8Array.from(Buffer.from(testCase.input_hex!, "hex"));
    expect(() => new TextDecoder("utf-8", { fatal: true }).decode(bytes)).toThrow();
  });
});

describe("attack corpus: the default profile bounds the entity bombs", () => {
  for (const id of ["billion-laughs", "quadratic-blowup"]) {
    it(`${id} is refused`, async () => {
      const testCase = byId(id);
      const error = await parse(testCase.input!).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Error);
      // With the policy face the DOCTYPE is refused outright; on the
      // pinned bundle the engine's 1 MB expansion budget stops the bomb.
      expect(String(error)).toMatch(
        faceAvailable ? /DOCTYPE is forbidden/i : /entity expansion limit exceeded/i,
      );
    });
  }
});

describe("attack corpus: every row answers the required decision", () => {
  for (const testCase of corpus.cases) {
    if (DIVERGENCES[testCase.id]) continue;
    if (!faceAvailable && needsPolicyFace(testCase)) {
      it.skip(`${testCase.id} (pending the moxml-rs wasm bundle with DocumentFace.parse_with_options)`, () => {});
      continue;
    }
    it(testCase.id, async () => {
      const xml = inputFor(testCase);
      const options = optionsFor(testCase);
      if (testCase.decision === "reject") {
        const error = await parse(xml, options).then(
          (doc) => {
            doc.dispose();
            return undefined;
          },
          (e: unknown) => e,
        );
        expect(error, "corpus requires reject").toBeDefined();
        expect(reasonCode(error), `${testCase.id} reason`).toBe(testCase.reason);
      } else {
        const doc = await parse(xml, options);
        try {
          const expectBlock = testCase.expect ?? {};
          if (expectBlock.root_name !== undefined) {
            expect(doc.rootName()).toBe(expectBlock.root_name);
          }
          if (expectBlock.element_count !== undefined) {
            expect(doc.elementRows().length).toBe(expectBlock.element_count);
          }
          if (expectBlock.attribute_count !== undefined) {
            expect(doc.root()?.attributes()?.length ?? 0).toBe(expectBlock.attribute_count);
          }
          if (expectBlock.text_length !== undefined) {
            expect(doc.root()?.text()?.length ?? 0).toBe(expectBlock.text_length);
          }
        } finally {
          doc.dispose();
        }
      }
    });
  }
});
