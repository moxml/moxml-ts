// The browser-side acceptance harness: the same expectations as
// test/acceptance.test.ts, driven by headless Chrome against the
// vendored bundles served over HTTP. Results land on window.__RESULTS
// for the driver script to collect.
const results = [];
const run = async (name, fn) => {
  try {
    await fn();
    results.push([name, true, null]);
  } catch (e) {
    results.push([name, false, String(e && e.message ? e.message : e)]);
  }
};
const assert = (ok, msg) => {
  if (!ok) throw new Error(msg || "assertion failed");
};
const eq = (got, want, msg) => {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g !== w) throw new Error(`${msg || "eq"}: got ${g}, want ${w}`);
};

const { initEngine, parse, createDocument, initModel, RegistryFace, valid_lexical, WildcardFace, parseToDOM, parseHTMLToDOM } = await import("/dist/index.js");

await run("dom bridge: parseHTMLToDOM on the native DOM", async () => {
  await initEngine();
  const dom = await parseHTMLToDOM("<body><p id=\"x\">hello</p><br><ul><li>1</li></ul></body>");
  const ps = dom.getElementsByTagName("p");
  assert(ps.length === 1, "p count");
  assert(ps[0].getAttribute("id") === "x", "p attr");
  assert(ps[0].textContent === "hello", "p text");
  assert(dom.getElementsByTagName("li")[0].textContent === "1", "li");
  assert(dom.getElementsByTagName("img").length === 0, "no img");
});

await run("dom bridge: parseToDOM lands on the native DOM", async () => {
  await initEngine();
  const dom = await parseToDOM('<r lang="en"><a x="1">t</a><b/></r>');
  assert(dom.implementation !== undefined, "native document");
  const root = dom.documentElement;
  assert(root.tagName === "r", "root tag");
  assert(root.getAttribute("lang") === "en", "attr");
  assert(root.getElementsByTagName("a")[0].getAttribute("x") === "1", "child attr");
  assert(root.getElementsByTagName("a")[0].textContent === "t", "text");
  // The platform toolbox over the converted tree.
  assert(dom.getElementsByTagName("b").length === 1, "getElementsByTagName");
});

await run("engine: init + parse + serialize", async () => {
  await initEngine();
  const doc = await parse('<person name="Alice"><age>30</age></person>');
  eq(doc.rootName(), "person", "rootName");
  const xml = doc.toXml();
  assert(xml.includes("Alice") && xml.includes("30"), "round-trip");
});

await run("engine: namespaces + CDATA + comments + PIs survive", async () => {
  const doc = await parse('<root xmlns:ns="http://example.com"><ns:child>data</ns:child></root>');
  assert(doc.toXml().includes("ns:child"), "ns child");
  const c = await parse("<root><![CDATA[<script>alert('x')</script>]]></root>");
  assert(c.toXml().includes("<script>"), "cdata");
  const p = await parse('<?xml version="1.0"?><?pi-target pi-data?><root/>');
  assert(p.toXml().includes("pi-target"), "pi");
});

await run("engine: node handles + builder + typed xpath", async () => {
  const doc = await parse("<root><child>text</child></root>");
  const root = doc.root();
  eq(root.name(), "root", "root name");
  eq(root.children()[0].name(), "child", "child name");

  const built = await createDocument();
  const r = built.createElement("root");
  r.setAttribute("attr", "value");
  r.addChild(built.createText("hello"));
  built.setRoot(r);
  assert(built.toXml().includes('attr="value"'), "builder attr");

  const typed = doc.xpathTyped("/root/child");
  eq(typed.kind(), 0, "nodeset kind");
  eq(typed.nodes()[0].text(), "text", "nodeset text");
  eq(doc.xpathTyped("count(/root/child)").kind(), 2, "number kind");
  eq(doc.xpathTyped("count(/root/child)").number(), 1, "count value");
});

await run("engine: xsd validate both directions", async () => {
  const { compileXsd } = await import("/dist/index.js");
  const schema = await compileXsd(
    '<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema"><xs:element name="r"><xs:complexType><xs:sequence><xs:element name="a" type="xs:string" maxOccurs="unbounded"/></xs:sequence></xs:complexType></xs:element></xs:schema>',
  );
  eq(schema.validate(await parse("<r><a/></r>")).valid, true, "valid instance");
  const bad = schema.validate(await parse("<r><b/></r>"));
  eq(bad.valid, false, "invalid instance");
  assert(bad.errors.length > 0, "error rows");
});

await run("model: lexical + wildcard + entity faces", async () => {
  await initModel();
  eq(valid_lexical("xs:int", "42"), true, "lexical int");
  const w = new WildcardFace("##other", "strict", null, []);
  eq(w.covers("local"), false, "other excludes local");
  eq(w.covers("urn:x"), true, "other admits foreign");
  const reg = new RegistryFace(["nbsp"], [" "]);
  eq(reg.codepoint_for_name("nbsp"), 160, "nbsp codepoint");
  eq(reg.primary_name_for_codepoint(160), "nbsp", "primary");
});

await run("parse policy: maxDepth and the default entity-bomb bound", async () => {
  let rejected = false;
  try {
    // Three non-empty element levels (the engine counts open elements).
    await parse("<a><b><c></c></b></a>", { maxDepth: 2 });
  } catch {
    rejected = true;
  }
  assert(rejected, "maxDepth rejects deeper nesting");
  eq(
    (await parse("<a><b><c></c></b></a>", { maxDepth: 3 })).rootName(),
    "a",
    "maxDepth admits at the limit",
  );
  const decls = ['<!ENTITY e1 "aaaaaaaaaa">'];
  for (let i = 2; i <= 6; i++) decls.push(`<!ENTITY e${i} "${`&e${i - 1};`.repeat(10)}">`);
  let bombRefused = false;
  try {
    await parse(`<!DOCTYPE r [${decls.join("")}]><r>&e6;</r>`);
  } catch (e) {
    bombRefused = /DOCTYPE is forbidden|entity expansion limit exceeded/i.test(
      String(e && e.message ? e.message : e),
    );
  }
  assert(bombRefused, "entity bomb refused by default");
});

await run("format faces: the served/blocked inventory is browser-safe", async () => {
  const { formatFaces, ParseError } = await import("/dist/index.js");
  const faces = formatFaces();
  eq(faces.json.served, true, "json served");
  eq(faces.cbor.served, true, "cbor served");
  eq(faces.jsonld.served, false, "jsonld blocked");
  eq(faces.jsonld.blocker, "leptris/reptirs#2", "jsonld blocker");
  assert(typeof ParseError === "function", "ParseError exported");
});

await run("xslt: compile, apply, params and extension functions in the browser", async () => {
  const { Stylesheet, xsltTransform, xsltCapabilities } = await import("/dist/index.js");
  eq(xsltCapabilities().transform, true, "xslt transform capability");
  eq(xsltCapabilities().extension_functions, true, "xslt extension capability");
  const sheet = await Stylesheet.compile(
    '<xsl:stylesheet xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:my="urn:my" exclude-result-prefixes="my" version="1.0">' +
      '<xsl:output omit-xml-declaration="yes"/>' +
      '<xsl:param name="label" select="\'default\'"/>' +
      '<xsl:template match="/"><out label="{$label}"><xsl:value-of select="my:shout(//item)"/></out></xsl:template>' +
      '</xsl:stylesheet>',
  );
  const out = await sheet.applyToString("<r><item>hi</item></r>", {
    params: { label: "L" },
    functions: { "my:shout": { arity: 1, apply: (args) => String(args[0]).toUpperCase() } },
  });
  eq(out, '<out label="L">HI</out>', "xslt apply with params + extension");
  eq(
    await xsltTransform("<r/>", '<xsl:stylesheet xmlns:xsl="http://www.w3.org/1999/XSL/Transform" version="1.0"><xsl:output omit-xml-declaration="yes"/><xsl:template match="/"><o/></xsl:template></xsl:stylesheet>'),
    "<o/>",
    "xsltTransform",
  );
});

await run("xslt: streaming sink and schema-aware validation in the browser", async () => {
  const { Stylesheet } = await import("/dist/index.js");
  const streamable = await Stylesheet.compile(
    '<xsl:stylesheet xmlns:xsl="http://www.w3.org/1999/XSL/Transform" version="3.0">' +
      '<xsl:output omit-xml-declaration="yes"/>' +
      '<xsl:mode streamable="yes"/>' +
      '<xsl:template match="item"><row id="{@id}"><xsl:value-of select="name"/></row></xsl:template>' +
      '<xsl:template match="/"><out><xsl:apply-templates select="r/item"/></out></xsl:template>' +
      '</xsl:stylesheet>',
  );
  const chunks = [];
  await streamable.streamToSink(
    '<r><item id="a"><name>x</name></item><item id="b"><name>y</name></item></r>',
    (chunk) => chunks.push(chunk),
    { requireStreamable: true, outputChunk: 8 },
  );
  assert(chunks.length > 0, "stream chunks delivered");
  const decoder = new TextDecoder();
  eq(
    chunks.map((c) => decoder.decode(c, { stream: true })).join(""),
    '<out><row id="a">x</row><row id="b">y</row></out>',
    "stream result",
  );
  const schemaAware = await Stylesheet.compile(
    '<xsl:stylesheet xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:xs="http://www.w3.org/2001/XMLSchema" exclude-result-prefixes="xs" version="3.0">' +
      '<xsl:output omit-xml-declaration="yes"/>' +
      '<xsl:import-schema><xs:schema>' +
      '<xs:element name="doc"><xs:complexType><xs:sequence><xs:element name="n" type="xs:integer"/></xs:sequence></xs:complexType></xs:element>' +
      '<xs:element name="n" type="xs:integer"/>' +
      '</xs:schema></xsl:import-schema>' +
      '<xsl:template match="/"><out><xsl:value-of select="data(/doc/n) + 1"/></out></xsl:template>' +
      '</xsl:stylesheet>',
  );
  eq(await schemaAware.isSchemaAware(), true, "schema aware");
  eq(await schemaAware.applyToString("<doc><n>7</n></doc>"), "<out>8</out>", "typed transform");
  await schemaAware.validateSource("<doc><n>7</n></doc>");
  let invalid = false;
  try {
    await schemaAware.validateSource("<doc><n>oops</n></doc>");
  } catch {
    invalid = true;
  }
  assert(invalid, "invalid source rejected");
});

window.__RESULTS = results;
document.title = "moxml-ts-browser-done";
