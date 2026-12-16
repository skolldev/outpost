#!/usr/bin/env node
import { nodeTooOld } from './versions.js';

const problem = nodeTooOld(process.versions.node);
if (problem) {
  console.error(problem);
  process.exitCode = 1;
} else {
  await import('./main.js');
}
