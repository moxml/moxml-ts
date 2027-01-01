// The runtime capability report: the faces THIS package serves, under
// the model's capability names (the same key set on every runtime).
// Engine-backed faces are descriptor-authoritative (leptris#1905): a
// face answers true only when the engine's capability bitset serves it
// AND this binding exposes it — a face the engine serves but the
// binding has not bridged is indistinguishable from absent without the
// bitset.
import { engine_capabilities } from "../vendor/leptris-ts/leptris.js";
import { engine } from "./engine.js";

// The engine's LEPTRIS_CAP_* layout (leptris types.h, descriptor
// version 1: bits append, never reorder).
const CAP_DOM = 1 << 1;
const CAP_XPATH = 1 << 2;
const CAP_HTML = 1 << 6;
const CAP_XSD = 1 << 10;
const CAP_XSD_SET = 1 << 11;
const CAP_XSLT = 1 << 14;

/** The model's capability names, one boolean per face. */
export interface Capabilities {
  parse: boolean;
  dom: boolean;
  xpath: boolean;
  xpath2: boolean;
  css: boolean;
  xsd: boolean;
  xsd_set: boolean;
  relaxng: boolean;
  schematron: boolean;
  xslt: boolean;
  c14n: boolean;
  streaming: boolean;
  digest: boolean;
  html: boolean;
  signature: boolean;
  source_spans: boolean;
  parse_error_positions: boolean;
  recover_diagnostics: boolean;
  untrusted_profile: boolean;
  data_plane_rows: boolean;
  unified: boolean;
  yaml: boolean;
  json: boolean;
  toml: boolean;
}

/**
 * What this installed binding + engine serves. The engine-backed faces
 * (`xsd`, `xsd_set`, `html`, `digest`, `dom`, `xpath`) are read from
 * the engine's capability descriptor; the binding-exposed faces are the
 * package's own surface.
 */
export async function capabilities(): Promise<Capabilities> {
  await engine();
  const descriptor = engine_capabilities();
  try {
    const serves = (bit: number): boolean => descriptor.serves(bit);
    return {
      parse: true,
      dom: serves(CAP_DOM),
      xpath: serves(CAP_XPATH),
      xpath2: false,
      css: true,
      xsd: serves(CAP_XSD),
      xsd_set: serves(CAP_XSD_SET),
      relaxng: false,
      schematron: false,
      xslt: serves(CAP_XSLT),
      c14n: true,
      streaming: false,
      digest: true,
      html: serves(CAP_HTML),
      signature: false,
      source_spans: false,
      parse_error_positions: true,
      recover_diagnostics: false,
      untrusted_profile: true,
      data_plane_rows: true,
      unified: false,
      yaml: true,
      json: true,
      toml: true,
    };
  } finally {
    descriptor.free();
  }
}

/** The engine's raw capability descriptor: the bitset plus its
 * descriptor version. */
export async function engineCapabilityDescriptor(): Promise<{
  caps: number;
  descriptorVersion: number;
}> {
  await engine();
  const descriptor = engine_capabilities();
  try {
    return {
      caps: descriptor.caps,
      descriptorVersion: descriptor.descriptor_version,
    };
  } finally {
    descriptor.free();
  }
}
