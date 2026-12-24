import { createHmac, timingSafeEqual } from "node:crypto";

export function signBody(secret: string, body: string): string {
  const hex = createHmac("sha256", secret).update(body, "utf8").digest("hex");
  return `sha256=${hex}`;
}

export function verifySignature(secret: string, header: string | undefined, body: string): boolean {
  if (secret.trim() === "" || header === undefined) {
    return false;
  }

  const expected = Buffer.from(signBody(secret, body));
  const actual = Buffer.from(header);
  if (expected.length !== actual.length) {
    return false;
  }

  return timingSafeEqual(expected, actual);
}
