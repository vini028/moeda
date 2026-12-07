# Stabecoin — Roadmap de Aprendizagem e Implementação

## Visão Geral e Stack

**Objetivo do projeto:** Backend financeiro de stablecoin com consistência estrita, ledger imutável (partidas dobradas), idempotência total e processamento assíncrono de alta fiabilidade.

**Papel de cada tecnologia:**

| Tecnologia | Papel na Stack |
|------------|----------------|
| **NestJS** | Framework aplicacional principal — módulos, controllers, services, pipes de validação, injeção de dependência, pipes HTTP. Usa `@nestjs/drizzle` para integração com Drizzle ORM. |
| **Drizzle ORM** | ORM headless-typesafe para PostgreSQL. Migrações versionadas via `drizzle-kit`. Schema definition em TypeScript sem migrations SQL manuais (embora SQLs existam como referência). |
| **PostgreSQL** | Banco de dados relacional principal. Dados de contas, users, ledger/journal e idempotency keys. Consistência transacional garantida por ACID. |
| **Nginx** | Proxy reverso que expõe a aplicação ao exterior pela porta `8080` no host (→ porta `80` no container), encaminhando tráfego para o container NestJS na porta `3030`. Headers de segurança (`X-Real-IP`, `X-Forwarded-For`, `X-Forwarded-Proto`). |
| **Docker** | Containerização completa — `docker-compose.yml` orquestra PostgreSQL, NestJS e Nginx. Todos os serviços com reinicialização `unless-stopped` e healthchecks. |
| **BullMQ** | Fila de mensageria baseada em Redis para processamento assíncrono (mint, burn, reconciliation, webhooks/notifications). Retries com backoff exponencial, jobId determinístico e padrão Outbox. |

---

## Fase 1 — Ambiente e Rede Isolada (Concluída)

- [x] `docker-compose.yml` com serviços: PostgreSQL, NestJS (porta interna `3030`) e Nginx como proxy reverso
- [x] Nginx configurado como proxy reverso expondo apenas a porta `8080` no host → porta `80` no container
- [x] Variáveis de ambiente no `.env.example` (POSTGRES_USER, POSTGRES_PASSWORD, POSTGRES_DB, POSTGRES_PORT, NGINX_PORT, JWT_SECRET, DATABASE_URL)
- [x] Dockerfile para build da aplicação NestJS
- [x] `nginx.conf` com headers de proxy (`X-Real-IP`, `X-Forwarded-For`, `X-Forwarded-Proto`)
- [x] Services com `restart: unless-stopped` e healthchecks

---

## Fase 2 — Fundamentos NestJS + Drizzle e CRUD de Usuários (Concluída)

- [x] `@nestjs/drizzle` configurado no `AppModule` via `DrizzleModule.forRoot()`
- [x] `drizzle-kit` instalado e migrations geradas no diretório `drizzle/` (formato atual: uma pasta por migration com `migration.sql` + `snapshot.json`)
- [x] Migrations de `users` e `accounts` geradas com IDs `uuid` (`gen_random_uuid()`) e aplicadas no boot da aplicação por `migrate()` em `src/main.ts`
- [x] Schema `users` no Drizzle com `id` (`uuid`, PK), `name` (`varchar(255)`), `email` (`varchar(255)`, unique), `passwordHash` (`password_hash`), `createdAt`
- [x] Schema `accounts` no Drizzle com `id` (`uuid`, PK), `userId` (`uuid`, FK para `users` com `onDelete: 'restrict'`), `numeric(36,8)`, `currency`, `status`, `balance`, `createdAt`, `updatedAt`
- [x] `UsersModule` criado e importado no `AppModule`, com `UsersRepository` injetável e exportado
- [x] `UsersRepository` centraliza o acesso ao banco e expõe apenas `publicUserColumns` (sem `passwordHash`) em `findAll`, `findById`, `create` e `update`; `findByEmailWithHash` é usado somente no login
- [x] `UsersController` com endpoints: `POST /users`, `GET /users`, `GET /users/:id`, `PATCH /users/:id`, `DELETE /users/:id`, com `ParseUUIDPipe` nos `:id` e validação Zod dos bodies
- [x] `UsersService` com `findAll`, `findOne`, `create`, `update`, `remove` (hash de senha com `bcrypt`, `NotFound` e mapeamento de `23505` para `ConflictException`)
- [x] **Autenticação de usuários com hash de senha (`bcrypt`)**, cadastro/login e emissão/validação de JWT (`AuthModule` / `AuthService` / `AuthController` / `JwtAuthGuard`), garantindo que `passwordHash` não seja exposto nas respostas (via `publicUserColumns` no repository)

---

## Fase 3 — Contas, Validações e Autenticação de Rotas via Guard (Concluída)

- [x] `accounts.schema.ts` com chave estrangeira para `users` (`uuid`, `onDelete: 'restrict'`) e `numeric(36, 8)`
- [x] Migration de `accounts` com FK para `users` (UUIDs)
- [x] `AccountsModule` criado e importado no `AppModule`, com `AccountsRepository` injetável e exportado
- [x] `AccountsController` com endpoints: `POST /accounts`, `GET /accounts`, `GET /accounts/:id`, `GET /accounts/:id/balance`, todos protegidos por `JwtAuthGuard`
- [x] `AccountsService` com `create`, `findMine`, `findOneForUser` e `getBalanceForUser`; a identidade vem de `req.user.id` (nunca do body) e a listagem é escopada ao usuário autenticado
- [x] **Validação de DTOs com Zod** (`ZodValidationPipe` nos controllers de `auth`, `users` e `accounts`), tratamento de duplicidade (`ConflictException` para violação `23505`), `ParseUUIDPipe` nos parâmetros de rota
- [x] **Verificação de *ownership* da conta** (`ForbiddenException` quando `account.userId !== currentUserId`), com `404` para conta inexistente
- [x] Testes automatizados passando: `npm run build`, `npm run lint`, `npm test` e `npm run test:e2e` (determinístico e contra PostgreSQL real)
- [x] Suíte E2E determinística sem PostgreSQL por padrão: sobe o `AppModule` real (controllers, pipes, guards, JWT e services) e substitui apenas `UsersRepository`/`AccountsRepository`/`LedgerRepository` por doubles em memória; `E2E_USE_REAL_DB=true` permite rodar contra um PostgreSQL real
- [x] **Resolvida na Fase 5.1:** `/users` passou a exigir autenticação, com `GET /users` restrito a `admin`, leitura/edição do próprio usuário para `client` e alteração de status apenas por `admin`

---

## Fase 4 — Transações Atômicas e Concorrência (Concluída)

- [x] `db.transaction(...)` do Drizzle para agrupar operações críticas de crédito/débito
- [x] `SELECT ... FOR UPDATE` nas linhas de `accounts` para impedir *race conditions* e saldos negativos
- [x] Bloqueio de saldo negativo em crédito, débito e transferências — regra de negócio aplicada no service
- [x] Cobertura de testes para cenários de concorrência (múltiplas requisições simultâneas)

**Entregas da Fase 4:**

- DTOs Zod para crédito, débito e transferência (`balance-operation.dto.ts` e `transfer-account.dto.ts`), com validação de decimal positivo (até 28 dígitos inteiros e 8 casas), UUID da conta de destino e descrição opcional.
- Aritmética decimal exata compatível com `numeric(36,8)`: `decimal-amount.util.ts` converte valores para `BigInt` escalonado (8 casas), evitando imprecisão de ponto flutuante em saldos e transferências.
- `AccountsService.credit`, `debit` e `transfer` executados dentro de `db.transaction(...)`, lendo as contas com `SELECT ... FOR UPDATE` via `findByIdForUpdate()` e gravando o novo saldo com `updateBalance()` na mesma transação.
- Transferências bloqueiam as duas contas em **ordem determinística de UUID** (`sort()`), reduzindo o risco de deadlock em operações cruzadas (A → B e B → A).
- Bloqueio de saldo negativo em todas as operações: crédito/débito rejeitam valores não positivos, débito e transferência rejeitam saldo insuficiente, contas inativas e moedas incompatíveis; ownership é verificado na conta de origem.
- Endpoints autenticados `POST /accounts/:id/credit`, `POST /accounts/:id/debit` e `POST /accounts/:id/transfer`.
- Testes unitários de crédito/débito/transferência e concorrência (`accounts.service.concurrency.spec.ts`), incluindo débitos simultâneos e transferências cruzadas; testes E2E de concorrência contra PostgreSQL real (`test/accounts-concurrency.e2e-spec.ts`), com `E2E_USE_REAL_DB=true` e PostgreSQL isolado na porta `5433`.

---

## Fase 5 — Ledger Imutável (Partidas Dobradas) (Concluída)

- [x] Tabela `journal_entries`: `id`, `description`, `type` (`credit`/`debit`/`transfer`/`hold`/`release`/`capture`), `created_at`
- [x] Tabela `ledger_postings`: `id`, `account_id` (FK), `journal_entry_id` (FK), `amount` `numeric(36,8)`, `type` (`debit`/`credit`), `created_at`
- [x] Trilha de auditoria completa: `credit`, `debit`, `transfer`, `hold`, `release` e `capture` gravam `journal_entries` + 2 pernas balanceadas em `ledger_postings` na mesma transação
- [x] Separação de saldo disponível vs. bloqueado (`hold`/`escrow`): `accounts.locked_balance` + contas internas `SYSTEM`/`ESCROW` por moeda
- [x] Contas internas determinísticas por moeda (`SYSTEM` para tesouraria/emissão e `ESCROW` para custódia), criadas com `ON CONFLICT DO NOTHING` dentro da transação e bloqueadas com `SELECT ... FOR UPDATE` em ordem de UUID
- [x] `CHECK` constraints para tipos de lançamento e valores positivos em `ledger_postings`
- [x] Migration dedicada `drizzle/20261204192028_prevent_ledger_mutation/` criando a função `prevent_ledger_mutation()` e as triggers `BEFORE UPDATE OR DELETE` `journal_entries_immutable` e `ledger_postings_immutable`, impedindo alteração/exclusão de registros históricos no PostgreSQL
- [x] `src/db/schema/index.ts` reexportando todos os schemas
- [x] Testes unitários de `LedgerService`/`AccountsService` (partidas dobradas, saldo disponível vs. `lockedBalance`, rollback, concorrência) e E2E cobrindo `credit`, `debit`, `transfer`, `hold`, `release` e `capture`
- [x] Validação em PostgreSQL real descartável na porta `5433`: migrations aplicadas, constraints/triggers verificadas e `59/59` testes E2E aprovados

**Entregas da Fase 5:**

- Migrations `drizzle/20261204185919_create_accounts_table/`, `drizzle/20261204185930_create_journal_entries/` e `drizzle/20261204185942_create_ledger_postings/` criando cada tabela em uma migration separada, com FKs inline e sem `ALTER`; a de accounts inclui `accounts.type`, `user_id` opcional para contas internas, índices únicos parciais por moeda e `CHECK` constraints.
- Migration `drizzle/20261204192028_prevent_ledger_mutation/` adicionando a função `prevent_ledger_mutation()` e as triggers `journal_entries_immutable` e `ledger_postings_immutable`.
- `AccountsRepository.ensureInternalAccount()` garante as contas `SYSTEM`/`ESCROW` por moeda na mesma transação; `lockAccounts()` bloqueia todas as contas envolvidas em ordem determinística por UUID.
- `AccountsService` agora registra partidas dobradas em todas as operações: `credit` (débito sistema / crédito usuário), `debit` (débito usuário / crédito sistema), `transfer` (débito origem / crédito destino), `hold` (débito usuário / crédito escrow), `release` (débito escrow / crédito usuário) e `capture` (débito escrow / crédito sistema).
- Falhas de validação ou do ledger revertem toda a transação (`db.transaction`), incluindo criação das contas internas e atualização de saldos.
- Suíte determinística sem PostgreSQL substitui `UsersRepository`, `AccountsRepository` e `LedgerRepository` por doubles em memória; `E2E_USE_REAL_DB=true` valida o caminho PostgreSQL real.

---

## Fase 5.1 — Segurança, Papéis e Integridade de Dados (Concluída)

Esta fase endureceu a base existente sem reescrever a aplicação. O banco é
recriado do zero a cada boot (`migrate()` em `src/main.ts`), então as migrations
existentes foram editadas **in place**: não há migrations incrementais nem
`ALTER TABLE`/`ADD COLUMN`/backfill. Em produção, o mesmo conjunto de regras
deveria ser aplicado por migrations incrementais versionadas.

### Papéis, status e autenticação

- [x] Papéis `admin` e `client` (`users.role`) com `CHECK` constraint; `POST /auth/register` sempre cria `client`
- [x] Seed idempotente do primeiro administrador a partir de `ADMIN_EMAIL`/`ADMIN_PASSWORD` no boot (`AdminSeedService`)
- [x] Status `ACTIVE`, `DISABLED`, `PENDING_DELETION`, `DELETED` com `CHECK` constraint
- [x] Login bloqueado com `403` para usuário não `ACTIVE`; `JwtAuthGuard` recarrega o usuário do banco a cada requisição, então tokens já emitidos deixam de funcionar imediatamente
- [x] `RolesGuard` + decorator `@Roles(...)` aplicados em `/users` e nas operações administrativas de `/accounts`
- [x] Exclusão lógica com carência de 30 dias: `POST /users/me/deletion` agenda a exclusão apenas com saldo zerado, desativa as contas na mesma transação e um job diário (`UserDeletionScheduler`, 03:00) **anonimiza** o registro após o prazo (`Usuário removido`, e-mail `deleted+<uuid>@moeda.invalid`, hash de senha inutilizável, status `DELETED`) sem executar `DELETE` em `users`
- [x] Reativação por `admin` (`PATCH /users/:id` com `status: ACTIVE`) limpa o agendamento e devolve as contas para `ACTIVE`

### Autorização de contas

- [x] `credit`, `debit`, `hold`, `release` e `capture` são exclusivos de `admin` até a Fase 6
- [x] `client` pode criar/listar/ler as próprias contas e transferir a partir delas; acesso a conta alheia responde `404` (sem enumeração)
- [x] Contas internas (`SYSTEM`/`ESCROW`) não podem ser lidas como conta de usuário (`400`)
- [x] Resumo administrativo `GET /accounts/system/:currency/summary` com saldo do `SYSTEM` e emissão líquida
- [x] Auditoria de invariantes do ledger (`LedgerAuditService` + `LedgerAuditRepository`) com verificação em `BigInt` escalado (`global_balance`, `account_mismatch`, `unbalanced_entry`, `insufficient_legs`, `mixed_currency`) e rota exclusiva de `admin` `GET /ledger/audit/:currency`

### Integridade no PostgreSQL

- [x] `CHECK` constraints derivadas dos schemas Drizzle: papéis, status, moeda `^[A-Z0-9]{2,16}$`, saldos não negativos para `USER`/`ESCROW`, `locked_balance <= balance` e contas internas sem bloqueio
- [x] `journal_entries.created_by` (FK para `users`, `ON DELETE RESTRICT`) para auditoria do ator
- [x] Triggers de imutabilidade agora cobrem `UPDATE`, `DELETE` **e `TRUNCATE`** em `journal_entries`/`ledger_postings`
- [x] Constraint trigger diferida validando, no commit, que cada lançamento tem ao menos 2 pernas, débitos = créditos e uma única moeda
- [x] Tipos de data/hora migrados para `timestamptz`
- [x] Mapeamento central de erros PostgreSQL (`23505`, `23503`, `22003`, `23514`, `40001`, `40P01`) para exceções HTTP em português

### Infraestrutura e testes

- [x] `helmet`, confiança em proxy (`trust proxy`) e validação de `JWT_SECRET` na inicialização
- [x] Rate limiting global (`ThrottlerModule`) e limite de 5/min em `POST /auth/register` e `POST /auth/login`
- [x] Testes unitários atualizados/novos: `users`, `accounts`, `auth`, `ledger`, `jwt-auth.guard`, `roles.guard`, `pg-error.util` e schemas de DTO
- [x] Testes E2E atualizados/novos: papéis, isolamento entre usuários, agendamento/reativação/purga de exclusão, operações administrativas, validação de descrição obrigatória e triggers reais de ledger
- [x] Validação final contra PostgreSQL real descartável na porta `5433`: migrations aplicadas do zero, `npm run build`, `npm run lint`, `npm test` e `npm run test:e2e` aprovados

**Ressalvas documentadas:**

- O snapshot do Drizzle foi consolidado na última migration existente para refletir o schema final; `npx drizzle-kit check` retorna “Everything's fine” e `npx drizzle-kit generate` retorna “No schema changes”.

---

## Fase 6 — Idempotência e Fluxos de Mint/Burn

- [ ] Tabela `idempotency_keys`: `key` (unique), `result`, `created_at`, `expires_at`
- [ ] Controle de reservas/lastro: garantir que cada token STBC emitido tem lastro real no PostgreSQL
- [ ] Regras de `mint`: validar lastro, registrar no ledger, atualizar saldo da conta
- [ ] Regras de `burn`: verificar idempotência, deduzir do saldo, liberar lastro, registrar no ledger

---

## Fase 7 — Filas Assíncronas com BullMQ

- [ ] **Redis** adicionado ao `docker-compose.yml` como serviço dependente do NestJS
- [ ] Filas separadas criadas:
  - `mint-settlement` — processamento de novos mintes
  - `burn-payout` — processamento de queimas
  - `reconciliation` — conciliação diária entre ledger e saldos
  - `webhooks-notifications` — envio de webhooks e notificações ao usuário
- [ ] Retries com backoff exponencial na BullMQ
- [ ] `jobId` determinístico (hash dos parâmetros da requisição) para evitar duplicação de processamento
- [ ] Padrão **Outbox**: tabela de eventos a serem publicados após a confirmação da transação bancária

---

**Documento gerado em:** 2026-12-03
**Última atualização:** 2026-12-07

Este roadmap reflete fielmente o estado atual dos arquivos encontrados no repositório, marcando como concluído (`[x]`) tudo que já existe implementado e documentando as fases futuras de aprendizagem e implementação gradual.
