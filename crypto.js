/**
 * crypto.js
 * โมดูลความปลอดภัยระดับองค์กรด้วย Web Crypto API
 * - SHA-256 สำหรับแฮชรหัสผ่านและตรวจสอบความถูกต้องของข้อมูล (Integrity Check)
 * - AES-GCM 256-bit สำหรับเข้ารหัสข้อมูลทั้งหมดก่อนบันทึกลง LocalStorage หรือส่งออกไฟล์สำรอง
 */
const VillageCrypto = (() => {
  const SECRET_PASSPHRASE = "SADAO_WATER_VILLAGE_SECURE_KEY_V5_2026";
  const SALT = new TextEncoder().encode("SadaoPhatthanaSalt_v5");

  async function deriveAesKey() {
    const baseKey = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(SECRET_PASSPHRASE),
      "PBKDF2",
      false,
      ["deriveKey"]
    );
    return crypto.subtle.deriveKey(
      {
        name: "PBKDF2",
        salt: SALT,
        iterations: 100000,
        hash: "SHA-256",
      },
      baseKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
  }

  async function sha256(text) {
    const buffer = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(text)
    );
    return Array.from(new Uint8Array(buffer))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }

  async function encryptJSON(dataObj) {
    const key = await deriveAesKey();
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encoded = new TextEncoder().encode(JSON.stringify(dataObj));
    const ciphertext = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      key,
      encoded
    );
    return {
      alg: "AES-GCM-256",
      iv: btoa(String.fromCharCode(...iv)),
      payload: btoa(String.fromCharCode(...new Uint8Array(ciphertext))),
      timestamp: new Date().toISOString(),
    };
  }

  async function decryptJSON(encryptedPkg) {
    if (!encryptedPkg || !encryptedPkg.iv || !encryptedPkg.payload) return null;
    const key = await deriveAesKey();
    const iv = Uint8Array.from(atob(encryptedPkg.iv), (c) => c.charCodeAt(0));
    const ciphertext = Uint8Array.from(atob(encryptedPkg.payload), (c) =>
      c.charCodeAt(0)
    );
    const decrypted = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv },
      key,
      ciphertext
    );
    return JSON.parse(new TextDecoder().decode(decrypted));
  }

  return {
    sha256,
    encryptJSON,
    decryptJSON,
  };
})();
