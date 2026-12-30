# @xmldom/xmldom compatibility layer

`@moxml/moxml/compat/xmldom` is an opt-in, `@xmldom/xmldom`-compatible
facade over the public moxml-ts API. Code written against
`@xmldom/xmldom` can import this subpath instead of the xmldom package:
parsing goes through the moxml parser (leptris, the one engine
everywhere) and serialization rebuilds the tree through the moxml model
and lets the engine write the bytes — there is no second parser or
second serializer.

The xmldom API is synchronous (`DOMParser.parseFromString` cannot
await), so the compat module initializes the engine and model wasm
modules at import time with a top-level `await`. Import it once before
the first `parseFromString` call.

## Importing

```ts
import { DOMParser, XMLSerializer } from "@moxml/moxml/compat/xmldom";

const doc = new DOMParser().parseFromString(
  '<record id="1042"><name>Ada</name></record>',
  "text/xml",
);
console.log(doc.documentElement!.tagName);        // "record"
console.log(doc.documentElement!.getAttribute("id")); // "1042"
console.log(new XMLSerializer().serializeToString(doc));
```

The main `@moxml/moxml` entry is unchanged and never imports the
compat module; `test/module-graph.test.ts` keeps the Node-builtin-free
module graph of the main entry intact.

## Covered API

### DOMParser

`parseFromString(source, mimeType)`:

| mimeType | Behaviour |
| --- | --- |
| `text/xml`, `application/xml`, `application/xhtml+xml`, `image/svg+xml` | Parsed with moxml's policy-enforcing sync parse (`parseSync`), the same parser and model as the async `parse()`. |
| `text/html` | Parsed with the leptris WHATWG HTML parser (`parseHtmlSync`, the same engine as moxml's `parseHtml`); elements are placed in the XHTML namespace. |

Options: `new DOMParser({ onError, allowDoctype, maxDepth, maxEntityExpansion })`.
A fatal parse error invokes `onError("fatalError", message, null)` (when
provided) and throws the compat `ParseError`, carrying `locator`
(`lineNumber`/`columnNumber`) when the engine reported a position.
`allowDoctype`, `maxDepth` and `maxEntityExpansion` are moxml parser
policy extensions (`ParseOptions`); DOCTYPE is rejected by default.

### XMLSerializer

`serializeToString(node)` serializes a `Document`, `Element`,
`DocumentFragment`, `Comment`, `CDATASection`, `ProcessingInstruction`
or `DocumentType` by rebuilding the node tree through the public moxml
builder (`createElement`, `declareNamespace`, `setAttribute`,
`createText`, `createComment`, `createCData`,
`createProcessingInstruction`, `addChild`, `setRoot`) and calling
`Document.toXml()`. XML declarations captured from the parsed source
are preserved; standalone subtrees carry the namespace declarations
they need.

### DOM Level 2 surface

Node types: `Node`, `Document`, `DocumentFragment`, `DocumentType`,
`Element`, `Attr`, `Text`, `CDATASection`, `Comment`,
`ProcessingInstruction`, with `DOMException`, `ParseError`, `NodeList`
and `NamedNodeMap`.

- `Node`: `nodeType`, `nodeName`, `nodeValue`, `textContent`,
  `ownerDocument`, `parentNode`, `parentElement`, `childNodes`,
  `firstChild`, `lastChild`, `previousSibling`, `nextSibling`,
  `hasChildNodes()`, `appendChild()`, `insertBefore()`, `removeChild()`,
  `replaceChild()`, `cloneNode(deep)`, `normalize()`, `contains()`,
  `isSameNode()`, `lookupNamespaceURI()`, `lookupPrefix()`, node-type
  constants (`Node.ELEMENT_NODE`, ...).
- `Document`: `documentElement`, `doctype`, `implementation`,
  `createElement()`, `createElementNS()`, `createTextNode()`,
  `createComment()`, `createCDATASection()`,
  `createProcessingInstruction()`, `createAttribute()`,
  `createAttributeNS()`, `createDocumentFragment()`,
  `getElementsByTagName()`, `getElementsByTagNameNS()`,
  `getElementById()`, `importNode()`.
- `Element`: `tagName`, `nodeName`, `namespaceURI`, `prefix`,
  `localName`, `attributes`, `getAttribute()`, `setAttribute()`,
  `removeAttribute()`, `hasAttribute()`, `getAttributeNS()`,
  `setAttributeNS()`, `removeAttributeNS()`, `hasAttributeNS()`,
  `getAttributeNode()`, `setAttributeNode()`, `removeAttributeNode()`,
  `getElementsByTagName()`, `getElementsByTagNameNS()`, `children`,
  `firstElementChild`, `lastElementChild`, `childElementCount`.
- `Attr`: `name`, `value`, `nodeValue`, `ownerElement`, `namespaceURI`,
  `prefix`, `localName`.
- `Text` / `CDATASection` / `Comment` / `ProcessingInstruction`:
  `data`, `length`, `textContent`, `substringData()`, `appendData()`,
  `insertData()`, `deleteData()`, `replaceData()`, `splitText()`,
  and `target`/`data` on processing instructions.
- `DOMImplementation`: `createDocument(namespaceURI, qualifiedName,
  doctype)`, `createDocumentType()`, `createHTMLDocument(title)`,
  `hasFeature()`.

Namespace declarations parsed from the source are exposed as `xmlns` /
`xmlns:*` attributes (`getAttribute("xmlns")`, `attributes`), matching
xmldom; declarations synthesized for DOM-built namespaces
(`createElementNS`, `setAttributeNS`) appear in serialized output at the
element that needs them.

## Example workflows

### xmldom-style DOM parse and serialize

```ts
import { DOMParser, XMLSerializer } from "@moxml/moxml/compat/xmldom";

const doc = new DOMParser().parseFromString(xml, "application/xml");
const root = doc.documentElement!;
for (const book of Array.from(root.getElementsByTagName("book"))) {
  console.log(book.getAttribute("id"), book.textContent);
}
const out = new XMLSerializer().serializeToString(doc);
```

### XPath, schema validation and serialization

XPath and XSD validation are moxml's core faces (xmldom itself has no
XPath or schema API); the compat DOM and the core document describe the
same input with the same engine and serializer:

```ts
import { parse, compileXsd, initModel } from "@moxml/moxml";

const doc = await parse('<d:doc xmlns:d="urn:t"><n>42</n></d:doc>');
console.log(doc.xpath("//n")); // "42"

const schema = await compileXsd(xsdSource);
console.log(schema.validate(doc)); // { valid: true, errors: [] }

const xml = doc.toXml();           // engine serialization
```

`(await parse(source)).toXml()` is also the reference the compat
`XMLSerializer` identity rows compare against: for every row of the
identity corpus round-trip family,
`new XMLSerializer().serializeToString(new DOMParser().parseFromString(input, "application/xml"))`
is byte-identical to `(await parse(input)).toXml()`.

## Differences and unsupported behaviour

| Area | @xmldom/xmldom | Compat facade |
| --- | --- | --- |
| Initialization | Synchronous module | The compat module initializes the wasm engine/model with top-level `await` at import time; import it before the first call. |
| DOCTYPE | Parsed into a DocumentType | Rejected by moxml's safe parser policy by default (`ParseError`); pass `allowDoctype: true` to `new DOMParser({ allowDoctype: true })` to admit a trusted DOCTYPE. The public tree API does not expose the parsed doctype node. Document-level comments/PIs and the document type are not reachable through the public tree API and are not serialized. |
| HTML parsing | Legacy libxml2-inspired parser (no implied `<head>`) | leptris WHATWG HTML parser (`parseHtml`): implies `<head>`, HTML5 tree construction. Elements are in the XHTML namespace. `locator` is not supported; `onError` and fatal `ParseError` with line/column are. |
| Serialization of DOM-built namespaces | Declaration emitted after attributes on the element | The model serializes namespace declarations first (`<p:root xmlns:p="urn:x" id="1">`); the tree is semantically identical. `createElementNS(ns, "local")` keeps its namespace and serializes with a declaration instead of xmldom's prefix reuse. |
| Namespace declaration order of multi-declaration elements | Source order | Follows the model's `declaredNamespaces()` order (when an element declares both a default and prefixed namespaces, the model's binding order is used). Single-declaration elements and the identity corpus round-trip byte-identically. |
| `xmlns` attributes created by `setAttribute("xmlns:p", ...)` | `namespaceURI` null, `localName` `"xmlns:p"` | Same shape (recognized as a declaration for serialization). Parsed declarations carry the XMLNS namespace like xmldom's parser produces. |
| `DOMException` / errors | xmldom error classes | Compat `DOMException` (with `code`) and `ParseError` (with `locator`); namespace errors raise `DOMException` `"NamespaceError"`. |
| Events | Not implemented by xmldom | Not implemented (matches xmldom). |
| `XMLSerializer` on an `Attr` | Throws | Throws `TypeError`. |
| Document mutation via core API | N/A | The compat DOM is the mutation surface; the engine parses and serializes. `toDOM()` on a core moxml `Document` continues to return the platform DOM as before. |

## Migration checklist

1. Replace `import { DOMParser, XMLSerializer, DOMImplementation } from "@xmldom/xmldom"`
   with `"@moxml/moxml/compat/xmldom"`.
2. Import the compat module once before the first synchronous
   `parseFromString` call (the module top-level await initializes wasm).
3. Remove any reliance on DOCTYPE, document-level comments/PIs, or
   `onError` warning levels; DOCTYPE is rejected by default and
   document-level nodes are not represented.
4. For HTML, expect WHATWG tree construction (implied `<head>` and
   XHTML namespace).
5. Use the core `@moxml/moxml` API for XPath (`doc.xpathTyped`) and XSD
   validation (`compileXsd`).
