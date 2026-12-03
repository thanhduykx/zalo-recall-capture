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
