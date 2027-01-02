import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { createServer as createNetServer, type Server as NetServer } from 'node:net';
import { join, resolve, sep } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
type Started = {
  done: Promise<number | null>;
  err: Error | undefined;
  gone: boolean;
  out: string;
  p: ChildProcess;
};
const root = resolve(import.meta.dirname, '..');
const books = join(root, '.maestro', 'books');
const identity = `auditif-smoke-${String(process.pid)}`;
const cleanups: Array<() => Promise<void>> = [];
const simList = z.array(z.object({ id: z.string() }));
let cleanupPromise: Promise<void> | undefined;
let stopping = false;
const text = (error: unknown): string => (error instanceof Error ? error.message : String(error));
function startError(command: string, error: Error): Error {
  const missing = 'code' in error && error.code === 'ENOENT';
  const reason = missing ? 'was not found' : 'could not start';
  return new Error(`${command} ${reason}: ${error.message}`, { cause: error });
}
function killGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid === undefined) {
    return;
  }
  try {
    process.kill(-child.pid, signal);
  } catch {
    return;
  }
}
async function stop(started: Started): Promise<void> {
  for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
    if (started.gone) {
      return;
    }
    killGroup(started.p, signal);
    await Promise.race([started.done, sleep(signal === 'SIGTERM' ? 2000 : 1000)]);
  }
}
function start(
  command: string,
  args: ReadonlyArray<string>,
  env: NodeJS.ProcessEnv,
  capture: boolean,
): Started {
  const proc = spawn(command, args, {
    cwd: root,
    detached: true,
    env,
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
  });
  const { promise: done, resolve } = Promise.withResolvers<number | null>();
  const started: Started = { done, err: undefined, gone: false, out: '', p: proc };
  for (const stream of capture ? [proc.stdout, proc.stderr] : []) {
    stream?.on('data', (chunk: unknown) => (started.out += String(chunk)));
  }
  proc.once('error', (error) => {
    started.gone = true;
    started.err = error;
    resolve(null);
  });
  proc.once('close', (code) => {
    started.gone = true;
    resolve(code);
  });
  cleanups.push(() => stop(started));
  return started;
}
const peachEnv = (): NodeJS.ProcessEnv => ({ ...process.env, PEACH_CLI_IDENTITY: identity });
function run(args: ReadonlyArray<string>): string {
  const result = spawnSync('peach', args, { cwd: root, encoding: 'utf8', env: peachEnv() });
  if (result.error !== undefined) {
    throw startError('peach', result.error);
  }
  if (result.status !== 0) {
    throw new Error(`peach ${args[0] ?? ''} failed: ${result.stderr}`);
  }
  return result.stdout;
}
async function listen(server: Server | NetServer): Promise<number> {
  await new Promise<void>((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolveListen);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('No free port.');
  }
  return address.port;
}

async function serveBooks(): Promise<{ server: Server; url: string }> {
  const server = createServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url ?? '/', 'http://x').pathname);
    const file = resolve(books, path.replace(/^\/+/, ''));
    const notFound = () => response.writeHead(404).end();
    if (!file.startsWith(`${books}${sep}`)) {
      notFound();
      return;
    }
    readFile(file).then((data) => response.writeHead(200).end(data), notFound);
  });
  const port = await listen(server);
  return { server, url: `http://127.0.0.1:${String(port)}` };
}
async function waitForMetro(metro: Started, port: number): Promise<void> {
  for (let tries = 0; tries < 240; tries += 1) {
    if (metro.gone) {
      throw startError('expo', metro.err ?? new Error(`Metro exited early.\n${metro.out}`));
    }
    const response = await fetch(`http://127.0.0.1:${String(port)}/status`).catch(() => undefined);
    if (response?.ok) {
      await response.text();
      return;
    }
    await sleep(250);
  }
  throw new Error(`Metro did not start.\n${metro.out}`);
}
function simsOnPort(port: number): Array<string> {
  const data: unknown = JSON.parse(run(['list', '--app-port', String(port), '--json']));
  return simList.parse(data).map(({ id }) => id);
}
function closeSimsOnPort(port: number): void {
  try {
    for (const id of simsOnPort(port)) {
      run(['close', '--sim', id]);
    }
  } catch (error) {
    if (!text(error).includes('was not found')) {
      process.stderr.write(`${text(error)}\n`);
    }
  }
}
function cleanup(): Promise<void> {
  cleanupPromise ??= (async () => {
    for (const action of cleanups.reverse()) {
      await action().catch((error) => process.stderr.write(`${text(error)}\n`));
    }
  })();
  return cleanupPromise;
}
function handleSignal(signal: NodeJS.Signals): void {
  if (stopping) {
    return;
  }
  stopping = true;
  void cleanup().finally(() => process.exit(signal === 'SIGINT' ? 130 : 143));
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => handleSignal(signal));
}
async function openSimulator(metroPort: number): Promise<string> {
  cleanups.push(async () => closeSimsOnPort(metroPort));
  const command = `open ${String(metroPort)} --new --ephemeral --driver playwright --headless --no-stream --language en --region US`;
  const flags = command.split(' ');
  flags.push(
    '--replace',
    `expo-file-system/build/ExpoFileSystem.js=${join(root, '.maestro', 'fakeFolderPicker.ts')}`,
    '--replace',
    `react-native-gesture-handler/src/moduleId.ts=${join(root, '.maestro', 'gestureHandlerModuleId.ts')}`,
  );
  const opener = start('peach', flags, peachEnv(), true);
  const code = await opener.done;
  if (opener.err !== undefined) {
    throw startError('peach', opener.err);
  }
  if (code !== 0) {
    throw new Error(`peach open failed (${String(code)}).\n${opener.out}`);
  }
  const ids = simsOnPort(metroPort);
  const simId = ids.length === 1 ? ids[0] : undefined;
  if (simId === undefined) {
    throw new Error(`No single simulator on port ${String(metroPort)}.`);
  }
  process.stdout.write(`Simulator ${simId} open\n`);
  return simId;
}
let exitCode = 1;
try {
  const { server, url: serverUrl } = await serveBooks();
  cleanups.push(async () => {
    server.closeAllConnections();
    server.close();
  });
  const probe = createNetServer();
  const metroPort = await listen(probe);
  await new Promise<void>((resolveClose) => probe.close(() => resolveClose()));
  const metro = start(
    join(root, 'node_modules', '.bin', 'expo'),
    ['start', '--port', String(metroPort), '--localhost'],
    {
      ...process.env,
      CI: '1',
      EXPO_NO_TELEMETRY: '1',
      EXPO_PUBLIC_SMOKE_FOLDER_URL: serverUrl,
      PEACH_CLI_IDENTITY: identity,
      PEACH_NO_OPEN: '1',
    },
    true,
  );
  await waitForMetro(metro, metroPort);
  const simId = await openSimulator(metroPort);
  const flow = start(
    'peach',
    ['test', '.maestro/import-and-play.yaml', '--sim', simId],
    peachEnv(),
    false,
  );
  const flowCode = await flow.done;
  if (flow.err !== undefined) {
    throw startError('peach', flow.err);
  }
  exitCode = flowCode ?? 1;
} catch (error) {
  if (!stopping) {
    process.stderr.write(`${text(error)}\n`);
  }
  exitCode = 1;
} finally {
  await cleanup();
}
process.exitCode = exitCode;
