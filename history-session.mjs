// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
// Read the active account's session through the existing local CDP connection.
// Inspect the webpack closure without changing factories or executing modules.
// Session material never goes through capture records, logs, HTTP, or disk.
const sessionFromModules = function () {
  if (!this.c || !this.m) return null;
  for (const module of Object.values(this.c)) {
    try {
      const exports = module.exports;
      for (const candidate of [exports, ...Object.values(exports || {})]) {
        if (!candidate || typeof candidate.getSessionUserId !== 'function' ||
            typeof candidate.getSessionUIN !== 'function') continue;
        const uid = String(candidate.getSessionUserId() || '');
        const dkey = candidate.getSessionUIN();
        if (/^\d+$/.test(uid) && typeof dkey === 'string' && dkey.length > 0 &&
            dkey.length <= 256 && !/[\r\n\0]/.test(dkey)) return { uid, dkey };
      }
    } catch { /* An export may not be initialized yet. */ }
  }
  return null;
};

let probeSequence = 0;
export async function readZaloHistorySession(targets) {
  for (const target of targets) {
    if (!target.alive || target.targetType !== 'page') continue;
    const objectGroup = 'zcap-history-session-' + ++probeSequence;
    try {
      const evaluated = await target.send('Runtime.evaluate', {
        expression: 'typeof webpackJsonp !== "undefined" ? webpackJsonp.push : null',
        objectGroup,
      });
      if (!evaluated.result?.objectId) continue;
      const properties = await target.send('Runtime.getProperties', { objectId: evaluated.result.objectId });
      const scopesId = properties.internalProperties?.find(entry => entry.name === '[[Scopes]]')?.value?.objectId;
      if (!scopesId) continue;
      const scopes = await target.send('Runtime.getProperties', { objectId: scopesId, ownProperties: true });
      for (const scope of (scopes.result || []).slice(0, 8)) {
        if (!scope.value?.objectId || !/Closure/.test(scope.value.description || '')) continue;
        const bindings = await target.send('Runtime.getProperties', { objectId: scope.value.objectId, ownProperties: true });
        for (const binding of bindings.result || []) {
          if (binding.value?.type !== 'function' || !binding.value.objectId) continue;
          const response = await target.send('Runtime.callFunctionOn', {
            objectId: binding.value.objectId,
            functionDeclaration: sessionFromModules.toString(),
            returnByValue: true, objectGroup,
          });
          const session = response.result?.value;
          if (session && /^\d+$/.test(session.uid) && typeof session.dkey === 'string' &&
              session.dkey.length > 0 && session.dkey.length <= 256 && !/[\r\n\0]/.test(session.dkey)) return session;
        }
      }
    } catch { /* The renderer may reload or sign out while being inspected. */ }
    finally { await target.send('Runtime.releaseObjectGroup', { objectGroup }).catch(() => {}); }
  }
  return null;
}
