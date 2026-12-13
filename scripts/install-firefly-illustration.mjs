/** 仅安装已校对的 05-I 美术候选；不修改生产渲染。Node 24+。 */
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { ENCHANTED_ART, ENCHANTED_BYTE_BUDGET, assertEnchantedIdentity } from "../frontend/features/plants/forest/illustration-contract.ts";

const source=process.argv[2];
if(!source)throw new Error("用法：node scripts/install-firefly-illustration.mjs <enchanted-forest.webp>");
const input=await readFile(source);
if(input.length>ENCHANTED_BYTE_BUDGET)throw new Error("候选素材超出预算");
assertEnchantedIdentity(input.length,createHash("sha256").update(input).digest("hex"));
const folder=new URL("../frontend/features/plants/forest/paint/enchanted/",import.meta.url);
await mkdir(folder,{recursive:true});
const destination=new URL(ENCHANTED_ART.name,folder);
await writeFile(destination,input);
console.log("已安装 05-I 幻光插画校对素材："+destination.pathname);
