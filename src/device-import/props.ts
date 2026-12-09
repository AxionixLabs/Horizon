export interface AndroidProps {
  brand?: string;
  manufacturer?: string;
  model?: string;
  osVersion?: string;
  sdk?: string;
  serial?: string;
}

export interface AdbDevice {
  serial: string;
  state: string;
  model?: string;
  product?: string;
  device?: string;
}

const EMPTY_VALUES = new Set(["", "unknown", "null", "not available", "n/a", "none", "-"]);

function clean(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (!trimmed || EMPTY_VALUES.has(trimmed.toLowerCase())) return undefined;
  return trimmed;
}

/** Parse `adb shell getprop` output; missing or "unknown" values stay undefined. */
export function parseGetprop(output: string): AndroidProps {
  const values = new Map<string, string>();
  for (const line of output.split(/\r?\n/)) {
    const match = /^\s*\[([^\]]+)\]\s*:\s*\[(.*)\]\s*$/.exec(line);
    if (match) values.set(match[1]!.trim(), match[2]!);
  }
  return {
    brand: clean(values.get("ro.product.brand")),
    manufacturer: clean(values.get("ro.product.manufacturer")),
    model: clean(values.get("ro.product.model")),
    osVersion: clean(values.get("ro.build.version.release")),
    sdk: clean(values.get("ro.build.version.sdk")),
    serial: clean(values.get("ro.serialno")),
  };
}

/** Parse `adb devices -l`; daemon banners and malformed lines are ignored. */
export function parseAdbDevices(output: string): AdbDevice[] {
  const devices: AdbDevice[] = [];
  for (const raw of output.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("*") || line.startsWith("List of devices attached")) continue;
    const tokens = line.split(/\s+/);
    const serial = tokens[0];
    const state = tokens[1];
    if (!serial || !state) continue;
    if (!["device", "unauthorized", "offline", "recovery", "sideload", "bootloader"].includes(state)) continue;
    const attributes = new Map<string, string>();
    for (const token of tokens.slice(2)) {
      const separator = token.indexOf(":");
      if (separator <= 0) continue;
      attributes.set(token.slice(0, separator), token.slice(separator + 1));
    }
    devices.push({
      serial, state,
      model: clean(attributes.get("model")),
      product: clean(attributes.get("product")),
      device: clean(attributes.get("device")),
    });
  }
  return devices;
}

function looksLikeImei(value: string): boolean {
  return /^\d{15}$/.test(value) && !/^0+$/.test(value) && luhnValid(value);
}

function luhnValid(digits: string): boolean {
  let sum = 0;
  for (let index = 0; index < digits.length; index += 1) {
    let digit = Number(digits[digits.length - 1 - index]);
    if (index % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return sum % 10 === 0;
}

export const IMEI_GETPROP_KEYS = [
  "gsm.sim.imei", "gsm.sim.imei1", "gsm.sim.imei2",
  "persist.radio.imei", "persist.radio.imei1", "persist.radio.imei2",
  "persist.vendor.radio.imei", "persist.vendor.radio.imei1", "persist.vendor.radio.imei2",
  "ril.gsm.imei", "ro.imei", "ro.ril.oem.imei", "ro.ril.oem.imei1", "ro.ril.oem.imei2",
] as const;

function getpropValues(output: string): Map<string, string> {
  const values = new Map<string, string>();
  for (const line of output.split(/\r?\n/)) {
    const match = /^\s*\[([^\]]+)\]\s*:\s*\[(.*)\]\s*$/.exec(line);
    if (match) values.set(match[1]!.trim(), match[2]!);
  }
  return values;
}

/** Last-resort getprop IMEI scan; first 15-digit Luhn-valid value in key order wins. */
export function parseGetpropImei(output: string): string | undefined {
  const values = getpropValues(output);
  for (const key of IMEI_GETPROP_KEYS) {
    const value = values.get(key);
    if (!value) continue;
    for (const candidate of value.match(/\d{15}/g) ?? []) {
      if (looksLikeImei(candidate)) return candidate;
    }
  }
  return undefined;
}

export type ImeiSource = "service-call" | "dumpsys" | "getprop";

export interface ImeiReading {
  source: ImeiSource;
  imei: string;
}

/** Try readers in order, skipping errors and invalid values. */
export function firstImei(
  readers: ReadonlyArray<{ source: ImeiSource; read: () => string | undefined }>,
): ImeiReading | undefined {
  for (const reader of readers) {
    try {
      const imei = reader.read();
      if (imei && looksLikeImei(imei)) return { source: reader.source, imei };
    } catch {
      // A failing method must not block the next one.
    }
  }
  return undefined;
}

/**
 * Parse the UTF-16LE string inside the hex Parcel printed by
 * `service call iphonesubinfo 1 s16 com.android.shell`.
 * Each 8-hex word is little-endian; the ASCII column in quotes is ignored.
 */
export function parseParcelImei(output: string): string | undefined {
  const words = [...output.replace(/'[^']*'/g, " ").matchAll(/(?:^|\s)([0-9a-fA-F]{8})(?=\s|$)/g)]
    .map(match => match[1]!);
  if (words.length === 0) return undefined;
  const bytes: number[] = [];
  for (const word of words) {
    const pairs = word.match(/../g)!;
    for (let index = pairs.length - 1; index >= 0; index -= 1) {
      bytes.push(Number.parseInt(pairs[index]!, 16));
    }
  }
  let text = "";
  for (let index = 0; index + 1 < bytes.length; index += 2) {
    text += String.fromCharCode(bytes[index]! | (bytes[index + 1]! << 8));
  }
  const digits = text.replace(/\D/g, "");
  if (digits.length !== 15 || !luhnValid(digits)) return undefined;
  return digits;
}

/** Best-effort IMEI extraction from `dumpsys iphonesubinfo`; Android 10+ often returns nothing. */
export function parseImei(output: string): string | undefined {
  const labeled = /(?:device\s*id|getdeviceid\s*\(\s*\)|imei(?:\s*\([^)]*\))?)\s*[=:]\s*([0-9][0-9\s-]{12,24})/gi;
  for (const match of output.matchAll(labeled)) {
    const digits = match[1]!.replace(/\D/g, "");
    if (looksLikeImei(digits)) return digits;
  }
  return undefined;
}
