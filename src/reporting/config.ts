export interface QaReportConfig {
  profile?: "app" | "web";
  publicUrl?: string;
  enabled: boolean;
  baseUrl: string;
  token: string;
  account?: string;
  password?: string;
  products: string[];
  calendarFile?: string;
  calendarCacheDir?: string;
}

export function loadQaReportConfig(profile: "app" | "web" = "app"): QaReportConfig | undefined {
  const flagName = profile === "app" ? "QA_REPORT_ENABLED" : "WEB_QA_REPORT_ENABLED";
  const productsName = profile === "app" ? "ZENTAO_PRODUCTS" : "ZENTAO_WEB_PRODUCTS";
  const flag = process.env[flagName]?.trim() || "false";
  if (flag !== "true" && flag !== "false") throw new Error(`${flagName} must be true or false`);
  const enabled = flag === "true";
  const token = process.env.ZENTAO_TOKEN?.trim() || "";
  const account = process.env.ZENTAO_ACCOUNT?.trim();
  const password = process.env.ZENTAO_PASSWORD;
  if (Boolean(account) !== Boolean(password)) throw new Error("ZENTAO_ACCOUNT and ZENTAO_PASSWORD must be configured together");
  const products = [...new Set((process.env[productsName] || "").split(",").map((s) => s.trim()).filter(Boolean))];
  if (!enabled && ((!token && !account) || products.length === 0)) return undefined;
  if (!token && !account) throw new Error("ZENTAO_TOKEN or ZENTAO_ACCOUNT/ZENTAO_PASSWORD is required for QA reports");
  if (!products.length || products.length > 10) throw new Error(`${productsName} must contain 1 to 10 product names or IDs`);
  let publicUrl: string | undefined;
  if (process.env.QA_REPORT_PUBLIC_URL?.trim()) {
    let parsed: URL;
    try { parsed = new URL(process.env.QA_REPORT_PUBLIC_URL.trim()); }
    catch { throw new Error("QA_REPORT_PUBLIC_URL must be an HTTP(S) origin"); }
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password
      || parsed.search || parsed.hash || parsed.pathname !== "/") throw new Error("QA_REPORT_PUBLIC_URL must be an HTTP(S) origin without credentials");
    publicUrl = parsed.origin;
  }
  const baseUrl = new URL(process.env.ZENTAO_BASE_URL?.trim() || "http://192.168.2.246/zentao/");
  if (!["http:", "https:"].includes(baseUrl.protocol) || baseUrl.username || baseUrl.password || baseUrl.search || baseUrl.hash) {
    throw new Error("ZENTAO_BASE_URL must be an HTTP(S) installation URL without credentials or query parameters");
  }
  baseUrl.pathname = baseUrl.pathname.replace(/\/+$/, "") + "/";
  return { enabled, token, ...(profile === "web" ? { profile } : {}), ...(publicUrl ? { publicUrl } : {}),
    ...(account && password ? { account, password } : {}), products, baseUrl: baseUrl.href,
    calendarFile: process.env.QA_REPORT_CALENDAR_FILE?.trim() || undefined,
    calendarCacheDir: process.env.QA_REPORT_CALENDAR_CACHE_DIR?.trim() || undefined };
}
