/// <reference types="@cloudflare/workers-types" />

export interface Env {
  DB: D1Database;
  TEAM_TOKEN: string;
}

interface CommitItemInput {
  row_index: number;
  full_code: string;
  payload_json: string;
}

interface CommitRequestBody {
  batch_id: string;
  parent_batch_id?: string;
  chunk_index?: number;
  chunk_total?: number;
  label_type: string;
  source_mode: string;
  operator_name: string;
  vendor_code: string;
  date_code: string;
  msd_level: string;
  rohs_level: string;
  created_at: string;
  skip_conflicts?: boolean;
  items: CommitItemInput[];
}

interface ConflictInfo {
  row: number;
  code: string;
  reason: string;
  existing_batch_id: string;
  existing_operator: string;
  existing_created_at: string;
}

interface SequencePreviewBody {
  label_type: string;
  vendor_code: string;
  date_code: string;
  seed_serial: string;
  count: number;
  reset_to_new_chain?: boolean;
}

interface VoidBody {
  batch_id: string;
  operator_name: string;
}

const MAX_BODY_BYTES = 4 * 1024 * 1024; // 4 MiB cap
const MAX_PULL_ITEMS = 2000;
const MAX_PULL_BYTES = 1_500_000;
const BATCH_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const VALID_LABEL_TYPES = new Set(['box', 'p2', 'mini']);
const VALID_SOURCE_MODES = new Set(['manual', 'rule']);
const SERIAL_TAIL_RE = /^(.*?)(\d+)$/;

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

async function sha256Bytes(input: string): Promise<Uint8Array> {
  const encoded = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return new Uint8Array(digest);
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = await sha256Bytes(input);
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

async function computePayloadHash(
  labelType: string,
  items: Array<{ row_index: number; full_code: string; payload_json: string }>,
): Promise<string> {
  const sorted = [...items].sort((a, b) =>
    a.row_index !== b.row_index ? a.row_index - b.row_index : a.full_code.localeCompare(b.full_code),
  );
  return sha256Hex(JSON.stringify({ label_type: labelType, items: sorted }));
}

async function isAuthorized(request: Request, expectedToken: string): Promise<boolean> {
  const trimmedExpected = (expectedToken ?? '').trim();
  if (!trimmedExpected) return false;
  const authHeader = request.headers.get('authorization') ?? '';
  if (!authHeader.startsWith('Bearer ')) return false;
  const supplied = authHeader.slice(7).trim();
  if (!supplied) return false;

  const [a, b] = await Promise.all([sha256Bytes(supplied), sha256Bytes(trimmedExpected)]);
  // Constant-time comparison on fixed 32-byte SHA-256 digests
  const subtle = crypto.subtle as SubtleCrypto & {
    timingSafeEqual?: (x: BufferSource, y: BufferSource) => boolean;
  };
  if (typeof subtle.timingSafeEqual === 'function') {
    return subtle.timingSafeEqual(a, b);
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function readBoundedJson<T>(request: Request): Promise<{ ok: true; data: T } | { ok: false; status: number; error: string }> {
  const lenHeader = request.headers.get('content-length');
  if (lenHeader) {
    const parsedLen = Number(lenHeader);
    if (Number.isFinite(parsedLen) && parsedLen > MAX_BODY_BYTES) {
      return { ok: false, status: 413, error: '请求体过大（上限 4 MiB）' };
    }
  }
  const reader = request.body?.getReader();
  if (!reader) {
    return { ok: false, status: 400, error: '请求体为空' };
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) {
      await reader.cancel();
      return { ok: false, status: 413, error: '请求体过大（上限 4 MiB）' };
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(merged);
    return { ok: true, data: JSON.parse(text) as T };
  } catch {
    return { ok: false, status: 400, error: '无效的 JSON 请求体' };
  }
}

function parseSerialTail(raw: string): { prefix: string; number: number; width: number } | null {
  const s = (raw ?? '').trim();
  const match = SERIAL_TAIL_RE.exec(s);
  if (!match) return null;
  const num = Number(match[2]);
  if (!Number.isSafeInteger(num)) return null;
  return { prefix: match[1], number: num, width: match[2].length };
}

function formatSerial(prefix: string, num: number, width: number): string {
  const numStr = String(num);
  return prefix + (numStr.length >= width ? numStr : numStr.padStart(width, '0'));
}

function stripVendorDate(code: string, vendor: string, date: string): string {
  const vd = `${vendor}${date}`;
  if (vd && code.startsWith(vd)) {
    return code.slice(vd.length);
  }
  return code;
}

async function findActiveConflicts(
  db: D1Database,
  labelType: string,
  codes: string[],
): Promise<ConflictInfo[]> {
  if (labelType === 'mini') return [];
  const conflicts: ConflictInfo[] = [];
  const seen = new Map<string, number>();
  const uniqueCodes: string[] = [];

  for (let i = 0; i < codes.length; i += 1) {
    const code = codes[i].trim();
    if (!code) continue;
    const prev = seen.get(code);
    if (prev !== undefined) {
      conflicts.push({
        row: i + 1,
        code,
        reason: `本批内与第 ${prev} 行重复`,
        existing_batch_id: '',
        existing_operator: '',
        existing_created_at: '',
      });
    } else {
      seen.set(code, i + 1);
      uniqueCodes.push(code);
    }
  }

  const found = new Map<string, { batch_id: string; operator_name: string; created_at: string }>();
  const chunkSize = 80;
  for (let start = 0; start < uniqueCodes.length; start += chunkSize) {
    const slice = uniqueCodes.slice(start, start + chunkSize);
    const placeholders = slice.map(() => '?').join(',');
    const res = await db
      .prepare(
        `SELECT i.full_code, i.batch_id, COALESCE(b.operator_name, '') AS operator_name, i.created_at
         FROM items i
         LEFT JOIN batches b ON b.batch_id = i.batch_id
         WHERE i.label_type = ? AND i.status = 'active' AND i.full_code IN (${placeholders})`,
      )
      .bind(labelType, ...slice)
      .all<{ full_code: string; batch_id: string; operator_name: string; created_at: string }>();

    for (const row of res.results ?? []) {
      found.set(row.full_code, {
        batch_id: row.batch_id,
        operator_name: row.operator_name,
        created_at: row.created_at,
      });
    }
  }

  for (let i = 0; i < codes.length; i += 1) {
    const code = codes[i].trim();
    const hit = found.get(code);
    if (hit) {
      const who = hit.operator_name ? `（操作人：${hit.operator_name}，时间：${hit.created_at}）` : `（时间：${hit.created_at}）`;
      conflicts.push({
        row: i + 1,
        code,
        reason: `该编码已被批次 ${hit.batch_id} 占用${who}`,
        existing_batch_id: hit.batch_id,
        existing_operator: hit.operator_name,
        existing_created_at: hit.created_at,
      });
    }
  }

  return conflicts;
}

async function handleCommit(request: Request, env: Env): Promise<Response> {
  const parsed = await readBoundedJson<CommitRequestBody>(request);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, batch_id: '', inserted: 0, idempotent: false, error: parsed.error, conflicts: [] }, parsed.status);
  }
  const body = parsed.data;
  const batchId = (body.batch_id ?? '').trim();
  const parentBatchId = (body.parent_batch_id ?? '').trim();
  const chunkIndex = Number.isInteger(body.chunk_index) ? Math.max(0, Number(body.chunk_index)) : 0;
  const chunkTotal = Number.isInteger(body.chunk_total) ? Math.max(1, Math.min(200, Number(body.chunk_total))) : 1;
  const labelType = (body.label_type ?? '').trim().toLowerCase();
  const sourceMode = (body.source_mode ?? 'manual').trim().toLowerCase();
  const operatorName = (body.operator_name ?? '').trim();
  const vendorCode = (body.vendor_code ?? '').trim();
  const dateCode = (body.date_code ?? '').trim();
  const msdLevel = (body.msd_level ?? '').trim();
  const rohsLevel = (body.rohs_level ?? '').trim();
  const createdAt = (body.created_at ?? '').trim() || new Date().toISOString();
  const skipConflicts = Boolean(body.skip_conflicts);
  const items = Array.isArray(body.items) ? body.items : [];

  if (!BATCH_ID_RE.test(batchId)) {
    return jsonResponse({ ok: false, batch_id: '', inserted: 0, idempotent: false, error: 'batch_id 必须为 1..64 位字母/数字/下划线/连字符', conflicts: [] }, 400);
  }
  if (parentBatchId) {
    if (!BATCH_ID_RE.test(parentBatchId)) {
      return jsonResponse({ ok: false, batch_id: batchId, inserted: 0, idempotent: false, error: 'parent_batch_id 无效', conflicts: [] }, 400);
    }
    if (chunkIndex < 1 || chunkIndex > chunkTotal || batchId !== `${parentBatchId}-p${chunkIndex}`) {
      return jsonResponse(
        { ok: false, batch_id: batchId, inserted: 0, idempotent: false, error: '分片 batch_id 必须匹配 <parent_batch_id>-p<chunk_index>', conflicts: [] },
        400,
      );
    }
  }
  if (!VALID_LABEL_TYPES.has(labelType)) {
    return jsonResponse({ ok: false, batch_id: batchId, inserted: 0, idempotent: false, error: 'label_type 无效', conflicts: [] }, 400);
  }
  if (!VALID_SOURCE_MODES.has(sourceMode)) {
    return jsonResponse({ ok: false, batch_id: batchId, inserted: 0, idempotent: false, error: 'source_mode 无效', conflicts: [] }, 400);
  }
  if (items.length === 0 || items.length > 5000) {
    return jsonResponse({ ok: false, batch_id: batchId, inserted: 0, idempotent: false, error: 'items 数量必须在 1..5000 之间', conflicts: [] }, 400);
  }

  const normalizedItems: Array<{ row_index: number; full_code: string; payload_json: string }> = [];
  for (let i = 0; i < items.length; i += 1) {
    const it = items[i];
    const code = String(it.full_code ?? '').trim();
    if (!code) {
      return jsonResponse(
        { ok: false, batch_id: batchId, inserted: 0, idempotent: false, error: `第 ${i + 1} 行 full_code 不能为空`, conflicts: [] },
        400,
      );
    }
    const rowIndex = Number.isInteger(it.row_index) ? it.row_index : i;
    const payloadJson = typeof it.payload_json === 'string' ? it.payload_json : '{}';
    normalizedItems.push({ row_index: rowIndex, full_code: code, payload_json: payloadJson });
  }
  const payloadHash = await computePayloadHash(labelType, normalizedItems);

  // 1. Strict idempotency check: same batch_id is idempotent ONLY when active + same template + same payload hash
  const existing = await env.DB.prepare(
    'SELECT batch_id, label_type, row_count, status, payload_hash FROM batches WHERE batch_id = ?',
  )
    .bind(batchId)
    .first<{ batch_id: string; label_type: string; row_count: number; status: string; payload_hash: string }>();
  if (existing) {
    if (existing.status === 'active' && existing.label_type === labelType && existing.payload_hash === payloadHash) {
      return jsonResponse({
        ok: true,
        batch_id: batchId,
        inserted: existing.row_count,
        idempotent: true,
        error: '',
        conflicts: [],
      });
    }
    return jsonResponse(
      { ok: false, batch_id: batchId, inserted: 0, idempotent: false, error: 'batch_id_conflict: 该批次号已存在且内容不一致或已作废', conflicts: [] },
      409,
    );
  }

  const codes = normalizedItems.map((it) => it.full_code);
  let effectiveItems = normalizedItems;
  if (labelType !== 'mini') {
    const conflicts = await findActiveConflicts(env.DB, labelType, codes);
    if (conflicts.length > 0) {
      if (!skipConflicts) {
        return jsonResponse({ ok: false, batch_id: batchId, inserted: 0, idempotent: false, error: '检测到重复编码冲突', conflicts }, 409);
      }
      const conflictRows = new Set(conflicts.map((c) => c.row - 1));
      effectiveItems = normalizedItems.filter((_, idx) => !conflictRows.has(idx));
      if (effectiveItems.length === 0) {
        return jsonResponse({
          ok: true,
          batch_id: batchId,
          inserted: 0,
          idempotent: false,
          error: '',
          conflicts,
        });
      }
    }
  }

  // 2. Atomic batch commit inside a single D1 transaction (prevents concurrent race duplicates)
  const insertVerb = skipConflicts ? 'INSERT OR IGNORE' : 'INSERT';
  const statements: D1PreparedStatement[] = [
    env.DB.prepare(
      `INSERT INTO batches(batch_id, parent_batch_id, chunk_index, chunk_total, label_type, source_mode, operator_name, vendor_code, date_code, msd_level, rohs_level, row_count, payload_hash, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
    ).bind(
      batchId,
      parentBatchId,
      chunkIndex,
      chunkTotal,
      labelType,
      sourceMode,
      operatorName,
      vendorCode,
      dateCode,
      msdLevel,
      rohsLevel,
      effectiveItems.length,
      payloadHash,
      createdAt,
    ),
  ];

  for (let i = 0; i < effectiveItems.length; i += 1) {
    const it = effectiveItems[i];
    const tail = parseSerialTail(stripVendorDate(it.full_code, vendorCode, dateCode));
    statements.push(
      env.DB.prepare(
        `${insertVerb} INTO items(batch_id, row_index, label_type, full_code, vendor_code, date_code, serial_prefix, serial_number, serial_width, payload_json, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
      ).bind(
        batchId,
        it.row_index,
        labelType,
        it.full_code,
        vendorCode,
        dateCode,
        tail ? tail.prefix : null,
        tail ? tail.number : null,
        tail ? tail.width : null,
        it.payload_json,
        createdAt,
      ),
    );
  }

  if (skipConflicts) {
    statements.push(
      env.DB.prepare(
        `UPDATE batches SET row_count = (SELECT COUNT(*) FROM items WHERE items.batch_id = batches.batch_id) WHERE batch_id = ?`,
      ).bind(batchId),
    );
  }

  statements.push(
    env.DB.prepare(`INSERT INTO sync_events(batch_id, event_type, created_at) VALUES (?, 'commit', ?)`).bind(
      batchId,
      createdAt,
    ),
  );

  try {
    const batchResults = await env.DB.batch(statements);
    let actualInserted = 0;
    for (let i = 1; i <= effectiveItems.length; i += 1) {
      actualInserted += batchResults[i]?.meta?.changes ?? 0;
    }
    return jsonResponse({
      ok: true,
      batch_id: batchId,
      inserted: actualInserted,
      idempotent: false,
      error: '',
      conflicts: [],
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // Concurrent writer raced us on uq_active_code or batch_id -> re-check strict idempotency or report exact owner
    if (msg.toLowerCase().includes('unique')) {
      const racedBatch = await env.DB.prepare(
        'SELECT label_type, row_count, status, payload_hash FROM batches WHERE batch_id = ?',
      )
        .bind(batchId)
        .first<{ label_type: string; row_count: number; status: string; payload_hash: string }>();
      if (racedBatch) {
        if (racedBatch.status === 'active' && racedBatch.label_type === labelType && racedBatch.payload_hash === payloadHash) {
          return jsonResponse({
            ok: true,
            batch_id: batchId,
            inserted: racedBatch.row_count,
            idempotent: true,
            error: '',
            conflicts: [],
          });
        }
        return jsonResponse(
          { ok: false, batch_id: batchId, inserted: 0, idempotent: false, error: 'batch_id_conflict: 并发冲突且批次内容不一致或已作废', conflicts: [] },
          409,
        );
      }
      const conflicts = await findActiveConflicts(env.DB, labelType, codes);
      return jsonResponse(
        { ok: false, batch_id: batchId, inserted: 0, idempotent: false, error: '并发提交检测到重复编码冲突', conflicts },
        409,
      );
    }
    console.error(JSON.stringify({ event: 'commit_error', batchId, error: msg }));
    return jsonResponse({ ok: false, batch_id: batchId, inserted: 0, idempotent: false, error: '数据库写入失败', conflicts: [] }, 500);
  }
}

async function handleSequencePreview(request: Request, env: Env): Promise<Response> {
  const parsed = await readBoundedJson<SequencePreviewBody>(request);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, next_number: 0, codes: [], error: parsed.error }, parsed.status);
  }
  const body = parsed.data;
  const labelType = (body.label_type ?? '').trim().toLowerCase();
  if (labelType !== 'box' && labelType !== 'p2') {
    return jsonResponse({ ok: false, next_number: 0, codes: [], error: 'label_type 必须为 box 或 p2' }, 400);
  }
  const vendorCode = (body.vendor_code ?? '').trim();
  const dateCode = (body.date_code ?? '').trim();
  const seed = (body.seed_serial ?? '').trim();
  const rawCount = Math.floor(Number(body.count));
  if (!Number.isFinite(rawCount) || rawCount < 1 || rawCount > 100000) {
    return jsonResponse({ ok: false, next_number: 0, codes: [], error: 'count 必须在 1..100000 之间' }, 400);
  }
  const count = rawCount;
  const reset = Boolean(body.reset_to_new_chain);
  const tail = parseSerialTail(seed);
  if (!tail) {
    return jsonResponse({ ok: false, next_number: 0, codes: [], error: 'seed_serial 末尾必须包含数字' }, 400);
  }

  let lastNumber = tail.number - 1;
  if (!reset) {
    // Do not filter by serial_width so 9999 -> 10000 width rollovers continue cleanly.
    const row = await env.DB.prepare(
      `SELECT MAX(serial_number) AS max_serial
       FROM items
       WHERE label_type = ? AND status = 'active'
         AND vendor_code = ? AND date_code = ?
         AND COALESCE(serial_prefix, '') = ?
         AND serial_number IS NOT NULL`,
    )
      .bind(labelType, vendorCode, dateCode, tail.prefix)
      .first<{ max_serial: number | null }>();
    if (row && row.max_serial !== null && row.max_serial !== undefined) {
      lastNumber = Math.max(lastNumber, Number(row.max_serial));
    }
  }

  const nextNumber = lastNumber + 1;
  const codes: string[] = [];
  for (let i = 0; i < count; i += 1) {
    codes.push(`${vendorCode}${dateCode}${formatSerial(tail.prefix, nextNumber + i, tail.width)}`);
  }
  return jsonResponse({ ok: true, next_number: nextNumber, codes, error: '' });
}

async function handlePull(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const since = Math.max(0, Math.floor(Number(url.searchParams.get('since') ?? '0') || 0));
  const limit = Math.max(1, Math.min(100, Math.floor(Number(url.searchParams.get('limit') ?? '50') || 50)));

  const evRes = await env.DB.prepare(
    `SELECT seq, batch_id FROM sync_events WHERE seq > ? ORDER BY seq ASC LIMIT ?`,
  )
    .bind(since, limit + 1)
    .all<{ seq: number; batch_id: string }>();

  const allEvents = evRes.results ?? [];
  if (allEvents.length === 0) {
    return jsonResponse({ ok: true, next_cursor: since, has_more: false, batches: [], error: '' });
  }

  let hasMore = allEvents.length > limit;
  const events = hasMore ? allEvents.slice(0, limit) : allEvents;

  const latestSeqByBatch = new Map<string, number>();
  for (const ev of events) {
    latestSeqByBatch.set(ev.batch_id, ev.seq);
  }
  const orderedBatchEntries = Array.from(latestSeqByBatch.entries()).sort((a, b) => a[1] - b[1]);
  const batchIds = orderedBatchEntries.map(([bid]) => bid);

  // Chunked batch + items lookup (eliminates N+1 D1 queries)
  const batchMap = new Map<string, Record<string, unknown>>();
  const itemsByBatch = new Map<string, CommitItemInput[]>();
  const chunkSize = 50;
  for (let start = 0; start < batchIds.length; start += chunkSize) {
    const slice = batchIds.slice(start, start + chunkSize);
    const placeholders = slice.map(() => '?').join(',');
    const bRes = await env.DB.prepare(
      `SELECT batch_id, COALESCE(parent_batch_id, '') AS parent_batch_id, label_type, source_mode, operator_name, vendor_code, date_code, msd_level, rohs_level,
              status, created_at, COALESCE(voided_at, '') AS voided_at, COALESCE(voided_by, '') AS voided_by
       FROM batches WHERE batch_id IN (${placeholders})`,
    )
      .bind(...slice)
      .all<Record<string, unknown>>();
    for (const row of bRes.results ?? []) {
      batchMap.set(String(row.batch_id), row);
    }

    const iRes = await env.DB.prepare(
      `SELECT batch_id, row_index, full_code, payload_json
       FROM items WHERE batch_id IN (${placeholders})
       ORDER BY batch_id ASC, row_index ASC`,
    )
      .bind(...slice)
      .all<{ batch_id: string; row_index: number; full_code: string; payload_json: string }>();
    for (const row of iRes.results ?? []) {
      let arr = itemsByBatch.get(row.batch_id);
      if (!arr) {
        arr = [];
        itemsByBatch.set(row.batch_id, arr);
      }
      arr.push({ row_index: row.row_index, full_code: row.full_code, payload_json: row.payload_json });
    }
  }

  // Enforce response item & byte budgets so Workers never OOM on large bursts
  const batchesOut: Array<Record<string, unknown>> = [];
  let totalItems = 0;
  let estBytes = 0;
  let nextCursor = since;

  for (let idx = 0; idx < orderedBatchEntries.length; idx += 1) {
    const [bid, seq] = orderedBatchEntries[idx];
    const b = batchMap.get(bid);
    if (!b) {
      nextCursor = seq;
      continue;
    }
    const bitems = itemsByBatch.get(bid) ?? [];
    let batchBytes = 256;
    for (let k = 0; k < bitems.length; k += 1) {
      batchBytes += bitems[k].full_code.length + bitems[k].payload_json.length + 48;
    }
    if (batchesOut.length > 0 && (totalItems + bitems.length > MAX_PULL_ITEMS || estBytes + batchBytes > MAX_PULL_BYTES)) {
      hasMore = true;
      break;
    }
    batchesOut.push({
      seq,
      ...b,
      items: bitems,
    });
    totalItems += bitems.length;
    estBytes += batchBytes;
    nextCursor = seq;
  }

  return jsonResponse({ ok: true, next_cursor: nextCursor, has_more: hasMore, batches: batchesOut, error: '' });
}

async function handleVoid(request: Request, env: Env): Promise<Response> {
  const parsed = await readBoundedJson<VoidBody>(request);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, voided: 0, error: parsed.error }, parsed.status);
  }
  const batchId = (parsed.data.batch_id ?? '').trim();
  const operatorName = (parsed.data.operator_name ?? '').trim();
  if (!BATCH_ID_RE.test(batchId)) {
    return jsonResponse({ ok: false, voided: 0, error: 'batch_id 无效' }, 400);
  }
  const nowIso = new Date().toISOString();
  // Void either a single batch_id OR all active chunks of a parent_batch_id atomically inside D1 batch.
  const results = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO sync_events(batch_id, event_type, created_at)
       SELECT batch_id, 'void', ? FROM batches WHERE (batch_id = ? OR (parent_batch_id != '' AND parent_batch_id = ?)) AND status = 'active'`,
    ).bind(nowIso, batchId, batchId),
    env.DB.prepare(
      `UPDATE batches SET status = 'voided', voided_at = ?, voided_by = ? WHERE (batch_id = ? OR (parent_batch_id != '' AND parent_batch_id = ?)) AND status = 'active'`,
    ).bind(nowIso, operatorName, batchId, batchId),
    env.DB.prepare(
      `UPDATE items SET status = 'voided' WHERE status = 'active' AND batch_id IN (SELECT batch_id FROM batches WHERE batch_id = ? OR (parent_batch_id != '' AND parent_batch_id = ?))`,
    ).bind(batchId, batchId),
  ]);
  const voidedItems = results[2]?.meta?.changes ?? 0;
  return jsonResponse({ ok: true, voided: voidedItems, error: '' });
}

export default {
  async fetch(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
    try {
      const url = new URL(request.url);
      if (url.pathname === '/api/v1/health' && request.method === 'GET') {
        const authed = await isAuthorized(request, env.TEAM_TOKEN);
        if (!authed) {
          return jsonResponse({ ok: false, error: '未授权，请检查团队口令' }, 401);
        }
        return jsonResponse({ ok: true, service: 'box-label-sync', version: '2.0.0' });
      }

      const authed = await isAuthorized(request, env.TEAM_TOKEN);
      if (!authed) {
        return jsonResponse({ ok: false, error: '未授权，请检查团队口令' }, 401);
      }

      if (url.pathname === '/api/v1/batches/commit' && request.method === 'POST') {
        return await handleCommit(request, env);
      }
      if (url.pathname === '/api/v1/sequence/preview' && request.method === 'POST') {
        return await handleSequencePreview(request, env);
      }
      if (url.pathname === '/api/v1/batches/pull' && request.method === 'GET') {
        return await handlePull(request, env);
      }
      if (url.pathname === '/api/v1/batches/void' && request.method === 'POST') {
        return await handleVoid(request, env);
      }

      return jsonResponse({ ok: false, error: 'Not Found' }, 404);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(JSON.stringify({ event: 'unhandled_error', error: msg }));
      return jsonResponse({ ok: false, error: '内部服务错误' }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
