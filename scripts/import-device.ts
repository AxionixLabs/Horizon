#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { stdin, stdout } from "node:process";
import { createInterface } from "node:readline/promises";
import { ASSET_CATEGORIES, type AssetCategory } from "../src/phone-loans/types.js";
import { firstImei, parseAdbDevices, parseGetprop, parseGetpropImei, parseImei, parseParcelImei, type AdbDevice, type AndroidProps, type ImeiSource } from "../src/device-import/props.js";

const DEFAULT_BASE_URL = "http://192.168.2.82";
const ASSET_PATH = "/api/v1/management/phone-loans";
const ASSET_PAGE = "/management/#assets";
const TIMEOUT_MS = 10_000;

interface Options {
  baseUrl: string;
  username?: string;
  device?: string;
  dryRun: boolean;
  help: boolean;
}

interface Draft {
  category: AssetCategory;
  brand?: string;
  model?: string;
  osVersion?: string;
  imei?: string;
  internalUse?: string;
}

interface AssetListItem {
  id?: string;
  systemAssetId?: string;
  brand?: string;
  model?: string;
  imei?: string;
}

type Prompter = Pick<ReturnType<typeof createInterface>, "question">;

function usage(): void {
  console.log(`用法：npm run import:device -- [选项]

选项：
  --base-url <url>    平台地址，默认 ${DEFAULT_BASE_URL}
  --username <name>   登录用户名；不填会交互输入
  --device <serial>   指定 adb 设备序列号；多台设备时不填会交互选择
  --dry-run           只读取并显示字段，不登录、不写库
  -h, --help          显示本帮助

示例：
  npm run import:device -- --dry-run
  npm run import:device -- --base-url ${DEFAULT_BASE_URL} --username admin`);
}

function optionValue(argv: string[], index: number, name: string): string {
  const value = argv[index];
  if (!value || value.startsWith("--")) throw new Error(`${name} 缺少参数值`);
  return value;
}

function parseArgs(argv: string[]): Options {
  const options: Options = { baseUrl: DEFAULT_BASE_URL, dryRun: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]!;
    if (argument === "--help" || argument === "-h") options.help = true;
    else if (argument === "--dry-run") options.dryRun = true;
    else if (argument === "--base-url") options.baseUrl = optionValue(argv, ++index, "--base-url");
    else if (argument.startsWith("--base-url=")) options.baseUrl = argument.slice("--base-url=".length);
    else if (argument === "--username") options.username = optionValue(argv, ++index, "--username");
    else if (argument.startsWith("--username=")) options.username = argument.slice("--username=".length);
    else if (argument === "--device") options.device = optionValue(argv, ++index, "--device");
    else if (argument.startsWith("--device=")) options.device = argument.slice("--device=".length);
    else throw new Error(`未知参数：${argument}`);
  }
  let url: URL;
  try { url = new URL(options.baseUrl); }
  catch { throw new Error(`--base-url 不是合法地址：${options.baseUrl}`); }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) {
    throw new Error("--base-url 必须是 HTTP(S) 地址且不能包含用户名密码");
  }
  options.baseUrl = url.origin;
  options.username = options.username?.trim() || undefined;
  options.device = options.device?.trim() || undefined;
  return options;
}

function commandWorks(command: string): boolean {
  try {
    return spawnSync(command, ["version"], { stdio: "ignore" }).status === 0;
  } catch {
    return false;
  }
}

function resolveAdb(): string {
  if (commandWorks("adb")) return "adb";
  const androidHome = process.env.ANDROID_HOME?.trim();
  if (androidHome) {
    const candidate = join(androidHome, "platform-tools", process.platform === "win32" ? "adb.exe" : "adb");
    if (existsSync(candidate) && commandWorks(candidate)) return candidate;
  }
  throw new Error("找不到 adb：请把 platform-tools 加入 PATH，或设置 ANDROID_HOME 指向 Android SDK。");
}

function runAdb(adb: string, args: string[]): string {
  const result = spawnSync(adb, args, { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
  if (result.error) throw new Error(`执行 adb 失败：${result.error.message}`);
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || "").trim();
    throw new Error(`adb ${args.join(" ")} 失败：${detail || `退出码 ${result.status}`}`);
  }
  return result.stdout ?? "";
}

function readImei(adb: string, serial: string, getpropOutput: string): { imei: string; source: ImeiSource } | undefined {
  return firstImei([
    { source: "service-call", read: () => parseParcelImei(runAdb(adb,
      ["-s", serial, "shell", "service call iphonesubinfo 1 s16 com.android.shell"])) },
    { source: "dumpsys", read: () => parseImei(runAdb(adb, ["-s", serial, "shell", "dumpsys", "iphonesubinfo"])) },
    { source: "getprop", read: () => parseGetpropImei(getpropOutput) },
  ]);
}

function readProps(adb: string, serial: string): AndroidProps & { imei?: string; imeiSource?: ImeiSource } {
  let getpropOutput = "";
  try {
    getpropOutput = runAdb(adb, ["-s", serial, "shell", "getprop"]);
  } catch {
    // Device fields fall back to the interactive prompts.
  }
  const props = parseGetprop(getpropOutput);
  const reading = readImei(adb, serial, getpropOutput);
  return { ...props, ...(reading ? { imei: reading.imei, imeiSource: reading.source } : {}) };
}

async function chooseDevice(devices: AdbDevice[], requested: string | undefined, prompt: Prompter): Promise<AdbDevice> {
  const usable = devices.filter(device => device.state === "device");
  const unauthorized = devices.filter(device => device.state === "unauthorized");
  if (devices.length === 0) {
    throw new Error("未检测到 Android 设备：请插好 USB，并在开发者选项里打开 USB 调试。");
  }
  if (requested) {
    const found = devices.find(device => device.serial === requested);
    if (!found) throw new Error(`找不到序列号为 ${requested} 的设备；当前设备：${devices.map(device => device.serial).join(", ")}`);
    if (found.state === "unauthorized") throw new Error(`设备 ${requested} 未授权：请在手机上点「允许 USB 调试」，然后重试。`);
    if (found.state !== "device") throw new Error(`设备 ${requested} 当前状态为 ${found.state}，无法读取。`);
    return found;
  }
  if (usable.length === 0) {
    if (unauthorized.length > 0) {
      throw new Error("设备未授权：请在手机上点「允许 USB 调试」，然后重试。");
    }
    throw new Error("没有可用设备：请检查 USB 连接和 USB 调试状态。");
  }
  if (unauthorized.length > 0) console.warn(`提示：另有 ${unauthorized.length} 台设备未授权，已忽略。`);
  if (usable.length === 1) return usable[0]!;
  console.log("检测到多台设备：");
  usable.forEach((device, index) => {
    console.log(`  ${index + 1}. ${device.serial}${device.model ? `（${device.model}）` : ""}`);
  });
  const answer = (await prompt.question(`请选择设备序号 [1-${usable.length}]：`)).trim();
  const index = Number(answer);
  if (!Number.isInteger(index) || index < 1 || index > usable.length) throw new Error("设备序号无效。");
  return usable[index - 1]!;
}

function printDetected(props: AndroidProps & { imei?: string; imeiSource?: ImeiSource }): void {
  const name = [props.brand ?? props.manufacturer, props.model].filter(Boolean).join(" ") || "未知型号";
  const os = props.osVersion ? `Android ${props.osVersion}${props.sdk ? `（SDK ${props.sdk}）` : ""}` : "系统版本未读取到";
  console.log(`检测到设备：${name}，${os}${props.serial ? `，序列号 ${props.serial}` : ""}`);
  if (props.imei) {
    console.log(`IMEI：${props.imei}`);
    console.log(`IMEI 来源：${props.imeiSource}`);
  } else {
    console.log("IMEI：未读取到（service-call / dumpsys / getprop 均失败，需手输或留空）");
  }
}

async function ask(prompt: Prompter, label: string, fallback?: string): Promise<string | undefined> {
  const suffix = fallback ? ` [${fallback}]` : "";
  const answer = (await prompt.question(`${label}${suffix}：`)).trim();
  return answer || fallback || undefined;
}

async function promptFields(prompt: Prompter, props: AndroidProps & { imei?: string }): Promise<Draft> {
  const brand = await ask(prompt, "品牌", props.brand ?? props.manufacturer);
  const model = await ask(prompt, "型号", props.model);
  const osVersion = await ask(prompt, "系统版本", props.osVersion);
  const imei = await ask(prompt, props.imei ? "IMEI" : "IMEI（未读取到，需手输或留空）", props.imei);
  const categoryInput = (await ask(prompt, `类别（${ASSET_CATEGORIES.join("/")}）`, "phone"))!;
  if (!(ASSET_CATEGORIES as readonly string[]).includes(categoryInput)) {
    throw new Error(`类别无效，可选：${ASSET_CATEGORIES.join(" / ")}`);
  }
  const category = categoryInput as AssetCategory;
  const internalUse = category === "phone" ? await ask(prompt, "内测用途（可选）") : undefined;
  return { category, brand, model, osVersion, imei, internalUse };
}

function printDraft(draft: Draft): void {
  console.log("\n字段预览（--dry-run，不写库）：");
  console.log(`  类别：${draft.category}`);
  console.log(`  品牌：${draft.brand ?? "—"}`);
  console.log(`  型号：${draft.model ?? "—"}`);
  console.log(`  系统版本：${draft.osVersion ?? "—"}`);
  console.log(`  IMEI：${draft.imei ?? "—"}`);
  console.log(`  内测用途：${draft.internalUse ?? "—"}`);
}

async function promptHidden(label: string): Promise<string> {
  const stream = stdin as NodeJS.ReadStream & { setRawMode?: (mode: boolean) => void; isTTY?: boolean };
  if (!stream.isTTY || typeof stream.setRawMode !== "function") {
    throw new Error("当前终端不支持隐藏输入密码，请在交互式终端运行。");
  }
  stdout.write(label);
  return new Promise((resolve, reject) => {
    stream.setRawMode!(true);
    stream.resume();
    stream.setEncoding("utf8");
    let value = "";
    const finish = (error?: Error) => {
      stream.off("data", onData);
      stream.setRawMode!(false);
      stream.pause();
      stdout.write("\n");
      if (error) reject(error);
      else resolve(value);
    };
    const onData = (chunk: string) => {
      for (const character of chunk) {
        if (character === "\r" || character === "\n") { finish(); return; }
        if (character === "\u0003") { finish(new Error("已取消")); return; }
        if (character === "\u007f" || character === "\b") {
          if (value) { value = value.slice(0, -1); stdout.write("\b \b"); }
          continue;
        }
        if (character === "\u001b") continue;
        value += character;
        stdout.write("*");
      }
    };
    stream.on("data", onData);
  });
}

async function responseError(response: Response): Promise<string> {
  try {
    const body = await response.json() as { error?: unknown };
    if (typeof body.error === "string" && body.error.trim()) return body.error.trim();
  } catch { /* ignore non-JSON errors */ }
  return `HTTP ${response.status}`;
}

async function login(baseUrl: string, username: string, password: string): Promise<string> {
  let response: Response;
  try {
    response = await fetch(new URL("/api/v1/auth/login", baseUrl), {
      method: "POST", headers: { "content-type": "application/json" }, redirect: "error",
      body: JSON.stringify({ username, password }), signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new Error(`无法连接平台 ${baseUrl}，请检查地址和网络。`);
  }
  if (response.status === 401) throw new Error("登录失败：用户名或密码错误。");
  if (response.status === 429) throw new Error("登录失败：尝试次数过多，请稍后再试。");
  if (response.status === 400) throw new Error(`登录失败：${await responseError(response)}`);
  if (!response.ok) throw new Error(`登录失败：平台返回 HTTP ${response.status}。`);
  const cookie = response.headers.get("set-cookie")?.split(";", 1)[0];
  if (!cookie) throw new Error("登录失败：平台未返回登录会话。");
  return cookie;
}

async function findDuplicates(baseUrl: string, cookie: string, draft: Draft): Promise<AssetListItem[]> {
  const keyword = draft.imei ?? draft.model;
  if (!keyword) return [];
  const url = new URL(ASSET_PATH, baseUrl);
  url.searchParams.set("keyword", keyword);
  url.searchParams.set("pageSize", "100");
  let response: Response;
  try {
    response = await fetch(url, { headers: { cookie }, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new Error("查询现有台账失败：网络不可用。");
  }
  if (response.status === 401) throw new Error("登录已失效，请重新运行向导。");
  if (!response.ok) throw new Error(`查询现有台账失败：${await responseError(response)}`);
  const body = await response.json() as { devices?: AssetListItem[] };
  const devices = Array.isArray(body.devices) ? body.devices : [];
  return devices.filter(device => draft.imei
    ? device.imei === draft.imei
    : device.model?.toLowerCase() === draft.model?.toLowerCase());
}

async function confirm(question: string): Promise<boolean> {
  const prompt = createInterface({ input: stdin, output: stdout });
  try {
    const answer = (await prompt.question(question)).trim().toLowerCase();
    return answer === "y" || answer === "yes" || answer === "是";
  } finally {
    prompt.close();
  }
}

function payload(draft: Draft): Record<string, string> {
  const body: Record<string, string> = { category: draft.category };
  for (const key of ["brand", "model", "osVersion", "imei", "internalUse"] as const) {
    const value = draft[key];
    if (value) body[key] = value;
  }
  return body;
}

async function createAsset(baseUrl: string, cookie: string, draft: Draft): Promise<{ systemAssetId?: string; id?: string }> {
  let response: Response;
  try {
    response = await fetch(new URL(ASSET_PATH, baseUrl), {
      method: "POST", headers: { "content-type": "application/json", cookie }, redirect: "error",
      body: JSON.stringify(payload(draft)), signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new Error("创建资产失败：网络不可用。");
  }
  if (response.status === 401) throw new Error("登录已失效，请重新运行向导。");
  if (response.status === 403) throw new Error("当前账号没有资产写权限，请联系管理员。");
  if (response.status === 400) throw new Error(`创建失败：${await responseError(response)}`);
  if (!response.ok) throw new Error(`创建失败：平台返回 HTTP ${response.status}。`);
  return await response.json() as { systemAssetId?: string; id?: string };
}

async function logout(baseUrl: string, cookie: string): Promise<void> {
  try {
    await fetch(new URL("/api/v1/auth/logout", baseUrl), {
      method: "POST", headers: { cookie }, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch { /* best effort */ }
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) { usage(); return; }

  const adb = resolveAdb();
  const devices = parseAdbDevices(runAdb(adb, ["devices", "-l"]));
  const prompt = createInterface({ input: stdin, output: stdout });
  let draft: Draft;
  let username = options.username;
  try {
    const device = await chooseDevice(devices, options.device, prompt);
    const props = readProps(adb, device.serial);
    printDetected(props);
    draft = await promptFields(prompt, props);
    if (!options.dryRun && !username) username = (await prompt.question("用户名：")).trim() || undefined;
  } finally {
    prompt.close();
  }

  if (options.dryRun) { printDraft(draft); return; }
  if (!username) throw new Error("用户名不能为空。");
  const password = await promptHidden("密码（输入不回显）：");
  if (!password) throw new Error("密码不能为空。");

  const cookie = await login(options.baseUrl, username, password);
  try {
    const duplicates = await findDuplicates(options.baseUrl, cookie, draft);
    if (duplicates.length > 0) {
      console.warn("\n警告：台账里已有相同 IMEI 或型号的设备：");
      for (const device of duplicates.slice(0, 10)) {
        console.warn(`  - ${device.systemAssetId ?? device.id ?? "未知编号"} ${device.brand ?? ""} ${device.model ?? ""}`.trim());
      }
      if (!await confirm("仍要继续创建吗？[y/N]：")) {
        console.log("已取消，未创建资产。");
        return;
      }
    }
    const created = await createAsset(options.baseUrl, cookie, draft);
    console.log(`\n已创建资产：${created.systemAssetId ?? created.id ?? "（平台未返回资产编号）"}`);
    console.log(`管理页：${new URL(ASSET_PAGE, options.baseUrl).href}`);
  } finally {
    await logout(options.baseUrl, cookie);
  }
}

main().catch(error => {
  console.error(`\n${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
