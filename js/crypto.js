// Encrypted knowledge-base envelope.
// Key: PBKDF2-HMAC-SHA-256, AES-256-GCM (WebCrypto). The auth tag is appended
// to the ciphertext, which is how SubtleCrypto returns AES-GCM output.
// No associated data. Salt and IV are random per encryption.

export const FORMAT = "xinghong-kb-enc-v1";
export const ITERATIONS = 200000;

export function bytesToBase64(bytes) {
  let bin = "";
  const chunk = 0x4000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export function base64ToBytes(b64) {
  const bin = atob(String(b64).replace(/\s+/g, ""));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function deriveKey(password, salt, iterations, usages) {
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    usages,
  );
}

export async function encryptJson(value, password) {
  if (!password) throw new Error("empty-password");
  const plaintext = new TextEncoder().encode(JSON.stringify(value));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt, ITERATIONS, ["encrypt"]);
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext),
  );
  return {
    format: FORMAT,
    kdf: "PBKDF2",
    hash: "SHA-256",
    iterations: ITERATIONS,
    cipher: "AES-GCM",
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(cipher),
  };
}

export async function decryptJson(blob, password) {
  if (!blob || blob.format !== FORMAT || blob.cipher !== "AES-GCM" || blob.kdf !== "PBKDF2") {
    const error = new Error("bad-format");
    error.code = "bad-format";
    throw error;
  }
  if (!password) {
    const error = new Error("bad-password");
    error.code = "bad-password";
    throw error;
  }
  try {
    const salt = base64ToBytes(blob.salt);
    const iv = base64ToBytes(blob.iv);
    const cipher = base64ToBytes(blob.ciphertext);
    const iterations = Number(blob.iterations);
    const key = await deriveKey(password, salt, iterations, ["decrypt"]);
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, cipher);
    return JSON.parse(new TextDecoder().decode(plain));
  } catch (error) {
    if (error && error.code === "bad-format") throw error;
    const wrapped = new Error("bad-password");
    wrapped.code = "bad-password";
    wrapped.name = "OperationError";
    throw wrapped;
  }
}
