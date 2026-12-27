import type { SnapStaff } from './snapshot';

/** The person with this PIN, checked on the device against the salted hash, so it works offline. */
export async function findByPin(pin: string, staff: readonly SnapStaff[]): Promise<SnapStaff | null> {
  for (const s of staff) {
    if (!s.active || !s.pin_hash || !s.pin_salt) continue;
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${s.pin_salt}:${pin}`));
    if ([...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('') === s.pin_hash) return s;
  }
  return null;
}
