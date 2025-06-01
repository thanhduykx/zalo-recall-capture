// Join by exact message ID; a placeholder or absent record is never an original.
export function resolveRecallOriginal(snapshot, archive, usable) {
  if (!snapshot.missing && usable(snapshot)) return snapshot;
  const stored = snapshot.msgId == null ? undefined : archive.get(String(snapshot.msgId));
  if (stored && usable(stored)) return { ...stored, missing: false, source: 'archive-late' };
  return { ...snapshot, missing: true };
}

export function unseenRecallIds(ids, knownIds) {
  return [...new Set((ids || []).map(String))].filter(id => !knownIds.has(id));
}

export function mergeCapturedOriginal(previous, incoming, usable) {
  if (!previous) return incoming;
  const merged = {...previous,...incoming,capturedAt:previous.capturedAt || incoming.capturedAt};
  if (usable(previous) && !usable(incoming)) {
    for (const field of ['content','full','media','msgType']) merged[field] = previous[field];
  }
  if (!incoming.media && previous.media) merged.media = previous.media;
  if (previous.mediaLocal) merged.mediaLocal = previous.mediaLocal;
  return merged;
}
