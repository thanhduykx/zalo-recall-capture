// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
// Runs separately so capture can restart after a checked fast-forward update.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  UpdateError,
  appendUpdateLog,
  applyFastForward,
  readDesktopSettings,
  sameRepositoryPath,
  writeUpdateState,
} from './app-update.mjs';
const execute = promisify(execFile);
const repository = path.dirname(fileURLToPath(import.meta.url));
const [target, portText] = process.argv.slice(2);
const port = Number(portText);
const state = (phase, message) => writeUpdateState(repository, { phase, message, target: target?.slice(0, 7) });
let currentStep = 'config';
try {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new UpdateError('Cổng giao diện cập nhật không hợp lệ.');
  const configuration = await readDesktopSettings(repository);
  if (Number(configuration.viewerPort) !== port) {
    throw new UpdateError('Cổng trong cấu hình desktop không khớp với tiến trình đang chạy.');
  }
  try {
    await fs.access(configuration.zaloExe);
  } catch {
    throw new UpdateError('Không tìm thấy tệp Zalo.exe trong cấu hình desktop. Hãy cài lại shortcut Zalo Recall.');
  }
  let previousInstance = '';
  try {
    const previousStats = await fetch(`http://127.0.0.1:${port}/api/stats`, { signal: AbortSignal.timeout(1500) }).then(response => response.json());
    previousInstance = String(previousStats?.revision || '').split(':')[0] || '';
  } catch {}

  currentStep = 'git';
  await state('installing', 'Đang cập nhật mã chương trình…');
  const applied = await applyFastForward(repository, target);
  if (!applied) {
    await state('complete', 'Đã ở bản mới nhất.');
    await appendUpdateLog(repository, `[step=${currentStep}] already-up-to-date target=${target?.slice(0, 7)}`);
    process.exit(0);
  }

  currentStep = 'dependencies';
  if (applied && applied.depsChanged) {
    await state('installing', 'Đang kiểm tra thư viện…');
    const npmCli = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
    let hasLocalNpm = false;
    try {
      await fs.access(npmCli);
      hasLocalNpm = true;
    } catch {}
    try {
      const npmArgs = ['install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'];
      if (hasLocalNpm) {
        await execute(process.execPath, [npmCli, ...npmArgs], { cwd: repository, windowsHide: true, timeout: 180000, maxBuffer: 1024 * 1024 });
      } else {
        await execute(process.platform === 'win32' ? 'npm.cmd' : 'npm', npmArgs, {
          cwd: repository,
          windowsHide: true,
          timeout: 180000,
          maxBuffer: 1024 * 1024,
          shell: process.platform === 'win32',
        });
      }
    } catch (error) {
      await appendUpdateLog(repository, `[step=${currentStep}] npm failed: ${error?.stderr || error?.message || error}`);
      throw new UpdateError('Không cài đặt được thư viện npm. Kiểm tra Node/npm và kết nối mạng.');
    }
  }

  currentStep = 'syntax';
  const syntaxTargets = [
    'capture-agent.mjs', 'hook.js', 'app-update.mjs', 'cdp-messages.mjs', 'cdp-pipe.mjs',
    'archive-storage.mjs', 'archive-query.mjs', 'archive-backup.mjs', 'recall-originals.mjs',
    'message-media.mjs', 'media-download.mjs', 'message-time.mjs', 'local-http.mjs', 'mitm-transport.mjs',
  ];
  for (const file of syntaxTargets) {
    const filePath = path.join(repository, file);
    try { await fs.access(filePath); } catch { continue; }
    await execute(process.execPath, ['--check', filePath], { windowsHide: true, timeout: 10000 });
  }

  currentStep = 'restart';
  await state('restarting', 'Đang mở lại kết nối Zalo. Cửa sổ app sẽ tự tải lại…');
  const winDir = process.env.WINDIR || process.env.SystemRoot || 'C:\\Windows';
  const powershell = path.join(winDir, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const nodeBinDir = path.dirname(process.execPath);
  const pathEnv = nodeBinDir + path.delimiter + (process.env.PATH || '');
  try {
    await execute(
      powershell,
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(repository, 'start.ps1'), '-Transport', 'Pipe', '-ZaloExe', configuration.zaloExe, '-ViewerPort', String(port), '-Background'],
      { cwd: repository, windowsHide: true, timeout: 90000, maxBuffer: 1024 * 1024, env: { ...process.env, PATH: pathEnv } },
    );
  } catch (error) {
    await appendUpdateLog(repository, `[step=${currentStep}] start.ps1 failed: ${error?.stderr || error?.stdout || error?.message || error}`);
    throw new UpdateError('Đã cập nhật mã nhưng không khởi động lại được Zalo Recall. Mở lại bằng shortcut Zalo Recall.');
  }

  currentStep = 'reconnect';
  let agentUpAt = 0;
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const stats = await fetch(`http://127.0.0.1:${port}/api/stats`, { signal: AbortSignal.timeout(1500) }).then(response => response.json());
      const sameRepo = stats?.application === 'zalo-recall-capture' && sameRepositoryPath(stats?.repository, repository);
      const currentInstance = String(stats?.revision || '').split(':')[0] || '';
      const isNewInstance = !previousInstance || (currentInstance && currentInstance !== previousInstance);
      if (sameRepo && isNewInstance) {
        if (!agentUpAt) agentUpAt = Date.now();
        if (stats.connection?.state === 'connected') {
          await state('complete', 'Đã cập nhật.');
          await appendUpdateLog(repository, `[step=${currentStep}] complete target=${target?.slice(0, 7)}`);
          process.exit(0);
        }
        if (Date.now() - agentUpAt >= 15000) {
          await state('complete', 'Đã cập nhật chương trình. Đang chờ kết nối Zalo…');
          await appendUpdateLog(repository, `[step=${currentStep}] complete-waiting-zalo target=${target?.slice(0, 7)}`);
          process.exit(0);
        }
      }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  if (agentUpAt) {
    await state('complete', 'Đã cập nhật chương trình. Đang chờ kết nối Zalo…');
    await appendUpdateLog(repository, `[step=${currentStep}] complete-waiting-zalo target=${target?.slice(0, 7)}`);
    process.exit(0);
  }
  throw new UpdateError('Đã cập nhật mã nhưng agent chưa phản hồi lại. Hãy mở lại bằng shortcut Zalo Recall.');
} catch (error) {
  await appendUpdateLog(repository, `[step=${currentStep}] ${error?.name || 'Error'}: ${error?.message || error}`);
  const isUpdateError = error instanceof UpdateError || error?.name === 'UpdateError';
  await state(
    'error',
    isUpdateError ? error.message : 'Chưa hoàn tất cập nhật. Dữ liệu trong data/ được giữ lại. Kiểm tra mạng/thư viện rồi mở lại bằng shortcut Zalo Recall.',
  );
  process.exitCode = 1;
}
