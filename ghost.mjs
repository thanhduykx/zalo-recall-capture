// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions.
// "Ghost mode" settings: hide read receipts / typing / activity from other
// Zalo users by suppressing the matching outbound requests in the renderer.
// Pure, dependency-free helpers so they can be unit tested without Zalo.
export const GHOST_DEFAULTS = Object.freeze({
  hideSeen: false,   // suppress /api/.../seen(v2) (marks the conversation as read for the sender)
  hideTyping: false, // suppress /api/.../typing ("đang nhập…")
  hideOnline: false, // suppress WS PING_ACTIVE (cmd 4): experimental "appear offline while reading"
  // When hideSeen is on: 0 = never report "seen" later; >0 = replay the original
  // seen POST after this many seconds (delayed read receipt).
  seenDelaySeconds: 0,
});

const MAX_SEEN_DELAY_SECONDS = 3600;
const KEYS = Object.keys(GHOST_DEFAULTS);

/** Keep only known fields with valid types so malformed files/requests cannot inject junk. */
export function normalizeGhostSettings(input, base = GHOST_DEFAULTS) {
  const out = {};
  for (const key of KEYS) out[key] = GHOST_DEFAULTS[key];
  if (base && typeof base === 'object') {
    for (const key of KEYS) {
      if (typeof GHOST_DEFAULTS[key] === 'boolean') {
        if (typeof base[key] === 'boolean') out[key] = base[key];
      } else if (Number.isInteger(base[key]) && base[key] >= 0 && base[key] <= MAX_SEEN_DELAY_SECONDS) {
        out[key] = base[key];
      }
    }
  }
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    for (const key of KEYS) {
      if (typeof GHOST_DEFAULTS[key] === 'boolean') {
        if (typeof input[key] === 'boolean') out[key] = input[key];
      } else if (Number.isInteger(input[key]) && input[key] >= 0 && input[key] <= MAX_SEEN_DELAY_SECONDS) {
        out[key] = input[key];
      }
    }
  }
  return out;
}

/** True when at least one suppression is active. */
export function ghostActive(settings) {
  return KEYS.some(key => typeof GHOST_DEFAULTS[key] === 'boolean' && settings?.[key] === true);
}

/** A request field is worth accepting when at least one known key has a valid type. */
export function hasGhostField(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return false;
  return KEYS.some(key =>
    typeof GHOST_DEFAULTS[key] === 'boolean'
      ? typeof input[key] === 'boolean'
      : Number.isInteger(input[key]) && input[key] >= 0 && input[key] <= MAX_SEEN_DELAY_SECONDS
  );
}
