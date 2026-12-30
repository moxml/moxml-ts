// The @xmldom/xmldom compatibility facade over the public moxml-ts
// API. Opt-in: import "@moxml/moxml/compat/xmldom" instead of (or
// alongside) "@xmldom/xmldom". The module initializes the engine and
// model wasm at import time (top-level await) so DOMParser's
// synchronous parseFromString has a ready engine.
//
//   import { DOMParser, XMLSerializer } from "@moxml/moxml/compat/xmldom";
//   const doc = new DOMParser().parseFromString("<feed/>", "text/xml");
//   const xml = new XMLSerializer().serializeToString(doc);
//
// See docs/compat/xmldom.md for the covered API and differences.
import { initEngine, initModel } from "../../index.js";
import { DOMParser } from "./parse.js";
import { serializeToXml } from "./serialize.js";
import type { Node } from "./dom.js";

export {
  Attr,
  CDATASection,
  Comment,
  DOMException,
  DOMImplementation,
  Document,
  DocumentFragment,
  DocumentType,
  Element,
  NamedNodeMap,
  Node,
  NodeList,
  ParseError,
  ProcessingInstruction,
  Text,
} from "./dom.js";
export { DOMParser } from "./parse.js";
export type { CompatParseOptions } from "./parse.js";

/** The @xmldom/xmldom XMLSerializer. Serialization rebuilds the DOM
 * through the moxml model and lets the engine write the bytes. */
export class XMLSerializer {
  serializeToString(node: Node, _options?: unknown): string {
    return serializeToXml(node);
  }
}

await initEngine();
await initModel();
