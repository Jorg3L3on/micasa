import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { fromDatabaseTimestamp } from '@/lib/calendar-dates'
import type { AuditQuery } from '@/schemas/audit.schema'
import type { AuditActionDto, AuditBatchDto, AuditPage, AuditRowDto, AuditSourceDto, AuthEventDto } from '@/types/audit'
import { DB_URL, closeTestPool, testPool } from './db-test-utils'

const { auth } = vi.hoisted(() => ({ auth: vi.fn() }))
vi.mock('@/lib/auth', () => ({ auth }))

/**
 * /api/audit, /api/audit/sessions and /api/audit/export against real rows:
 * owner scoping, batch grouping, session visibility, cursors and CSV.
 */
describe.skipIf(!DB_URL)('audit read API (DB)', () => {
  let prisma: typeof import('@/lib/prisma').default
  let run: typeof import('@/lib/server/audit/audit-context').runWithAuditActor
  let routes: {
    list: typeof import('@/app/api/audit/route').GET
    sessions: typeof import('@/app/api/audit/sessions/route').GET
    exportCsv: typeof import('@/app/api/audit/export/route').GET
  }
  const tag = randomUUID().slice(0, 8)
  const ids = { ana: 0, beto: 0, caro: 0, house: 0, anaWallet: 0, betoWallet: 0, houseWallet: 0 }
  const anaSid = randomUUID()
  let importBatch = ''

  const as = (userId: number, name: string) =>
    auth.mockResolvedValue({ user: { id: String(userId), name, email: `${name}@example.test` }, sid: randomUUID() })
  const get = async <T>(handler: (r: Request) => Promise<Response>, query: string): Promise<{ status: number; body: T }> => {
    const res = await handler(new Request(`http://localhost/api/audit${query}`))
    return { status: res.status, body: (res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text()) as T }
  }
  const house = () => `ownerType=house&ownerId=${ids.house}`

  beforeAll(async () => {
    prisma = (await import('@/lib/prisma')).default
    run = (await import('@/lib/server/audit/audit-context')).runWithAuditActor
    routes = {
      list: (await import('@/app/api/audit/route')).GET,
      sessions: (await import('@/app/api/audit/sessions/route')).GET,
      exportCsv: (await import('@/app/api/audit/export/route')).GET,
    }
    await run({ source: 'SYSTEM', label: 'test setup' }, async () => {
      const mk = (name: string) =>
        prisma.user.create({ data: { name, email: `${name.toLowerCase()}-${tag}@example.test`, password: 'x' } })
      ids.ana = (await mk('Ana')).id
      ids.beto = (await mk('Beto')).id
      ids.caro = (await mk('Caro')).id
      const h = await prisma.house.create({ data: { name: `Casa ${tag}`, owner_id: ids.ana } })
      ids.house = h.id
      await prisma.houseMember.createMany({
        data: [
          { house_id: h.id, user_id: ids.ana, role: 'OWNER' },
          { house_id: h.id, user_id: ids.caro, role: 'MEMBER' },
        ],
      })
    })
    // Personal and house writes, each as its own actor.
    await run({ source: 'WEB', userId: ids.ana, actorName: 'Ana', sessionId: anaSid }, async () => {
      ids.anaWallet = (await prisma.wallet.create({ data: { name: 'Ana efectivo', type: 'CASH', user_id: ids.ana } })).id
      ids.houseWallet = (await prisma.wallet.create({ data: { name: 'Caja casa', type: 'CASH', house_id: ids.house } })).id
      await prisma.wallet.update({ where: { id: ids.houseWallet }, data: { amount: 500 } })
    })
    await run({ source: 'WEB', userId: ids.beto, actorName: 'Beto' }, async () => {
      ids.betoWallet = (await prisma.wallet.create({ data: { name: 'Beto ahorro', type: 'CASH', user_id: ids.beto } })).id
    })
    importBatch = randomUUID()
    await run({ source: 'WEB', userId: ids.caro, actorName: 'Caro', batchId: importBatch, label: 'Importación de prueba' }, async () => {
      for (const n of ['Uno', 'Dos', 'Tres']) {
        await prisma.wallet.create({ data: { name: `Sobre ${n}`, type: 'CASH', house_id: ids.house } })
      }
    })
    await prisma.authEvent.createMany({
      data: [
        { kind: 'LOGIN', user_id: ids.ana, session_id: anaSid, source: 'WEB', ip: '203.0.113.1', user_agent: 'Safari · iOS' },
        { kind: 'PASSWORD_CHANGED', user_id: ids.ana, source: 'WEB' },
        { kind: 'API_KEY_CREATED', user_id: ids.ana, source: 'WEB', api_key_id: 1 },
        { kind: 'LOGIN', user_id: ids.caro, session_id: randomUUID(), source: 'WEB' },
        { kind: 'LOGIN_FAILED', user_id: ids.caro, source: 'WEB', metadata: { reason: 'wrong_password' } },
        { kind: 'LOGIN', user_id: ids.beto, session_id: randomUUID(), source: 'WEB' },
        { kind: 'LOGIN_FAILED', source: 'WEB', metadata: { reason: 'unknown_email', unknown_email: true } },
      ],
    })
  })

  afterAll(closeTestPool)

  it('scopes rows: a user sees only their own; a member sees the house; a non-member gets 403', async () => {
    as(ids.ana, 'Ana')
    const personal = await get<AuditPage<AuditRowDto>>(routes.list, '?limit=200')
    expect(personal.status).toBe(200)
    // MIC-10: compare wallet rows only; other entities' ids (users, houses, members) can equal a wallet id.
    const personalIds = personal.body.items.filter((r) => r.entityType === 'Wallet').map((r) => r.entityId)
    expect(personalIds).toContain(String(ids.anaWallet))
    expect(personalIds).not.toContain(String(ids.betoWallet))
    expect(personalIds).not.toContain(String(ids.houseWallet))

    const houseRows = await get<AuditPage<AuditRowDto>>(routes.list, `?${house()}&limit=200`)
    const houseWalletIds = houseRows.body.items.filter((r) => r.entityType === 'Wallet').map((r) => r.entityId)
    expect(houseWalletIds).toContain(String(ids.houseWallet))
    expect(houseWalletIds).not.toContain(String(ids.anaWallet))

    as(ids.beto, 'Beto')
    expect((await get(routes.list, `?${house()}`)).status).toBe(403)
    expect((await get(routes.sessions, `?${house()}`)).status).toBe(403)
    expect((await get(routes.exportCsv, `?${house()}`)).status).toBe(403)
  })

  it('formats a row for people: summary, Spanish labels, money', async () => {
    as(ids.ana, 'Ana')
    const { body } = await get<AuditPage<AuditRowDto>>(routes.list, `?${house()}&entityType=Wallet&entityId=${ids.houseWallet}`)
    const update = body.items.find((r) => r.action === 'UPDATE')!
    expect(update.summary).toBe('editó Billetera: Caja casa')
    expect(update.changes).toEqual([{ field: 'amount', label: 'Saldo', before: '$0.00', after: '$500.00' }])
    expect(update.actor).toMatchObject({ name: 'Ana', source: 'WEB', missingActor: false })
    expect(update.sessionId).toBe(anaSid)
  })

  it('groupBy=batch summaries match the rows of each expanded batch', async () => {
    as(ids.caro, 'Caro')
    const { body } = await get<AuditPage<AuditBatchDto>>(routes.list, `?${house()}&groupBy=batch&limit=200`)
    const imported = body.items.find((b) => b.batchKey === importBatch)!
    expect(imported).toMatchObject({
      label: 'Importación de prueba',
      summary: 'Importación de prueba · 3 cambios',
      counts: { total: 3, create: 3, update: 0, delete: 0 },
      actor: { name: 'Caro' },
    })
    for (const batch of body.items) {
      const rows = await get<AuditPage<AuditRowDto>>(routes.list, `?${house()}&batchId=${encodeURIComponent(batch.batchKey)}&limit=200`)
      const items = rows.body.items
      expect(items).toHaveLength(batch.counts.total)
      expect(items.filter((r) => r.action === 'CREATE')).toHaveLength(batch.counts.create)
      expect(items.filter((r) => r.action === 'UPDATE')).toHaveLength(batch.counts.update)
      expect(items.filter((r) => r.action === 'DELETE')).toHaveLength(batch.counts.delete)
    }
  })

  it('sessions: own events in account context; members-only login kinds in house context', async () => {
    as(ids.ana, 'Ana')
    const mine = await get<AuditPage<AuthEventDto>>(routes.sessions, '?limit=200')
    expect(new Set(mine.body.items.map((e) => e.userId))).toEqual(new Set([ids.ana]))
    expect(mine.body.items.map((e) => e.kind).sort()).toEqual(['API_KEY_CREATED', 'LOGIN', 'PASSWORD_CHANGED'])

    const inHouse = await get<AuditPage<AuthEventDto>>(routes.sessions, `?${house()}&limit=200`)
    const events = inHouse.body.items
    expect(events.every((e) => e.userId === ids.ana || e.userId === ids.caro)).toBe(true)
    expect(events.every((e) => ['LOGIN', 'LOGOUT', 'LOGIN_FAILED'].includes(e.kind))).toBe(true)
    expect(events.some((e) => e.userId === null)).toBe(false)
    expect(events.map((e) => e.kind).sort()).toEqual(['LOGIN', 'LOGIN', 'LOGIN_FAILED'])

    const anaLogin = events.find((e) => e.kind === 'LOGIN' && e.userId === ids.ana)!
    expect(anaLogin).toMatchObject({ sessionId: anaSid, changeCount: 2, device: 'Safari · iOS', userName: 'Ana' })
    expect(events.find((e) => e.kind === 'LOGIN_FAILED')?.reason).toBe('wrong_password')

    const tokenKinds = await get<AuditPage<AuthEventDto>>(routes.sessions, `?${house()}&kind=API_KEY_CREATED`)
    expect(tokenKinds.body.items).toEqual([])
  })

  it('cursor pagination is stable while new rows arrive', async () => {
    as(ids.caro, 'Caro')
    const q = `?${house()}&limit=2`
    const first = await get<AuditPage<AuditRowDto>>(routes.list, q)
    expect(first.body.items).toHaveLength(2)
    expect(first.body.nextCursor).toBeTruthy()

    await run({ source: 'WEB', userId: ids.caro, actorName: 'Caro' }, () =>
      prisma.wallet.create({ data: { name: 'Nueva', type: 'CASH', house_id: ids.house } }),
    )
    const second = await get<AuditPage<AuditRowDto>>(routes.list, `${q}&cursor=${first.body.nextCursor}`)
    const all = await get<AuditPage<AuditRowDto>>(routes.list, `?${house()}&limit=200`)
    const expected = all.body.items.slice(3, 5).map((r) => r.id) // index 0 is the new row
    expect(second.body.items.map((r) => r.id)).toEqual(expected)
    expect(second.body.items.some((r) => first.body.items.some((f) => f.id === r.id))).toBe(false)
  })

  it('export CSV has the same rows as the list for a date range', async () => {
    as(ids.caro, 'Caro')
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(new Date())
    const range = `${house()}&from=${today}&to=${today}`
    const list = await get<AuditPage<AuditRowDto>>(routes.list, `?${range}&limit=200`)
    const csv = await get<string>(routes.exportCsv, `?${range}`)
    expect(csv.status).toBe(200)
    const lines = csv.body.trim().split('\n').slice(1)
    const fromCsv = new Set(lines.map((l) => { const c = l.split(','); return `${c[0]}|${c[5]}` }))
    const fromList = new Set(list.body.items.map((r) => `${r.occurredAt}|${r.entityId}`))
    expect(fromCsv).toEqual(fromList)
    expect(list.body.items.length).toBeGreaterThan(0)
  })
})

type LogRow = {
  id: number
  at: string
  txid: number
  batch_id: string | null
  label: string | null
  session_id: string | null
  source: AuditSourceDto
  actor_user_id: number | null
  actor_name: string | null
  owner_type: 'HOUSE' | 'USER'
  owner_id: number
  entity_type: string
  entity_id: string
  entity_label: string | null
  action: AuditActionDto
  metadata: Record<string, unknown> | null
}

/** Same numbers on every run, so a failure can be repeated. */
const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

/**
 * The batch list reads only the newest rows of a log. Here every page is compared
 * with a plain in-memory reference that groups all of them.
 */
describe.skipIf(!DB_URL)('listAuditBatches against a full grouping (DB)', () => {
  let service: typeof import('@/lib/server/audit/audit-read.service')
  let nextOwner = 1_000_000 + Math.floor(Math.random() * 1_000_000_000)

  beforeAll(async () => {
    service = await import('@/lib/server/audit/audit-read.service')
  })
  afterAll(closeTestPool)

  const insert = async (rows: Omit<LogRow, 'id'>[]): Promise<LogRow[]> => {
    const { rows: ids } = await testPool().query<{ id: string }>(
      `INSERT INTO "AuditLog" (occurred_at, txid, batch_id, label, session_id, source, actor_user_id, actor_name,
                               owner_type, owner_id, entity_type, entity_id, entity_label, action, metadata)
       SELECT r.at, r.txid, r.batch_id, r.label, r.session_id, r.source::"AuditSource", r.actor_user_id, r.actor_name,
              r.owner_type::"AuditOwnerType", r.owner_id, r.entity_type, r.entity_id, r.entity_label,
              r.action::"AuditAction", r.metadata
         FROM ROWS FROM (jsonb_to_recordset($1::jsonb) AS (at timestamp, txid bigint, batch_id text, label text,
              session_id text, source text, actor_user_id int, actor_name text, owner_type text, owner_id int,
              entity_type text, entity_id text, entity_label text, action text, metadata jsonb)) WITH ORDINALITY r
        ORDER BY r.ordinality
       RETURNING id::text`,
      [JSON.stringify(rows)],
    )
    return rows.map((row, i) => ({ ...row, id: Number(ids[i]!.id) }))
  }

  const keyOf = (r: LogRow) => r.batch_id ?? `tx:${r.txid}`
  const greatest = (values: unknown[]) => (values.filter((v) => v != null) as string[]).sort().at(-1) ?? null
  const iso = (at: string) => fromDatabaseTimestamp(new Date(`${at.replace(' ', 'T')}Z`)).toISOString()

  /** Every batch of the owner, newest first, as the list should show them. */
  const reference = (all: LogRow[], owner: number, q: Partial<AuditQuery>): AuditBatchDto[] => {
    const groups = new Map<string, LogRow[]>()
    for (const r of all) {
      if (r.owner_type !== 'HOUSE' || r.owner_id !== owner) continue
      if (q.batchId && keyOf(r) !== q.batchId) continue
      if (q.entityType && r.entity_type !== q.entityType) continue
      if (q.entityId && r.entity_id !== q.entityId) continue
      if (q.actorUserId && r.actor_user_id !== q.actorUserId) continue
      if (q.sessionId && r.session_id !== q.sessionId) continue
      if (q.source && r.source !== q.source) continue
      if (q.action && r.action !== q.action) continue
      if (q.from && r.at.slice(0, 10) < q.from) continue
      if (q.to && r.at.slice(0, 10) > q.to) continue
      if (!q.includeFortnights && !q.entityType && r.entity_type === 'Fortnight' && r.action === 'CREATE') continue
      groups.set(keyOf(r), [...(groups.get(keyOf(r)) ?? []), r])
    }
    return [...groups]
      .map(([batchKey, unsorted]) => {
        const rows = unsorted.sort((a, b) => a.id - b.id)
        const first = rows[0]!
        const title = rows.find((r) => service.BATCH_TITLE_ENTITIES.includes(r.entity_type)) ?? first
        const times = rows.map((r) => r.at).sort()
        const count = (action: AuditActionDto) => rows.filter((r) => r.action === action).length
        const counts = { total: rows.length, create: count('CREATE'), update: count('UPDATE'), delete: count('DELETE') }
        const label = greatest(rows.map((r) => r.label))
        return {
          at: times.at(-1)!,
          lastId: rows.at(-1)!.id,
          dto: {
            batchKey,
            occurredAt: iso(times.at(-1)!),
            startedAt: iso(times[0]!),
            label,
            sessionId: first.session_id,
            actor: {
              userId: first.actor_user_id,
              name: first.actor_name,
              source: first.source,
              agent: greatest(rows.map((r) => r.metadata?.agent)),
              tool: greatest(rows.map((r) => r.metadata?.tool)),
              missingActor: rows.some((r) => r.metadata?.missing_actor === true),
            },
            counts,
            summary: service.batchSummary({
              total: counts.total,
              creates: counts.create,
              updates: counts.update,
              deletes: counts.delete,
              label,
              first_entity_type: title.entity_type,
              first_entity_label: title.entity_label,
              first_action: title.action,
              entity_types: new Set(rows.map((r) => r.entity_type)).size,
            }),
          },
        }
      })
      .sort((a, b) => (a.at === b.at ? b.lastId - a.lastId : a.at < b.at ? 1 : -1))
      .map((b) => b.dto)
  }

  /** Walks every page and checks each one, its size and the last cursor. */
  const expectSamePages = async (
    rows: LogRow[],
    owner: number,
    q: Partial<AuditQuery> & { limit: number },
    windows?: readonly number[],
    admin = false,
  ): Promise<number> => {
    const scope = { ownerType: 'HOUSE', ownerId: owner } as const
    const expected = reference(rows, owner, q)
    let cursor: string | undefined
    let seen = 0
    do {
      const page = await service.listAuditBatches(admin ? { kind: 'admin', owner: scope } : scope, { ...q, cursor }, windows)
      expect(page.items).toEqual(expected.slice(seen, seen + q.limit))
      seen += page.items.length
      expect(page.nextCursor !== null).toBe(seen < expected.length)
      cursor = page.nextCursor ?? undefined
    } while (cursor)
    expect(seen).toBe(expected.length)
    return expected.length
  }

  const DAYS = ['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04']
  const row = (owner: number, over: Partial<LogRow>): Omit<LogRow, 'id'> => ({
    at: `${DAYS[0]} 10:00:00.000`,
    txid: 1,
    batch_id: null,
    label: null,
    session_id: null,
    source: 'WEB',
    actor_user_id: null,
    actor_name: null,
    owner_type: 'HOUSE',
    owner_id: owner,
    entity_type: 'Expense',
    entity_id: '1',
    entity_label: null,
    action: 'CREATE',
    metadata: null,
    ...over,
  })

  /** Interleaved batches, few distinct times, ids unrelated to time, and a second owner in the same batches. */
  const randomLog = (random: () => number, owner: number, users: number[], size: number) => {
    const pick = <T,>(values: readonly T[]): T => values[Math.floor(random() * values.length)]!
    const batches = Array.from({ length: Math.ceil(size / 4) }, () => ({
      batch_id: random() < 0.7 ? randomUUID() : null,
      txid: 1 + Math.floor(random() * 1e12),
      second: Math.floor(random() * 40),
      day: pick(DAYS),
    }))
    return Array.from({ length: size }, () => {
      // One batch takes a fifth of the log; txid also repeats between batches with and without a batch id.
      const b = random() < 0.2 ? batches[0]! : pick(batches)
      const second = Math.min(59, b.second + (random() < 0.3 ? Math.floor(random() * 20) : 0))
      return row(random() < 0.85 ? owner : owner + 1, {
        at: `${random() < 0.95 ? b.day : pick(DAYS)} 10:00:${String(second).padStart(2, '0')}.${pick(['000', '001', '999'])}`,
        txid: random() < 0.9 ? b.txid : batches[1]!.txid,
        batch_id: b.batch_id,
        label: random() < 0.2 ? pick(['alfa', 'beta', 'gama']) : null,
        session_id: pick([null, 's1', 's2']),
        source: pick(['WEB', 'WEB', 'WEB', 'AGENT', 'SYSTEM'] as const),
        actor_user_id: pick([null, ...users]),
        actor_name: pick([null, 'Ana', 'Beto']),
        owner_type: random() < 0.95 ? 'HOUSE' : 'USER',
        entity_type: pick(['Expense', 'Expense', 'Wallet', 'Fortnight', ...(random() < 0.05 ? ['Loan'] : [])]),
        entity_id: String(Math.floor(random() * 5)),
        entity_label: pick([null, 'Luz', 'Agua']),
        action: pick(['CREATE', 'CREATE', 'UPDATE', 'UPDATE', 'UPDATE', 'DELETE'] as const),
        metadata: pick([null, {}, { agent: 'claude', tool: 'add' }, { tool: 'edit' }, { missing_actor: true }]),
      })
    })
  }

  it('matches on random logs: each filter alone and combined, every page, several window sizes', async () => {
    const { rows: users } = await testPool().query<{ id: number }>(
      `INSERT INTO "User" (name, email, password)
       SELECT 'Lote', 'lote-' || i || '-' || $1 || '@example.test', 'x' FROM generate_series(1, 2) i RETURNING id`,
      [randomUUID()],
    )
    const userIds = users.map((u) => u.id)
    let batches = 0
    for (let seed = 1; seed <= 6; seed++) {
      const random = seeded(seed)
      const pick = <T,>(values: readonly T[]): T => values[Math.floor(random() * values.length)]!
      const owner = (nextOwner += 2)
      const rows = await insert(randomLog(random, owner, userIds, 300))
      const mine = rows.filter((r) => r.owner_id === owner && r.owner_type === 'HOUSE')
      const filters: Partial<AuditQuery>[] = [
        {},
        { includeFortnights: true },
        { entityType: 'Wallet' },
        { entityType: 'Fortnight' },
        { entityType: 'Loan' },
        { entityType: 'Nada' },
        { entityId: '3' },
        { action: 'DELETE' },
        { source: 'AGENT' },
        { source: 'ADMIN' },
        { actorUserId: userIds[0] },
        { sessionId: 's1' },
        { from: DAYS[2] },
        { to: DAYS[1] },
        { from: DAYS[1], to: DAYS[1] },
        { from: '2027-01-01' },
        { batchId: keyOf(mine.find((r) => r.batch_id)!) },
        { batchId: keyOf(mine.find((r) => !r.batch_id)!) },
      ]
      for (let i = 0; i < 10; i++) filters.push({ ...pick(filters), ...pick(filters), ...pick(filters) })
      for (const filter of filters) {
        const limit = pick([1, 4, 15, 200])
        const windows = pick([undefined, [1], [5, 20, 80], [40, 120], [1000]])
        batches += await expectSamePages(rows, owner, { ...filter, limit }, windows)
      }
      await expectSamePages(rows, owner, { limit: 15 }, undefined, true)
      await expectSamePages(rows, owner + 1, { limit: 15 }, [10, 50])
    }
    expect(batches).toBeGreaterThan(1000)
  })

  it('counts a batch that crosses the window edge, or fills several windows, from all its rows', async () => {
    const owner = (nextOwner += 2)
    const at = (minute: number) => `${DAYS[0]} 11:${String(minute).padStart(2, '0')}:00.000`
    const rows = await insert([
      ...Array.from({ length: 30 }, (_, i) => row(owner, { at: at(i), batch_id: `old-${owner}-${i}`, txid: 10 + i })),
      ...Array.from({ length: 900 }, () => row(owner, { at: at(40), batch_id: `import-${owner}`, label: 'Importación' })),
      row(owner, { at: at(2), batch_id: `import-${owner}`, entity_type: 'Wallet', action: 'DELETE' }),
      row(owner, { at: at(50), batch_id: `new-${owner}` }),
      row(owner, { at: at(1), batch_id: `new-${owner}` }),
    ])
    for (const windows of [undefined, [2], [2, 10], [500], [902], [903], [932], [933], [934]]) {
      for (const limit of [1, 2, 10, 32, 33]) await expectSamePages(rows, owner, { limit }, windows)
    }
    const { items } = await service.listAuditBatches({ ownerType: 'HOUSE', ownerId: owner }, { limit: 2 })
    expect(items.map((b) => [b.counts.total, b.startedAt])).toEqual([
      [2, iso(at(1))],
      [901, iso(at(2))],
    ])
  })

  it('pages through more equal timestamps than a window holds, without repeats or gaps', async () => {
    const owner = (nextOwner += 2)
    const rows = await insert(
      Array.from({ length: 120 }, (_, i) => row(owner, { txid: 1 + (i % 60), batch_id: i % 2 ? null : `t-${owner}-${i % 50}` })),
    )
    for (const windows of [undefined, [10], [10, 60], [120], [121]]) {
      for (const limit of [1, 7, 50]) await expectSamePages(rows, owner, { limit }, windows)
    }
  })

  it('does not settle ties at the window edge: a batch outside it can still come first', async () => {
    const owner = (nextOwner += 2)
    const batch = (name: string) => ({ batch_id: `${name}-${owner}` })
    // All three end at the same time; `a` has the highest id, on its older row.
    const rows = await insert([
      row(owner, batch('a')),
      row(owner, batch('b')),
      row(owner, batch('c')),
      row(owner, { ...batch('a'), at: `${DAYS[0]} 09:00:00.000` }),
    ])
    expect(reference(rows, owner, {})[0]!.batchKey).toBe(`a-${owner}`)
    for (const size of [1, 2, 3, 4, 5]) await expectSamePages(rows, owner, { limit: 1 }, [size])
  })

  it('returns an empty page for an owner with no log', async () => {
    expect(await service.listAuditBatches({ ownerType: 'HOUSE', ownerId: (nextOwner += 2) }, { limit: 30 })).toEqual({
      items: [],
      nextCursor: null,
    })
  })
})
