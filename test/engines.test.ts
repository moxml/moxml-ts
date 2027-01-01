import { describe, expect, it } from "vitest";
import {
  leptris,
  parseJson,
  parseToml,
  parseYaml,
  parseYamlAll,
  serializeJson,
  serializeToml,
  serializeYaml,
  teptris,
  yeptris,
} from "../src/index.js";

describe("engine family: leptris-ts / yeptris-ts / teptris-ts", () => {
  it("exposes the re-exported engine bindings", async () => {
    expect(typeof leptris?.load).toBe("function");
    expect(typeof yeptris?.load).toBe("function");
    expect(typeof teptris?.init).toBe("function");
  });

  it("parses strict JSON and serializes through the yeptris-ts JSON writer", async () => {
    const value = (await parseJson('{"name":"Ada","n":1}')) as { name: string; n: number };
    expect(value.name).toBe("Ada");
    expect(await serializeJson(value)).toContain('"name":"Ada"');
    // strict RFC 8259: YAML flow syntax is refused (the old YAML-door
    // divergence is closed)
    await expect(parseJson("{name: Ada}")).rejects.toThrow(/not strict JSON/);
  });

  it("parses and serializes YAML through yeptris-ts", async () => {
    const value = (await parseYaml("name: Ada\nitems:\n  - one\n")) as { name: string };
    expect(value.name).toBe("Ada");
    expect(await serializeYaml(value)).toContain("name: Ada");
    expect((await parseYamlAll("---\na: 1\n---\na: 2\n")).length).toBe(2);
  });

  it("parses and serializes TOML through teptris-ts", async () => {
    const value = await parseToml('name = "Ada"\n[server]\nport = 8080\n');
    expect(value.name).toBe("Ada");
    const out = await serializeToml(value);
    expect(out).toContain("name = 'Ada'");
    expect(out).toContain("port = 8080");
  });
});
