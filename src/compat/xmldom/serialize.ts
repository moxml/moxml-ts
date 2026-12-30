// Materializes the compat DOM back into the moxml model and lets the
// engine serialize it: XMLSerializer never writes XML itself. Every
// element, text, comment, CDATA section and processing instruction is
// rebuilt through the public moxml builder (parseSync + createElement /
// declareNamespace / setAttribute / createText / createComment /
// createCData / createProcessingInstruction / addChild / setRoot) and
// read back with Document.toXml().
import {
  parseSync,
  type Document as MoxmlDocument,
  type Node as MoxmlNode,
} from "../../index.js";
import { DOMException } from "./dom.js";
import {
  Attr,
  CDATASection,
  Comment,
  Document,
  Element,
  ProcessingInstruction,
  Text,
  DocumentFragment,
  DocumentType,
  Node,
  isNamespaceDeclarationName,
} from "./dom.js";

const FRAGMENT_ROOT = "moxml-fragment-root";

function emptyBuilder(): MoxmlDocument {
  return parseSync(`<${FRAGMENT_ROOT}/>`);
}

function namespaceDeclarations(element: Element): { prefix: string; uri: string }[] {
  const out: { prefix: string; uri: string }[] = [];
  for (const attr of element._attributes) {
    if (!isNamespaceDeclarationName(attr.name)) continue;
    const prefix = attr.name === "xmlns" ? "" : attr.name.slice(6);
    out.push({ prefix, uri: attr.value });
  }
  return out;
}

function generatedPrefix(scope: Map<string, string>): string {
  for (let i = 1; ; i++) {
    const candidate = `ns${i}`;
    if (!scope.has(candidate)) return candidate;
  }
}

/** Rebuild one compat Element (and its subtree) inside `builder`.
 * `scope` is the namespace bindings in scope at the element; the
 * serializer starts it empty so a standalone subtree carries the
 * declarations it needs (the @xmldom/xmldom subtree-serialization
 * contract). */
function buildElement(
  builder: MoxmlDocument,
  element: Element,
  inheritedScope: Map<string, string>,
): MoxmlNode {
  const scope = new Map(inheritedScope);
  const out = builder.createElement(element.tagName);

  // 1. Explicit xmlns declarations, in attribute order.
  for (const decl of namespaceDeclarations(element)) {
    out.declareNamespace(decl.prefix, decl.uri);
    scope.set(decl.prefix, decl.uri);
  }

  // 2. The element's own namespace binding, synthesized when the DOM
  // was built through createElementNS / DOMImplementation (those carry
  // no xmlns attributes, mirroring xmldom).
  const ns = element.namespaceURI;
  const prefix = element.prefix ?? "";
  if (ns !== null) {
    if (scope.get(prefix) !== ns) {
      out.declareNamespace(prefix, ns);
      scope.set(prefix, ns);
    }
  } else if (element.prefix === null && (scope.get("") ?? "") !== "") {
    // A no-namespace element under a default namespace must undeclare
    // it to keep its DOM namespace.
    out.declareNamespace("", "");
    scope.set("", "");
  }

  // 3. Attributes (declarations are already applied).
  for (const attr of element._attributes) {
    if (isNamespaceDeclarationName(attr.name)) continue;
    let name = attr.name;
    if (attr.namespaceURI !== null) {
      let attrPrefix = attr.prefix ?? "";
      if (attrPrefix === "") {
        // A namespaced attribute without a prefix cannot use the
        // default namespace in XML; assign one in scope.
        attrPrefix = generatedPrefix(scope);
        name = `${attrPrefix}:${attr.localName}`;
      }
      if (scope.get(attrPrefix) !== attr.namespaceURI) {
        out.declareNamespace(attrPrefix, attr.namespaceURI);
        scope.set(attrPrefix, attr.namespaceURI);
      }
    }
    out.setAttribute(name, attr.value);
  }

  // 4. Children.
  for (const child of element._children) {
    appendChildNode(builder, out, child, scope);
  }
  return out;
}

function appendChildNode(
  builder: MoxmlDocument,
  parent: MoxmlNode,
  child: Node,
  scope: Map<string, string>,
): void {
  if (child instanceof Element) {
    parent.addChild(buildElement(builder, child, scope));
  } else if (child instanceof CDATASection) {
    parent.addChild(builder.createCData(child.data));
  } else if (child instanceof Text) {
    if (child.data !== "") parent.addChild(builder.createText(child.data));
  } else if (child instanceof Comment) {
    parent.addChild(builder.createComment(child.data));
  } else if (child instanceof ProcessingInstruction) {
    parent.addChild(builder.createProcessingInstruction(child.target, child.data));
  } else if (child instanceof DocumentFragment) {
    for (const grandchild of child._children) {
      appendChildNode(builder, parent, grandchild, scope);
    }
  } else if (child instanceof DocumentType) {
    // Doctype nodes are not representable in the moxml tree (DOCTYPE
    // is rejected by the safe parse policy); serializeDocument emits
    // them around the document element instead.
  } else if (child instanceof Attr) {
    // Attributes are never children.
  } else {
    throw new DOMException("Unsupported node type in the compat DOM", "HierarchyRequestError");
  }
}

function serializeDoctype(doctype: DocumentType): string {
  let out = `<!DOCTYPE ${doctype.name}`;
  if (doctype.publicId !== "") {
    out += ` PUBLIC ${doctype.publicId}`;
    if (doctype.systemId !== "") out += ` ${doctype.systemId}`;
  } else if (doctype.systemId !== "") {
    out += ` SYSTEM ${doctype.systemId}`;
  }
  if (doctype.internalSubset !== null && doctype.internalSubset !== "") {
    out += ` [${doctype.internalSubset}]`;
  }
  return `${out}>`;
}

function serializeElement(element: Element): string {
  const builder = emptyBuilder();
  try {
    const root = buildElement(builder, element, new Map());
    builder.setRoot(root);
    return builder.toXml();
  } finally {
    builder.dispose();
  }
}

/** Serialize a list of sibling nodes by building them inside a
 * synthetic root element and stripping that root's tags: the engine
 * escapes the character data, writes comments/CDATA/PIs and composes
 * the subtree — nothing is re-implemented here. */
function serializeSiblings(nodes: Node[]): string {
  const builder = emptyBuilder();
  try {
    const root = builder.createElement(FRAGMENT_ROOT);
    const scope = new Map<string, string>();
    for (const node of nodes) appendChildNode(builder, root, node, scope);
    builder.setRoot(root);
    const xml = builder.toXml();
    const selfClosing = `<${FRAGMENT_ROOT}/>`;
    if (xml === selfClosing) return "";
    const open = `<${FRAGMENT_ROOT}>`;
    const close = `</${FRAGMENT_ROOT}>`;
    if (xml.startsWith(open) && xml.endsWith(close)) {
      return xml.slice(open.length, xml.length - close.length);
    }
    return xml;
  } finally {
    builder.dispose();
  }
}

function serializeDocument(document: Document): string {
  let declaration = "";
  if (document.xmlDeclaration !== undefined) declaration = document.xmlDeclaration;
  let doctype = "";
  if (document.doctype !== null) doctype = serializeDoctype(document.doctype);
  const root = document.documentElement;
  let body = "";
  if (root !== null) body = serializeElement(root);
  return declaration + doctype + body;
}

/** The @xmldom/xmldom XMLSerializer surface: serialize a Document,
 * Element, DocumentFragment or individual node to XML through the
 * moxml engine. */
export function serializeToXml(node: Node): string {
  if (node instanceof Document) return serializeDocument(node);
  if (node instanceof Element) return serializeElement(node);
  if (node instanceof DocumentFragment) return serializeSiblings(node._children);
  if (node instanceof DocumentType) return serializeDoctype(node);
  if (node instanceof Attr) {
    throw new TypeError("XMLSerializer cannot serialize an Attr node");
  }
  if (
    node instanceof Text ||
    node instanceof CDATASection ||
    node instanceof Comment ||
    node instanceof ProcessingInstruction
  ) {
    return serializeSiblings([node]);
  }
  throw new TypeError("XMLSerializer cannot serialize this node type");
}
