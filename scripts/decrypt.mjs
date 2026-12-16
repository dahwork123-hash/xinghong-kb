import { readFile } from "node:fs/promises";
import { decryptJson } from "../js/crypto.js";

const args = process.argv.slice(2);
const stats = args.includes("--stats");
const file = args.find((arg) => !arg.startsWith("--"));
const password = process.env.XINGHONG_KB_PASSWORD ?? "";

if (!file) {
  console.error("用法：XINGHONG_KB_PASSWORD=… node scripts/decrypt.mjs [--stats] data/kb.enc.json");
  process.exit(1);
}
if (!password) {
  console.error("請設定環境變數 XINGHONG_KB_PASSWORD。不要把密碼寫進檔案或提交訊息。");
  process.exit(1);
}

let plain;
try {
  plain = await decryptJson(JSON.parse(await readFile(file, "utf8")), password);
} catch {
  console.error("無法解密（密碼不對，或檔案不是這個格式）。");
  process.exit(2);
}

if (!stats) {
  process.stdout.write(JSON.stringify(plain, null, 2) + "\n");
  process.exit(0);
}

if (Array.isArray(plain.entries)) {
  const counts = {};
  for (const entry of plain.entries) counts[entry.status] = (counts[entry.status] || 0) + 1;
  console.log("entries", plain.entries.length);
  console.log("status", JSON.stringify(counts));
  console.log("categories", new Set(plain.entries.map((entry) => entry.category)).size);
  console.log("preamble", (plain.preamble?.sections || []).length);
} else if (Array.isArray(plain.items)) {
  const counts = {};
  for (const item of plain.items) counts[item.status] = (counts[item.status] || 0) + 1;
  console.log("items", plain.items.length);
  console.log("status", JSON.stringify(counts));
} else {
  console.log("keys", Object.keys(plain).join(","));
}
