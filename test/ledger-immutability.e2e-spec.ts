// Test: integridade e imutabilidade no PostgreSQL (triggers prevent_ledger_mutation)
// Este teste só é executado quando E2E_USE_REAL_DB=true e o PostgreSQL real
// está disponível na porta 5433. Em modo determinístico (padrão) ele é skipped.

import { randomUUID } from 'node:crypto';
import { Pool, PoolClient, types as pgTypes } from 'pg';

// Force pg to interpret numeric strings as text (avoid unexpected type coercion)
pgTypes.setTypeParser(pgTypes.builtins.NUMERIC, (val: string) => val);
pgTypes.setTypeParser(pgTypes.builtins.FLOAT4, (val: string) => val);

const DB_URL =
  process.env.DATABASE_URL ??
  'postgresql://moeda_test:moeda_test@127.0.0.1:5433/moeda_test';
const RUN_REAL_DB = process.env.E2E_USE_REAL_DB === 'true';

let pool: Pool;

describe('Ledger immutability (PostgreSQL)', () => {
  if (!RUN_REAL_DB) {
    console.log(
      '⚠️  E2E_USE_REAL_DB não está "true": pulei os testes de imutabilidade no banco real.',
    );
  }

  beforeAll(async () => {
    if (!RUN_REAL_DB) return;

    pool = new Pool({
      connectionString: DB_URL,
    });

    await pool.query('SELECT 1');
  });

  afterAll(async () => {
    if (pool) {
      await pool.end();
    }
  });

  async function ensureInternalAccount(
    client: PoolClient,
    type: 'SYSTEM' | 'ESCROW',
    currency: string,
  ): Promise<string> {
    await client.query(
      `INSERT INTO accounts (type, currency) VALUES ($1, $2)
       ON CONFLICT DO NOTHING`,
      [type, currency],
    );
    const found = await client.query<{ id: string }>(
      `SELECT id FROM accounts WHERE type = $1 AND currency = $2 LIMIT 1`,
      [type, currency],
    );
    return found.rows[0].id;
  }

  interface BalancedFixture {
    journalEntryId: string;
    debitPostingId: string;
    accountId: string;
  }

  /**
   * Creates a valid, balanced ledger entry. The deferred constraint trigger
   * requires entry + at least two balanced postings to be committed together,
   * so the fixture always uses one transaction.
   */
  async function insertBalancedEntry(
    currency: string,
    amount = '50.00000000',
    description = 'Lançamento de teste',
  ): Promise<BalancedFixture> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const systemId = await ensureInternalAccount(client, 'SYSTEM', currency);
      const escrowId = await ensureInternalAccount(client, 'ESCROW', currency);
      const journalEntryId = randomUUID();
      const debitPostingId = randomUUID();

      await client.query(
        `INSERT INTO journal_entries (id, description, type)
         VALUES ($1, $2, 'transfer')`,
        [journalEntryId, description],
      );
      await client.query(
        `INSERT INTO ledger_postings
           (id, account_id, journal_entry_id, amount, type)
         VALUES ($1, $2, $3, $4, 'debit'),
                ($5, $6, $7, $4, 'credit')`,
        [
          debitPostingId,
          systemId,
          journalEntryId,
          amount,
          randomUUID(),
          escrowId,
          journalEntryId,
        ],
      );
      await client.query('COMMIT');

      return { journalEntryId, debitPostingId, accountId: systemId };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  it('bloqueia UPDATE em journal_entries via trigger', async () => {
    if (!RUN_REAL_DB) return;

    const { journalEntryId } = await insertBalancedEntry('TST');

    let immutableError: string | null = null;
    try {
      await pool.query(
        `UPDATE journal_entries SET description = 'tampered' WHERE id = $1`,
        [journalEntryId],
      );
    } catch (error) {
      immutableError = (error as Error).message;
    }

    expect(immutableError).toContain('immutable');

    const stored = await pool.query<{ description: string }>(
      `SELECT description FROM journal_entries WHERE id = $1`,
      [journalEntryId],
    );
    expect(stored.rows[0].description).toBe('Lançamento de teste');
  });

  it('bloqueia DELETE em journal_entries via trigger', async () => {
    if (!RUN_REAL_DB) return;

    const { journalEntryId } = await insertBalancedEntry('TST');

    let deleteError: string | null = null;
    try {
      await pool.query(`DELETE FROM journal_entries WHERE id = $1`, [
        journalEntryId,
      ]);
    } catch (error) {
      deleteError = (error as Error).message;
    }

    expect(deleteError).toContain('immutable');

    const stored = await pool.query(
      `SELECT id FROM journal_entries WHERE id = $1`,
      [journalEntryId],
    );
    expect(stored.rowCount).toBe(1);
  });

  it('bloqueia UPDATE em ledger_postings via trigger', async () => {
    if (!RUN_REAL_DB) return;

    const { debitPostingId } = await insertBalancedEntry('TST');

    let updatePostingError: string | null = null;
    try {
      await pool.query(
        `UPDATE ledger_postings SET amount = 999 WHERE id = $1`,
        [debitPostingId],
      );
    } catch (error) {
      updatePostingError = (error as Error).message;
    }

    expect(updatePostingError).toContain('immutable');

    const stored = await pool.query<{ amount: string }>(
      `SELECT amount FROM ledger_postings WHERE id = $1`,
      [debitPostingId],
    );
    expect(stored.rows[0].amount).toBe('50.00000000');
  });

  it('bloqueia DELETE em ledger_postings via trigger', async () => {
    if (!RUN_REAL_DB) return;

    const { debitPostingId } = await insertBalancedEntry('TST');

    let deletePostingError: string | null = null;
    try {
      await pool.query(`DELETE FROM ledger_postings WHERE id = $1`, [
        debitPostingId,
      ]);
    } catch (error) {
      deletePostingError = (error as Error).message;
    }

    expect(deletePostingError).toContain('immutable');

    const stored = await pool.query(
      `SELECT id FROM ledger_postings WHERE id = $1`,
      [debitPostingId],
    );
    expect(stored.rowCount).toBe(1);
  });

  it('bloqueia TRUNCATE nas tabelas do ledger via trigger', async () => {
    if (!RUN_REAL_DB) return;

    let truncateError: string | null = null;
    try {
      await pool.query('TRUNCATE TABLE ledger_postings');
    } catch (error) {
      truncateError = (error as Error).message;
    }

    expect(truncateError).toContain('TRUNCATE is not allowed');
  });

  it('rejeita lançamento desbalanceado no commit (constraint trigger)', async () => {
    if (!RUN_REAL_DB) return;

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const systemId = await ensureInternalAccount(client, 'SYSTEM', 'TST');
      const escrowId = await ensureInternalAccount(client, 'ESCROW', 'TST');
      const journalEntryId = randomUUID();

      await client.query(
        `INSERT INTO journal_entries (id, description, type)
         VALUES ($1, 'Desbalanceado', 'transfer')`,
        [journalEntryId],
      );
      await client.query(
        `INSERT INTO ledger_postings
           (id, account_id, journal_entry_id, amount, type)
         VALUES ($1, $2, $3, 10.00000000, 'debit'),
                ($4, $5, $3, 9.00000000, 'credit')`,
        [randomUUID(), systemId, journalEntryId, randomUUID(), escrowId],
      );

      let commitError: string | null = null;
      try {
        await client.query('COMMIT');
      } catch (error) {
        commitError = (error as Error).message;
      }

      expect(commitError).toContain('desbalanceado');
    } finally {
      await client.query('ROLLBACK').catch(() => undefined);
      client.release();
    }
  });

  it('rejeita lançamento com pernas em moedas diferentes', async () => {
    if (!RUN_REAL_DB) return;

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const systemId = await ensureInternalAccount(client, 'SYSTEM', 'AAA');
      const otherId = await ensureInternalAccount(client, 'SYSTEM', 'BBB');
      const journalEntryId = randomUUID();

      await client.query(
        `INSERT INTO journal_entries (id, description, type)
         VALUES ($1, 'Moedas mistas', 'transfer')`,
        [journalEntryId],
      );
      await client.query(
        `INSERT INTO ledger_postings
           (id, account_id, journal_entry_id, amount, type)
         VALUES ($1, $2, $3, 10.00000000, 'debit'),
                ($4, $5, $3, 10.00000000, 'credit')`,
        [randomUUID(), systemId, journalEntryId, randomUUID(), otherId],
      );

      let commitError: string | null = null;
      try {
        await client.query('COMMIT');
      } catch (error) {
        commitError = (error as Error).message;
      }

      expect(commitError).toContain('moedas diferentes');
    } finally {
      await client.query('ROLLBACK').catch(() => undefined);
      client.release();
    }
  });
});
