// The @xmldom/xmldom compatibility facade: real xmldom call sites
// (parseFromString, DOM building, traversal, namespace-aware
// attributes, XMLSerializer) plus the parse->serialize identity rows
// against the core moxml API.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  Attr,
  CDATASection,
  Comment,
  DOMException,
  DOMImplementation,
  DOMParser,
  Document,
  DocumentFragment,
  Element,
  NamedNodeMap,
  Node,
  NodeList,
  ParseError,
  ProcessingInstruction,
  Text,
  XMLSerializer,
} from "../src/compat/xmldom/index.js";
import { parse } from "../src/index.js";

const serializer = new XMLSerializer();
const parser = new DOMParser();

describe("DOMParser.parseFromString", () => {
  it("parses text/xml into a Document with a documentElement", () => {
    const doc = parser.parseFromString(
      '<catalog lang="en"><book id="b1">A Title</book></catalog>',
      "text/xml",
    );
    expect(doc).toBeInstanceOf(Document);
    expect(doc.nodeType).toBe(Node.DOCUMENT_NODE);
    expect(doc.nodeName).toBe("#document");
    const root = doc.documentElement!;
    expect(root).toBeInstanceOf(Element);
    expect(root.tagName).toBe("catalog");
    expect(root.nodeName).toBe("catalog");
    expect(root.getAttribute("lang")).toBe("en");
    const books = root.getElementsByTagName("book");
    expect(books).toBeInstanceOf(NodeList);
    expect(books.length).toBe(1);
    expect(books[0]!.getAttribute("id")).toBe("b1");
    expect(books[0]!.textContent).toBe("A Title");
  });

  it("parses application/xml and preserves the XML declaration", () => {
    const doc = parser.parseFromString(
      '<?xml version="1.0" encoding="UTF-8"?><r><a/></r>',
      "application/xml",
    );
    expect(
      serializer.serializeToString(doc),
    ).toBe('<?xml version="1.0" encoding="UTF-8"?><r><a/></r>');
  });

  it("parses image/svg+xml with namespaces", () => {
    const doc = parser.parseFromString(
      '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10"/></svg>',
      "image/svg+xml",
    );
    const svg = doc.documentElement!;
    expect(svg.tagName).toBe("svg");
    expect(svg.namespaceURI).toBe("http://www.w3.org/2000/svg");
    const rect = svg.getElementsByTagName("rect")[0]!;
    expect(rect.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(rect.getAttribute("width")).toBe("10");
  });

  it("parses text/html through the HTML engine and places it in the XHTML namespace", () => {
    const doc = parser.parseFromString("<html><body><p>x</p></body></html>", "text/html");
    expect(doc.contentType).toBe("text/html");
    const html = doc.documentElement!;
    expect(html.namespaceURI).toBe("http://www.w3.org/1999/xhtml");
    const paragraphs = html.getElementsByTagName("p");
    expect(paragraphs.length).toBe(1);
    expect(paragraphs[0]!.textContent).toBe("x");
  });

  it("throws ParseError with a locator for malformed XML", () => {
    let caught: unknown;
    try {
      parser.parseFromString("<a>", "text/xml");
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ParseError);
    const error = caught as ParseError;
    expect(error.name).toBe("ParseError");
    expect(error.locator?.lineNumber).toBe(1);
    expect(error.locator?.lineNumber).toBeGreaterThan(0);
  });

  it("reports fatal errors through onError and still throws ParseError", () => {
    const seen: string[] = [];
    const reporting = new DOMParser({
      onError: (level, message) => {
        seen.push(`${level}:${message}`);
      },
    });
    expect(() => reporting.parseFromString("<a>", "text/xml")).toThrow(ParseError);
    expect(seen.length).toBe(1);
    expect(seen[0]!.startsWith("fatalError:")).toBe(true);
  });

  it("refuses DOCTYPE by default (moxml safe policy) and accepts it on request", () => {
    const source = '<!DOCTYPE r [<!ENTITY a "b">]><r>&a;</r>';
    expect(() => parser.parseFromString(source, "text/xml")).toThrow(ParseError);
    const doc = new DOMParser({ allowDoctype: true }).parseFromString(source, "text/xml");
    expect(doc.documentElement!.textContent).toBe("b");
  });
});

describe("DOM traversal and node identity", () => {
  const doc = parser.parseFromString(
    "<r>a<b/>c<!--note--><?pi data?><d/></r>",
    "text/xml",
  );
  const root = doc.documentElement!;

  it("exposes childNodes live with indexed access and item()", () => {
    const kids = root.childNodes;
    expect(kids.length).toBe(6);
    expect(kids[0]!.nodeType).toBe(Node.TEXT_NODE);
    expect(kids.item(1)!.nodeName).toBe("b");
    expect(Array.from(kids).map((n) => n.nodeType)).toEqual([3, 1, 3, 8, 7, 1]);
    expect(root.firstChild!.nodeValue).toBe("a");
    expect(root.lastChild!.nodeName).toBe("d");
    expect(kids[1]!.previousSibling!.nodeValue).toBe("a");
    expect(kids[1]!.nextSibling!.nodeValue).toBe("c");
  });

  it("creates typed comment, processing-instruction and CDATA wrapper classes", () => {
    const comment = Array.from(root.childNodes).find((n) => n.nodeType === 8);
    expect(comment).toBeInstanceOf(Comment);
    expect(comment!.nodeValue).toBe("note");
    const pi = Array.from(root.childNodes).find((n) => n.nodeType === 7);
    expect(pi).toBeInstanceOf(ProcessingInstruction);
    expect((pi as ProcessingInstruction).target).toBe("pi");
    expect(pi!.nodeValue).toBe("data");

    const cdataDoc = parser.parseFromString("<r><![CDATA[raw <x>]]></r>", "text/xml");
    const cdata = cdataDoc.documentElement!.firstChild!;
    expect(cdata).toBeInstanceOf(CDATASection);
    expect(cdata.nodeType).toBe(Node.CDATA_SECTION_NODE);
    expect(cdata.nodeValue).toBe("raw <x>");
  });

  it("computes textContent for elements and character-data nodes", () => {
    expect(root.textContent).toBe("ac");
    const text = new Text(null, "hello");
    expect(text.textContent).toBe("hello");
    expect(text.data).toBe("hello");
    expect(text.length).toBe(5);
    expect(text.substringData(1, 3)).toBe("ell");
  });

  it("exposes node constructors for instanceof checks", () => {
    expect(root).toBeInstanceOf(Node);
    const attr = doc.createAttribute("k");
    expect(attr).toBeInstanceOf(Attr);
    expect(attr).toBeInstanceOf(Node);
    expect(root.attributes).toBeInstanceOf(NamedNodeMap);
  });
});

describe("attributes", () => {
  it("reads, sets and removes attributes like xmldom", () => {
    const doc = parser.parseFromString('<r a="1" b="2"/>', "text/xml");
    const root = doc.documentElement!;
    expect(root.getAttribute("a")).toBe("1");
    expect(root.getAttribute("missing")).toBeNull();
    expect(root.hasAttribute("a")).toBe(true);
    expect(root.hasAttribute("missing")).toBe(false);
    expect(root.attributes.length).toBe(2);
    expect(root.attributes.item(1)!.name).toBe("b");
    root.setAttribute("c", "3");
    root.setAttribute("a", "changed");
    expect(root.getAttribute("a")).toBe("changed");
    expect(root.getAttribute("c")).toBe("3");
    root.removeAttribute("b");
    expect(root.hasAttribute("b")).toBe(false);
    expect(serializer.serializeToString(doc)).toBe('<r a="changed" c="3"/>');
  });

  it("exposes parsed namespace declarations as xmlns attributes", () => {
    const doc = parser.parseFromString(
      '<r xmlns="urn:a" xmlns:p="urn:p" p:k="v"><p:x/></r>',
      "text/xml",
    );
    const root = doc.documentElement!;
    expect(root.getAttribute("xmlns")).toBe("urn:a");
    expect(root.getAttribute("xmlns:p")).toBe("urn:p");
    const xmlns = root.getAttributeNode("xmlns")!;
    expect(xmlns.namespaceURI).toBe("http://www.w3.org/2000/xmlns/");
    expect(xmlns.localName).toBe("xmlns");
    const pAttr = root.getAttributeNode("p:k")!;
    expect(pAttr.namespaceURI).toBe("urn:p");
    expect(pAttr.prefix).toBe("p");
    expect(pAttr.localName).toBe("k");
    expect(root.getAttributeNS("urn:p", "k")).toBe("v");
    expect(root.hasAttributeNS("urn:p", "k")).toBe(true);
  });

  it("supports setAttributeNS and synthesized declarations on serialization", () => {
    const doc = parser.parseFromString("<r/>", "text/xml");
    const root = doc.documentElement!;
    root.setAttributeNS("urn:z", "z:attr", "v");
    expect(root.getAttributeNS("urn:z", "attr")).toBe("v");
    expect(serializer.serializeToString(doc)).toBe('<r xmlns:z="urn:z" z:attr="v"/>');
    root.removeAttributeNS("urn:z", "attr");
    expect(root.hasAttributeNS("urn:z", "attr")).toBe(false);
  });

  it("rejects invalid namespace combinations with DOMException NAMESPACE_ERR", () => {
    const doc = parser.parseFromString("<r/>", "text/xml");
    let caught: unknown;
    try {
      doc.createElementNS("urn:x", "a:b:c");
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(DOMException);
    expect((caught as DOMException).name).toBe("NamespaceError");
    expect(() => doc.createElementNS(null, "p:x")).toThrow(DOMException);
    expect(() => doc.documentElement!.setAttributeNS(null, "p:a", "v")).toThrow(DOMException);
  });
});

describe("DOM building through DOMImplementation", () => {
  it("builds a document, attributes, text, comment, CDATA and PI", () => {
    const impl = new DOMImplementation();
    const doc = impl.createDocument("urn:x", "p:root", null);
    expect(doc.implementation).toBe(impl);
    const root = doc.documentElement!;
    expect(root.tagName).toBe("p:root");
    expect(root.prefix).toBe("p");
    expect(root.localName).toBe("root");
    expect(root.namespaceURI).toBe("urn:x");

    root.setAttribute("id", "1");
    const child = doc.createElementNS("urn:x", "p:child");
    const text = doc.createTextNode("hi & <there>");
    child.appendChild(text);
    child.appendChild(doc.createComment("cm"));
    child.appendChild(doc.createCDATASection("cd <x>"));
    root.appendChild(child);
    root.appendChild(doc.createProcessingInstruction("tgt", "data"));

    expect(serializer.serializeToString(doc)).toBe(
      '<p:root xmlns:p="urn:x" id="1">' +
        '<p:child>hi &amp; &lt;there&gt;<!--cm--><![CDATA[cd <x>]]></p:child>' +
        "<?tgt data?></p:root>",
    );
  });

  it("creates no-namespace elements with createElement and namespaced ones with createElementNS", () => {
    const doc = parser.parseFromString("<r/>", "text/xml");
    const plain = doc.createElement("plain");
    expect(plain.namespaceURI).toBeNull();
    expect(plain.localName).toBe("plain");
    const ns = doc.createElementNS("urn:q", "q:kid");
    expect(ns.namespaceURI).toBe("urn:q");
    expect(ns.prefix).toBe("q");
    expect(serializer.serializeToString(ns)).toBe('<q:kid xmlns:q="urn:q"/>');
  });

  it("createHTMLDocument builds html/head/title/body", () => {
    const doc = new DOMImplementation().createHTMLDocument("Title");
    const html = doc.documentElement!;
    expect(html.tagName).toBe("html");
    expect(html.namespaceURI).toBe("http://www.w3.org/1999/xhtml");
    expect(html.getElementsByTagName("title")[0]!.textContent).toBe("Title");
    expect(serializer.serializeToString(doc)).toContain("<!DOCTYPE html>");
  });
});

describe("mutation", () => {
  it("appendChild, insertBefore, replaceChild and removeChild maintain the tree", () => {
    const doc = parser.parseFromString("<r><a/><b/></r>", "text/xml");
    const root = doc.documentElement!;
    const c = doc.createElement("c");
    root.appendChild(c);
    expect(Array.from(root.childNodes).map((n) => n.nodeName)).toEqual(["a", "b", "c"]);
    root.insertBefore(c, root.firstChild);
    expect(Array.from(root.childNodes).map((n) => n.nodeName)).toEqual(["c", "a", "b"]);
    const d = doc.createElement("d");
    root.replaceChild(d, root.childNodes[1]!);
    expect(Array.from(root.childNodes).map((n) => n.nodeName)).toEqual(["c", "d", "b"]);
    root.removeChild(d);
    expect(Array.from(root.childNodes).map((n) => n.nodeName)).toEqual(["c", "b"]);
    expect(root.childNodes.length).toBe(2);
    expect(serializer.serializeToString(doc)).toBe("<r><c/><b/></r>");
  });

  it("cloneNode clones shallow or deep", () => {
    const doc = parser.parseFromString('<r a="1"><b>t</b></r>', "text/xml");
    const root = doc.documentElement!;
    const shallow = root.cloneNode(false) as Element;
    expect(shallow.childNodes.length).toBe(0);
    expect(shallow.getAttribute("a")).toBe("1");
    const deep = root.cloneNode(true) as Element;
    expect(deep.childNodes.length).toBe(1);
    expect(deep.childNodes[0]!.textContent).toBe("t");
    expect(serializer.serializeToString(deep)).toBe('<r a="1"><b>t</b></r>');
  });

  it("textContent assignment replaces children with a text node", () => {
    const doc = parser.parseFromString("<r><a/><b/></r>", "text/xml");
    const root = doc.documentElement!;
    root.textContent = "only";
    expect(root.childNodes.length).toBe(1);
    expect(root.firstChild).toBeInstanceOf(Text);
    expect(serializer.serializeToString(doc)).toBe("<r>only</r>");
  });

  it("DocumentFragment moves its children on insertion", () => {
    const doc = parser.parseFromString("<r/>", "text/xml");
    const root = doc.documentElement!;
    const fragment = doc.createDocumentFragment() as DocumentFragment;
    expect(fragment.nodeType).toBe(Node.DOCUMENT_FRAGMENT_NODE);
    fragment.appendChild(doc.createElement("one"));
    fragment.appendChild(doc.createElement("two"));
    root.appendChild(fragment);
    expect(fragment.childNodes.length).toBe(0);
    expect(Array.from(root.childNodes).map((n) => n.nodeName)).toEqual(["one", "two"]);
    expect(serializer.serializeToString(doc)).toBe("<r><one/><two/></r>");
  });

  it("Document rejects a second document element and text children", () => {
    const doc = parser.parseFromString("<r/>", "text/xml");
    expect(() => doc.appendChild(doc.createElement("second"))).toThrow(DOMException);
    expect(() => doc.appendChild(doc.createTextNode("stray"))).toThrow(DOMException);
  });
});

describe("XMLSerializer", () => {
  it("serializes elements, fragments and individual nodes", () => {
    const doc = parser.parseFromString(
      '<r xmlns:p="urn:p"><p:x><p:y/></p:x><a/></r>',
      "application/xml",
    );
    const root = doc.documentElement!;
    expect(serializer.serializeToString(root.childNodes[0]!)).toBe(
      '<p:x xmlns:p="urn:p"><p:y/></p:x>',
    );
    expect(serializer.serializeToString(root.childNodes[1]!)).toBe("<a/>");
    expect(serializer.serializeToString(doc.createTextNode("a<b&c"))).toBe("a&lt;b&amp;c");
    expect(serializer.serializeToString(doc.createComment("cm"))).toBe("<!--cm-->");
    const fragment = doc.createDocumentFragment();
    fragment.appendChild(doc.createElement("f1"));
    fragment.appendChild(doc.createElement("f2"));
    expect(serializer.serializeToString(fragment)).toBe("<f1/><f2/>");
  });

  it("keeps CDATA, comments, processing instructions and attribute escaping", () => {
    const src = '<r a="1 &lt; 2 &quot;q&quot;"><!--c--><![CDATA[raw]]><?p d?></r>';
    const doc = parser.parseFromString(src, "text/xml");
    expect(serializer.serializeToString(doc)).toBe(src);
  });

  it("round-trips the identity corpus to the core moxml API bytes", async () => {
    const corpus = JSON.parse(
      readFileSync(
        fileURLToPath(new URL("./data/identity-corpus.json", import.meta.url)),
        "utf8",
      ),
    );
    const failures: string[] = [];
    for (const row of corpus.cases.roundtrip as { id: string; input: string }[]) {
      try {
        const fromCompat = serializer.serializeToString(
          parser.parseFromString(row.input, "application/xml"),
        );
        const fromCore = (await parse(row.input)).toXml();
        if (fromCompat !== fromCore) {
          failures.push(
            `${row.id}: compat ${JSON.stringify(fromCompat)} != core ${JSON.stringify(fromCore)}`,
          );
        }
      } catch (err) {
        failures.push(`${row.id}: ${String((err as Error).message ?? err)}`);
      }
    }
    expect(failures).toEqual([]);
  });
});
