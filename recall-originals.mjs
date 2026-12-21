// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
// Join by exact message ID; a placeholder or absent record is never an original.
export function resolveRecallOriginal(snapshot, archive, usable, cliIndex = new Map()) {
  if (!snapshot.missing && usable(snapshot)) return snapshot;
  const stored = snapshot.msgId == null ? undefined : archive.get(String(snapshot.msgId));
  if (stored && usable(stored)) return { ...stored, missing: false, source: 'archive-late' };
  for (const candidate of [snapshot.cliMsgId, snapshot.msgId]) {
    if (candidate == null) continue;
    const mapped = archive.get(cliIndex.get(String(candidate)));
    if (mapped && usable(mapped)) return { ...mapped, missing: false, source: 'archive-late' };
  }
  return { ...snapshot, missing: true };
}

export function unseenRecallIds(ids, knownIds) {
  return [...new Set((ids || []).map(String))].filter(id => !knownIds.has(id));
}

export function mergeCapturedOriginal(previous, incoming, usable) {
  if (!previous) return incoming;
  const definedIncoming = {};
  for (const [key, value] of Object.entries(incoming || {})) {
    if (value !== undefined) definedIncoming[key] = value;
  }
  const merged = { ...previous, ...definedIncoming, capturedAt: previous.capturedAt || incoming.capturedAt };
  if (usable(previous) && !usable(incoming)) {
    for (const field of ['content', 'full', 'media', 'msgType']) merged[field] = previous[field];
    if ('e2eeStatus' in previous) merged.e2eeStatus = previous.e2eeStatus;
    else delete merged.e2eeStatus;
  } else if (previous.media && typeof previous.media === 'object' && incoming?.media && typeof incoming.media === 'object') {
    const combinedMedia = { ...previous.media };
    for (const [k, v] of Object.entries(incoming.media)) {
      if (v) combinedMedia[k] = v;
    }
    merged.media = combinedMedia;
  } else if (!incoming?.media && previous.media) {
    merged.media = previous.media;
  }
  if (previous.dName && !merged.dName) merged.dName = previous.dName;
  if (previous.convName && !merged.convName) merged.convName = previous.convName;
  if (previous.cliMsgId && !merged.cliMsgId) merged.cliMsgId = previous.cliMsgId;
  if (previous.quote && !merged.quote) merged.quote = previous.quote;
  if (previous.ts != null && merged.ts == null) merged.ts = previous.ts;
  if (previous.mediaLocal) merged.mediaLocal = previous.mediaLocal;
  return merged;
}
