// The contract of the GitHub Actions runner with a JavaScript action, without the
// @actions/core package: the inputs come in INPUT_* variables; the outputs and the job
// summary go to the files the runner names; annotations and masks are workflow commands
// written on stdout.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { EOL } from 'node:os';

/** A problem with an input of the workflow or with a file: its message fails the step. */
export class InputError extends Error {}

const escapeData = (text) => String(text).replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
const escapeProperty = (text) => escapeData(text).replaceAll(':', '%3A').replaceAll(',', '%2C');

/**
 *   env: the environment of the step, where the runner puts the inputs and the file paths
 *   write: where the log goes, stdout by default
 */
export function createRuntime({ env = process.env, write = (text) => process.stdout.write(text) } = {}) {
  const raw = (name) => env[`INPUT_${name.replaceAll(' ', '_').toUpperCase()}`] ?? '';
  const command = (name, properties, message) => {
    const props = Object.entries(properties)
      .filter(([, value]) => value !== undefined && value !== '')
      .map(([key, value]) => `${key}=${escapeProperty(value)}`)
      .join(',');
    write(`::${name}${props ? ` ${props}` : ''}::${escapeData(message)}${EOL}`);
  };

  return {
    /** An input, trimmed: '' when the workflow leaves it out and it has no default. */
    input: (name) => raw(name).trim(),

    /** An input of one value per line, without the blank lines. */
    lines: (name) => raw(name).split(/\r?\n/).map((line) => line.trim()).filter(Boolean),

    /** A boolean input, as YAML writes one. */
    boolean(name) {
      const value = raw(name).trim();
      if (['true', 'True', 'TRUE'].includes(value)) return true;
      if (['false', 'False', 'FALSE', ''].includes(value)) return false;
      throw new InputError(`${name} must be true or false, not "${value}".`);
    },

    /** Hides a value in the rest of the log of the job. */
    mask(value) {
      if (value) command('add-mask', {}, value);
    },

    info: (text) => write(`${text}${EOL}`),
    notice: (text, title) => command('notice', { title }, text),
    warning: (text, title) => command('warning', { title }, text),
    error: (text, title) => command('error', { title }, text),

    /** Sets an output of the step: a value of several lines goes between two delimiters. */
    setOutput(name, value) {
      if (!env.GITHUB_OUTPUT) return;
      const delimiter = `ghadelimiter_${randomUUID()}`;
      fs.appendFileSync(env.GITHUB_OUTPUT, `${name}<<${delimiter}${EOL}${value}${EOL}${delimiter}${EOL}`, 'utf8');
    },

    /** Adds Markdown to the summary of the job, on the page of the run. */
    summary(markdown) {
      if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, `${markdown}${EOL}`, 'utf8');
    },
  };
}
