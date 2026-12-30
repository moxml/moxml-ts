// A DOM Level 2 Core tree for the @xmldom/xmldom compatibility
// facade. The tree is a plain in-memory DOM: lxml-style callers mutate
// it freely and the compat serializer materializes it back into the
// moxml model (see serialize.ts) — the engine still does the writing,
// never a second serializer.

export const XML_NS = "http://www.w3.org/XML/1998/namespace";
export const XMLNS_NS = "http://www.w3.org/2000/xmlns/";
export const HTML_NS = "http://www.w3.org/1999/xhtml";

export const ELEMENT_NODE = 1;
export const ATTRIBUTE_NODE = 2;
export const TEXT_NODE = 3;
export const CDATA_SECTION_NODE = 4;
export const PROCESSING_INSTRUCTION_NODE = 7;
export const COMMENT_NODE = 8;
export const DOCUMENT_NODE = 9;
export const DOCUMENT_TYPE_NODE = 10;
export const DOCUMENT_FRAGMENT_NODE = 11;

/** DOMException codes (DOM Level 2 + legacy aliases). */
const EXCEPTION_CODES: Record<string, number> = {
  IndexSizeError: 1,
  HierarchyRequestError: 3,
  WrongDocumentError: 4,
  InvalidCharacterError: 5,
  NoModificationAllowedError: 7,
  NotFoundError: 8,
  NotSupportedError: 9,
  InUseAttributeError: 10,
  InvalidStateError: 11,
  SyntaxError: 12,
  InvalidModificationError: 13,
  NamespaceError: 14,
  InvalidAccessError: 15,
  TypeMismatchError: 17,
};

export class DOMException extends Error {
  readonly code: number;
  static readonly INDEX_SIZE_ERR = 1;
  static readonly HIERARCHY_REQUEST_ERR = 3;
  static readonly WRONG_DOCUMENT_ERR = 4;
  static readonly INVALID_CHARACTER_ERR = 5;
  static readonly NO_MODIFICATION_ALLOWED_ERR = 7;
  static readonly NOT_FOUND_ERR = 8;
  static readonly NOT_SUPPORTED_ERR = 9;
  static readonly INUSE_ATTRIBUTE_ERR = 10;
  static readonly INVALID_STATE_ERR = 11;
  static readonly SYNTAX_ERR = 12;
  static readonly INVALID_MODIFICATION_ERR = 13;
  static readonly NAMESPACE_ERR = 14;
  static readonly INVALID_ACCESS_ERR = 15;
  static readonly TYPE_MISMATCH_ERR = 17;

  constructor(message = "", name = "Error") {
    super(message);
    this.name = name;
    this.code = EXCEPTION_CODES[name] ?? 0;
  }
}

/** Raised for a fatal parse error, carrying the engine's locator when
 * it has one (the @xmldom/xmldom ParseError shape). */
export class ParseError extends Error {
  readonly locator?: { lineNumber: number; columnNumber: number };
  override readonly cause?: Error;

  constructor(
    message: string,
    locator?: { lineNumber: number; columnNumber: number },
    cause?: Error,
  ) {
    super(message);
    this.name = "ParseError";
    this.locator = locator;
    if (cause !== undefined) this.cause = cause;
  }
}

const NAME_START = /[A-Za-z_:\u00C0-\u02FF\u0370-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD]/;
const NAME_CHAR = /[A-Za-z0-9_:.\-\u00B7\u00C0-\u02FF\u0370-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD]/;

export function isValidName(name: string): boolean {
  if (name.length === 0) return false;
  if (!NAME_START.test(name[0]!)) return false;
  for (let i = 1; i < name.length; i++) {
    if (!NAME_CHAR.test(name[i]!)) return false;
  }
  return true;
}

export function isValidNCName(name: string): boolean {
  return isValidName(name) && !name.includes(":");
}

function splitQualifiedName(qname: string): { prefix: string | null; localName: string } {
  const at = qname.indexOf(":");
  if (at < 0) return { prefix: null, localName: qname };
  return { prefix: qname.slice(0, at), localName: qname.slice(at + 1) };
}

function checkName(name: string, kind: string): void {
  if (typeof name !== "string" || !isValidName(name)) {
    throw new DOMException(`Invalid ${kind} name: ${JSON.stringify(name)}`, "InvalidCharacterError");
  }
}

export function normalizeNamespace(uri: string | null | undefined): string | null {
  return uri === null || uri === undefined || uri === "" ? null : uri;
}

function checkNamespace(
  namespaceURI: string | null,
  qname: string,
): { prefix: string | null; localName: string } {
  checkName(qname, "qualified");
  const { prefix, localName } = splitQualifiedName(qname);
  if (prefix !== null && !isValidNCName(prefix)) {
    throw new DOMException(`Invalid namespace prefix: ${JSON.stringify(prefix)}`, "NamespaceError");
  }
  if (!isValidNCName(localName)) {
    throw new DOMException(`Invalid local name: ${JSON.stringify(localName)}`, "NamespaceError");
  }
  if (prefix !== null && namespaceURI === null) {
    throw new DOMException(
      `Qualified name ${JSON.stringify(qname)} has a prefix but no namespace`,
      "NamespaceError",
    );
  }
  if (prefix === "xml" && namespaceURI !== XML_NS) {
    throw new DOMException(
      `The xml prefix must be bound to ${XML_NS}`,
      "NamespaceError",
    );
  }
  if ((prefix === "xmlns" || qname === "xmlns") && namespaceURI !== XMLNS_NS) {
    throw new DOMException(
      `The xmlns prefix/name must be bound to ${XMLNS_NS}`,
      "NamespaceError",
    );
  }
  if (namespaceURI === XMLNS_NS && prefix !== "xmlns" && qname !== "xmlns") {
    throw new DOMException(
      `Only xmlns declarations may use the xmlns namespace`,
      "NamespaceError",
    );
  }
  return { prefix, localName };
}

export function isNamespaceDeclarationName(name: string): boolean {
  return name === "xmlns" || name.startsWith("xmlns:");
}

/** A live NodeList: indexed access, `length`, `item`, and iteration
 * all re-read the owning node's current children. */
export class NodeList<T extends Node = Node> implements Iterable<T> {
  constructor(private readonly read: () => T[]) {}

  get length(): number {
    return this.read().length;
  }

  item(index: number): T | null {
    return this.read()[index] ?? null;
  }

  forEach(callback: (node: T, index: number, list: NodeList<T>) => void, thisArg?: unknown): void {
    this.read().forEach((node, index) => callback.call(thisArg, node, index, this));
  }

  entries(): IterableIterator<[number, T]> {
    return this.read().entries();
  }

  keys(): IterableIterator<number> {
    return this.read().keys();
  }

  values(): IterableIterator<T> {
    return this.read().values();
  }

  [Symbol.iterator](): Iterator<T> {
    return this.read()[Symbol.iterator]();
  }
}

function liveList<T extends Node>(read: () => T[]): NodeList<T> {
  const list = new NodeList<T>(read);
  return new Proxy(list, {
    get(obj, prop, receiver) {
      if (typeof prop === "string" && /^(0|[1-9]\d*)$/.test(prop)) {
        return read()[Number(prop)];
      }
      const value: unknown = Reflect.get(obj, prop, receiver);
      return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(obj) : value;
    },
    has(obj, prop) {
      if (typeof prop === "string" && /^(0|[1-9]\d*)$/.test(prop)) {
        return Number(prop) < read().length;
      }
      return Reflect.has(obj, prop);
    },
    ownKeys() {
      const keys: (string | symbol)[] = [];
      for (let i = 0; i < read().length; i++) keys.push(String(i));
      keys.push("length");
      return keys;
    },
    getOwnPropertyDescriptor(obj, prop) {
      if (typeof prop === "string" && /^(0|[1-9]\d*)$/.test(prop)) {
        const items = read();
        const index = Number(prop);
        if (index < items.length) {
          return { value: items[index], writable: false, enumerable: true, configurable: true };
        }
        return undefined;
      }
      if (prop === "length") {
        return { value: read().length, writable: false, enumerable: false, configurable: true };
      }
      return Reflect.getOwnPropertyDescriptor(obj, prop);
    },
  });
}

/** A live NamedNodeMap over an element's attribute list. */
export class NamedNodeMap implements Iterable<Attr> {
  constructor(private readonly read: () => Attr[], private readonly element: Element) {}

  get length(): number {
    return this.read().length;
  }

  item(index: number): Attr | null {
    return this.read()[index] ?? null;
  }

  getNamedItem(name: string): Attr | null {
    return this.read().find((attr) => attr.name === name) ?? null;
  }

  getNamedItemNS(namespaceURI: string | null, localName: string): Attr | null {
    const ns = normalizeNamespace(namespaceURI);
    return (
      this.read().find((attr) => attr.namespaceURI === ns && attr.localName === localName) ?? null
    );
  }

  setNamedItem(attr: Attr): Attr | null {
    return this.element._setAttributeNode(attr, false);
  }

  setNamedItemNS(attr: Attr): Attr | null {
    return this.element._setAttributeNode(attr, true);
  }

  removeNamedItem(name: string): Attr {
    const attr = this.getNamedItem(name);
    if (attr === null) {
      throw new DOMException(`No attribute named ${JSON.stringify(name)}`, "NotFoundError");
    }
    this.element.removeAttributeNode(attr);
    return attr;
  }

  removeNamedItemNS(namespaceURI: string | null, localName: string): Attr {
    const attr = this.getNamedItemNS(namespaceURI, localName);
    if (attr === null) {
      throw new DOMException(
        `No attribute ${JSON.stringify(localName)} in namespace ${JSON.stringify(namespaceURI)}`,
        "NotFoundError",
      );
    }
    this.element.removeAttributeNode(attr);
    return attr;
  }

  [Symbol.iterator](): Iterator<Attr> {
    return this.read()[Symbol.iterator]();
  }
}

function makeNamedNodeMap(element: Element): NamedNodeMap {
  const map = new NamedNodeMap(() => element._attributes, element);
  return new Proxy(map, {
    get(obj, prop, receiver) {
      if (typeof prop === "string" && /^(0|[1-9]\d*)$/.test(prop)) {
        return obj.item(Number(prop)) ?? undefined;
      }
      const value: unknown = Reflect.get(obj, prop, receiver);
      return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(obj) : value;
    },
    has(obj, prop) {
      if (typeof prop === "string" && /^(0|[1-9]\d*)$/.test(prop)) {
        return Number(prop) < obj.length;
      }
      return Reflect.has(obj, prop);
    },
    ownKeys(obj) {
      const keys: (string | symbol)[] = [];
      for (let i = 0; i < obj.length; i++) keys.push(String(i));
      keys.push("length");
      return keys;
    },
    getOwnPropertyDescriptor(obj, prop) {
      if (typeof prop === "string" && /^(0|[1-9]\d*)$/.test(prop)) {
        const attr = obj.item(Number(prop));
        if (attr !== null) {
          return { value: attr, writable: false, enumerable: true, configurable: true };
        }
        return undefined;
      }
      return Reflect.getOwnPropertyDescriptor(obj, prop);
    },
  });
}

/** Base DOM node. */
export class Node {
  static readonly ELEMENT_NODE = ELEMENT_NODE;
  static readonly ATTRIBUTE_NODE = ATTRIBUTE_NODE;
  static readonly TEXT_NODE = TEXT_NODE;
  static readonly CDATA_SECTION_NODE = CDATA_SECTION_NODE;
  static readonly PROCESSING_INSTRUCTION_NODE = PROCESSING_INSTRUCTION_NODE;
  static readonly COMMENT_NODE = COMMENT_NODE;
  static readonly DOCUMENT_NODE = DOCUMENT_NODE;
  static readonly DOCUMENT_TYPE_NODE = DOCUMENT_TYPE_NODE;
  static readonly DOCUMENT_FRAGMENT_NODE = DOCUMENT_FRAGMENT_NODE;

  readonly ownerDocument: Document | null;
  parentNode: Node | null = null;
  /** Internal child list; mutate through the DOM methods. */
  _children: Node[] = [];
  private _childNodes: NodeList<Node> | undefined;

  constructor(ownerDocument: Document | null) {
    this.ownerDocument = ownerDocument;
  }

  get nodeType(): number {
    return 0;
  }

  get nodeName(): string {
    return "";
  }

  get nodeValue(): string | null {
    return null;
  }

  set nodeValue(_value: string | null) {
    // Childless node types ignore nodeValue writes.
  }

  get textContent(): string | null {
    return null;
  }

  set textContent(_value: string | null) {
    // Only Element and DocumentFragment define a textContent setter.
  }

  get childNodes(): NodeList<Node> {
    if (this._childNodes === undefined) {
      this._childNodes = liveList(() => this._children);
    }
    return this._childNodes;
  }

  get firstChild(): Node | null {
    return this._children[0] ?? null;
  }

  get lastChild(): Node | null {
    return this._children[this._children.length - 1] ?? null;
  }

  get previousSibling(): Node | null {
    const parent = this.parentNode;
    if (parent === null) return null;
    const index = parent._children.indexOf(this);
    return index > 0 ? parent._children[index - 1]! : null;
  }

  get nextSibling(): Node | null {
    const parent = this.parentNode;
    if (parent === null) return null;
    const index = parent._children.indexOf(this);
    return index >= 0 && index < parent._children.length - 1 ? parent._children[index + 1]! : null;
  }

  get parentElement(): Element | null {
    return this.parentNode instanceof Element ? this.parentNode : null;
  }

  get attributes(): NamedNodeMap | null {
    return null;
  }

  get namespaceURI(): string | null {
    return null;
  }

  get prefix(): string | null {
    return null;
  }

  get localName(): string | null {
    return null;
  }

  hasChildNodes(): boolean {
    return this._children.length > 0;
  }

  appendChild(child: Node): Node {
    return this._insertChild(child, null);
  }

  insertBefore(newChild: Node, refChild: Node | null): Node {
    if (refChild === null) return this.appendChild(newChild);
    if (refChild.parentNode !== this) {
      throw new DOMException("The reference node is not a child of this node", "NotFoundError");
    }
    return this._insertChild(newChild, refChild);
  }

  removeChild(child: Node): Node {
    const index = this._children.indexOf(child);
    if (index < 0) {
      throw new DOMException("The node to be removed is not a child of this node", "NotFoundError");
    }
    this._children.splice(index, 1);
    child.parentNode = null;
    return child;
  }

  replaceChild(newChild: Node, oldChild: Node): Node {
    if (oldChild.parentNode !== this) {
      throw new DOMException("The node to be replaced is not a child of this node", "NotFoundError");
    }
    if (newChild === oldChild) return oldChild;
    this.insertBefore(newChild, oldChild);
    this.removeChild(oldChild);
    return oldChild;
  }

  /** Insert `child` before `ref` (or at the end when ref is null),
   * expanding a DocumentFragment into its children. */
  _insertChild(child: Node, ref: Node | null): Node {
    if (!(child instanceof Node)) {
      throw new TypeError("appendChild/insertBefore expects a Node");
    }
    if (child instanceof DocumentFragment) {
      for (const grandchild of [...child._children]) {
        this._insertChild(grandchild, ref);
      }
      return child;
    }
    if (child === this || isAncestor(child, this)) {
      throw new DOMException("A node cannot be inserted into itself or its descendant", "HierarchyRequestError");
    }
    this._validateChild(child);
    if (child.parentNode !== null) child.parentNode.removeChild(child);
    if (child instanceof DocumentType || child instanceof Document) {
      // DocumentType/Document nodes keep no parent pointer in children lookups.
    }
    const index = ref === null ? -1 : this._children.indexOf(ref);
    if (index < 0) this._children.push(child);
    else this._children.splice(index, 0, child);
    child.parentNode = this;
    return child;
  }

  /** Hook for per-container child validity (Document allows one
   * document element and no text nodes directly under it). */
  _validateChild(_child: Node): void {
    // default: any node
  }

  cloneNode(deep = false): Node {
    return this._clone(this.ownerDocument, deep);
  }

  _clone(_doc: Document | null, _deep: boolean): Node {
    throw new DOMException("cloneNode is not supported on this node type", "NotSupportedError");
  }

  contains(other: Node | null): boolean {
    let current: Node | null = other;
    while (current !== null) {
      if (current === this) return true;
      current = current.parentNode;
    }
    return false;
  }

  isSameNode(other: Node | null): boolean {
    return other === this;
  }

  normalize(): void {
    let i = 0;
    while (i < this._children.length) {
      const child = this._children[i]!;
      if (child instanceof Text && !(child instanceof CDATASection)) {
        if (child.data === "") {
          this.removeChild(child);
          continue;
        }
        while (i + 1 < this._children.length) {
          const next = this._children[i + 1]!;
          if (next instanceof Text && !(next instanceof CDATASection)) {
            child.data += next.data;
            this.removeChild(next);
          } else {
            break;
          }
        }
      } else {
        child.normalize();
      }
      i += 1;
    }
  }

  lookupNamespaceURI(prefix: string | null): string | null {
    return lookupNamespaceURI(this, prefix);
  }

  lookupPrefix(namespaceURI: string | null): string | null {
    return lookupPrefix(this, namespaceURI);
  }
}

function isAncestor(candidate: Node, node: Node): boolean {
  let current: Node | null = node;
  while (current !== null) {
    if (current === candidate) return true;
    current = current.parentNode;
  }
  return false;
}

function elementDeclaredBindings(element: Element): Map<string, string> {
  const bindings = new Map<string, string>();
  for (const attr of element._attributes) {
    if (!isNamespaceDeclarationName(attr.name)) continue;
    if (attr.name === "xmlns") bindings.set("", attr.value);
    else bindings.set(attr.name.slice(6), attr.value);
  }
  if (element.namespaceURI !== null) {
    bindings.set(element.prefix ?? "", element.namespaceURI);
  }
  return bindings;
}

export function lookupNamespaceURI(node: Node | null, prefix: string | null): string | null {
  const wanted = prefix ?? "";
  if (wanted === "xml") return XML_NS;
  if (wanted === "xmlns") return XMLNS_NS;
  let current: Node | null = node;
  while (current !== null) {
    if (current instanceof Element) {
      const bindings = elementDeclaredBindings(current);
      if (bindings.has(wanted)) {
        const uri = bindings.get(wanted)!;
        return uri === "" ? null : uri;
      }
    } else if (current instanceof Document) {
      if (current._defaultHtmlNamespace !== null && wanted === "") {
        return current._defaultHtmlNamespace;
      }
    }
    current = current.parentNode;
  }
  return null;
}

export function lookupPrefix(node: Node | null, namespaceURI: string | null): string | null {
  const ns = normalizeNamespace(namespaceURI);
  if (ns === null) return null;
  let current: Node | null = node;
  while (current !== null) {
    if (current instanceof Element) {
      for (const [prefix, uri] of elementDeclaredBindings(current)) {
        if (uri === ns) return prefix === "" ? null : prefix;
      }
    }
    current = current.parentNode;
  }
  return null;
}

/** Element node. */
export class Element extends Node {
  readonly _name: string;
  _namespaceURI: string | null;
  _prefix: string | null;
  readonly _localName: string;
  _attributes: Attr[] = [];
  private _attributeMap: NamedNodeMap | undefined;

  constructor(
    ownerDocument: Document | null,
    qualifiedName: string,
    namespaceURI: string | null = null,
    prefix: string | null = null,
    localName: string | null = null,
  ) {
    super(ownerDocument);
    this._name = qualifiedName;
    this._namespaceURI = normalizeNamespace(namespaceURI);
    this._prefix = prefix;
    this._localName = localName ?? splitQualifiedName(qualifiedName).localName;
  }

  override get nodeType(): number {
    return ELEMENT_NODE;
  }

  override get nodeName(): string {
    return this._name;
  }

  get tagName(): string {
    return this._name;
  }

  override get namespaceURI(): string | null {
    return this._namespaceURI;
  }

  override set namespaceURI(value: string | null) {
    this._namespaceURI = normalizeNamespace(value);
  }

  override get prefix(): string | null {
    return this._prefix;
  }

  override get localName(): string {
    return this._localName;
  }

  override get attributes(): NamedNodeMap {
    if (this._attributeMap === undefined) this._attributeMap = makeNamedNodeMap(this);
    return this._attributeMap;
  }

  override get textContent(): string {
    let out = "";
    for (const child of this._children) {
      if (child instanceof Text) out += child.data;
      else if (child instanceof Element) out += child.textContent;
      else if (child instanceof DocumentFragment) out += child.textContent;
    }
    return out;
  }

  override set textContent(value: string | null) {
    for (const child of [...this._children]) this.removeChild(child);
    const text = value === null ? "" : String(value);
    if (text !== "") {
      const doc = this.ownerDocument;
      this.appendChild(doc !== null ? doc.createTextNode(text) : new Text(null, text));
    }
  }

  get children(): NodeList<Element> {
    return liveList(() =>
      this._children.filter((child): child is Element => child instanceof Element),
    );
  }

  get childElementCount(): number {
    let count = 0;
    for (const child of this._children) if (child instanceof Element) count += 1;
    return count;
  }

  get firstElementChild(): Element | null {
    return this._children.find((child): child is Element => child instanceof Element) ?? null;
  }

  get lastElementChild(): Element | null {
    for (let i = this._children.length - 1; i >= 0; i--) {
      const child = this._children[i]!;
      if (child instanceof Element) return child;
    }
    return null;
  }

  getAttribute(name: string): string | null {
    return this._attributes.find((attr) => attr.name === name)?.value ?? null;
  }

  getAttributeNS(namespaceURI: string | null, localName: string): string | null {
    const ns = normalizeNamespace(namespaceURI);
    return (
      this._attributes.find((attr) => attr.namespaceURI === ns && attr.localName === localName)
        ?.value ?? null
    );
  }

  setAttribute(name: string, value: string): void {
    checkName(name, "attribute");
    const text = String(value);
    const existing = this._attributes.find((attr) => attr.name === name);
    if (existing !== undefined) {
      existing._setValue(text);
      return;
    }
    // @xmldom/xmldom's setAttribute keeps the name whole in localName
    // and assigns no namespace (namespace-aware writes go through
    // setAttributeNS).
    const attr = new Attr(this.ownerDocument, name, name, null, null, text);
    attr.ownerElement = this;
    this._attributes.push(attr);
  }

  setAttributeNS(namespaceURI: string | null, qualifiedName: string, value: string): void {
    const ns = normalizeNamespace(namespaceURI);
    const { prefix, localName } = checkNamespace(ns, qualifiedName);
    const text = String(value);
    const existing = this._attributes.find(
      (attr) => attr.namespaceURI === ns && attr.localName === localName,
    );
    if (existing !== undefined) {
      existing._setValue(text);
      existing._qualified = qualifiedName;
      existing._prefix = prefix;
      return;
    }
    const attr = new Attr(this.ownerDocument, qualifiedName, localName, prefix, ns, text);
    attr.ownerElement = this;
    this._attributes.push(attr);
  }

  removeAttribute(name: string): void {
    const index = this._attributes.findIndex((attr) => attr.name === name);
    if (index >= 0) {
      const [attr] = this._attributes.splice(index, 1);
      attr!.ownerElement = null;
    }
  }

  removeAttributeNS(namespaceURI: string | null, localName: string): void {
    const ns = normalizeNamespace(namespaceURI);
    const index = this._attributes.findIndex(
      (attr) => attr.namespaceURI === ns && attr.localName === localName,
    );
    if (index >= 0) {
      const [attr] = this._attributes.splice(index, 1);
      attr!.ownerElement = null;
    }
  }

  hasAttribute(name: string): boolean {
    return this._attributes.some((attr) => attr.name === name);
  }

  hasAttributeNS(namespaceURI: string | null, localName: string): boolean {
    const ns = normalizeNamespace(namespaceURI);
    return this._attributes.some((attr) => attr.namespaceURI === ns && attr.localName === localName);
  }

  hasAttributes(): boolean {
    return this._attributes.length > 0;
  }

  getAttributeNode(name: string): Attr | null {
    return this._attributes.find((attr) => attr.name === name) ?? null;
  }

  getAttributeNodeNS(namespaceURI: string | null, localName: string): Attr | null {
    const ns = normalizeNamespace(namespaceURI);
    return this._attributes.find((attr) => attr.namespaceURI === ns && attr.localName === localName) ?? null;
  }

  setAttributeNode(attr: Attr): Attr | null {
    return this._setAttributeNode(attr, false);
  }

  setAttributeNodeNS(attr: Attr): Attr | null {
    return this._setAttributeNode(attr, true);
  }

  _setAttributeNode(attr: Attr, namespaced: boolean): Attr | null {
    if (!(attr instanceof Attr)) throw new TypeError("setAttributeNode expects an Attr");
    let index: number;
    if (namespaced) {
      index = this._attributes.findIndex(
        (existing) =>
          existing.namespaceURI === attr.namespaceURI && existing.localName === attr.localName,
      );
    } else {
      index = this._attributes.findIndex((existing) => existing.name === attr.name);
    }
    let previous: Attr | null = null;
    if (index >= 0) {
      previous = this._attributes[index]!;
      previous.ownerElement = null;
      this._attributes[index] = attr;
    } else {
      this._attributes.push(attr);
    }
    attr.ownerElement = this;
    return previous;
  }

  removeAttributeNode(attr: Attr): Attr {
    const index = this._attributes.indexOf(attr);
    if (index < 0) {
      throw new DOMException("The attribute is not owned by this element", "NotFoundError");
    }
    this._attributes.splice(index, 1);
    attr.ownerElement = null;
    return attr;
  }

  getElementsByTagName(qualifiedName: string): NodeList<Element> {
    return liveList(() => collectElements(this, (el) => qualifiedName === "*" || el.tagName === qualifiedName));
  }

  getElementsByTagNameNS(namespaceURI: string | null, localName: string): NodeList<Element> {
    return liveList(() =>
      collectElements(this, (el) => {
        if (localName !== "*" && el.localName !== localName) return false;
        if (namespaceURI === "*") return true;
        const ns = normalizeNamespace(namespaceURI);
        return (el.namespaceURI ?? null) === ns;
      }),
    );
  }

  override _clone(doc: Document | null, deep: boolean): Element {
    const clone = new Element(
      doc,
      this._name,
      this._namespaceURI,
      this._prefix,
      this._localName,
    );
    for (const attr of this._attributes) {
      const cloned = new Attr(doc, attr.name, attr.localName, attr.prefix, attr.namespaceURI, attr.value);
      cloned.ownerElement = clone;
      clone._attributes.push(cloned);
    }
    if (deep) {
      for (const child of this._children) clone.appendChild(child._clone(doc, true));
    }
    return clone;
  }
}

function collectElements(root: Node, predicate: (el: Element) => boolean): Element[] {
  const out: Element[] = [];
  const walk = (node: Node): void => {
    for (const child of node._children) {
      if (child instanceof Element) {
        if (predicate(child)) out.push(child);
        walk(child);
      } else if (child instanceof DocumentFragment) {
        walk(child);
      }
    }
  };
  walk(root);
  return out;
}

/** Attribute node. */
export class Attr extends Node {
  _qualified: string;
  readonly _localName: string;
  _prefix: string | null;
  readonly _namespaceURI: string | null;
  _value: string;
  ownerElement: Element | null = null;

  constructor(
    ownerDocument: Document | null,
    qualifiedName: string,
    localName: string,
    prefix: string | null,
    namespaceURI: string | null,
    value: string,
  ) {
    super(ownerDocument);
    this._qualified = qualifiedName;
    this._localName = localName;
    this._prefix = prefix;
    this._namespaceURI = normalizeNamespace(namespaceURI);
    this._value = value;
  }

  override get nodeType(): number {
    return ATTRIBUTE_NODE;
  }

  get name(): string {
    return this._qualified;
  }

  override get nodeName(): string {
    return this._qualified;
  }

  override get localName(): string {
    return this._localName;
  }

  override get prefix(): string | null {
    return this._prefix;
  }

  override get namespaceURI(): string | null {
    return this._namespaceURI;
  }

  get value(): string {
    return this._value;
  }

  set value(value: string) {
    this._setValue(String(value));
  }

  _setValue(value: string): void {
    this._value = value;
  }

  override get nodeValue(): string {
    return this._value;
  }

  override set nodeValue(value: string | null) {
    this._setValue(value === null ? "" : String(value));
  }

  override get textContent(): string {
    return this._value;
  }

  override set textContent(value: string | null) {
    this._setValue(value === null ? "" : String(value));
  }

  get specified(): boolean {
    return true;
  }

  override _clone(doc: Document | null, _deep: boolean): Attr {
    return new Attr(doc, this._qualified, this._localName, this._prefix, this._namespaceURI, this._value);
  }
}

/** CharacterData base: Text, CDATASection, Comment. */
export class CharacterData extends Node {
  _data: string;

  constructor(ownerDocument: Document | null, data: string) {
    super(ownerDocument);
    this._data = data;
  }

  get data(): string {
    return this._data;
  }

  set data(value: string) {
    this._data = String(value);
  }

  get length(): number {
    return this._data.length;
  }

  override get nodeValue(): string {
    return this._data;
  }

  override set nodeValue(value: string | null) {
    this._data = value === null ? "" : String(value);
  }

  override get textContent(): string {
    return this._data;
  }

  override set textContent(value: string | null) {
    this._data = value === null ? "" : String(value);
  }

  substringData(offset: number, count: number): string {
    if (offset < 0 || offset > this._data.length) {
      throw new DOMException("offset out of range", "IndexSizeError");
    }
    return this._data.substr(offset, count);
  }

  appendData(data: string): void {
    this._data += String(data);
  }

  insertData(offset: number, data: string): void {
    this._data = this._data.slice(0, offset) + String(data) + this._data.slice(offset);
  }

  deleteData(offset: number, count: number): void {
    this._data = this._data.slice(0, offset) + this._data.slice(offset + count);
  }

  replaceData(offset: number, count: number, data: string): void {
    this._data = this._data.slice(0, offset) + String(data) + this._data.slice(offset + count);
  }
}

export class Text extends CharacterData {
  override get nodeType(): number {
    return TEXT_NODE;
  }

  override get nodeName(): string {
    return "#text";
  }

  splitText(offset: number): Text {
    const rest = this._data.slice(offset);
    this._data = this._data.slice(0, offset);
    const other = new Text(this.ownerDocument, rest);
    if (this.parentNode !== null) {
      this.parentNode.insertBefore(other, this.nextSibling);
    }
    return other;
  }

  override _clone(doc: Document | null, _deep: boolean): Text {
    return new Text(doc, this._data);
  }

  get wholeText(): string {
    let start: Node = this;
    while (start.previousSibling instanceof Text) start = start.previousSibling;
    let out = "";
    let current: Node | null = start;
    while (current instanceof Text) {
      out += current.data;
      current = current.nextSibling;
    }
    return out;
  }
}

export class CDATASection extends CharacterData {
  override get nodeType(): number {
    return CDATA_SECTION_NODE;
  }

  override get nodeName(): string {
    return "#cdata-section";
  }

  override _clone(doc: Document | null, _deep: boolean): CDATASection {
    return new CDATASection(doc, this._data);
  }
}

export class Comment extends CharacterData {
  override get nodeType(): number {
    return COMMENT_NODE;
  }

  override get nodeName(): string {
    return "#comment";
  }

  override _clone(doc: Document | null, _deep: boolean): Comment {
    return new Comment(doc, this._data);
  }
}

export class ProcessingInstruction extends CharacterData {
  readonly target: string;

  constructor(ownerDocument: Document | null, target: string, data: string) {
    super(ownerDocument, data);
    this.target = target;
  }

  override get nodeType(): number {
    return PROCESSING_INSTRUCTION_NODE;
  }

  override get nodeName(): string {
    return this.target;
  }

  override _clone(doc: Document | null, _deep: boolean): ProcessingInstruction {
    return new ProcessingInstruction(doc, this.target, this._data);
  }
}

export class DocumentType extends Node {
  readonly name: string;
  readonly publicId: string;
  readonly systemId: string;
  readonly internalSubset: string | null;

  constructor(
    ownerDocument: Document | null,
    name: string,
    publicId = "",
    systemId = "",
    internalSubset: string | null = null,
  ) {
    super(ownerDocument);
    this.name = name;
    this.publicId = publicId;
    this.systemId = systemId;
    this.internalSubset = internalSubset;
  }

  override get nodeType(): number {
    return DOCUMENT_TYPE_NODE;
  }

  override get nodeName(): string {
    return this.name;
  }

  override _clone(doc: Document | null, _deep: boolean): DocumentType {
    return new DocumentType(doc, this.name, this.publicId, this.systemId, this.internalSubset);
  }
}

export class DocumentFragment extends Node {
  override get nodeType(): number {
    return DOCUMENT_FRAGMENT_NODE;
  }

  override get nodeName(): string {
    return "#document-fragment";
  }

  override get textContent(): string {
    let out = "";
    for (const child of this._children) {
      out += child.textContent ?? "";
    }
    return out;
  }

  override set textContent(value: string | null) {
    for (const child of [...this._children]) this.removeChild(child);
    const text = value === null ? "" : String(value);
    if (text !== "") {
      const doc = this.ownerDocument;
      this.appendChild(doc !== null ? doc.createTextNode(text) : new Text(null, text));
    }
  }

  override _clone(doc: Document | null, deep: boolean): DocumentFragment {
    const clone = new DocumentFragment(doc);
    if (deep) for (const child of this._children) clone.appendChild(child._clone(doc, true));
    return clone;
  }
}

/** Document node. */
export class Document extends Node {
  /** The default HTML namespace for HTML documents (null for XML). */
  _defaultHtmlNamespace: string | null = null;
  /** The XML declaration captured from the parsed source (the exact
   * text the model emits), prepended by the serializer. */
  xmlDeclaration: string | undefined = undefined;
  /** The MIME type the document was parsed as ("text/xml" default). */
  contentType = "application/xml";
  _implementation: DOMImplementation | undefined;

  constructor() {
    super(null);
  }

  override get nodeType(): number {
    return DOCUMENT_NODE;
  }

  override get nodeName(): string {
    return "#document";
  }

  get implementation(): DOMImplementation {
    if (this._implementation === undefined) {
      this._implementation = new DOMImplementation();
    }
    return this._implementation;
  }

  get documentElement(): Element | null {
    return this._children.find((child): child is Element => child instanceof Element) ?? null;
  }

  get doctype(): DocumentType | null {
    return this._children.find((child): child is DocumentType => child instanceof DocumentType) ?? null;
  }

  override get textContent(): null {
    return null;
  }

  override set textContent(_value: string | null) {
    // Document textContent is null per DOM.
  }

  override _validateChild(child: Node): void {
    if (child instanceof Text || child instanceof CDATASection) {
      throw new DOMException("Text nodes are not allowed directly under a Document", "HierarchyRequestError");
    }
    if (child instanceof Element) {
      const existing = this.documentElement;
      if (existing !== null && existing !== child) {
        throw new DOMException("A Document may contain only one document element", "HierarchyRequestError");
      }
    }
  }

  createElement(tagName: string): Element {
    checkName(tagName, "element");
    const { prefix, localName } = splitQualifiedName(tagName);
    if (this._defaultHtmlNamespace !== null) {
      return new Element(this, tagName, this._defaultHtmlNamespace, prefix, localName);
    }
    return new Element(this, tagName, null, prefix, localName);
  }

  createElementNS(namespaceURI: string | null, qualifiedName: string): Element {
    const ns = normalizeNamespace(namespaceURI);
    const { prefix, localName } = checkNamespace(ns, qualifiedName);
    return new Element(this, qualifiedName, ns, prefix, localName);
  }

  createDocumentFragment(): DocumentFragment {
    return new DocumentFragment(this);
  }

  createTextNode(data: string): Text {
    return new Text(this, String(data));
  }

  createComment(data: string): Comment {
    return new Comment(this, String(data));
  }

  createCDATASection(data: string): CDATASection {
    const text = String(data);
    if (text.includes("]]>")) {
      throw new DOMException("CDATA sections cannot contain ']]>'", "InvalidCharacterError");
    }
    return new CDATASection(this, text);
  }

  createProcessingInstruction(target: string, data: string): ProcessingInstruction {
    checkName(target, "processing-instruction target");
    if (target.includes(":") || target.toLowerCase() === "xml") {
      throw new DOMException(
        `Invalid processing-instruction target: ${JSON.stringify(target)}`,
        "InvalidCharacterError",
      );
    }
    const text = String(data);
    if (text.includes("?>")) {
      throw new DOMException("Processing-instruction data cannot contain '?>'", "InvalidCharacterError");
    }
    return new ProcessingInstruction(this, target, text);
  }

  createAttribute(name: string): Attr {
    checkName(name, "attribute");
    return new Attr(this, name, name, null, null, "");
  }

  createAttributeNS(namespaceURI: string | null, qualifiedName: string): Attr {
    const ns = normalizeNamespace(namespaceURI);
    const { prefix, localName } = checkNamespace(ns, qualifiedName);
    if (ns === XMLNS_NS) {
      // Namespace declaration attributes keep the xmlns name shape.
      return new Attr(this, qualifiedName, localName, prefix, ns, "");
    }
    return new Attr(this, qualifiedName, localName, prefix, ns, "");
  }

  getElementsByTagName(qualifiedName: string): NodeList<Element> {
    return liveList(() => collectElements(this, (el) => qualifiedName === "*" || el.tagName === qualifiedName));
  }

  getElementsByTagNameNS(namespaceURI: string | null, localName: string): NodeList<Element> {
    return liveList(() =>
      collectElements(this, (el) => {
        if (localName !== "*" && el.localName !== localName) return false;
        if (namespaceURI === "*") return true;
        return (el.namespaceURI ?? null) === normalizeNamespace(namespaceURI);
      }),
    );
  }

  getElementById(elementId: string): Element | null {
    const matches = collectElements(this, (el) => el.getAttribute("id") === elementId);
    return matches[0] ?? null;
  }

  importNode(node: Node, deep = false): Node {
    const clone = node._clone(this, deep);
    retargetOwnerDocument(clone, this);
    return clone;
  }

  override _clone(_doc: Document | null, deep: boolean): Document {
    const clone = new Document();
    clone.contentType = this.contentType;
    clone._defaultHtmlNamespace = this._defaultHtmlNamespace;
    clone.xmlDeclaration = this.xmlDeclaration;
    if (deep) {
      for (const child of this._children) {
        clone.appendChild(child._clone(clone, true));
      }
    }
    return clone;
  }
}

function retargetOwnerDocument(node: Node, doc: Document): void {
  (node as { ownerDocument: Document | null }).ownerDocument = doc;
  for (const child of node._children) retargetOwnerDocument(child, doc);
  if (node instanceof Element) {
    for (const attr of node._attributes) {
      (attr as { ownerDocument: Document | null }).ownerDocument = doc;
    }
  }
}

/** DOMImplementation: creates documents and doctypes. */
export class DOMImplementation {
  createDocument(
    namespaceURI: string | null,
    qualifiedName: string,
    doctype: DocumentType | null = null,
  ): Document {
    const doc = new Document();
    doc._implementation = this;
    if (doctype !== null) {
      doc.appendChild(doctype);
      (doctype as { ownerDocument: Document | null }).ownerDocument = doc;
    }
    if (qualifiedName !== "" && qualifiedName !== null && qualifiedName !== undefined) {
      const root = doc.createElementNS(namespaceURI, qualifiedName);
      doc.appendChild(root);
    }
    return doc;
  }

  createDocumentType(
    qualifiedName: string,
    publicId = "",
    systemId = "",
    internalSubset: string | null = null,
  ): DocumentType {
    checkName(qualifiedName, "doctype");
    return new DocumentType(null, qualifiedName, publicId, systemId, internalSubset);
  }

  createHTMLDocument(title: string | false = ""): Document {
    const doc = new Document();
    doc._implementation = this;
    doc.contentType = "text/html";
    doc._defaultHtmlNamespace = HTML_NS;
    doc.appendChild(new DocumentType(doc, "html"));
    const html = doc.createElementNS(HTML_NS, "html");
    doc.appendChild(html);
    if (title !== false) {
      const head = doc.createElementNS(HTML_NS, "head");
      html.appendChild(head);
      const titleElement = doc.createElementNS(HTML_NS, "title");
      if (title !== "") titleElement.appendChild(doc.createTextNode(title));
      head.appendChild(titleElement);
    }
    html.appendChild(doc.createElementNS(HTML_NS, "body"));
    return doc;
  }

  hasFeature(_feature: string, _version: string): boolean {
    return true;
  }
}
