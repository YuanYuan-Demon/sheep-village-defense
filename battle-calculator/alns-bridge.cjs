'use strict';

const { spawn } = require('node:child_process');
const { existsSync } = require('node:fs');
const path = require('node:path');
const { createInterface } = require('node:readline');

function pythonExecutable() {
  const local = process.platform === 'win32'
    ? path.join(__dirname, '.venv', 'Scripts', 'python.exe')
    : path.join(__dirname, '.venv', 'bin', 'python');
  return process.env.SHEEP_PYTHON || (existsSync(local) ? local : 'python');
}

const validLayout = (layout) => layout && Number.isSafeInteger(layout.id) && Number.isFinite(layout.value);

async function runAlns({ operators, runs, seed }, propose, checkpoint) {
  if (!runs.length) return [];
  if (!operators.length || operators.some((name) => typeof name !== 'string' || !name)
      || new Set(operators).size !== operators.length
      || runs.some((run) => !validLayout(run) || !Number.isSafeInteger(run.iterations) || run.iterations < 0)
      || !Number.isSafeInteger(seed) || seed < 0) {
    throw new TypeError('Python ALNS 的算子、初始阵容或随机种子有误。');
  }
  await checkpoint?.();
  const python = pythonExecutable();
  const worker = spawn(python, ['-X', 'utf8', '-u', path.join(__dirname, 'alns-runner.py')], {
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let spawnError;
  let inputError;
  let stderr = '';
  const closed = new Promise((resolve) => {
    worker.once('error', (error) => { spawnError = error; });
    worker.once('close', (code, signal) => resolve({ code, signal }));
  });
  worker.stdin.on('error', (error) => { inputError = error; });
  worker.stderr.setEncoding('utf8').on('data', (chunk) => { stderr = (stderr + chunk).slice(-8000); });
  const output = createInterface({ input: worker.stdout, crlfDelay: Infinity });

  let stopped = false;
  let stopReason;
  let finished = false;
  let timer;
  async function checkCancellation() {
    if (finished) return;
    try {
      await checkpoint();
    } catch (error) {
      if (!finished) {
        stopped = true;
        stopReason = error;
        worker.kill();
      }
      return;
    }
    if (!finished) timer = setTimeout(checkCancellation, 50);
  }
  if (checkpoint) timer = setTimeout(checkCancellation, 50);

  let result;
  try {
    worker.stdin.write(JSON.stringify({ operators, runs, seed }) + '\n', 'utf8');
    for await (const line of output) {
      if (stopped) throw stopReason;
      const { type, ...message } = JSON.parse(line);
      if (!result && type === 'propose') {
        await checkpoint?.();
        const candidate = await propose(message);
        if (stopped) throw stopReason;
        if (!validLayout(candidate)) throw new TypeError('改阵算子未返回有效的阵容编号及评分。');
        worker.stdin.write(JSON.stringify({ id: candidate.id, value: candidate.value }) + '\n', 'utf8');
      } else if (!result && type === 'result' && Array.isArray(message.runs)
          && message.runs.length === runs.length && message.runs.every(validLayout)) {
        result = message.runs;
        worker.stdin.end();
      } else {
        throw new Error('Python ALNS 返回了无效的响应。');
      }
    }
    const { code, signal } = await closed;
    if (stopped) throw stopReason;
    if (spawnError) throw new Error('无法启动 Python ALNS。请检查 Python 或 SHEEP_PYTHON 的配置。', { cause: spawnError });
    if (code !== 0 || !result) {
      const details = stderr.trim() || inputError?.message || signal || String(code);
      throw new Error('Python ALNS 未返回结果。' + details);
    }
    await checkpoint?.();
    return result;
  } finally {
    finished = true;
    clearTimeout(timer);
    output.close();
    worker.stdin.destroy();
    if (worker.exitCode === null && worker.signalCode === null) worker.kill();
    await closed;
  }
}

module.exports = { runAlns };
