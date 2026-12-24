// The verify operation: each proof that `files` names is checked with the file it
// time-stamps, found by its name next to the proof or in documents-dir, or else in the
// proof bundle when it was kept there. Only the time-stamp token and the hash of that file
// are sent, except for a time-stamped PDF, sent itself.
import fs from 'node:fs/promises';
import path from 'node:path';

import { ApiError } from './api.js';
import { expand, sha256Bytes, sha256File, shown } from './files.js';
import { STOP_CODES, apiErrorText, networkErrorText } from './messages.js';
import { cell, count, names, table, utc } from './report.js';
import { InputError } from './runtime.js';
import { MAX_FILE_BYTES } from './timestamp.js';
import { ZipError, isPdf, isTimestampToken, isZip, openBundle, openEnvelope, read } from './zip.js';

const megabytes = (bytes) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

// From the best to the worst: the verdict output is the worst of all.
const RANK = { intact: 0, modified: 1, unsigned: 2, invalid: 3 };

// What a proof is, by its first bytes.
const kindOf = (bytes) => {
  if (isZip(bytes)) return 'zip';
  if (isPdf(bytes)) return 'pdf';
  if (isTimestampToken(bytes)) return 'token';
  return 'other';
};

/** Checks one proof; throws an InputError when it cannot be checked. */
async function verifyProof(file, { api, cwd, documentsDir }) {
  const proof = { name: path.basename(file), shown: shown(file, cwd) };
  const { size } = await fs.stat(file);
  // A proof bundle weighs what its time-stamped PDF weighs, 25 MB at most, with its proof.
  // Beyond that, a file is no proof of Obsignus, or it is a bundle kept with a large file:
  // it is not read into memory.
  if (size > 2 * MAX_FILE_BYTES + 1024 * 1024) {
    throw new InputError(
      `${proof.shown} weighs ${megabytes(size)}, more than a proof bundle, a time-stamped PDF, an .asics envelope or a .tsr proof ` +
      'of Obsignus. If it is a proof bundle that also holds a large file, unzip it, then verify its .tsr proof with that file next to it.',
    );
  }
  const bytes = await fs.readFile(file);
  const lookIn = documentsDir ?? path.dirname(file);

  // The file a proof time-stamps, found by its name; null when it is not there.
  const documentNamed = async (name) => {
    const candidate = path.join(lookIn, path.basename(name));
    return (await fs.stat(candidate).then((stats) => stats.isFile(), () => false)) ? candidate : null;
  };
  const requireDocument = async (name) => {
    const found = await documentNamed(name);
    if (!found) {
      throw new InputError(
        `${proof.shown} time-stamps ${name} by its hash, and there is no ${shown(path.join(lookIn, path.basename(name)), cwd)}. Put ` +
        `${name} next to the proof, or set documents-dir to the folder that holds it. Only its SHA-256 hash is sent.`,
      );
    }
    return found;
  };

  // A time-stamped PDF, sent itself.
  const sendPdf = async (pdf, name, checked) => {
    if (pdf.length > MAX_FILE_BYTES) throw new InputError(`${name} weighs ${megabytes(pdf.length)}, more than the 25 MB Obsignus verifies.`);
    const report = await api.verify({ file: { bytes: pdf, name } });
    return { ...report, checked: { proof: proof.shown, ...checked, sent: 'file' } };
  };
  // A token, with the hash of the file it covers: the file itself stays on the runner.
  const sendHash = async (token, tokenName, sha256, checked) => {
    const report = await api.verify({ signature: { bytes: token, name: tokenName }, sha256 });
    return { ...report, checked: { proof: proof.shown, ...checked, sent: 'hash' } };
  };
  const sendWithDocument = async (document, token, tokenName, checked) =>
    sendHash(token, tokenName, await sha256File(document), { ...checked, document: shown(document, cwd) });

  const kind = kindOf(bytes);
  if (kind === 'pdf') return sendPdf(bytes, proof.name, { kind: 'pdf', document: proof.shown });
  if (kind === 'token') {
    const name = proof.name.replace(/\.(tsr|tst)$/i, '');
    if (name === proof.name) {
      throw new InputError(`${proof.shown} is a time-stamp proof: name it after the file it time-stamps, followed by .tsr, so that the file can be found.`);
    }
    return sendWithDocument(await requireDocument(name), bytes, proof.name, { kind: 'token' });
  }
  if (kind !== 'zip') {
    throw new InputError(`${proof.shown} is not a proof bundle, a time-stamped PDF, an .asics envelope or a .tsr proof.`);
  }

  let bundle;
  let envelope;
  try {
    bundle = openBundle(bytes);
    if (!bundle) envelope = openEnvelope(bytes);
  } catch (error) {
    if (!(error instanceof ZipError)) throw error;
    throw new InputError(`${proof.shown} cannot be opened: ${error.message} Give it as it was received.`);
  }

  // An envelope holds its file: the file of the same name is checked when it is there,
  // the copy in the envelope otherwise.
  if (envelope) {
    const document = await documentNamed(envelope.file.name);
    if (document) return sendWithDocument(document, envelope.token, `${envelope.file.name}.tst`, { kind: 'envelope' });
    return sendHash(envelope.token, `${envelope.file.name}.tst`, sha256Bytes(envelope.file.bytes), {
      kind: 'envelope', document: `${envelope.file.name}, in the envelope`,
    });
  }
  if (!bundle) throw new InputError(`${proof.shown} is a ZIP archive, but not an Obsignus proof bundle or an .asics envelope.`);

  // A proof bundle: what it holds decides what is checked.
  const { object, token, journal } = bundle;
  const original = typeof journal.document?.name === 'string' && journal.document.name ? path.basename(journal.document.name) : undefined;
  const objectKind = kindOf(object.bytes);
  if (objectKind === 'pdf') return sendPdf(object.bytes, object.name, { kind: 'bundle', document: `${object.name}, in the bundle` });
  if (objectKind === 'zip') {
    let inner;
    try {
      inner = openEnvelope(object.bytes);
    } catch (error) {
      if (!(error instanceof ZipError)) throw error;
    }
    if (!inner) throw new InputError(`The envelope ${object.name} in ${proof.shown} cannot be read, or holds no time-stamp token.`);
    const document = await documentNamed(inner.file.name);
    if (document) return sendWithDocument(document, token, `${inner.file.name}.tsr`, { kind: 'bundle' });
    return sendHash(token, `${inner.file.name}.tsr`, sha256Bytes(inner.file.bytes), {
      kind: 'bundle', document: `${inner.file.name}, in the envelope ${object.name}`,
    });
  }
  if (objectKind === 'token') {
    const name = original ?? object.name.replace(/\.tsr$/i, '');
    // As for an envelope: the file of the same name is checked when it is there, the copy
    // in the bundle otherwise.
    if (bundle.file && !(await documentNamed(name))) {
      let kept;
      try {
        kept = read(bytes, bundle.file.entry);
      } catch (error) {
        if (!(error instanceof ZipError)) throw error;
        throw new InputError(
          `The file in ${proof.shown} cannot be read: ${error.message} Put ${name} next to the proof, or set documents-dir ` +
          'to the folder that holds it. Only its SHA-256 hash is sent.',
        );
      }
      return sendHash(object.bytes, object.name, sha256Bytes(kept), { kind: 'bundle', document: `${bundle.file.name}, in the bundle` });
    }
    return sendWithDocument(await requireDocument(name), object.bytes, object.name, { kind: 'bundle' });
  }
  throw new InputError(`${proof.shown} holds ${object.name}, which is not a time-stamp proof this action can check.`);
}

// The time stamp a report is about: the first, the only one of a proof of Obsignus.
const stampOf = (report) => (Array.isArray(report.timestamps) && report.timestamps[0]) || {};

function qualityOf(stamp) {
  if (stamp.test) return 'a test time stamp, with no value as proof';
  return stamp.qualified ? 'qualified' : 'not qualified';
}

// The line of the log for a proof checked.
function lineOf(result) {
  const { checked, verdict, reason } = result;
  const stamp = stampOf(result);
  if (verdict === 'intact') {
    return `${checked.proof}: intact. Time stamp of ${utc(stamp.time) ?? 'an unknown time'}, ${qualityOf(stamp)}. File checked: ${checked.document}.`;
  }
  if (verdict === 'invalid' && reason === 'digest_mismatch') {
    return `${checked.proof}: invalid. ${checked.document} is not the file that was time-stamped: it changed since, or it is another file.`;
  }
  if (verdict === 'invalid' && reason === 'signature_invalid') return `${checked.proof}: invalid. The time-stamp token was altered or forged.`;
  if (verdict === 'modified') return `${checked.proof}: modified. Content was added to the PDF after its time stamp.`;
  if (verdict === 'unsigned') return `${checked.proof}: no time stamp was found in it.`;
  return `${checked.proof}: ${verdict ?? 'no verdict'}${reason ? ` (${reason})` : ''}.`;
}

/** Runs the verify operation; throws an Error whose message fails the step. */
export async function verifyFiles({ runtime, api, cwd }) {
  const patterns = runtime.lines('files');
  if (patterns.length === 0) throw new InputError('The files input is empty: give the proof bundles to verify, one path or pattern per line.');
  const documentsInput = runtime.input('documents-dir');
  let documentsDir;
  if (documentsInput !== '') {
    documentsDir = path.resolve(cwd, documentsInput);
    if (!(await fs.stat(documentsDir).then((stats) => stats.isDirectory(), () => false))) {
      throw new InputError(`documents-dir, ${documentsInput}, is not a folder. Nothing was verified.`);
    }
  }
  const proofs = await expand(patterns, cwd);
  if (proofs.length === 0) throw new InputError(`No file matches the files input: ${patterns.join(', ')}. Nothing was verified.`);

  runtime.info(`Verifying ${count(proofs.length, 'proof')}.`);
  const results = [];
  let stop;
  for (const file of proofs) {
    try {
      const result = await verifyProof(file, { api, cwd, documentsDir });
      results.push(result);
      runtime.info(lineOf(result));
    } catch (error) {
      let text;
      if (error instanceof InputError) {
        text = error.message;
      } else if (error instanceof ApiError) {
        text = apiErrorText(error);
        if (STOP_CODES.has(error.code) || error.status === 429 || error.status >= 500) stop = text;
      } else if (networkErrorText(error, { spends: false })) {
        text = networkErrorText(error, { spends: false });
        stop = text;
      } else if (typeof error.code === 'string' && error.syscall) {
        text = `Could not read a file: ${error.message}`;
      } else {
        throw error;
      }
      results.push({ checked: { proof: shown(file, cwd) }, error: text });
      if (stop) break;
      runtime.error(text, shown(file, cwd));
    }
  }

  const verified = results.filter((result) => !result.error);
  const worst = verified.reduce((acc, result) => ((RANK[result.verdict] ?? 3) > (RANK[acc] ?? -1) ? result.verdict : acc), undefined);
  const failed = results.filter((result) => result.error);
  runtime.setOutput('verdict', failed.length > 0 && worst === 'intact' ? '' : worst ?? '');
  runtime.setOutput('results', JSON.stringify(results));
  summarise(results, runtime);

  const unchecked = proofs.length - results.length;
  if (stop) {
    throw new Error(`${stop}${unchecked > 0 ? ` ${count(unchecked, 'proof')} ${unchecked === 1 ? 'was' : 'were'} not verified.` : ''}`);
  }
  const bad = verified.filter((result) => result.verdict !== 'intact');
  const problems = [
    ...(bad.length > 0 ? [`not intact: ${names(bad.map((result) => result.checked.proof))}`] : []),
    ...(failed.length > 0 ? [`not checked: ${names(failed.map((result) => result.checked.proof))}`] : []),
  ];
  if (problems.length > 0) throw new Error(`Of ${count(proofs.length, 'proof')}, ${problems.join('; ')}.`);
  if (verified.some((result) => stampOf(result).test)) {
    runtime.warning('Some proofs hold test time stamps, made with a test API key: they have no value as proof.', 'Test time stamps');
  }
}

function summarise(results, runtime) {
  if (results.length === 0) return;
  const rows = results.filter((result) => !result.error).map((result) => {
    const stamp = stampOf(result);
    return [cell(result.checked.proof), cell(result.checked.document), result.verdict ?? '', cell(utc(stamp.time)), stamp.test ? 'test' : stamp.qualified ? 'yes' : 'no'];
  });
  const errors = results.filter((result) => result.error).map((result) => `- ${cell(result.checked.proof)}: ${result.error}`);
  runtime.summary([
    '### Obsignus verification',
    '',
    ...(rows.length > 0 ? [table(['Proof', 'File checked', 'Verdict', 'Time stamp (UTC)', 'Qualified'], rows), ''] : []),
    ...(errors.length > 0 ? ['Not checked:', '', ...errors, ''] : []),
  ].join('\n'));
}
