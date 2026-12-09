import assert from "node:assert/strict";
import { test } from "node:test";
import { firstImei, parseAdbDevices, parseGetprop, parseGetpropImei, parseImei, parseParcelImei } from "../../src/device-import/props.js";

test("parses getprop values, including spaces, and keeps missing fields undefined", () => {
  const props = parseGetprop([
    "[ro.product.brand]: [google]",
    "[ro.product.manufacturer]: [Google]",
    "[ro.product.model]: [Pixel 9 Pro]",
    "[ro.build.version.release]: [16]",
    "[ro.build.version.sdk]: [36]",
    "[ro.serialno]: [ABC123]",
    "",
  ].join("\r\n"));
  assert.deepEqual(props, {
    brand: "google", manufacturer: "Google", model: "Pixel 9 Pro",
    osVersion: "16", sdk: "36", serial: "ABC123",
  });
  assert.deepEqual(parseGetprop("[ro.product.brand]: [unknown]\n[ro.product.model]: []"), {
    brand: undefined, manufacturer: undefined, model: undefined,
    osVersion: undefined, sdk: undefined, serial: undefined,
  });
  assert.deepEqual(parseGetprop("garbage\n[broken] value\n[]: [x]"), {
    brand: undefined, manufacturer: undefined, model: undefined,
    osVersion: undefined, sdk: undefined, serial: undefined,
  });
});

test("parses adb devices, unauthorized and offline states, and ignores banners", () => {
  const output = [
    "* daemon not running; starting now at tcp:5037",
    "* daemon started successfully",
    "List of devices attached",
    "ABC123\tdevice product:panther model:Pixel_9_Pro device:panther transport_id:1",
    "XYZ789\tunauthorized usb:1-2 transport_id:2",
    "OLD000\toffline transport_id:3",
    "",
  ].join("\n");
  const devices = parseAdbDevices(output);
  assert.deepEqual(devices.map(device => [device.serial, device.state, device.model]), [
    ["ABC123", "device", "Pixel_9_Pro"],
    ["XYZ789", "unauthorized", undefined],
    ["OLD000", "offline", undefined],
  ]);
  assert.deepEqual(parseAdbDevices("List of devices attached\n"), []);
});

test("extracts a readable IMEI but tolerates restricted or dirty output", () => {
  assert.equal(parseImei("Phone Subscriber Info:\n  Device ID = 867400000000012\n"), "867400000000012");
  assert.equal(parseImei("getDeviceId(): 867400000000020"), "867400000000020");
  assert.equal(parseImei("IMEI (slot 1): 867400000000038"), "867400000000038");
  assert.equal(parseImei("Device ID = null"), undefined);
  assert.equal(parseImei("Device ID = 12345"), undefined);
  assert.equal(parseImei("Device ID = 000000000000000"), undefined);
  assert.equal(parseImei("Device ID = 863513086490132"), undefined);
  assert.equal(parseImei("Permission Denial: requires READ_PHONE_STATE"), undefined);
  assert.equal(parseImei(""), undefined);
  assert.equal(parseImei("Device ID = not available"), undefined);
});

const REAL_PARCEL = [
  "Result: Parcel(",
  "0x00000000: 00000000 0000000f 00360038 00350033 '........8.6.3.5.'",
  "0x00000010: 00330031 00380030 00340036 00300039 '1.3.0.8.6.4.9.0.'",
  "0x00000020: 00330031 00000031                   '1.3.1...        ')",
].join("\n");

test("parses the service-call Parcel IMEI, validates Luhn and rejects bad payloads", () => {
  assert.equal(parseParcelImei(REAL_PARCEL), "863513086490131");
  assert.equal(parseParcelImei(REAL_PARCEL.replace("00330031 00000031", "00330031 00000032")), undefined);
  assert.equal(parseParcelImei(REAL_PARCEL.replace(" 00330031 00000031", "")), undefined);
  assert.equal(parseParcelImei("Result: Parcel(\n0x00000000: 00000000 '....')"), undefined);
  assert.equal(parseParcelImei("Error: Permission Denial: can't dump iphonesubinfo"), undefined);
  assert.equal(parseParcelImei(""), undefined);
});

test("scans getprop IMEI keys in order and skips dirty or Luhn-invalid values", () => {
  const output = [
    "[gsm.sim.imei]: [unknown]",
    "[gsm.sim.imei1]: [863513086490132]",
    "[persist.radio.imei]: []",
    "[persist.vendor.radio.imei]: [not available]",
    "[ril.gsm.imei]: [863513086490131,863513086490132]",
    "[ro.imei]: [12345]",
  ].join("\n");
  assert.equal(parseGetpropImei(output), "863513086490131");
  assert.equal(parseGetpropImei("[gsm.sim.imei]: [863513086490132]"), undefined);
  assert.equal(parseGetpropImei("[persist.radio.imei]: [\n"), undefined);
  assert.equal(parseGetpropImei(""), undefined);
});

test("tries IMEI readers in service-call, dumpsys, getprop order", () => {
  const calls: string[] = [];
  const reading = firstImei([
    { source: "service-call", read: () => { calls.push("service-call"); throw new Error("denied"); } },
    { source: "dumpsys", read: () => { calls.push("dumpsys"); return "863513086490132"; } },
    { source: "getprop", read: () => { calls.push("getprop"); return "863513086490131"; } },
  ]);
  assert.deepEqual(reading, { source: "getprop", imei: "863513086490131" });
  assert.deepEqual(calls, ["service-call", "dumpsys", "getprop"]);

  const first = firstImei([
    { source: "service-call", read: () => "863513086490131" },
    { source: "dumpsys", read: () => { calls.push("should-not-run"); return "863513086490131"; } },
  ]);
  assert.deepEqual(first, { source: "service-call", imei: "863513086490131" });
  assert.equal(firstImei([{ source: "service-call", read: () => undefined }]), undefined);
});
