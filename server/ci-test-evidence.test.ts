import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const workflow = fs.readFileSync('.github/workflows/native-postgres-verification.yml', 'utf8');
function testBlocks() {
  const lines = workflow.split('\n');
  return lines.flatMap((line, index) => {
    if (!/^          env -u RUST_LOG (npm test|npx vitest run)/.test(line)) return [];
    let first = index;
    while (first >= 0 && lines[first] !== '        run: |') first--;
    if (first < 0) throw new Error('Test command has no workflow run block');
    let last = first + 1;
    while (last < lines.length && (!lines[last].trim() || lines[last].startsWith('          '))) last++;
    const script = lines.slice(first + 1, last).map(value => value.slice(10)).join('\n');
    if (!script.includes('independent-check-results.json')) return [];
    return [{ name: line.includes('npm test') ? 'complete suite' : 'harness-only suite', script }];
  });
}
const blocks = testBlocks();
describe('CI evidence follows the actual test command exit status', () => {
  it('covers both complete and explicitly browser-skipped workflow paths', () => expect(blocks.map(block => block.name)).toEqual(['complete suite', 'harness-only suite']));
  for (const block of blocks) for (const exitCode of [0, 23]) {
    it(`${block.name}: ${exitCode ? 'failed tests cannot create PASS evidence' : 'successful tests retain evidence'}`, () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcm-ci-evidence-'));
      try {
        const bin = path.join(dir, 'bin'); fs.mkdirSync(bin);
        for (const name of ['npm', 'npx']) fs.writeFileSync(path.join(bin, name), '#!/bin/sh\nexit "$TEST_COMMAND_EXIT"\n', { mode: 0o755 });
        const result = spawnSync('bash', ['-c', block.script], { cwd: dir, env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, TEST_COMMAND_EXIT: String(exitCode) }, encoding: 'utf8', timeout: 10000 });
        expect(result.status, result.stderr).toBe(exitCode);
        const evidence = path.join(dir, 'verification-artifacts/independent-check-results.json');
        expect(fs.existsSync(evidence)).toBe(exitCode === 0);
        if (!exitCode) {
          const report = JSON.parse(fs.readFileSync(evidence, 'utf8'));
          expect(report[block.name === 'complete suite' ? 'vitestSuite' : 'vitestHarnessChecks']).toBe('PASS');
          expect(report.browserChecks).toBe(block.name === 'complete suite' ? 'PASS' : 'UNVERIFIED');
        }
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    });
  }
});
