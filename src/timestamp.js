// The timestamp operation: every file that `files` names gets a qualified electronic time
// stamp, by its hash or as a time-stamped PDF, and its proof bundle is written next to it
// or in output-dir. Everything that can be checked is checked before the first time stamp.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ApiError } from './api.js';
import { checkFolder, exists, expand, sameFile, sha256Bytes, sha256File, shown } from './files.js';
import { STOP_CODES, apiErrorText, networkErrorText } from './messages.js';
import { cell, count, names, table, utc } from './report.js';
import { InputError } from './runtime.js';
import { isEncryptedPdf, isPdf, openBundle } from './zip.js';

// The largest PDF the API accepts to time-stamp inside.
export const MAX_FILE_BYTES = 25 * 1024 * 1024;
// A proof bundle is named after its file: dist/app.tar.gz gets dist/app.tar.gz.obsignus.zip.
export const BUNDLE_SUFFIX = '.obsignus.zip';
export const DEFAULT_MAX_FILES = 100;

const megabytes = (bytes) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

const BY_HASH = 'Time-stamp it by its hash instead, with timestamped-pdf set to false: a hash has no size limit.';

// The codes this operation words itself.
const PDF_MESSAGES = {
  file_too_large: `The PDF is larger than the 25 MB Obsignus accepts. ${BY_HASH}`,
};

function maxFilesOf(runtime) {
  const value = runtime.input('max-files');
  if (value === '') return DEFAULT_MAX_FILES;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1) throw new InputError(`max-files must be a whole number of 1 or more, not "${value}".`);
  return number;
}

// What a PDF to send may not be: each problem is a line of the error.
async function pdfProblem(item) {
  if (item.size > MAX_FILE_BYTES) {
    return `${item.shown} weighs ${megabytes(item.size)}, more than the 25 MB Obsignus accepts for a PDF to time-stamp inside.`;
  }
  const bytes = await fs.readFile(item.file);
  if (!isPdf(bytes)) return `${item.shown} is not a PDF: only a PDF comes back with the time stamp inside it.`;
  if (isEncryptedPdf(bytes)) return `${item.shown} is protected with a password, so Obsignus cannot put the time stamp inside it.`;
  return null;
}

// What the proof bundle says of itself. A bundle the action cannot read is still the proof:
// it is written as it came, and the headers tell the rest.
function describe(bundle, headers) {
  let journal = {};
  try {
    journal = openBundle(bundle)?.journal ?? {};
  } catch {
    // Nothing to add.
  }
  const stamped = Array.isArray(journal.events) ? journal.events.find((event) => event?.event === 'timestamped') : undefined;
  return {
    timestamp_id: headers.get('x-seal-id') ?? journal.seal_id ?? null,
    time: stamped?.at ?? null,
    level: headers.get('x-seal-level') ?? journal.level ?? null,
    format: headers.get('x-seal-format') ?? journal.format ?? null,
    test: (headers.get('x-obsignus-mode') ?? journal.mode) === 'test',
  };
}

// Writes the bundle where it was planned. A time stamp is spent by now: when that place
// fails, the bundle goes to the temporary folder of the runner rather than nowhere.
async function save(bundle, item, { runtime, cwd, env }) {
  try {
    await fs.writeFile(item.bundle, bundle, { flag: 'wx' });
    return item.bundle;
  } catch (error) {
    const rescue = path.join(env.RUNNER_TEMP || os.tmpdir(), `${Date.now()}-${path.basename(item.bundle)}`);
    await fs.writeFile(rescue, bundle, { flag: 'wx' });
    runtime.warning(
      `Could not write ${shown(item.bundle, cwd)} (${error.message}): the proof bundle of ${item.shown} was saved at ${rescue} instead. ` +
      'Keep it with the file: it is the proof, and the time stamp is counted.',
    );
    return rescue;
  }
}

// The text of an error met while time-stamping a file, and whether it concerns every file.
function failureOf(error, pdf) {
  if (error instanceof ApiError) return { text: apiErrorText(error, pdf ? PDF_MESSAGES : {}), general: STOP_CODES.has(error.code) };
  const network = networkErrorText(error, { spends: true });
  if (network) return { text: network, general: true };
  if (typeof error.code === 'string' && error.syscall) return { text: `Could not read or write a file: ${error.message}`, general: false };
  return null;
}

/** Runs the timestamp operation; throws an Error whose message fails the step. */
export async function timestampFiles({ runtime, api, cwd, env }) {
  const patterns = runtime.lines('files');
  if (patterns.length === 0) throw new InputError('The files input is empty: give the files to time-stamp, one path or pattern per line.');
  const pdf = runtime.boolean('timestamped-pdf');
  const language = runtime.input('language');
  if (language !== '' && language !== 'en' && language !== 'fr') throw new InputError(`language must be en or fr, not "${language}".`);
  const maxFiles = maxFilesOf(runtime);
  const outputDir = runtime.input('output-dir');

  // Proof bundles are never time-stamped themselves: a pattern such as dist/* finds those
  // of an earlier step.
  const matched = (await expand(patterns, cwd)).filter((file) => !file.toLowerCase().endsWith(BUNDLE_SUFFIX));
  if (matched.length === 0) throw new InputError(`No file matches the files input: ${patterns.join(', ')}. Nothing was time-stamped.`);

  const items = [];
  for (const file of matched) {
    const { size } = await fs.stat(file);
    const item = { file, name: path.basename(file), size, shown: shown(file, cwd) };
    if (size === 0) runtime.warning(`${item.shown} is empty: there is nothing to time-stamp, and it was left out.`);
    else items.push(item);
  }
  if (items.length === 0) throw new InputError('Every file that the files input matches is empty. Nothing was time-stamped.');
  if (items.length > maxFiles) {
    throw new InputError(
      `The files input matches ${count(items.length, 'file')}, more than max-files allows (${maxFiles}). Each file uses one time stamp: ` +
      'check the patterns, or raise max-files. Nothing was time-stamped.',
    );
  }
  if (pdf) {
    // One PDF in memory at a time: up to 25 MB each.
    const problems = [];
    for (const item of items) {
      const problem = await pdfProblem(item);
      if (problem) problems.push(problem);
    }
    if (problems.length > 0) {
      throw new InputError(`${problems.slice(0, 10).join(' ')}${problems.length > 10 ? ` And ${problems.length - 10} more.` : ''} ${BY_HASH} Nothing was sent.`);
    }
  }

  // Where each bundle goes is settled before a time stamp is spent; nothing is overwritten.
  const folder = outputDir !== '' ? path.resolve(cwd, outputDir) : undefined;
  for (const [index, item] of items.entries()) {
    item.bundle = path.join(folder ?? path.dirname(item.file), `${item.name}${BUNDLE_SUFFIX}`);
    const twin = items.slice(0, index).find((other) => sameFile(other.bundle, item.bundle));
    if (twin) {
      throw new InputError(
        `${twin.shown} and ${item.shown} would both have their proof bundle at ${shown(item.bundle, cwd)}. Leave output-dir ` +
        'empty to write each bundle next to its file. Nothing was time-stamped.',
      );
    }
    if (await exists(item.bundle)) {
      throw new InputError(
        `${shown(item.bundle, cwd)} already exists, and a proof bundle is never overwritten. Remove it, or set output-dir to ` +
        'another folder. Nothing was time-stamped.',
      );
    }
  }
  if (folder) {
    try {
      await fs.mkdir(folder, { recursive: true });
    } catch (error) {
      throw new InputError(`Cannot create output-dir, ${outputDir}: ${error.message}. Nothing was time-stamped.`);
    }
  }
  for (const dir of new Set(items.map((item) => path.dirname(item.bundle)))) await checkFolder(dir, cwd);

  runtime.info(pdf
    ? `Time-stamping ${count(items.length, 'PDF')}, sent to come back with the time stamp inside ${items.length === 1 ? 'it' : 'them'}.`
    : `Time-stamping ${count(items.length, 'file')} by their SHA-256 hash.`);
  const done = [];
  for (const [index, item] of items.entries()) {
    try {
      let response;
      let sha256;
      if (pdf) {
        const bytes = await fs.readFile(item.file);
        sha256 = sha256Bytes(bytes);
        response = await api.timestamp({ file: { bytes, name: item.name }, lang: language || undefined });
      } else {
        sha256 = await sha256File(item.file);
        response = await api.timestamp({ sha256, filename: item.name, lang: language || undefined });
      }
      const written = await save(response.bundle, item, { runtime, cwd, env });
      const result = {
        file: item.shown,
        sha256,
        sent: pdf ? 'file' : 'hash',
        bundle: shown(written, cwd),
        ...describe(response.bundle, response.headers),
      };
      done.push(result);
      runtime.info(`${item.shown}: time-stamped at ${utc(result.time) ?? 'an unknown time'}, proof bundle ${result.bundle}`);
      if (pdf && result.format === 'asics') {
        runtime.warning(
          `Obsignus could not put the time stamp inside ${item.shown} (a PDF certified against any change, or one it cannot read): ` +
          `its proof bundle holds ${item.name}.asics, an envelope that keeps the PDF unchanged with its time-stamp token.`,
        );
      }
    } catch (error) {
      const failure = failureOf(error, pdf);
      if (!failure) throw error;
      finish(done, { runtime, pdf });
      const rest = items.slice(index).map((other) => other.shown);
      const after = done.length > 0
        ? `${count(done.length, 'file')} ${done.length === 1 ? 'was' : 'were'} time-stamped before, and ` +
          `${done.length === 1 ? 'its proof bundle is' : 'their proof bundles are'} written. Not time-stamped: ${names(rest)}.`
        : 'No proof bundle was written.';
      throw new Error(`${failure.general ? '' : `Could not time-stamp ${item.shown}. `}${failure.text} ${after}`);
    }
  }
  finish(done, { runtime, pdf });
}

// The outputs and the summary of the files time-stamped, also when the run stops early.
function finish(done, { runtime, pdf }) {
  runtime.setOutput('bundles', done.map((result) => result.bundle).join('\n'));
  runtime.setOutput('results', JSON.stringify(done));
  if (done.length === 0) return;
  const test = done.some((result) => result.test);
  if (test) {
    runtime.warning('The API key is a test key: its time stamps are test time stamps, which have no value as proof.', 'Test time stamps');
  }
  runtime.summary([
    '### Obsignus time stamps',
    '',
    table(['File', 'Time stamp (UTC)', 'Proof bundle'], done.map((result) => [cell(result.file), cell(utc(result.time)), cell(result.bundle)])),
    '',
    pdf
      ? 'Each PDF was sent to Obsignus, and its proof bundle holds it with the time stamp inside it. Keep each bundle: it proves that the PDF existed, exactly as it is, at that date and time.'
      : 'Only the SHA-256 hash of each file was sent to Obsignus. Keep each proof bundle with its file: together, they prove that the file existed, exactly as it is, at that date and time.',
    ...(test ? ['', '**Test time stamps**, made with a test API key: they have no value as proof.'] : []),
    '',
  ].join('\n'));
}
