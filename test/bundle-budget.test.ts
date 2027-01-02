// The wasm bundle size budget (moxml-ts#80): the shipped wasm
// bundles are pinned by sha256 in scripts/fetch-wasm.sh, so their byte
// sizes are deterministic. This test fails when a re-pin grows a bundle
// past its budget, keeping the package payload honest.
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const BUDGETS: Record<string, number> = {
  // leptris-v1.10.42 (engine v1.10.39, incl. the wasm XSLT exports) is
  // 2,132,039 bytes: the engine grew for XSLT extension/streaming/schema.
  "vendor/leptris-ts/leptris_bg.wasm": 2_200_000,
  // moxml-rs v0.7.0 (leptris 1.10.48) is 737,326 bytes: the model bundle
  // grew with the XPath 2.0/3.1 and parser-arena work since 0.1.30.
  "vendor/moxml-ts/moxml_bg.wasm": 800_000,
};

function repoFile(path: string): string {
  return fileURLToPath(new URL(`../${path}`, import.meta.url));
}

describe("wasm bundle size budget", () => {
  for (const [path, budget] of Object.entries(BUDGETS)) {
    it(`${path} stays within ${budget} bytes`, () => {
      const size = statSync(repoFile(path)).size;
      expect(size).toBeGreaterThan(0);
      expect(size).toBeLessThanOrEqual(budget);
    });
  }

  it("pins both bundles and ships them in the package", () => {
    const pkg = JSON.parse(readFileSync(repoFile("package.json"), "utf8")) as {
      files: string[];
    };
    for (const entry of Object.keys(BUDGETS)) {
      expect(pkg.files).toContain(entry);
    }
    for (const pin of ["vendor/leptris-ts/.pin", "vendor/moxml-ts/.pin"]) {
      expect(readFileSync(repoFile(pin), "utf8").trim().length).toBeGreaterThan(0);
    }
  });
});
