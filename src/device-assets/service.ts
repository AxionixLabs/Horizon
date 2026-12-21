import type { AssetView, CreateAssetInput } from "../phone-loans/types.js";
import type { PhoneLoanService } from "../phone-loans/service.js";
import { PhoneLoanError } from "../phone-loans/errors.js";
import type { DeviceSerialRepository } from "./repository.js";

/** 直接映射成 HTTP 状态码；reason 只写服务端日志，不返回给客户端。 */
export class DeviceAssetRequestError extends Error {
  constructor(readonly status: 400 | 404 | 409 | 412, readonly reason: string) {
    super(`device asset request rejected: ${status} ${reason}`);
    this.name = "DeviceAssetRequestError";
  }
}

const SERIAL_PATTERN = /^[A-Za-z0-9._:-]{4,64}$/;
const PAGE_SIZE = 100;

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new DeviceAssetRequestError(400, "body is not a JSON object");
  return value as Record<string, unknown>;
}

function text(value: unknown, field: string, max: number): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw new DeviceAssetRequestError(400, `${field} is not a string`);
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if ([...trimmed].length > max) throw new DeviceAssetRequestError(400, `${field} exceeds ${max} characters`);
  return trimmed;
}

/** 只保留 14–16 位连续数字，其余一律视为未提供。 */
function imeiDigits(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const digits = value.replace(/\D/g, "");
  return digits.length >= 14 && digits.length <= 16 ? digits : undefined;
}

/** 台账里可能保存多个 IMEI（如双卡机以空格分隔）；返回其中每一个合法号码。 */
function storedImeiTokens(value: string | undefined): string[] {
  if (!value) return [];
  return value.split(/\D+/).filter(token => token.length >= 14 && token.length <= 16);
}

function versionOf(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new DeviceAssetRequestError(400, "version is not a positive integer");
  }
  return value;
}

export class DeviceAssetService {
  constructor(private readonly loans: PhoneLoanService, private readonly serials: DeviceSerialRepository) {}

  /** 上报：IMEI / 序列号命中已有资产返回 409，否则新建并记录序列号。 */
  async report(input: unknown, actor: string): Promise<AssetView> {
    const value = record(input);
    const serial = text(value.serial, "serial", 64);
    if (serial !== undefined && !SERIAL_PATTERN.test(serial)) {
      throw new DeviceAssetRequestError(400, "serial has invalid characters or length");
    }
    const category = value.category === undefined || value.category === null ? "phone" : value.category;
    if (category !== "phone") throw new DeviceAssetRequestError(400, "category is not phone");
    const brand = text(value.brand, "brand", 200);
    const model = text(value.model, "model", 200);
    const osVersion = text(value.osVersion, "osVersion", 200);
    const internalUse = text(value.internalUse, "internalUse", 100);
    const imei = imeiDigits(value.imei);

    if (imei && await this.byImei(imei)) throw new DeviceAssetRequestError(409, "imei already exists");
    if (serial && await this.serials.find(serial)) throw new DeviceAssetRequestError(409, "serial already exists");

    const details: CreateAssetInput = { category: "phone",
      ...(brand ? { brand } : {}), ...(model ? { model } : {}),
      ...(imei ? { imei } : {}), ...(osVersion ? { osVersion } : {}), ...(internalUse ? { internalUse } : {}) };
    const asset = await this.loans.create(details, actor);
    if (serial) await this.serials.save(serial, asset.id);
    return asset;
  }

  async lookup(query: URLSearchParams): Promise<{ count: number; matches: AssetView[] }> {
    const imei = imeiDigits(query.get("imei"));
    const model = query.get("model")?.trim().toLowerCase();
    const brand = query.get("brand")?.trim().toLowerCase();
    const rawLimit = query.get("limit");
    const limit = rawLimit === null || rawLimit === "" ? 10 : Number(rawLimit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
      throw new DeviceAssetRequestError(400, "limit is not an integer between 1 and 50");
    }
    if (!imei && !model) throw new DeviceAssetRequestError(400, "imei and model are both missing");

    const keyword = imei ?? model!;
    const page = await this.loans.list({ keyword, pageSize: PAGE_SIZE });
    let matches = page.items;
    if (imei) matches = matches.filter(item => storedImeiTokens(item.imei).includes(imei));
    else matches = matches.filter(item => item.model?.toLowerCase().includes(model!) === true);
    if (brand) matches = matches.filter(item => item.brand?.toLowerCase().includes(brand) === true);
    return { count: matches.length, matches: matches.slice(0, limit) };
  }

  /** 归还：已由底层处理同一次归还的重复提交（归还前/后的版本均幂等返回 200）。 */
  async returnAsset(id: string, input: unknown, actor: string): Promise<AssetView> {
    const version = versionOf(record(input).version);
    try {
      return await this.loans.return(id, version, actor);
    } catch (error) {
      if (!(error instanceof PhoneLoanError)) throw error;
      if (error.code === "not_found") throw new DeviceAssetRequestError(404, "asset not found");
      if (error.code === "invalid") throw new DeviceAssetRequestError(400, error.message);
      // 底层 conflict 同时覆盖“未借出”和“版本不一致”，按当前台账状态归类。
      const current = await this.loans.find(id);
      if (!current) throw new DeviceAssetRequestError(404, "asset not found");
      if (!current.userId) throw new DeviceAssetRequestError(409, "asset is not borrowed");
      throw new DeviceAssetRequestError(412, "version mismatch");
    }
  }

  private async byImei(imei: string): Promise<AssetView | undefined> {
    const page = await this.loans.list({ keyword: imei, pageSize: PAGE_SIZE });
    return page.items.find(item => storedImeiTokens(item.imei).includes(imei));
  }
}
