# Testes — Moeda

## Comandos

| Comando            | O que faz                                  | Precisa de PostgreSQL?    |
| ------------------ | ------------------------------------------ | ------------------------- |
| `npm test`         | Testes unitários (`src/**/*.spec.ts`)      | Não                       |
| `npm run test:e2e` | Testes E2E (`test/**/*.e2e-spec.ts`)       | Não (modo determinístico) |
| `npm run build`    | Compila a aplicação                        | Não                       |
| `npm run lint`     | Análise estática com `oxlint --type-aware` | Não                       |

Estado atual: **19 suítes / 204 testes unitários** e **11 suítes / 140 testes
E2E**. No modo determinístico (sem `E2E_USE_REAL_DB`), 10 suítes passam e a suíte
de imutabilidade real é `skipped`, com **137 testes passando e 3 `skipped`**.
Contra PostgreSQL real na porta `5433`, **11/11 suítes e 140/140 testes** passam.

## Suíte E2E determinística (padrão)

A suíte sobe o `AppModule` real e mantém todo o pipeline HTTP sob teste:

- controllers, `ZodValidationPipe`, `ParseUUIDPipe`;
- `JwtAuthGuard`, `RolesGuard` e `JwtModule` reais (token assinado/verificado de
  verdade, com recarga do usuário no banco a cada requisição);
- `AuthService`, `UsersService`, `AccountsService` e `LedgerService` reais.

Apenas a camada de banco é substituída: `UsersRepository`, `AccountsRepository`,
`LedgerRepository`, `LedgerAuditRepository`, `IdempotencyRepository`,
`ReservesRepository` e `HoldsRepository` são trocados por implementações em
memória em `test/mocks/in-memory-repositories.ts`. Assim `npm run test:e2e` roda
sem Docker e sem PostgreSQL, de forma determinística.

`test/setup-e2e.ts` injeta:

- `JWT_SECRET` exclusivo de teste;
- `ADMIN_EMAIL=admin@moeda.test` e `ADMIN_PASSWORD=admin-password-123`, usados
  pelo `AdminSeedService` para semear o administrador em cada app de teste;
- um `DATABASE_URL` fictício quando não existe.

Nenhum segredo real do `.env` é lido ou reproduzido nos testes.

### Cobertura

- `test/app.e2e-spec.ts` — `GET /`.
- `test/auth.e2e-spec.ts` — registro sempre como `client`, login, `accessToken`,
  ausência de `passwordHash`, `409`, `401`, `400` e bloqueio de login para
  usuários não `ACTIVE`.
- `test/users.e2e-spec.ts` — autorização por papel, `GET /users` apenas para
  `admin`, leitura do próprio usuário, `GET /users/me`, `PATCH` com schemas
  estritos (cliente confirma senha atual; admin só altera status), ocultação de
  outro usuário com `404`, `409` de e-mail duplicado, desativação/reativação,
  agendamento de exclusão com carência de 30 dias, bloqueio por saldo
  remanescente, purga que anonimiza sem apagar a linha e ausência de `DELETE`
  físico.
- `test/accounts.e2e-spec.ts` — rotas protegidas, `401` sem/inválido token,
  isolamento por `req.user.id`, `404` de conta alheia, `400` de UUID/schema,
  criação/listagem/saldo, `403` de `client` no resumo do sistema e nas rotas
  administrativas, transferência idempotente com `createdBy` no lançamento e
  exatamente 2 pernas equilibradas.
- `test/accounts-concurrency.e2e-spec.ts` — concorrência real com
  `E2E_USE_REAL_DB=true` (transferências simultâneas e cruzadas entre usuários).
- `test/idempotency.e2e-spec.ts` — cabeçalho obrigatório, replay com
  `Idempotent-Replayed: true`, `422` para chave reutilizada com payload
  diferente e execução única sob concorrência.
- `test/issuance.e2e-spec.ts` — `mint`/`burn`, lastro insuficiente, queima acima
  do saldo, moeda derivada da conta e rejeição de contas internas.
- `test/reserves.e2e-spec.ts` — depósitos/retiradas idempotentes, limite de
  retirada pelo `availableBacking` e resumo `GET /reserves/:currency`.
- `test/holds.e2e-spec.ts` — criação, release/capture total e parcial,
  `lockedBalance`, `hold_id` no lançamento, hold já encerrado, saldo
  insuficiente e liquidação de hold após desativação da conta.
- `test/ledger-audit.e2e-spec.ts` — rota `GET /ledger/audit/:currency`
  (`401`, `403`, `400`, estado consistente e detecção de corrupção SQL direta
  quando `E2E_USE_REAL_DB=true`, incluindo lastro e bloqueios).
- `test/ledger-immutability.e2e-spec.ts` — triggers reais de `UPDATE`/`DELETE`/
  `TRUNCATE` (incluindo `reserve_entries`), constraint trigger diferida de
  lançamento balanceado, rejeição de pernas em moedas diferentes e coerência de
  `hold_id`.

## Testes unitários

Além de services, guards e pipes, a suíte cobre explicitamente:

- `src/users/users.service.spec.ts` — PATCH por papel, confirmação de senha,
  agendamento/reativação/purga idempotente;
- `src/users/user-deletion.scheduler.spec.ts` — job diário de purga delega ao
  service;
- `src/accounts/accounts.service.spec.ts` — transferência com partidas dobradas,
  rollback, invariantes de saldo/ownership e mapeamento de SQLSTATE;
- `src/common/idempotency/canonical-json.util.spec.ts` — ordem de chaves,
  `undefined` ignorado, arrays ordenados e equivalência de payloads;
- `src/common/idempotency/idempotency.service.spec.ts` — primeira execução,
  replay, payload divergente (`422`), rollback em falha, TTL e round-trip JSON;
- `src/reserves/reserves.service.spec.ts` — depósito/retirada, limite de lastro,
  valor não positivo, resumo e mapeamento de SQLSTATE;
- `src/issuance/issuance.service.spec.ts` — mint/burn, lastro, saldo disponível
  com `locked_balance`, validação da conta e mapeamento de SQLSTATE;
- `src/holds/holds.service.spec.ts` — criação, release/capture total/parcial,
  fechamento automático, conta `INACTIVE` e mapeamento de SQLSTATE;
- `src/ledger/ledger.service.spec.ts` e `src/ledger/ledger-audit.service.spec.ts`
  — partidas equilibradas e violações de ledger, lastro e holds;
- `src/guard/jwt-auth.guard.spec.ts` — recarga do banco e rejeição de usuário
  `DISABLED`/`PENDING_DELETION`/`DELETED`;
- `src/guard/roles.guard.spec.ts` — `403` para papel insuficiente;
- `src/common/errors/pg-error.util.spec.ts` — mapeamento de SQLSTATE;
- `src/common/validation/field-schemas.spec.ts` — e-mail normalizado e senha de
  até 72 bytes (contando UTF-8);
- `src/accounts/dto/accounts.dto.spec.ts` — moeda normalizada, valor decimal e
  descrição obrigatória;
- `src/users/dto/update-user.dto.spec.ts` — schemas estritos de cliente/admin.

## Rodando a suíte E2E contra PostgreSQL real

O modo real exercita migrations, constraints, triggers, transações e locks de
verdade. `test/jest-e2e.json` já define `maxWorkers: 1` para impedir que duas
suítes truncando o mesmo banco rodem em paralelo.

### 1. Subir um PostgreSQL descartável

Com Docker:

```bash
docker run --rm -d --name moeda-e2e-postgres \
  -p 5433:5432 \
  -e POSTGRES_USER=moeda_test \
  -e POSTGRES_PASSWORD=moeda_test \
  -e POSTGRES_DB=moeda_test \
  postgres:16-alpine
```

Use **5433** (e não 5432) para não colidir com um PostgreSQL nativo já
escutando na porta padrão do host.

O truncate entre testes usa `SET LOCAL session_replication_role = replica`, que
exige superusuário. Conceda o atributo ao papel de teste antes de rodar:

```bash
docker exec -u postgres moeda-e2e-postgres \
  psql -d moeda_test -c "ALTER ROLE moeda_test SUPERUSER;"
```

Alternativa sem Docker (Windows, PostgreSQL local):

```powershell
# Use o `bin` da sua instalação (adicione ao PATH ou ajuste $pg).
$pg = Split-Path (Get-Command pg_ctl.exe).Source
$dir = "$env:TEMP\moeda-pg-e2e"
& "$pg\initdb.exe" -D $dir -U moeda_test --auth=trust --encoding=UTF8 --no-locale
& "$pg\pg_ctl.exe" -D $dir -l "$dir\server.log" -o '"-p 5433 -c listen_addresses=127.0.0.1"' start
& "$pg\createdb.exe" -h 127.0.0.1 -p 5433 -U moeda_test moeda_test
```

### 2. Aplicar as migrations do zero

```bash
# PowerShell
$env:DATABASE_URL = 'postgresql://moeda_test:moeda_test@127.0.0.1:5433/moeda_test'
npx drizzle-kit migrate

# Bash
export DATABASE_URL='postgresql://moeda_test:moeda_test@127.0.0.1:5433/moeda_test'
npx drizzle-kit migrate
```

### 3. Rodar a suíte

```bash
# PowerShell
$env:E2E_USE_REAL_DB = 'true'
$env:DATABASE_URL = 'postgresql://moeda_test:moeda_test@127.0.0.1:5433/moeda_test'
$env:JWT_SECRET = 'test-only-jwt-secret'
$env:ADMIN_EMAIL = 'admin@moeda.test'
$env:ADMIN_PASSWORD = 'admin-password-123'
npm run test:e2e

# Bash
E2E_USE_REAL_DB=true \
DATABASE_URL='postgresql://moeda_test:moeda_test@127.0.0.1:5433/moeda_test' \
JWT_SECRET='test-only-jwt-secret' \
ADMIN_EMAIL='admin@moeda.test' \
ADMIN_PASSWORD='admin-password-123' \
npm run test:e2e
```

Com `E2E_USE_REAL_DB=true`, `test/mocks/test-app.ts` deixa de sobrescrever os
repositories. Antes de cada `app.init()`, ele executa:

```sql
SET LOCAL session_replication_role = replica;
TRUNCATE TABLE idempotency_keys, holds, reserve_entries, reserves, ledger_postings, journal_entries, accounts, users CASCADE;
```

`session_replication_role = replica` é necessário porque as triggers de
imutabilidade bloqueiam `TRUNCATE` nas tabelas do ledger e de reservas. O
truncate acontece **antes** do boot, de modo que o `AdminSeedService` recria o
administrador em seguida.

### 4. Encerrar o banco descartável

```bash
docker stop moeda-e2e-postgres
```

No Windows com PostgreSQL local:

```powershell
$pg = Split-Path (Get-Command pg_ctl.exe).Source
& "$pg\pg_ctl.exe" -D "$env:TEMP\moeda-pg-e2e" stop
```

## Migrations

O banco de desenvolvimento/teste é recriado do zero a cada boot, então as
migrations existentes em `drizzle/` foram editadas **in place** (sem
`ALTER TABLE`, `ADD COLUMN` ou backfill), e as tabelas novas entram em migrations
`CREATE` separadas:
`20261204185925_create_holds`,
`20261204185950_create_idempotency_keys` e
`20261204185955_create_reserves` (que também cria `reserve_entries`). As
triggers ficam em `20261204192028_prevent_ledger_mutation`. O snapshot
consolidado final está em
`drizzle/20261204185955_create_reserves/snapshot.json`; valide a coerência com:

```bash
npx drizzle-kit check
# esperado: "Everything's fine"

npx drizzle-kit generate
# esperado: "No schema changes, nothing to migrate"
```

Em um ambiente de produção real, a evolução equivalente deve usar migrations
incrementais versionadas.

> Alternativa: use o `docker-compose.yml` do projeto subindo `postgres` +
> `nestjs` (`docker compose up -d --build`) e valide os endpoints manualmente. O
> serviço `nestjs` aplica as migrations no boot, mas não expõe o banco ao host
> nem inclui as dependências de teste na imagem de runtime.

## Fase 7 — filas e Redis

`test/phase7.e2e-spec.ts` roda no modo determinístico (`QUEUES_DRIVER=memory`):
os repositórios novos são doubles em memória, o relay é dirigido por
`ctx.outboxRelay.publishPendingBatch()` e os jobs do backend em memória são
despachados pelos handlers reais via `ctx.drainAll()`. DNS e transporte HTTP de
webhooks são doubles (`RecordingWebhookTransport`).

### Redis descartável

Para o modo real, suba também um Redis descartável na porta **6380** (sem senha
em teste local):

```bash
docker run -d --rm --name moeda-e2e-redis -p 6380:6379 redis:7-alpine
```

### Rodar contra PostgreSQL + Redis reais

Com `E2E_USE_REAL_DB=true` e `E2E_USE_REAL_REDIS=true`, os repositories não são
sobrescritos (as migrations rodam do zero) e `QUEUES_DRIVER=bullmq` faz os
workers reais consumirem as filas no Redis. Defina a conexão:

```powershell
$env:E2E_USE_REAL_DB = "true"
$env:E2E_USE_REAL_REDIS = "true"
$env:REDIS_HOST = "127.0.0.1"
$env:REDIS_PORT = "6380"
$env:DATABASE_URL = "postgresql://moeda_test:moeda_test@127.0.0.1:5433/moeda_test"
npm run test:e2e
```

O spec determinístico da Fase 7 é **skipped** nesse modo porque depende dos
doubles em memória e do backend `memory`; o modo real cobre o restante da suíte
(inclusive o fluxo de filas assíncrono dos handlers). O transporte de webhook
continua sendo um double para não abrir conexões externas durante os testes.
