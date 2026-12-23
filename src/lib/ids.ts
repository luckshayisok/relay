const ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";

/**
 * A prefixed id that sorts by creation time, e.g. `evt_01kd6s0c3v9g8w2h4j7n5q1r6t`.
 * 48 bits of milliseconds, then 80 random bits (the ULID layout).
 */
export function newId(prefix: string, at: number = Date.now()): string {
  let time = "";
  for (let rest = Math.floor(at), i = 0; i < 10; i++) {
    time = ALPHABET[rest % 32] + time;
    rest = Math.floor(rest / 32);
  }
  const random = crypto.getRandomValues(new Uint8Array(16));
  let tail = "";
  for (const byte of random) tail += ALPHABET[byte % 32];
  return `${prefix}_${time}${tail}`;
}
