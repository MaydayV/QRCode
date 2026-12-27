import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import worker from '../src/index.ts';

// Faithful in-memory D1Database adapter backed by real SQLite (node:sqlite)
// including atomic transactions for D1Database.batch().
function createTestD1() {
  const db = new DatabaseSync(':memory:');
  const migrationPath = path.resolve(import.meta.dirname, '../migrations/0001_init.sql');
  db.exec(fs.readFileSync(migrationPath, 'utf8'));

  class Prepared {
    constructor(sql, params = []) {
      this.sql = sql;
      this.params = params;
    }
    bind(...params) {
      return new Prepared(this.sql, params);
    }
    async first() {
      const stmt = db.prepare(this.sql);
      const row = stmt.get(...this.params);
      return row ?? null;
    }
    async all() {
      const stmt = db.prepare(this.sql);
      const results = stmt.all(...this.params);
      return { results, success: true, meta: { changes: 0 } };
    }
    async run() {
      const stmt = db.prepare(this.sql);
      const info = stmt.run(...this.params);
      return { results: [], success: true, meta: { changes: Number(info.changes ?? 0) } };
    }
  }

  return {
    prepare(sql) {
      return new Prepared(sql);
    },
    async batch(stmts) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const out = [];
        for (const s of stmts) {
          const stmt = db.prepare(s.sql);
          const info = stmt.run(...s.params);
          out.push({ results: [], success: true, meta: { changes: Number(info.changes ?? 0) } });
        }
        db.exec('COMMIT');
        return out;
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
  };
}

const TOKEN = 'team-secret-token-2026';

function makeEnv(db) {
  return { DB: db, TEAM_TOKEN: TOKEN };
}

function authedRequest(urlPath, { method = 'GET', body = undefined, token = TOKEN } = {}) {
  const headers = { accept: 'application/json' };
  if (token !== null) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  return new Request(`https://sync.example.com${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

test('auth rejects missing or invalid bearer tokens with 401', async () => {
  const env = makeEnv(createTestD1());
  const r1 = await worker.fetch(authedRequest('/api/v1/health', { token: null }), env, {});
  assert.equal(r1.status, 401);

  const r2 = await worker.fetch(authedRequest('/api/v1/health', { token: 'wrong-token' }), env, {});
  assert.equal(r2.status, 401);

  const r3 = await worker.fetch(authedRequest('/api/v1/health'), env, {});
  assert.equal(r3.status, 200);
  const body = await r3.json();
  assert.equal(body.ok, true);
});

test('atomic dedup, operator conflict attribution, idempotent retry, sequence preview, void & pull', async () => {
  const env = makeEnv(createTestD1());

  const batch1 = {
    batch_id: 'b-alice-001',
    label_type: 'box',
    source_mode: 'rule',
    operator_name: 'Alice',
    vendor_code: '35911',
    date_code: '1504',
    msd_level: '0',
    rohs_level: 'rohs',
    created_at: '2026-12-27T02:00:00Z',
    items: [
      { row_index: 0, full_code: '35911150400001', payload_json: JSON.stringify({ pn: '271061220106' }) },
      { row_index: 1, full_code: '35911150400002', payload_json: JSON.stringify({ pn: '271061220107' }) },
    ],
  };

  // 1. Alice commits batch 1
  const c1 = await worker.fetch(authedRequest('/api/v1/batches/commit', { method: 'POST', body: batch1 }), env, {});
  assert.equal(c1.status, 200);
  const c1Json = await c1.json();
  assert.equal(c1Json.ok, true);
  assert.equal(c1Json.inserted, 2);
  assert.equal(c1Json.idempotent, false);

  // 2. Idempotent retry with exact same batch_id returns ok + idempotent:true
  const c1Retry = await worker.fetch(authedRequest('/api/v1/batches/commit', { method: 'POST', body: batch1 }), env, {});
  assert.equal(c1Retry.status, 200);
  const c1RetryJson = await c1Retry.json();
  assert.equal(c1RetryJson.ok, true);
  assert.equal(c1RetryJson.idempotent, true);

  // 3. Bob submits overlapping code -> 409 Conflict with Alice attribution
  const batchBob = {
    batch_id: 'b-bob-002',
    label_type: 'box',
    source_mode: 'manual',
    operator_name: 'Bob',
    vendor_code: '35911',
    date_code: '1504',
    msd_level: '',
    rohs_level: '',
    created_at: '2026-12-27T02:01:00Z',
    items: [{ row_index: 0, full_code: '35911150400002', payload_json: '{}' }],
  };
  const cBob = await worker.fetch(authedRequest('/api/v1/batches/commit', { method: 'POST', body: batchBob }), env, {});
  assert.equal(cBob.status, 409);
  const cBobJson = await cBob.json();
  assert.equal(cBobJson.ok, false);
  assert.equal(cBobJson.conflicts.length, 1);
  assert.equal(cBobJson.conflicts[0].existing_operator, 'Alice');
  assert.equal(cBobJson.conflicts[0].existing_batch_id, 'b-alice-001');

  // 4. Shared sequence preview advances to 00003..00005
  const seqResp = await worker.fetch(
    authedRequest('/api/v1/sequence/preview', {
      method: 'POST',
      body: { label_type: 'box', vendor_code: '35911', date_code: '1504', seed_serial: '00001', count: 3 },
    }),
    env,
    {},
  );
  assert.equal(seqResp.status, 200);
  const seqJson = await seqResp.json();
  assert.deepEqual(seqJson.codes, ['35911150400003', '35911150400004', '35911150400005']);

  // 5. Incremental pull returns batch1 with items and cursor=1
  const pull1 = await worker.fetch(authedRequest('/api/v1/batches/pull?since=0&limit=50'), env, {});
  assert.equal(pull1.status, 200);
  const pull1Json = await pull1.json();
  assert.equal(pull1Json.batches.length, 1);
  assert.equal(pull1Json.batches[0].batch_id, 'b-alice-001');
  assert.equal(pull1Json.batches[0].items.length, 2);
  assert.ok(pull1Json.next_cursor >= 1);

  // 6. Void Alice's batch -> releases lock so Bob can reclaim, and pull sees void event
  const voidResp = await worker.fetch(
    authedRequest('/api/v1/batches/void', {
      method: 'POST',
      body: { batch_id: 'b-alice-001', operator_name: 'Admin' },
    }),
    env,
    {},
  );
  assert.equal(voidResp.status, 200);
  const voidJson = await voidResp.json();
  assert.equal(voidJson.voided, 2);

  const pull2 = await worker.fetch(authedRequest(`/api/v1/batches/pull?since=${pull1Json.next_cursor}&limit=50`), env, {});
  const pull2Json = await pull2.json();
  assert.equal(pull2Json.batches.length, 1);
  assert.equal(pull2Json.batches[0].status, 'voided');
  assert.equal(pull2Json.batches[0].voided_by, 'Admin');
  assert.ok(pull2Json.batches[0].voided_at.length > 0);
  assert.equal(pull2Json.has_more, false);

  const cBobRetry = await worker.fetch(authedRequest('/api/v1/batches/commit', { method: 'POST', body: batchBob }), env, {});
  assert.equal(cBobRetry.status, 200);
  const cBobRetryJson = await cBobRetry.json();
  assert.equal(cBobRetryJson.ok, true);
  assert.equal(cBobRetryJson.inserted, 1);
});

test('red-team hardening: batch_id allowlist, strict idempotency hash, width rollover, no spurious void events', async () => {
  const env = makeEnv(createTestD1());

  // 1. Unsafe batch_id rejected with 400 (prevents OS command / path traversal injection)
  const badId = await worker.fetch(
    authedRequest('/api/v1/batches/commit', {
      method: 'POST',
      body: {
        batch_id: 'b1&calc&',
        label_type: 'box',
        source_mode: 'manual',
        operator_name: 'Attacker',
        vendor_code: '35911',
        date_code: '1504',
        msd_level: '',
        rohs_level: '',
        created_at: '2026-12-27T02:00:00Z',
        items: [{ row_index: 0, full_code: '3591115049999', payload_json: '{}' }],
      },
    }),
    env,
    {},
  );
  assert.equal(badId.status, 400);

  // 2. Empty full_code rejected with 400
  const emptyCode = await worker.fetch(
    authedRequest('/api/v1/batches/commit', {
      method: 'POST',
      body: {
        batch_id: 'b-empty-code',
        label_type: 'box',
        source_mode: 'manual',
        operator_name: 'Alice',
        vendor_code: '35911',
        date_code: '1504',
        msd_level: '',
        rohs_level: '',
        created_at: '2026-12-27T02:00:00Z',
        items: [{ row_index: 0, full_code: '   ', payload_json: '{}' }],
      },
    }),
    env,
    {},
  );
  assert.equal(emptyCode.status, 400);

  // 3. Commit 9999 & 10000 -> sequence preview with 4-digit seed 0001 must roll over to 10001
  const rolloverBatch = {
    batch_id: 'b-rollover-1',
    label_type: 'box',
    source_mode: 'rule',
    operator_name: 'Alice',
    vendor_code: '35911',
    date_code: '1504',
    msd_level: '',
    rohs_level: '',
    created_at: '2026-12-27T02:00:00Z',
    items: [
      { row_index: 0, full_code: '3591115049999', payload_json: '{}' },
      { row_index: 1, full_code: '35911150410000', payload_json: '{}' },
    ],
  };
  const rOk = await worker.fetch(authedRequest('/api/v1/batches/commit', { method: 'POST', body: rolloverBatch }), env, {});
  assert.equal(rOk.status, 200);

  const seq = await worker.fetch(
    authedRequest('/api/v1/sequence/preview', {
      method: 'POST',
      body: { label_type: 'box', vendor_code: '35911', date_code: '1504', seed_serial: '0001', count: 2 },
    }),
    env,
    {},
  );
  const seqJson = await seq.json();
  assert.deepEqual(seqJson.codes, ['35911150410001', '35911150410002']);

  // 4. Same batch_id with mutated items must return 409 batch_id_conflict (never silent idempotent=true!)
  const mutated = {
    ...rolloverBatch,
    items: [{ row_index: 0, full_code: '35911150410099', payload_json: '{}' }],
  };
  const rMut = await worker.fetch(authedRequest('/api/v1/batches/commit', { method: 'POST', body: mutated }), env, {});
  assert.equal(rMut.status, 409);

  // 5. Voiding non-existent batch must NOT emit a spurious sync_event
  const pBefore = await (await worker.fetch(authedRequest('/api/v1/batches/pull?since=0&limit=50'), env, {})).json();
  const vGhost = await worker.fetch(
    authedRequest('/api/v1/batches/void', { method: 'POST', body: { batch_id: 'does-not-exist', operator_name: 'Admin' } }),
    env,
    {},
  );
  assert.equal(vGhost.status, 200);
  const pAfter = await (await worker.fetch(authedRequest(`/api/v1/batches/pull?since=${pBefore.next_cursor}&limit=50`), env, {})).json();
  assert.equal(pAfter.batches.length, 0);
  assert.equal(pAfter.next_cursor, pBefore.next_cursor);

  // 6. Resubmitting a voided batch_id must return 409 (never idempotent=true!)
  await worker.fetch(
    authedRequest('/api/v1/batches/void', { method: 'POST', body: { batch_id: 'b-rollover-1', operator_name: 'Admin' } }),
    env,
    {},
  );
  const rAfterVoid = await worker.fetch(authedRequest('/api/v1/batches/commit', { method: 'POST', body: rolloverBatch }), env, {});
  assert.equal(rAfterVoid.status, 409);
});

test('chunked parent_batch_id commits 10,000 items across 10 chunks and voids atomically by parent_batch_id', async () => {
  const env = makeEnv(createTestD1());
  const parentId = 'box-super-10k';
  for (let p = 1; p <= 10; p += 1) {
    const items = [];
    const base = (p - 1) * 1000;
    for (let i = 0; i < 1000; i += 1) {
      const n = base + i + 1;
      items.push({
        row_index: base + i,
        full_code: `359111504${String(n).padStart(6, '0')}`,
        payload_json: '{}',
      });
    }
    const resp = await worker.fetch(
      authedRequest('/api/v1/batches/commit', {
        method: 'POST',
        body: {
          batch_id: `${parentId}-p${p}`,
          parent_batch_id: parentId,
          chunk_index: p,
          chunk_total: 10,
          label_type: 'box',
          source_mode: 'rule',
          operator_name: 'BatchUser',
          vendor_code: '35911',
          date_code: '1504',
          msd_level: '0',
          rohs_level: 'rohs',
          created_at: '2026-12-27T06:00:00Z',
          items,
        },
      }),
      env,
      {},
    );
    assert.equal(resp.status, 200);
    const j = await resp.json();
    assert.equal(j.inserted, 1000);
  }

  // Voiding by parent_batch_id atomically releases all 10,000 items across all 10 chunks!
  const vResp = await worker.fetch(
    authedRequest('/api/v1/batches/void', {
      method: 'POST',
      body: { batch_id: parentId, operator_name: 'Admin' },
    }),
    env,
    {},
  );
  assert.equal(vResp.status, 200);
  const vJson = await vResp.json();
  assert.equal(vJson.voided, 10000);

  // Mismatched chunk batch_id suffix with parent_batch_id must be rejected with 400
  const badChunk = await worker.fetch(
    authedRequest('/api/v1/batches/commit', {
      method: 'POST',
      body: {
        batch_id: 'unrelated-id',
        parent_batch_id: 'target-victim-parent',
        chunk_index: 1,
        chunk_total: 2,
        label_type: 'box',
        source_mode: 'rule',
        operator_name: 'Attacker',
        vendor_code: '35911',
        date_code: '1504',
        msd_level: '',
        rohs_level: '',
        created_at: '2026-12-27T06:00:00Z',
        items: [{ row_index: 0, full_code: '359111504999901', payload_json: '{}' }],
      },
    }),
    env,
    {},
  );
  assert.equal(badChunk.status, 400);

  // Sequence preview supports full 10,000-row batch without silent 2000 truncation, and rejects >100000
  const seq10k = await worker.fetch(
    authedRequest('/api/v1/sequence/preview', {
      method: 'POST',
      body: { label_type: 'box', vendor_code: '35911', date_code: '1504', seed_serial: '00001', count: 10000 },
    }),
    env,
    {},
  );
  assert.equal(seq10k.status, 200);
  const seq10kJson = await seq10k.json();
  assert.equal(seq10kJson.codes.length, 10000);
  assert.equal(seq10kJson.codes[9999], '35911150410000');

  const seqTooBig = await worker.fetch(
    authedRequest('/api/v1/sequence/preview', {
      method: 'POST',
      body: { label_type: 'box', vendor_code: '35911', date_code: '1504', seed_serial: '00001', count: 100001 },
    }),
    env,
    {},
  );
  assert.equal(seqTooBig.status, 400);
});

test('rejects oversized body > 4 MiB with 413', async () => {
  const env = makeEnv(createTestD1());
  const req = new Request('https://sync.example.com/api/v1/batches/commit', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${TOKEN}`,
      'content-type': 'application/json',
      'content-length': String(5 * 1024 * 1024),
    },
    body: '{}',
  });
  const resp = await worker.fetch(req, env, {});
  assert.equal(resp.status, 413);
});
