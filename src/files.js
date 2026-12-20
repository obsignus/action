// The files of the workflow: the patterns of the `files` input, their hash, and the
// folders where the proof bundles are written.
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

import { InputError } from './runtime.js';

// A pattern with one of these is a glob; any other line is the path of a file or a folder.
const MAGIC = /[*?[\]{}]|[@!+]\(/;

// Two paths name the same file when they differ only by case, on Windows.
const keyOf = (file) => (process.platform === 'win32' ? path.resolve(file).toLowerCase() : path.resolve(file));

/**
 * A path as the workflow writes it, with forward slashes: relative to the working
 * directory when it is inside it, absolute otherwise.
 */
export function shown(file, cwd) {
  const relative = path.relative(cwd, file);
  const inside = relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
  return (inside ? relative : path.resolve(file)).split(path.sep).join('/');
}

// The files a glob matches, symbolic links to a file included; folders are left out.
async function globFiles(pattern, cwd) {
  const found = [];
  for await (const entry of fs.glob(pattern, { cwd, withFileTypes: true })) {
    const file = path.join(entry.parentPath, entry.name);
    if (entry.isFile() || (entry.isSymbolicLink() && (await fs.stat(file).then((stats) => stats.isFile(), () => false)))) {
      found.push(file);
    }
  }
  return found;
}

// The files of one line of `files`: those a glob matches, the file a path names, or every
// file in the folder a path names and in its subfolders.
async function filesOf(pattern, cwd, { mustExist }) {
  if (MAGIC.test(pattern)) return globFiles(pattern.replace(/^\.\//, ''), cwd);
  const target = path.resolve(cwd, pattern);
  const stats = await fs.stat(target).catch(() => null);
  if (!stats) {
    if (mustExist) throw new InputError(`${pattern}, in the files input, does not exist.`);
    return [];
  }
  if (stats.isFile()) return [target];
  return stats.isDirectory() ? globFiles('**', target) : [];
}

/**
 * The files the lines of `files` name, sorted, each once. A line that starts with `!`
 * takes files out. Hidden files, whose name starts with a dot, are matched only by a
 * pattern that names them.
 */
export async function expand(patterns, cwd) {
  const include = patterns.filter((line) => !line.startsWith('!'));
  const exclude = patterns.filter((line) => line.startsWith('!')).map((line) => line.slice(1).trim()).filter(Boolean);
  if (include.length === 0) throw new InputError('The files input names no file: give a path or a pattern, one per line.');
  const found = new Map();
  for (const pattern of include) {
    for (const file of await filesOf(pattern, cwd, { mustExist: true })) found.set(keyOf(file), path.resolve(file));
  }
  for (const pattern of exclude) {
    for (const file of await filesOf(pattern, cwd, { mustExist: false })) found.delete(keyOf(file));
  }
  return [...found.values()].sort((a, b) => {
    const [x, y] = [shown(a, cwd), shown(b, cwd)];
    return x < y ? -1 : x > y ? 1 : 0;
  });
}

/** The SHA-256 hash of a file, in hexadecimal, read piece by piece: a file of any size. */
export async function sha256File(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

export const sha256Bytes = (bytes) => createHash('sha256').update(bytes).digest('hex');

export const exists = (file) => fs.stat(file).then(() => true, () => false);

export const sameFile = (a, b) => keyOf(a) === keyOf(b);

/**
 * Checks, before a time stamp is spent, that a file can be created in this folder: a test
 * file is created there and removed at once.
 */
export async function checkFolder(dir, cwd) {
  const probe = path.join(dir, `.obsignus-${randomBytes(6).toString('hex')}.tmp`);
  try {
    const handle = await fs.open(probe, 'wx');
    await handle.close();
  } catch (error) {
    throw new InputError(`Cannot write in ${shown(dir, cwd)}: ${error.message}. Nothing was time-stamped.`);
  }
  await fs.unlink(probe).catch(() => {});
}
