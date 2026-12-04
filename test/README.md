# Testes — Moeda

## Comandos

| Comando | O que faz | Precisa de PostgreSQL? |
|---|---|---|
| `npm test` | Testes unitários (`src/**/*.spec.ts`) | Não |
| `npm run test:e2e` | Testes E2E (`test/**/*.e2e-spec.ts`) | Não (modo determinístico) |
| `npm run build` | Compila a aplicação | Não |

## Suíte E2E determinística (padrão)

A suíte sobe o `AppModule` real e mantém todo o pipeline HTTP sob teste:

- controllers, `ZodValidationPipe`, `ParseUUIDPipe`;
- `JwtAuthGuard` e `JwtModule` reais (token assinado/verificado de verdade);
- `AuthService`, `UsersService` e `AccountsService` reais, incluindo o mapeamento
  de `23505` para `ConflictException` e de `account.userId !== currentUserId`
  para `ForbiddenException`.

Apenas a camada de banco é substituída: `UsersRepository`, `AccountsRepository`
e `LedgerRepository` são trocados por implementações em memória em
`test/mocks/in-memory-repositories.ts`. Assim `npm run test:e2e` roda sem
Docker e sem PostgreSQL, de forma determinística, mantendo `LedgerService`,
`AccountsService` e as partidas dobradas reais sob teste.

`test/setup-e2e.ts` injeta um `JWT_SECRET` exclusivo de teste e um
`DATABASE_URL` fictício quando eles não existem. Nenhum segredo real do `.env`
é lido ou reproduzido nos testes.

### Cobertura

- `test/app.e2e-spec.ts` — `GET /`.
- `test/auth.e2e-spec.ts` — `POST /auth/register`, `POST /auth/login`,
  `accessToken`, ausência de `passwordHash`, `409`, `401`, `400`.
- `test/users.e2e-spec.ts` — CRUD de `/users`, UUIDs, `400`/`404`/`409`,
  ausência de `passwordHash`.
- `test/accounts.e2e-spec.ts` — rotas protegidas, `401` sem/inválido token,
  isolamento por `req.user.id`, `403` de ownership, `400` de UUID/schema,
  `404` de conta inexistente, criação/listagem/saldo, além do ledger de
  partidas dobradas: `credit`, `debit`, `transfer`, `hold`, `release` e
  `capture`, com exatamente 2 pernas equilibradas, limite de saldo
  disponível/`lockedBalance` e `403` de ownership.
- `test/accounts-concurrency.e2e-spec.ts` — concorrência real com
  `E2E_USE_REAL_DB=true` (débitos simultâneos e transferências cruzadas).

## Rodando a suíte E2E contra PostgreSQL real (Docker)

O `docker-compose.yml` principal **não publica** a porta `5432` no host. Para
testar a partir da máquina local, suba um PostgreSQL descartável com a porta
publicada. Use **5433** (e não 5432) para não colidir com um PostgreSQL nativo
já escutando na porta padrão do host:

```bash
docker run --rm -d --name moeda-e2e-postgres \
  -p 5433:5432 \
  -e POSTGRES_USER=moeda_test \
  -e POSTGRES_PASSWORD=moeda_test \
  -e POSTGRES_DB=moeda_test \
  postgres:16-alpine
```

`test/setup-e2e.ts` já usa `127.0.0.1:5433` como `DATABASE_URL` padrão no modo
real.

Aplique as migrations no banco de teste:

```bash
# PowerShell
$env:DATABASE_URL = 'postgresql://moeda_test:moeda_test@localhost:5433/moeda_test'
npx drizzle-kit migrate

# Bash
export DATABASE_URL='postgresql://moeda_test:moeda_test@localhost:5433/moeda_test'
npx drizzle-kit migrate
```

Rode a suíte com o modo real habilitado. Use `--runInBand` porque cada teste
trunca as tabelas antes de executar:

```bash
# PowerShell
$env:E2E_USE_REAL_DB = 'true'
$env:JWT_SECRET = 'test-only-jwt-secret'
npm run test:e2e -- --runInBand

# Bash
E2E_USE_REAL_DB=true JWT_SECRET=test-only-jwt-secret npm run test:e2e -- --runInBand
```

Com `E2E_USE_REAL_DB=true`, `test/mocks/test-app.ts` deixa de sobrescrever os
repositories e executa
`TRUNCATE TABLE ledger_postings, journal_entries, accounts, users CASCADE` após
o boot de cada aplicação de teste. Ao terminar, remova o container:

```bash
docker stop moeda-e2e-postgres
```

> Alternativa: use o `docker-compose.yml` do projeto subindo `postgres` + `nestjs`
> (`docker compose up -d --build`) e valide os endpoints manualmente. O serviço
> `nestjs` aplica as migrations no boot (`src/main.ts`), mas não expõe o banco ao
> host nem inclui as dependências de teste na imagem de runtime.
