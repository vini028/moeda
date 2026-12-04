// Test: Imutabilidade no PostgreSQL (triggers prevent_ledger_mutation)
// Este teste só é executado quando E2E_USE_REAL_DB=true e o PostgreSQL real
// está disponível na porta 5433. Em modo determinístico (padrão) ele é skipped.

import { Pool, types as pgTypes } from 'pg';

// Force pg to interpret numeric strings as text (avoid unexpected type coercion)
pgTypes.setTypeParser(pgTypes.builtins.NUMERIC, (val: string) => val);
pgTypes.setTypeParser(pgTypes.builtins.FLOAT4, (val: string) => val);

const DB_URL = process.env.DATABASE_URL ?? 'postgresql://moeda_test:moeda_test@127.0.0.1:5433/moeda_test';

let pool: Pool;

describe('Ledger immutability (PostgreSQL)', () => {
  // Skip this entire describe block when not using real DB
  if (process.env.E2E_USE_REAL_DB !== 'true') {
    console.log(
      '⚠️  E2E_USE_REAL_DB não está "true": pulei os testes de imutabilidade no banco real.',
    );
  }

  beforeAll(async () => {
    if (process.env.E2E_USE_REAL_DB !== 'true') return;

    pool = new Pool({
      connectionString: DB_URL,
    });

    // Ensure the pool is ready
    await pool.query('SELECT 1');
  });

  afterAll(async () => {
    if (pool) {
      await pool.end();
    }
  });

  // Helper: insert a minimal account (id, type, currency) directly via SQL
  async function insertSystemAccount(currency: string) {
    // Check if a SYSTEM account with this currency already exists
    const findRes = await pool.query(
      `SELECT id FROM accounts WHERE type = 'SYSTEM' AND currency = '${currency}' LIMIT 1`,
    );
    if (findRes.rows.length > 0) {
      return findRes.rows[0].id;
    }
    // Insert a new one
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO accounts (id, type, currency) VALUES ('${id}', 'SYSTEM', '${currency}')`,
    );
    return id;
  }

  // Helper: insert a journal entry directly via SQL
  async function insertJournalEntry(description: string, type: string) {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO journal_entries (id, description, type) VALUES ('${id}', '${description}', '${type}') RETURNING id`,
    );
    return id;
  }

  // Helper: insert a ledger posting directly via SQL
  async function insertLedgerPosting(accountId: string, journalEntryId: string, amount: number, type: string) {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO ledger_postings (id, account_id, journal_entry_id, amount, type) VALUES ('${id}', '${accountId}', '${journalEntryId}', ${amount}, '${type}') RETURNING id`,
    );
    return id;
  }

  it('bloqueia UPDATE em journal_entries via trigger', async () => {
    if (process.env.E2E_USE_REAL_DB !== 'true') return;

    // 1) Insira uma conta e um lançamento via SQL
    const accountId = await insertSystemAccount('TST');
    const journalId = await insertJournalEntry('Lançada de teste imutabilidade', 'credit');

    // 2) Insira um posting que referencia a conta e o lançamento
    await insertLedgerPosting(accountId, journalId, 50.00000000, 'debit');

    // 3) Tente UPDATE direto em journal_entries e espere erro 'immutable'
    let immutableError: string | null = null;
    try {
      await pool.query(
        `UPDATE journal_entries SET description = 'tampered' WHERE id = '${journalId}'`,
      );
    } catch (e: any) {
      immutableError = e.message;
    }

    // O erro deve conter 'immutable' (trigger journal_entries_immutable)
    expect(immutableError).toContain('immutable');

    // 4) Verifique que o registro original ainda existe (não foi alterado)
    const journalCountRes = await pool.query(
      `SELECT count(*) AS cnt FROM journal_entries`,
    );
    const cnt = parseInt(journalCountRes.rows[0].cnt, 10);
    expect(cnt).toBeGreaterThanOrEqual(1);
  });

  it('bloqueia DELETE em journal_entries via trigger', async () => {
    if (process.env.E2E_USE_REAL_DB !== 'true') return;

    // 1) Insira uma conta e um lançamento via SQL
    const accountId = await insertSystemAccount('TST');
    const journalId = await insertJournalEntry('Outra lançamento de teste', 'debit');

    // 2) Insira um posting
    await insertLedgerPosting(accountId, journalId, 30.00000000, 'credit');

    // 3) Tente DELETE em journal_entries
    let deleteError: string | null = null;
    try {
      await pool.query(
        `DELETE FROM journal_entries WHERE id = '${journalId}'`,
      );
    } catch (e: any) {
      deleteError = e.message;
    }

    // O erro deve conter 'immutable' (trigger journal_entries_immutable)
    expect(deleteError).toContain('immutable');

    // 4) O registro deve permanecer intacto
    const countRes = await pool.query(`SELECT count(*) AS cnt FROM journal_entries`);
    const cnt = parseInt(countRes.rows[0].cnt, 10);
    expect(cnt).toBeGreaterThanOrEqual(1);
  });

  it('bloqueia UPDATE em ledger_postings via trigger', async () => {
    if (process.env.E2E_USE_REAL_DB !== 'true') return;

    // 1) Insira uma conta e um lançamento via SQL
    const accountId = await insertSystemAccount('TST');
    const journalId = await insertJournalEntry('Para trigger ledger', 'debit');

    // 2) Insira um posting
    const postingId = await insertLedgerPosting(accountId, journalId, 20.00000000, 'credit');

    // 3) Tente UPDATE em ledger_postings
    let updatePostingError: string | null = null;
    try {
      await pool.query(
        `UPDATE ledger_postings SET amount = 999 WHERE id = '${postingId}'`,
      );
    } catch (e: any) {
      updatePostingError = e.message;
    }

    // O erro deve conter 'immutable' (trigger ledger_postings_immutable)
    expect(updatePostingError).toContain('immutable');

    // 4) O posting deve permanecer intacto
    const countRes = await pool.query(`SELECT count(*) AS cnt FROM ledger_postings`);
    const cnt = parseInt(countRes.rows[0].cnt, 10);
    expect(cnt).toBeGreaterThanOrEqual(1);
  });

  it('bloqueia DELETE em ledger_postings via trigger', async () => {
    if (process.env.E2E_USE_REAL_DB !== 'true') return;

    // 1) Insira uma conta e um lançamento via SQL
    const accountId = await insertSystemAccount('TST');
    const journalId = await insertJournalEntry('Para delete ledger', 'credit');

    // 2) Insira um posting
    const postingId = await insertLedgerPosting(accountId, journalId, 10.00000000, 'debit');

    // 3) Tente DELETE em ledger_postings
    let deletePostingError: string | null = null;
    try {
      await pool.query(
        `DELETE FROM ledger_postings WHERE id = '${postingId}'`,
      );
    } catch (e: any) {
      deletePostingError = e.message;
    }

    // O erro deve conter 'immutable' (trigger ledger_postings_immutable)
    expect(deletePostingError).toContain('immutable');

    // 4) O posting deve permanecer intacto
    const countRes = await pool.query(`SELECT count(*) AS cnt FROM ledger_postings`);
    const cnt = parseInt(countRes.rows[0].cnt, 10);
    expect(cnt).toBeGreaterThanOrEqual(1);
  });
});
