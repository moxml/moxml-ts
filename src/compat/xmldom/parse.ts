// Converting a moxml document into the compat DOM, and the
// @xmldom/xmldom DOMParser facade. Parsing always goes through the
// moxml-ts public API (parseSync — the same policy-enforcing parse as
// the async parse(); parseHtmlSync — the leptris WHATWG HTML parse);
// never a second parser.
import {
  Document as MoxmlDocument,
  parseSync,
  parseHtmlSync,
  type ParseOptions,
  type Node as MoxmlNode,
} from "../../index.js";
import {
  Attr,
  CDATASection,
  Comment,
  Document,
  Element,
  HTML_NS,
  Node,
  ParseError,
  ProcessingInstruction,
  Text,
  XMLNS_NS,
} from "./dom.js";

const ELEMENT_KIND = 1;
const TEXT_KIND = 2;
const COMMENT_KIND = 3;
const CDATA_KIND = 4;
const PI_KIND = 5;

function convertNode(
  native: MoxmlNode,
  compatDoc: Document,
  htmlNamespace: string | null,
): Node | null {
  switch (native.kind()) {
    case ELEMENT_KIND: {
      const qualified = native.qualifiedName() ?? native.name() ?? "";
      let namespaceURI: string | null = native.namespaceUri() ?? null;
      if (namespaceURI === "") namespaceURI = null;
      if (namespaceURI === null && htmlNamespace !== null) namespaceURI = htmlNamespace;
      const rawPrefix = native.prefix();
      const prefix = rawPrefix === undefined || rawPrefix === "" ? null : rawPrefix;
      const localName = native.localName() ?? qualified;
      const element = new Element(compatDoc, qualified, namespaceURI, prefix, localName);
      for (const decl of native.declaredNamespaces() ?? []) {
        const attr =
          decl.prefix === ""
            ? new Attr(compatDoc, "xmlns", "xmlns", null, XMLNS_NS, decl.uri)
            : new Attr(compatDoc, `xmlns:${decl.prefix}`, decl.prefix, "xmlns", XMLNS_NS, decl.uri);
        attr.ownerElement = element;
        element._attributes.push(attr);
      }
      for (const attr of native.attributes() ?? []) {
        const ns = attr.namespaceUri === "" || attr.namespaceUri === undefined ? null : attr.namespaceUri;
        const converted = new Attr(
          compatDoc,
          attr.name,
          attr.localName,
          attr.prefix === "" || attr.prefix === undefined ? null : attr.prefix,
          ns,
          attr.value,
        );
        converted.ownerElement = element;
        element._attributes.push(converted);
      }
      for (const child of native.children()) {
        const converted = convertNode(child, compatDoc, htmlNamespace);
        if (converted !== null) element.appendChild(converted);
      }
      return element;
    }
    case TEXT_KIND:
      return new Text(compatDoc, native.text() ?? "");
    case COMMENT_KIND:
      return new Comment(compatDoc, native.text() ?? "");
    case CDATA_KIND:
      return new CDATASection(compatDoc, native.text() ?? "");
    case PI_KIND:
      return new ProcessingInstruction(compatDoc, native.piTarget() ?? "", native.text() ?? "");
    default:
      // Doctype (6) and unknown kinds are not exposed by the public
      // tree API; the XML parse policy rejects DOCTYPE by default.
      return null;
  }
}

const XML_DECLARATION_SOURCE = /^(?:\uFEFF)?\s*<\?xml[\s?]/;
const XML_DECLARATION_OUTPUT = /^(?:\uFEFF)?\s*(<\?xml[\s\S]*?\?>)/;

function captureDeclaration(source: string, doc: MoxmlDocument): string | undefined {
  if (!XML_DECLARATION_SOURCE.test(source)) return undefined;
  const match = XML_DECLARATION_OUTPUT.exec(doc.toXml());
  return match === null ? undefined : match[1];
}

export interface CompatParseOptions extends ParseOptions {
  /** @xmldom/xmldom warns/throws through onError; a fatal error is
   * always rethrown as a compat ParseError. */
  onError?: (level: "warning" | "error" | "fatalError", message: string, context: unknown) => void;
}

function toCompatError(err: unknown): ParseError {
  const message = err instanceof Error ? err.message : String(err);
  const candidate = err as { line?: unknown; column?: unknown };
  const line = typeof candidate.line === "number" ? candidate.line : undefined;
  const column = typeof candidate.column === "number" ? candidate.column : undefined;
  const locator = line === undefined ? undefined : { lineNumber: line, columnNumber: column ?? 0 };
  return new ParseError(message, locator, err instanceof Error ? err : undefined);
}

/** Parse XML through moxml's policy-enforcing sync parse and convert
 * the model tree into the compat DOM. */
export function parseXmlDocument(
  source: string,
  options: CompatParseOptions = {},
): Document {
  const parseOptions: ParseOptions = {};
  if (options.allowDoctype !== undefined) parseOptions.allowDoctype = options.allowDoctype;
  if (options.maxEntityExpansion !== undefined) {
    parseOptions.maxEntityExpansion = options.maxEntityExpansion;
  }
  if (options.maxDepth !== undefined) parseOptions.maxDepth = options.maxDepth;
  const native = parseSync(source, parseOptions);
  try {
    const document = new Document();
    document.contentType = "application/xml";
    document.xmlDeclaration = captureDeclaration(source, native);
    const root = native.root();
    if (root !== undefined) {
      const converted = convertNode(root, document, null);
      if (converted !== null) document.appendChild(converted);
    }
    return document;
  } finally {
    native.dispose();
  }
}

/** Parse HTML through leptris's WHATWG parser (the same engine as
 * moxml's parseHtml) and convert it; elements are placed in the
 * XHTML default namespace like an @xmldom/xmldom HTML document. */
export function parseHtmlDocument(source: string): Document {
  const native = new MoxmlDocument(parseHtmlSync(source), true);
  try {
    const document = new Document();
    document.contentType = "text/html";
    document._defaultHtmlNamespace = HTML_NS;
    const root = native.root();
    if (root !== undefined) {
      const converted = convertNode(root, document, HTML_NS);
      if (converted !== null) document.appendChild(converted);
    }
    return document;
  } finally {
    native.dispose();
  }
}

/** @xmldom/xmldom-compatible DOMParser. */
export class DOMParser {
  private readonly options: CompatParseOptions;

  constructor(options?: CompatParseOptions) {
    this.options = options ?? {};
  }

  parseFromString(source: string, mimeType: string): Document {
    const mime = String(mimeType ?? "")
      .split(";")[0]!
      .trim()
      .toLowerCase();
    const text = String(source);
    try {
      if (mime === "text/html") return parseHtmlDocument(text);
      // text/xml, application/xml, application/xhtml+xml,
      // image/svg+xml and any other XML media type share one parse:
      // the engine decides the structure, the model the namespaces.
      return parseXmlDocument(text, this.options);
    } catch (err) {
      const compatError = toCompatError(err);
      const onError = this.options.onError;
      if (onError !== undefined) {
        try {
          onError("fatalError", compatError.message, null);
        } catch (handlerError) {
          const message =
            handlerError instanceof Error ? handlerError.message : String(handlerError);
          throw new ParseError(
            message,
            compatError.locator,
            handlerError instanceof Error ? handlerError : undefined,
          );
        }
      }
      throw compatError;
    }
  }
}
