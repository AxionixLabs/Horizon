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
  if (!/^\d{14,17}$/.test(value)) return false;
  return !/^0+$/.test(value);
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
