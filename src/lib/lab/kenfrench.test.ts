// Run: node --test src/lib/lab/kenfrench.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import {
  alignFactors,
  mergeDaily,
  parseDaily,
  THREE_HEADER,
} from './kenfrench.ts';
import { readZip } from './zip.ts';

// Made-up rows in the library's layout (not real data).
const THREE = `This file was created by using the 202609 CRSP database.
The Tbill return is the simple daily rate.

,Mkt-RF,SMB,HML,RF
20260928,    0.50,   -0.10,    0.20,    0.02
20260929,   -1.00,    0.30,   -0.40,    0.02
20260930,    0.25,    0.00,    0.10,    0.02

Copyright 2026 Eugene F. Fama and Kenneth R. French
`;
const FIVE = `This file was created by using the 202609 CRSP database.

,Mkt-RF,SMB,HML,RMW,CMA,RF
20260929,   -1.01,    0.31,   -0.41,    0.05,   -0.06,    0.02
20260930,    0.26,    0.01,    0.11,   -0.07,    0.08,    0.02

Copyright 2026 Eugene F. Fama and Kenneth R. French
`;

test('daily rows from a start day; a changed header stops the job', () => {
  assert.deepEqual(parseDaily(THREE, THREE_HEADER, '2026-09-29'), [
    { day: '2026-09-29', values: [-1, 0.3, -0.4, 0.02] },
    { day: '2026-09-30', values: [0.25, 0, 0.1, 0.02] },
  ]);
  assert.throws(() => parseDaily(THREE, ['Mkt-RF', 'SMB'], '2026-01-01'));
  assert.throws(() =>
    parseDaily(THREE.replace('0.20', '-99.99'), THREE_HEADER, '2026-01-01'),
  );
});

test('the two files merge by day; 5-factor keys only where published', () => {
  const rows = mergeDaily(THREE, FIVE, '2026-09-28');
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0], {
    day: '2026-09-28',
    factors: { mktRf3: 0.5, smb3: -0.1, hml3: 0.2, rf: 0.02 },
  });
  assert.deepEqual(rows[2].factors, {
    mktRf3: 0.25,
    smb3: 0,
    hml3: 0.1,
    rf: 0.02,
    mktRf5: 0.26,
    smb5: 0.01,
    hml5: 0.11,
    rmw: -0.07,
    cma: 0.08,
  });

  const f = alignFactors(rows, ['2026-09-28', '2026-09-30', '2026-10-01']);
  assert.deepEqual(f.mktRf3, [0.005, 0.0025, null]);
  assert.deepEqual(
    f.rmw.map((v) => (v === null ? null : Math.round(v * 1e6) / 1e6)),
    [null, -0.0007, null],
  );
});

// A one-file zip built by hand: local header, data, central directory, end.
function zipOf(name: string, text: string, deflate: boolean): Uint8Array {
  const raw = Buffer.from(text);
  const data = deflate ? deflateRawSync(raw) : raw;
  const n = Buffer.from(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(deflate ? 8 : 0, 8);
  local.writeUInt16LE(n.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(deflate ? 8 : 0, 10);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(raw.length, 24);
  central.writeUInt16LE(n.length, 28);
  central.writeUInt32LE(0, 42);
  const cdAt = 30 + n.length + data.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + n.length, 12);
  end.writeUInt32LE(cdAt, 16);
  return Buffer.concat([local, n, data, central, n, end]);
}

test('the zip reader returns each file, deflated or stored', () => {
  for (const deflate of [true, false]) {
    const [entry] = readZip(zipOf('daily.csv', THREE, deflate));
    assert.equal(entry.name, 'daily.csv');
    assert.equal(new TextDecoder().decode(entry.data), THREE);
  }
  assert.throws(() => readZip(Buffer.from('not a zip at all, sorry')));
});
