import type { AssetView, CreateAssetInput } from "../phone-loans/types.js";
import type { PhoneLoanService } from "../phone-loans/service.js";
import { ImeiConflictError, isUniqueViolation, PhoneLoanError } from "../phone-loans/errors.js";
import type { DeviceSerialRepository } from "./repository.js";

/** 直接映射成 HTTP 状态码；reason 只写服务端日志，不返回给客户端。 */
export class DeviceAssetRequestError extends Error {
  constructor(readonly status: 400 | 404 | 409 | 412, readonly reason: string) {
    super(`device asset request rejected: ${status} ${reason}`);
    this.name = "DeviceAssetRequestError";
  }
}

const SERIAL_PATTERN = /^[A-Za-z0-9._:-]{4,64}$/;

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

function versionOf(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new DeviceAssetRequestError(400, "version is not a positive integer");
  }
  return value;
}

export class DeviceAssetService {
  constructor(private readonly loans: PhoneLoanService, private readonly serials: DeviceSerialRepository,
    private readonly listPersonnel?: () => Promise<readonly { userId: string; name: string }[]>) {}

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
    const imei = imeiDigits(value.imei);

    if (imei && await this.byImei(imei)) throw new DeviceAssetRequestError(409, "imei already exists");
    if (serial && await this.serials.find(serial)) throw new DeviceAssetRequestError(409, "serial already exists");

    const details: CreateAssetInput = { category: "phone",
      ...(brand ? { brand } : {}), ...(model ? { model } : {}),
      ...(imei ? { imei } : {}), ...(osVersion ? { osVersion } : {}) };

    let createdId: string | undefined;
    try {
      const asset = await this.loans.create(details, actor);
      createdId = asset.id;
      if (serial) await this.serials.save(serial, asset.id);
      return asset;
    } catch (error) {
      if (error instanceof ImeiConflictError) throw new DeviceAssetRequestError(409, "imei already exists");
      // 预检之外的并发冲突：序列号映射写入失败时补偿删除已建资产，避免留下无序列号的孤儿台账。
      if (isUniqueViolation(error) && createdId) {
        await this.loans.remove([createdId]).catch(removeError => {
          console.warn("failed to roll back device asset after serial conflict", {
            assetId: createdId,
            reason: removeError instanceof Error ? removeError.message : String(removeError),
          });
        });
      }
      if (isUniqueViolation(error)) {
        throw new DeviceAssetRequestError(409, "serial already exists");
      }
      throw error;
    }
  }

  /** 按唯一 IMEI 精确查询，直接返回资产对象；查不到返回 404。 */
  async lookup(query: URLSearchParams): Promise<AssetView> {
    const imei = imeiDigits(query.get("imei"));
    if (!imei) throw new DeviceAssetRequestError(400, "imei is missing or invalid");
    const userNames = this.listPersonnel
      ? new Map((await this.listPersonnel()).map(person => [person.userId, person.name]))
      : undefined;
    const asset = await this.byImei(imei, userNames);
    if (!asset) throw new DeviceAssetRequestError(404, "asset not found for imei");
    return asset;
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

  private async byImei(imei: string, userNames?: ReadonlyMap<string, string>): Promise<AssetView | undefined> {
    return this.loans.findByImei(imei, userNames);
  }
}
