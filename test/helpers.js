// A fake Obsignus API on a local port, the files it returns, and a way to run the action as
// the runner does: inputs in INPUT_* variables, outputs and summary in files.
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';

import { main } from '../src/main.js';

export const ENTRY = fileURLToPath(new URL('../src/index.js', import.meta.url));

export const QUOTA = {
  mode: 'live', plan: 'trial', credits: { remaining: 41, expires_at: '2027-12-18T10:00:00Z' }, period: null,
  included: 0, used: 0, remaining: 0, overage: 0, overage_unit_price: null, cap: 0,
  trial: { credits: 0, used: 0, remaining: 0, expires_at: '2026-12-01T00:00:00Z', expired: true },
  test: { daily_limit: 50, used_today: 3, remaining_today: 47, resets_at: '2026-12-21T00:00:00Z' },
};
export const QUOTA_HEADERS = {
  'x-quota-limit': '41', 'x-quota-used': '0', 'x-quota-remaining': '41', 'x-quota-reset': '2027-12-18T10:00:00Z', 'x-obsignus-mode': 'live',
};
export const REPORT = {
  signed: false, verdict: 'intact', proof: 'timestamp', origin: null, format: 'tsr', reason: null,
  timestamps: [{ verdict: 'intact', time: '2026-12-18T10:00:00Z', qualified: true, test: false, valid: true }],
};
export const TIME = '2026-12-18T10:00:00Z';

// A time-stamp response (.tsr) and a token alone (.tst), as their first bytes read: a
// status, then a CMS SignedData. The fake API never parses them.
export const TOKEN = Buffer.from('300d06092a864886f70d010702a000', 'hex');
export const TSR = Buffer.from('3014300302010030' + '0d06092a864886f70d010702a000', 'hex');
export const PDF = Buffer.from('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (data) => {
  let c = 0xffffffff;
  for (const byte of data) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

/**
 * A ZIP archive of the given entries ({ name: content }), stored or deflated. Without
 * `utf8Flag`, its names are in UTF-8 without saying so, as the Finder of macOS writes them.
 */
export function makeZip(files, { deflate = true, utf8Flag = true } = {}) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, value] of Object.entries(files)) {
    const content = Buffer.isBuffer(value) ? value : Buffer.from(value);
    const data = deflate ? deflateRawSync(content) : content;
    const nameBytes = Buffer.from(name, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(utf8Flag ? 0x800 : 0, 6);
    local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt32LE(crc32(content), 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(content.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(utf8Flag ? 0x800 : 0, 8);
    central.writeUInt16LE(deflate ? 8 : 0, 10);
    central.writeUInt32LE(crc32(content), 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(content.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, data);
    centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

/** An .asics envelope (ASiC-S): the mimetype, the file and its token, stored as the standard asks. */
export const makeEnvelope = (name, content) => makeZip({
  mimetype: 'application/vnd.etsi.asic-s+zip',
  [name]: content,
  'META-INF/timestamp.tst': TOKEN,
}, { deflate: false });

/**
 * A proof bundle as Obsignus makes it: the object, the token, the attestation and the journal.
 * `kept` adds files to it, as a person who keeps their file with its proof does; `folder`
 * and `zip` change how the archive is made.
 */
export function makeBundle({ object, content, document, format, mode = 'live', id = 'ts_0123456789abcdef0123', kept = {}, folder = '', zip }) {
  const journal = {
    seal_id: id, service: 'Obsignus', mode, level: { tsr: 'RFC3161', pdf: 'PAdES-DTS-LT', asics: 'ASiC-S-TST' }[format], format,
    document: { name: document, size_bytes: null, sha256: '0'.repeat(64) },
    events: [
      { event: 'received', at: TIME },
      { event: 'timestamped', at: TIME, authority: 'Test authority', token: 'timestamp.tsr' },
      { event: 'returned', at: TIME, file: object },
    ],
  };
  const files = {
    ...kept,
    [object]: content,
    'timestamp.tsr': TSR,
    'certificates.pem': '-----BEGIN CERTIFICATE-----\n-----END CERTIFICATE-----\n',
    SHA256SUMS: '',
    'attestation.txt': 'Attestation',
    'journal.json': JSON.stringify(journal),
  };
  return makeZip(Object.fromEntries(Object.entries(files).map(([name, value]) => [folder + name, value])), zip);
}

/** A temporary folder with the given files, removed when the test ends. */
export async function workspace(t, files = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'obsignus-action-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  for (const [name, content] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await fs.writeFile(path.join(dir, name), content);
  }
  return { dir, file: (name) => path.join(dir, name) };
}

/** The root of an API that does not answer: a local port just freed. */
export async function closedUrl() {
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return `http://127.0.0.1:${port}/v1`;
}

let counter = 0;

// What the fake API returns for a time stamp: a bundle that follows from what was sent.
export function stamped(call, { mode = 'live' } = {}) {
  counter += 1;
  const id = `ts_${String(counter).padStart(20, '0')}`;
  let object;
  let content;
  let format;
  if (call.fields.sha256) {
    object = `${call.fields.filename}.tsr`;
    content = TSR;
    format = 'tsr';
  } else if (call.files[0].content.subarray(0, 5).toString() === '%PDF-') {
    object = call.files[0].name.replace(/\.pdf$/i, '') + '-timestamped.pdf';
    content = Buffer.concat([call.files[0].content, Buffer.from('% time-stamped\n')]);
    format = 'pdf';
  } else {
    object = `${call.files[0].name}.asics`;
    content = makeEnvelope(call.files[0].name, call.files[0].content);
    format = 'asics';
  }
  const document = call.fields.filename ?? call.files[0].name;
  return {
    body: makeBundle({ object, content, document, format, id, mode }),
    headers: {
      'content-type': 'application/zip',
      'content-disposition': `attachment; filename="obsignus-${id}.zip"`,
      'x-seal-id': id,
      'x-seal-level': { tsr: 'RFC3161', pdf: 'PAdES-DTS-LT', asics: 'ASiC-S-TST' }[format],
      'x-seal-format': format,
      ...QUOTA_HEADERS,
      'x-obsignus-mode': mode,
    },
  };
}

/**
 * Starts a fake API. Every request is recorded in `calls`, with the form fields and the
 * names and contents of the files sent. `respond(call, calls)` may return { status, body,
 * headers } to answer a call itself (a Buffer body is sent as it is, anything else as
 * JSON), or nothing to let the fake API succeed.
 */
export async function fakeApi(t, respond = () => undefined) {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const call = { method: req.method, path: req.url, headers: req.headers, fields: {}, files: [] };
    if (req.method === 'POST') {
      const form = await new Response(Buffer.concat(chunks), { headers: { 'content-type': req.headers['content-type'] } }).formData();
      for (const [name, value] of form.entries()) {
        if (typeof value === 'string') call.fields[name] = value;
        else call.files.push({ field: name, name: value.name, content: Buffer.from(await value.arrayBuffer()) });
      }
    }
    calls.push(call);
    const send = ({ status = 200, body, headers = {} }) => {
      const binary = Buffer.isBuffer(body);
      res.writeHead(status, { 'content-type': binary ? 'application/octet-stream' : 'application/json', ...headers });
      res.end(binary ? body : JSON.stringify(body ?? {}));
    };
    const custom = await respond(call, calls);
    if (custom) return send(custom);
    if (req.method === 'POST' && req.url === '/v1/timestamp') return send(stamped(call));
    if (req.method === 'POST' && req.url === '/v1/verify') return send({ body: REPORT });
    if (req.method === 'GET' && req.url === '/v1/quota') return send({ body: QUOTA, headers: QUOTA_HEADERS });
    return send({ status: 404, body: { error: 'not_found', message: 'This route does not exist.' } });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));
  return { calls, url: `http://127.0.0.1:${server.address().port}/v1` };
}

const unescape = (text) => text.replaceAll('%0A', '\n').replaceAll('%0D', '\r').replaceAll('%3A', ':').replaceAll('%2C', ',').replaceAll('%25', '%');

/** The outputs of a GITHUB_OUTPUT file: `name<<delimiter`, the value, then the delimiter. */
export function parseOutputs(text) {
  const outputs = {};
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const match = /^([\w-]+)<<(.+)$/.exec(lines[i]);
    if (!match) continue;
    const value = [];
    for (i += 1; i < lines.length && lines[i] !== match[2]; i++) value.push(lines[i]);
    outputs[match[1]] = value.join('\n');
  }
  return outputs;
}

/** The workflow commands of a log: name, properties and message, unescaped. */
export function parseCommands(log) {
  return log.split(/\r?\n/).flatMap((line) => {
    const match = /^::([\w-]+)(?: ([^:]*))?::(.*)$/.exec(line);
    if (!match) return [];
    const props = Object.fromEntries((match[2] ?? '').split(',').filter(Boolean).map((pair) => {
      const [key, ...value] = pair.split('=');
      return [key, unescape(value.join('='))];
    }));
    return [{ name: match[1], props, message: unescape(match[3]) }];
  });
}

async function readResult(dir, log, code) {
  const outputs = parseOutputs(await fs.readFile(path.join(dir, 'output'), 'utf8').catch(() => ''));
  const summary = await fs.readFile(path.join(dir, 'summary'), 'utf8').catch(() => '');
  const commands = parseCommands(log);
  const of = (name) => commands.filter((command) => command.name === name).map((command) => command.message);
  return { code, log, outputs, summary, commands, errors: of('error'), warnings: of('warning') };
}

// The environment of a step: the inputs as the runner names them, and the files it reads.
async function stepEnv(t, inputs, api) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'obsignus-step-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const env = {
    GITHUB_OUTPUT: path.join(dir, 'output'),
    GITHUB_STEP_SUMMARY: path.join(dir, 'summary'),
    RUNNER_TEMP: dir,
    OBSIGNUS_API_URL: api?.url ?? await closedUrl(),
  };
  for (const [name, value] of Object.entries({ 'api-key': 'obs_live_testkey', ...inputs })) {
    if (value !== undefined) env[`INPUT_${name.toUpperCase()}`] = String(value);
  }
  return { dir, env };
}

/** Runs the action in this process, in `cwd`, with these inputs; resolves to what it left. */
export async function runAction(t, { cwd, inputs = {}, api }) {
  const { dir, env } = await stepEnv(t, inputs, api);
  let log = '';
  const code = await main({ env, cwd, write: (text) => { log += text; } });
  return readResult(dir, log, code);
}

/** Runs the action as the runner does: a Node.js process started on src/index.js. */
export async function spawnAction(t, { cwd, inputs = {}, api }) {
  const { dir, env } = await stepEnv(t, inputs, api);
  const clean = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('INPUT_') && !name.startsWith('GITHUB_')));
  const child = spawn(process.execPath, [ENTRY], { cwd, env: { ...clean, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => { log += chunk; });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { log += chunk; });
  const code = await new Promise((resolve) => child.on('exit', resolve));
  return readResult(dir, log, code);
}
