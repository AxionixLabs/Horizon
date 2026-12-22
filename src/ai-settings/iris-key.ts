import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { AiSettingsError } from "./service.js";

export class IrisKey {
  private readonly key: Buffer;
  constructor(secret: Buffer) {
    this.key = Buffer.from(hkdfSync("sha256", secret, "", "horizon/iris/provider-key/v1", 32));
  }

  seal(value: string, origin: string) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    cipher.setAAD(Buffer.from(origin));
    const data = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
  }

  open(value: string, origin: string) {
    try {
      const data = Buffer.from(value, "base64");
      const cipher = createDecipheriv("aes-256-gcm", this.key, data.subarray(0, 12));
      cipher.setAAD(Buffer.from(origin));
      cipher.setAuthTag(data.subarray(12, 28));
      return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString("utf8");
    } catch {
      throw new AiSettingsError("提单密钥无法解密，请重新配置。", 503);
    }
  }
}
