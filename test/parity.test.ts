// Cross-runtime parity faces (moxml#922): the runtime capability
// report and XSD schema-set compilation.
import { beforeAll, describe, expect, it } from "vitest";
import {
  capabilities,
  compileXsdSet,
  engineCapabilityDescriptor,
  initEngine,
  parse,
} from "../src/index.js";

beforeAll(async () => {
  await initEngine();
});

const CAPABILITY_KEYS = [
  "parse",
  "dom",
  "xpath",
  "xpath2",
  "css",
  "xsd",
  "xsd_set",
  "relaxng",
  "schematron",
  "xslt",
  "c14n",
  "streaming",
  "digest",
  "html",
  "signature",
  "source_spans",
  "parse_error_positions",
  "recover_diagnostics",
  "untrusted_profile",
  "data_plane_rows",
  "unified",
  "yaml",
  "json",
  "toml",
].sort();

describe("capabilities", () => {
  it("reports the model's capability names with this tier's answers", async () => {
    const report = await capabilities();
    expect(Object.keys(report).sort()).toEqual(CAPABILITY_KEYS);
    expect(report.parse).toBe(true);
    expect(report.dom).toBe(true);
    expect(report.xpath).toBe(true);
    expect(report.css).toBe(true);
    expect(report.xsd).toBe(true);
    expect(report.xsd_set).toBe(true);
    expect(report.c14n).toBe(true);
    expect(report.digest).toBe(true);
    expect(report.html).toBe(true);
    expect(report.parse_error_positions).toBe(true);
    expect(report.untrusted_profile).toBe(true);
    expect(report.data_plane_rows).toBe(true);
    expect(report.yaml).toBe(true);
    expect(report.json).toBe(true);
    expect(report.toml).toBe(true);
    // Engine-backed faces this binding does not expose yet are
    // reported false, never shimmed.
    expect(report.xpath2).toBe(false);
    expect(report.relaxng).toBe(false);
    expect(report.schematron).toBe(false);
    expect(report.xslt).toBe(false);
    expect(report.streaming).toBe(false);
    expect(report.signature).toBe(false);
    expect(report.source_spans).toBe(false);
    expect(report.recover_diagnostics).toBe(false);
    expect(report.unified).toBe(false);
  });

  it("exposes the engine's raw capability descriptor", async () => {
    const descriptor = await engineCapabilityDescriptor();
    expect(descriptor.descriptorVersion).toBeGreaterThanOrEqual(1);
    expect(descriptor.caps).toBeGreaterThan(0);
  });
});

const TYPES_XSD = `<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema">
  <xs:simpleType name="name">
    <xs:restriction base="xs:string"/>
  </xs:simpleType>
</xs:schema>`;

const NOTE_XSD = `<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema">
  <xs:include schemaLocation="types.xsd"/>
  <xs:element name="note">
    <xs:complexType>
      <xs:sequence>
        <xs:element name="to" type="name"/>
      </xs:sequence>
    </xs:complexType>
  </xs:element>
</xs:schema>`;

describe("XSD schema sets", () => {
  it("compiles a schema set from a path -> content mapping and validates", async () => {
    const schema = await compileXsdSet({
      "schemas/note.xsd": NOTE_XSD,
      "schemas/types.xsd": TYPES_XSD,
    });
    const good = schema.validate(await parse("<note><to>x</to></note>"));
    expect(good.valid).toBe(true);
    expect(good.errors).toEqual([]);

    const bad = schema.validate(await parse("<note><bogus/></note>"));
    expect(bad.valid).toBe(false);
    expect(bad.errors.length).toBeGreaterThan(0);
    schema.dispose();
  });

  it("accepts an explicit entry list (the head document first)", async () => {
    const schema = await compileXsdSet([
      { path: "schemas/note.xsd", content: NOTE_XSD },
      { path: "schemas/types.xsd", content: TYPES_XSD },
    ]);
    const good = schema.validate(await parse("<note><to>ok</to></note>"));
    expect(good.valid).toBe(true);
    schema.dispose();
  });

  it("merges declarations across a schema set without includes", async () => {
    const schema = await compileXsdSet({
      "lib/note.xsd": `<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema">
        <xs:element name="note"><xs:complexType><xs:sequence>
          <xs:element name="to" type="name"/>
        </xs:sequence></xs:complexType></xs:element>
      </xs:schema>`,
      "lib/types.xsd": TYPES_XSD,
    });
    expect(schema.validate(await parse("<note><to>x</to></note>")).valid).toBe(true);
    expect(schema.validate(await parse("<note><wrong/></note>")).valid).toBe(false);
    schema.dispose();
  });

  it("refuses an empty schema set", async () => {
    await expect(compileXsdSet({})).rejects.toThrow("at least one schema document");
  });
});
