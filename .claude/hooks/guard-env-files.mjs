#!/usr/bin/env node
/**
 * PreToolUse guard: keeps Claude Code sessions out of real env files.
 *
 * Blocked:  .env, .env.local, .env.prod, .env.<anything>, *.env, .envrc
 * Allowed:  .env.example (the only template that holds no secrets)
 *
 * Covers the file tools (Read / Edit / MultiEdit / Write / NotebookEdit / Grep)
 * and the common Bash routes to the same bytes: naming or globbing an env file,
 * unrestricted recursive grep, ripgrep with ignore rules switched off, and
 * commands that dump a process or container environment (env, printenv,
 * docker inspect, docker compose config, /proc/<pid>/environ).
 *
 * This is a guardrail against accidental reads, not a sandbox: a determined
 * shell one-liner can still get around a string check. For OS-level
 * enforcement turn on Claude Code's sandbox — its filesystem.denyRead merges
 * the Read(...) deny rules in settings.json.
 *
 * Exit 2 + stderr = block the call and tell Claude why. Exit 0 = allow.
 */
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';

const ALLOWED = new Set(['.env.example']);

/** True for a file name that is (or may be) a real env file. */
function isSecretEnvName(name) {
  const n = name.toLowerCase();
  if (ALLOWED.has(n)) return false;
  return /^\.env(\..+)?$/.test(n) || /^\.envrc$/.test(n) || /\.env$/.test(n);
}

const PROBES = [
  '.env',
  '.env.local',
  '.env.prod',
  '.env.production',
  '.env.development.local',
  '.envrc',
  'docker.env',
];

/** Shell-style glob → regex. A leading * or ? does not match a leading dot. */
function globToRegex(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') re += i === 0 ? '(?!\\.)[^/]*' : '[^/]*';
    else if (c === '?') re += i === 0 ? '(?!\\.)[^/]' : '[^/]';
    else if (c === '[') {
      const end = glob.indexOf(']', i + 1);
      if (end === -1) re += '\\[';
      else {
        re += '[' + glob.slice(i + 1, end).replace(/^!/, '^') + ']';
        i = end;
      }
    } else if (c === '{') {
      const end = glob.indexOf('}', i + 1);
      if (end === -1) re += '\\{';
      else {
        re +=
          '(' +
          glob
            .slice(i + 1, end)
            .split(',')
            .map((s) => s.replace(/[.+^$()|\\]/g, '\\$&').replace(/\*/g, '[^/]*'))
            .join('|') +
          ')';
        i = end;
      }
    } else re += c.replace(/[.+^$()|\\]/g, '\\$&');
  }
  return new RegExp('^' + re + '$', 'i');
}

/** True when a path or glob names, or could expand to, a real env file. */
function touchesEnv(pathOrGlob) {
  if (!pathOrGlob) return false;
  const base = basename(String(pathOrGlob).replace(/\/+$/, ''));
  if (!base) return false;
  if (isSecretEnvName(base)) return true;
  if (/[*?[{]/.test(base)) {
    try {
      const re = globToRegex(base);
      return PROBES.some((p) => re.test(p));
    } catch {
      return /env/i.test(base);
    }
  }
  return false;
}

function block(reason) {
  process.stderr.write(
    `Blocked by .claude/hooks/guard-env-files.mjs: ${reason}\n` +
      'Real env files (.env, .env.local, .env.prod, ...) are off-limits to Claude; ' +
      'only .env.example may be read. Read .env.example for variable names, or ask ' +
      'the user to check or change the value themselves.\n'
  );
  process.exit(2);
}

// ---------------------------------------------------------------- Bash ----

/** Commands that only look at names/metadata, never contents. */
const NAME_ONLY = /^(ls|stat|test|\[|file|git\s+(check-ignore|ls-files|status))\b/;

/** Commands whose arguments are just text, not files to open. */
const TEXT_ONLY = /^(echo|printf|git\s+(commit|tag))\b/;

function splitSegments(cmd) {
  return cmd
    .split(/\|\||&&|[;|&\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function tokens(segment) {
  return segment.split(/[\s'"`=:,()<>]+/).filter(Boolean);
}

function checkBash(cmd) {
  if (!cmd) return;

  // /proc/<pid>/environ — a process's full environment.
  if (/\/environ\b/.test(cmd)) block('reading /proc/*/environ dumps secrets.');

  for (const seg of splitSegments(cmd)) {
    // Strip leading VAR=value assignments and sudo, to find the real command.
    const s = seg.replace(/^(sudo\s+)?([A-Za-z_][A-Za-z0-9_]*=\S*\s+)*/, '');
    // Exclusion arguments (grep --exclude='.env*', rg -g '!.env*') keep env
    // files OUT of a search, so they don't count as touching one.
    const toks = tokens(
      s
        .replace(/--exclude(-dir)?[=\s]+(['"]?)[^\s'"]+\2/g, ' ')
        .replace(/(-g|--glob|--iglob)[=\s]+(['"])![^'"]+\2/g, ' ')
        .replace(/(-g|--glob|--iglob)[=\s]+!\S+/g, ' ')
    );

    // 1. Anything that names or globs an env file.
    //    Text-only commands (echo, printf, git commit -m ...) may *mention* an
    //    env file; only a redirect from/into one, or a substitution, counts.
    let envToks = toks.filter(touchesEnv);
    if (envToks.length && TEXT_ONLY.test(s) && !/\$\(|`/.test(s)) {
      envToks = [...s.matchAll(/[<>]{1,2}\s*(['"]?)([^\s'"]+)\1/g)]
        .map((m) => m[2])
        .filter(touchesEnv);
    }
    if (envToks.length) {
      const isFind =
        /^find\b/.test(s) &&
        !/\s-(exec|execdir|ok|okdir|fprint\S*|fls)\b/.test(s);
      const nameOnly = (NAME_ONLY.test(s) || isFind) && !/\$\(|`/.test(s);
      if (!nameOnly) block(`command touches ${envToks.join(', ')}.`);
    }

    // 2. Environment dumps.
    if (/^printenv\b/.test(s) || /\s(printenv)(\s|$)/.test(s))
      block('printenv dumps environment secrets.');
    if (/^env\s*$/.test(s) || /^env\s+-0\s*$/.test(s) || /\sexec\s.*\senv\s*$/.test(s))
      block('a bare `env` dumps environment secrets.');
    if (/^(docker|podman)\s+(container\s+)?inspect\b/.test(s)) {
      const fmt = s.match(/(?:-f|--format)[\s=]+(['"]?)(.+?)\1(\s|$)/);
      if (!fmt) block('docker inspect without --format prints container env vars.');
      if (/Env|\.Config\s*}}|json\s+\.\s*}}/.test(fmt[2]))
        block('this docker inspect format prints container env vars.');
    }
    if (
      /^(docker\s+compose|docker-compose|podman\s+compose)\b.*\sconfig\b/.test(s) &&
      !/\s--(services|volumes|profiles|images|networks)\b/.test(s)
    )
      block('`docker compose config` prints interpolated secrets from .env.');

    // 3. Recursive search that would walk into env files.
    if (/^(grep|egrep|fgrep)\b/.test(s)) {
      const recursive =
        /\s(-[A-Za-z]*[rR][A-Za-z]*|--recursive|--dereference-recursive)(\s|$)/.test(s);
      const scoped = /--include[=\s]|--exclude[=\s][^\s]*env/.test(s);
      if (recursive && !scoped)
        block(
          "recursive grep reads .env files. Add --exclude='.env*' (or --include=...), or use the Grep tool."
        );
    }
    if (/^rg\b/.test(s) && /\s(-u{1,3}|--no-ignore\S*|--unrestricted)(\s|$)/.test(s))
      block('ripgrep with ignore rules disabled reads .env files.');
  }
}

// ---------------------------------------------------------------- main ----

let input;
try {
  input = JSON.parse(readFileSync(0, 'utf8'));
} catch {
  block('could not parse hook input; refusing by default.');
}

const tool = input.tool_name;
const ti = input.tool_input || {};

switch (tool) {
  case 'Read':
  case 'Edit':
  case 'MultiEdit':
  case 'Write':
    if (touchesEnv(ti.file_path)) block(`${tool} on ${ti.file_path}.`);
    break;
  case 'NotebookEdit':
    if (touchesEnv(ti.notebook_path)) block(`${tool} on ${ti.notebook_path}.`);
    break;
  case 'Grep':
    if (touchesEnv(ti.path)) block(`Grep on ${ti.path}.`);
    if (touchesEnv(ti.glob)) block(`Grep with glob ${ti.glob}.`);
    break;
  case 'Bash':
    checkBash(String(ti.command || ''));
    break;
}
process.exit(0);
