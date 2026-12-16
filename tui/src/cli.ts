#!/usr/bin/env node
import { problemWithNode } from './versions.js';

const problem = problemWithNode(process.versions.node);
if (problem) {
  console.error(problem);
  process.exitCode = 1;
} else {
  await import('./main.js');
}
