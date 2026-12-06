#!/usr/bin/env node
// bin/scaffold.js — thin tsx wrapper for the scaffold CLI
import { spawn }        from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path             from 'node:path';

const __dirname  = path.dirname(fileURLToPath(import.meta.url));
const scriptPath = path.join(__dirname, '..', 'scripts', 'scaffold.ts');
const tsx        = path.join(__dirname, '..', 'node_modules', '.bin', 'tsx');

const child = spawn(tsx, [scriptPath, ...process.argv.slice(2)], {
  stdio: 'inherit',
  cwd:   process.cwd(),
});
child.on('exit', (code) => process.exit(code ?? 0));
