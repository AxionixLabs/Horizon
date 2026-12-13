/** 05-I 独立美术候选，不是四季天气实况资源或生产背景。 */
export const ENCHANTED_ART = {
  name: "enchanted-forest.webp",
  width: 1200,
  height: 600,
  bytes: 250402,
  sha256: "77e581081e86fc721f4e9db21d02e4405dcd08af48cb7c7bc4b7f6d3361511b8",
  gitBlob: "23d0b400fba1404a0915f00d101701b54ab69c4b",
  source: "OpenAI ImageGen · 44b35d7b-2c14-49dc-8b1f-4144c73495f4",
  stage: "art-review",
} as const;
export const ENCHANTED_BYTE_BUDGET = 350000;

export function assertEnchantedIdentity(bytes: number, sha256: string) {
  if (!Number.isSafeInteger(bytes) || bytes > ENCHANTED_BYTE_BUDGET || bytes !== ENCHANTED_ART.bytes || sha256 !== ENCHANTED_ART.sha256)
    throw new Error("素材与已校对的幻光森林版本不一致");
}
export function assertEnchantedDimensions(width: number, height: number) {
  if (width !== ENCHANTED_ART.width || height !== ENCHANTED_ART.height)
    throw new Error("素材必须保持 1200×600 原始构图");
}
