// The untrusted-document parse policy (moxml/moxml-ruby#879):
// parse(xml, options) carries allowDoctype / maxEntityExpansion /
// maxDepth with the moxml-rs ParserPolicy::default() profile — DOCTYPE
// rejected, 1 MiB entity-expansion cap, 256 nesting levels.
//
// The policy check itself is the moxml-rs wasm model face
// (DocumentFace.parse_with_options), carried by the pinned bundle in
// scripts/fetch-wasm.sh (moxml-rs v0.1.28): the behavioral assertions
// run whenever the export is present, and the refusal is pinned for a
// bundle that still predates it.
import { beforeAll, describe, expect, it } from "vitest";
import {
  ParsePolicyUnavailableError,
  hasParsePolicyFace,
  initEngine,
  initModel,
  parse,
  parseLive,
  parseToDOM,
} from "../src/index.js";

beforeAll(async () => {
  await initEngine();
  await initModel();
});

function entityBomb(): string {
  const decls = ['<!ENTITY e1 "aaaaaaaaaa">'];
  for (let i = 2; i <= 6; i++) decls.push(`<!ENTITY e${i} "${`&e${i - 1};`.repeat(10)}">`);
  return `<!DOCTYPE r [${decls.join("")}]><r>&e6;</r>`;
}

const BOMB = entityBomb();
const XXE = '<!DOCTYPE r [<!ENTITY x SYSTEM "file:///etc/passwd">]><r>&x;</r>';
const INTERNAL = '<!DOCTYPE r [<!ENTITY e "hi">]><r>&e;</r>';
const DEEP = "<a>".repeat(3) + "</a>".repeat(3);

describe("parse options: validation", () => {
  it("rejects a non-boolean allowDoctype", async () => {
    await expect(parse("<r/>", { allowDoctype: "yes" as unknown as boolean })).rejects.toThrow(
      TypeError,
    );
  });

  it("rejects maxEntityExpansion outside 0..2^32-1 or non-integers", async () => {
    for (const maxEntityExpansion of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 32]) {
      await expect(parse("<r/>", { maxEntityExpansion })).rejects.toThrow(TypeError);
    }
  });

  it("rejects maxDepth below 1, above 2^31-1 or non-integers", async () => {
    for (const maxDepth of [0, -1, 1.5, Number.NaN, 2 ** 31]) {
      await expect(parse("<r/>", { maxDepth })).rejects.toThrow(TypeError);
    }
  });
});

describe("parse options: maxDepth", () => {
  it("rejects nesting deeper than the cap", async () => {
    await expect(parse(DEEP, { maxDepth: 2 })).rejects.toThrow();
  });

  it("admits nesting at the cap", async () => {
    const doc = await parse(DEEP, { maxDepth: 3 });
    expect(doc.rootName()).toBe("a");
  });

  it("keeps the default 256-level cap", async () => {
    const atLimit = "<a>".repeat(256) + "</a>".repeat(256);
    const pastLimit = "<a>".repeat(257) + "</a>".repeat(257);
    expect((await parse(atLimit)).rootName()).toBe("a");
    await expect(parse(pastLimit)).rejects.toThrow();
  });

  it("reaches the live and DOM bridges", async () => {
    await expect(parseLive(DEEP, { maxDepth: 2 })).rejects.toThrow();
    await expect(parseToDOM(DEEP, { maxDepth: 2 })).rejects.toThrow();
  });
});

describe("parse options: default profile bounds an entity bomb", () => {
  it("refuses an entity bomb by default", async () => {
    // With the policy face: DOCTYPE is rejected outright. While the
    // pinned bundle predates the face: the engine's 1 MB expansion
    // budget refuses it instead.
    await expect(parse(BOMB)).rejects.toThrow(
      /DOCTYPE is forbidden|entity expansion limit exceeded/i,
    );
  });
});

describe.skipIf(!hasParsePolicyFace())("parse policy face (moxml-rs wasm bundle)", () => {
  it("rejects a DOCTYPE by default", async () => {
    await expect(parse("<!DOCTYPE a><a/>")).rejects.toThrow(/DOCTYPE is forbidden/);
  });

  it("accepts an internal-subset DOCTYPE when allowDoctype is true", async () => {
    const doc = await parse(INTERNAL, { allowDoctype: true });
    expect(doc.rootName()).toBe("r");
    expect(doc.xpath("/r")).toBe("hi");
  });

  it("rejects external entities even when allowDoctype is true", async () => {
    await expect(parse(XXE, { allowDoctype: true })).rejects.toThrow(
      /external entities are never resolved/,
    );
  });

  it("accepts an internal parameter-entity declaration under allowDoctype (moxml-rs 0.1.28)", async () => {
    // moxml-rs 0.1.28 added XML 1.0 internal parameter-entity support in
    // its DTD parser: a declared-but-unreferenced internal PE is inert
    // (never expanded, no external resolution), so it is accepted under
    // allowDoctype; external parameter entities and PE references stay
    // refused below and in the attack corpus.
    const doc = await parse('<!DOCTYPE r [<!ENTITY % pe "x">]><r/>', { allowDoctype: true });
    expect(doc.rootName()).toBe("r");
  });

  it("rejects external parameter entities even when allowDoctype is true", async () => {
    await expect(
      parse('<!DOCTYPE r [<!ENTITY % pe SYSTEM "file:///etc/passwd"> %pe;]><r/>', {
        allowDoctype: true,
      }),
    ).rejects.toThrow(/external entities are never resolved/);
  });

  it("bounds entity expansion under allowDoctype with the default and a custom cap", async () => {
    await expect(parse(BOMB, { allowDoctype: true })).rejects.toThrow(
      /entity expansion limit exceeded/,
    );
    await expect(
      parse(BOMB, { allowDoctype: true, maxEntityExpansion: 10_000 }),
    ).rejects.toThrow(/entity expansion limit exceeded/);
  });

  it("reports the depth cap from the policy", async () => {
    await expect(parse(DEEP, { maxDepth: 2 })).rejects.toThrow(
      /element nesting depth limit exceeded/,
    );
  });

  it("maxDepth 1 admits only the root element", async () => {
    await expect(parse("<a><b/></a>", { maxDepth: 1 })).rejects.toThrow(
      /element nesting depth limit exceeded/,
    );
    expect((await parse("<a/>", { maxDepth: 1 })).rootName()).toBe("a");
  });

  it("still surfaces the engine's malformed-input error (line/column)", async () => {
    const error = await parse("<r>\n<c>\n</r>").catch((e: Error) => e);
    expect(String(error)).toMatch(/line|column/i);
  });
});

describe.skipIf(hasParsePolicyFace())("parse options: bundle predates the policy face", () => {
  it("refuses allowDoctype and maxEntityExpansion loudly", async () => {
    for (const options of [
      { allowDoctype: false },
      { allowDoctype: true },
      { maxEntityExpansion: 1024 },
    ]) {
      const err = await parse("<r/>", options).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ParsePolicyUnavailableError);
      expect(err).toMatchObject({ reason: "parse_policy_unavailable" });
    }
  });

  it("still honours maxDepth through the engine tier", async () => {
    expect((await parse(DEEP, { maxDepth: 3 })).rootName()).toBe("a");
    await expect(parse(DEEP, { maxDepth: 2 })).rejects.toThrow();
  });

  it("floors maxDepth 1 at the engine's open-element count (an empty leaf is not counted)", async () => {
    // The engine counts open elements, so until the policy face lands a
    // default-level empty leaf passes `maxDepth: 1`; a nested non-empty
    // element does not.
    expect((await parse("<a><b/></a>", { maxDepth: 1 })).rootName()).toBe("a");
    await expect(parse("<a><b></b></a>", { maxDepth: 1 })).rejects.toThrow();
  });
});
