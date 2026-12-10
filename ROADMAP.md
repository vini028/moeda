# Moeda — Roadmap de Aprendizagem e Implementação

## Visão Geral e Stack

**Objetivo do projeto:** Backend financeiro de stablecoin com consistência estrita, ledger imutável (partidas dobradas), idempotência total e processamento assíncrono de alta fiabilidade.

**Papel de cada tecnologia:**

| Tecnologia      | Papel na Stack                                                                                                                                                                                                                                   |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **NestJS**      | Framework aplicacional principal — módulos, controllers, services, pipes de validação, injeção de dependência, pipes HTTP. Usa `@nestjs/drizzle` para integração com Drizzle ORM.                                                                |
| **Drizzle ORM** | ORM headless-typesafe para PostgreSQL. Migrações versionadas via `drizzle-kit`. Schema definition em TypeScript sem migrations SQL manuais (embora SQLs existam como referência).                                                                |
| **PostgreSQL**  | Banco de dados relacional principal. Dados de contas, users, ledger/journal e idempotency keys. Consistência transacional garantida por ACID.                                                                                                    |
| **Nginx**       | Proxy reverso que expõe a aplicação ao exterior pela porta `8080` no host (→ porta `80` no container), encaminhando tráfego para o container NestJS na porta `3030`. Headers de segurança (`X-Real-IP`, `X-Forwarded-For`, `X-Forwarded-Proto`). |
| **Docker**      | Containerização completa — `docker-compose.yml` orquestra PostgreSQL, NestJS e Nginx. Todos os serviços com reinicialização `unless-stopped` e healthchecks.                                                                                     |
| **BullMQ**      | Fila de mensageria baseada em Redis para processamento assíncrono (mint, burn, reconciliation, webhooks/notifications). Retries com backoff exponencial, jobId determinístico e padrão Outbox.                                                   |

---

## Fase 1 — Ambiente e Rede Isolada (Concluída)

- [x] `docker-compose.yml` com serviços: PostgreSQL, NestJS (porta interna `3030`) e Nginx como proxy reverso
- [x] Nginx configurado como proxy reverso expondo apenas a porta `8080` no host → porta `80` no container
- [x] Variáveis de ambiente no `.env.example` (POSTGRES_USER, POSTGRES_PASSWORD, POSTGRES_DB, POSTGRES_PORT, NGINX_PORT, JWT_SECRET, DATABASE_URL)
- [x] Dockerfile para build da aplicação NestJS
- [x] `nginx.conf` com headers de proxy (`X-Real-IP`, `X-Forwarded-For`, `X-Forwarded-Proto`)
- [x] Camada de borda documentada ponta a ponta em [README — Nginx](README.md#nginx--camada-de-borda): papel, fluxo do `auth_request`, tabela de regras, rotas protegidas nas duas camadas e checklist de novas rotas
- [x] `scripts/check-edge.sh` para verificar status esperados da borda (`401`/`403`/`2xx`, variações de path e bloqueio de `/internal/`)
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
- [x] **Verificação de _ownership_ da conta** (`ForbiddenException` quando `account.userId !== currentUserId`), com `404` para conta inexistente
- [x] Testes automatizados passando: `npm run build`, `npm run lint`, `npm test` e `npm run test:e2e` (determinístico e contra PostgreSQL real)
- [x] Suíte E2E determinística sem PostgreSQL por padrão: sobe o `AppModule` real (controllers, pipes, guards, JWT e services) e substitui apenas `UsersRepository`/`AccountsRepository`/`LedgerRepository` por doubles em memória; `E2E_USE_REAL_DB=true` permite rodar contra um PostgreSQL real
- [x] **Resolvida na Fase 5.1:** `/users` passou a exigir autenticação, com `GET /users` restrito a `admin`, leitura/edição do próprio usuário para `client` e alteração de status apenas por `admin`

---

## Fase 4 — Transações Atômicas e Concorrência (Concluída)

- [x] `db.transaction(...)` do Drizzle para agrupar operações críticas de crédito/débito
- [x] `SELECT ... FOR UPDATE` nas linhas de `accounts` para impedir _race conditions_ e saldos negativos
- [x] Bloqueio de saldo negativo em crédito, débito e transferências — regra de negócio aplicada no service
- [x] Cobertura de testes para cenários de concorrência (múltiplas requisições simultâneas)

**Entregas da Fase 4:**

- DTOs Zod para crédito, débito e transferência (`balance-operation.dto.ts` e `transfer-account.dto.ts`), com validação de decimal positivo (até 28 dígitos inteiros e 8 casas), UUID da conta de destino e descrição opcional. _(O `balance-operation.dto.ts` e as operações de crédito/débito foram substituídos na Fase 6 por `mint`/`burn` e por `common/validation/amount.schema.ts`.)_
- Aritmética decimal exata compatível com `numeric(36,8)`: `decimal-amount.util.ts` converte valores para `BigInt` escalonado (8 casas), evitando imprecisão de ponto flutuante em saldos e transferências.
- `AccountsService.credit`, `debit` e `transfer` executados dentro de `db.transaction(...)`, lendo as contas com `SELECT ... FOR UPDATE` via `findByIdForUpdate()` e gravando o novo saldo com `updateBalance()` na mesma transação.
- Transferências bloqueiam as duas contas em **ordem determinística de UUID** (`sort()`), reduzindo o risco de deadlock em operações cruzadas (A → B e B → A).
- Bloqueio de saldo negativo em todas as operações: crédito/débito rejeitam valores não positivos, débito e transferência rejeitam saldo insuficiente, contas inativas e moedas incompatíveis; ownership é verificado na conta de origem.
- Endpoints autenticados `POST /accounts/:id/credit`, `POST /accounts/:id/debit` e `POST /accounts/:id/transfer`. _(Crédito/débito foram removidos na Fase 6; a transferência permanece, agora idempotente.)_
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

## Fase 6 — Idempotência, Lastro e Fluxos de Mint/Burn (Concluída)

Esta fase estendeu a base sem reescrever as fases anteriores. Assim como na Fase 5.1, o banco é recriado do zero no boot, então as migrations existentes foram editadas **in place** e as tabelas novas entraram em migrations `CREATE` separadas — sem `ALTER TABLE`, `ADD COLUMN` ou backfill.

### Idempotência atômica

- [x] Tabela `idempotency_keys` com `scope`, `key`, `request_hash`, `response_status`, `response_body`, `created_at` e `expires_at`, com unique `(scope, key)`
- [x] `IdempotencyService.run()` executa a chave e o trabalho de negócio na **mesma transação**: sem estado "em processamento" e sem cache de falha
- [x] Concorrência serializada pelo unique `(scope, key)`; a segunda requisição aguarda e lê a resposta gravada
- [x] Replay devolve corpo/status originais e `Idempotent-Replayed: true`; payload diferente responde `422` com `"Idempotency-Key reutilizada com um payload diferente"`
- [x] Cabeçalho obrigatório; ausência/formato inválido responde `400` com `"Cabeçalho Idempotency-Key obrigatório"`
- [x] TTL de 24h e purga diária às 03:30 (`IdempotencyCleanupScheduler`)

### Reservas/lastro

- [x] Tabelas `reserves` (saldo por moeda) e `reserve_entries` (depósitos/retiradas auditáveis), com triggers de imutabilidade
- [x] `POST /reserves/:currency/deposits` e `POST /reserves/:currency/withdrawals` (admin, idempotentes)
- [x] `GET /reserves/:currency` retorna `reserveBalance`, `netIssuance` e `availableBacking`
- [x] `netIssuance` é o espelho do passivo da conta `SYSTEM`; retirada limitada a `reserveBalance - netIssuance`

### Mint/Burn

- [x] `POST /issuance/mint` e `POST /issuance/burn` (admin, idempotentes), substituindo `credit`/`debit`
- [x] Mint exige `netIssuance + valor <= reserves.balance` (`409 "Lastro insuficiente para a emissão"`)
- [x] Burn limitado ao saldo disponível da conta e não exige lastro extra
- [x] A moeda é sempre derivada da conta, nunca do corpo da requisição
- [x] `journal_entries.type` ganhou `mint` e `burn`, com `reference`, `idempotency_key` e `hold_id`

### Holds

- [x] Tabela `holds` com `amount`, `released_amount`, `captured_amount`, `status` e `created_by`
- [x] `POST /accounts/:id/holds`, `POST /holds/:id/release`, `POST /holds/:id/capture`, `GET /holds/:id` e `GET /accounts/:id/holds` (admin, idempotentes)
- [x] Release/capture aceitam valor parcial e encerram o hold quando o restante chega a zero
- [x] `create` exige conta `USER` `ACTIVE`; `release`/`capture` aceitam `ACTIVE` ou `INACTIVE` para não deixar saldo bloqueado preso após a desativação do usuário
- [x] Todo lançamento de hold/release/capture grava `hold_id`; invariante `locked_balance = Σ(amount − released − captured)` para holds `ACTIVE`

### Concorrência, auditoria e integridade

- [x] Ordem global de locks: `idempotency_keys` → `reserves` → `holds` → contas por UUID crescente (`ORDER BY id FOR UPDATE`), documentada no código e no README
- [x] Auditoria estendida com `reserve_mismatch`, `reserve_shortfall` e `locked_mismatch`, além das violações anteriores
- [x] `CHECK` de `SYSTEM balance <= 0` e triggers de imutabilidade cobrindo `reserve_entries`
- [x] `drizzle/20261204185925_create_holds/`, `drizzle/20261204185950_create_idempotency_keys/` e `drizzle/20261204185955_create_reserves/` criadas do zero; `drizzle-kit check` retorna “Everything's fine” e `drizzle-kit generate` retorna “No schema changes”

### Configuração e borda

- [x] `.env.example` e `docker-compose.yml` com defaults `moeda_*`, healthcheck no NestJS e `service_healthy` encadeado até o Nginx
- [x] `nginx.conf` com `server_tokens off`, `client_max_body_size 1m`, `X-Forwarded-For $remote_addr` e `auth_request` nas rotas administrativas (incluindo `/issuance`, `/reserves`, `/holds` e `/ledger/audit`)
- [x] Endpoint dedicado `GET /internal/auth/admin` (`JwtAuthGuard` + `RolesGuard` + `@Roles('admin')`, `204`, `@SkipThrottle()`) usado pelo `auth_request`; `/internal/` externo responde `404`
- [x] `merge_slashes on`, regex ancorada/case-insensitive e `error_page` convertendo falhas do subrequest em `503`; verificação por `scripts/check-edge.sh`
- [x] Testes: `npm run build`, `npm run lint`, `npm test` (19 suítes / 204 testes) e `npm run test:e2e` (determinístico: 137 passam / 3 `skipped`; PostgreSQL real na 5433: 140/140)

---

## Fase 7 — Filas Assíncronas com BullMQ

- [x] **Redis** `redis:7-alpine` no `docker-compose.yml` (rede interna, sem porta no host, `--appendonly yes`, senha `REDIS_PASSWORD`, healthcheck); `nestjs` depende com `service_healthy`. Variáveis `REDIS_HOST`/`REDIS_PORT`/`REDIS_PASSWORD` via `requireEnv` (driver `bullmq`); defaults `moeda_*` no `.env.example`
- [x] Filas separadas (`QUEUES_DRIVER=bullmq|memory`): `mint-settlement` (5×2s, conc. 5), `burn-payout` (8×5s, conc. 1), `reconciliation` (3×10s), `webhooks-notifications` (10×3s), `maintenance` (3×10s); `removeOnComplete {age:86400,count:1000}`, `removeOnFail:false`. **Escolha:** `bullmq` direto + `ioredis` em `QueuesModule` (workers/producer fecham em `onApplicationShutdown`) — `@nestjs/bullmq` é compatível, mas o acesso direto simplifica o driver `memory` determinístico dos testes
- [x] Retries com backoff exponencial e `jobId` determinístico `sha256(queue|eventType|aggregateId|dedupeKey)` em hex puro (BullMQ rejeita `:`)
- [x] **Outbox transacional** (`outbox_events`, migration CREATE-only `20261209142222_phase7_async_queues`): evento gravado no mesmo `work(tx)` (`mint.completed`, `burn.completed`, `transfer.completed`, `hold.created/released/captured`, `payout.completed`, `settlement.failed`, `reconciliation.failed`, `user.deletion_requested`); relay reivindica com `FOR UPDATE SKIP LOCKED`, `jobId` determinístico, backoff até 10 tentativas → `FAILED`
- [x] **Settlements**: mint/burn criam `settlements(PENDING)` + evento na mesma transação; `MintSettlementHandler`/`BurnPayoutHandler` finos via processors; gateways são interfaces com fake (`GATEWAY_MODE=fake`); burn só retira lastro **após** payout confirmado, uma vez (`Idempotency` `payout-<settlementId>`, ator = primeiro admin ativo)
- [x] **Reconciliação** diária por moeda/dia (`reconciliation-daily-<currency>`, `0 4 * * *` via scheduler BullMQ; guard `hasRunForDay`); violação grava `reconciliation.failed` na outbox
- [x] **Webhooks** assinados (`X-Moeda-Signature: t=…,v1=HMAC-SHA256(secret,"<ts>.<body>")`), 2xx entrega, 4xx (exceto 408/429) permanente, **3xx falha permanente** (`last_error = 'Redirecionamento não permitido'`), 5xx/timeout retry; **SSRF com IP fixado na conexão** (`undici` `Agent.connect.lookup` re-resolve e rejeita IP privado, conectando exatamente ao IP validado), `https` salvo `WEBHOOKS_ALLOW_INSECURE=true`, segredo só no `POST`
- [x] **Notificações** do próprio usuário (`GET /notifications` e alias `/users/me/notifications`, `PATCH …/:id/read`, outra pessoa → 404); rotas administrativas novas no NestJS, `nginx.conf` (`auth_request`: `/queues`, `/settlements`, `/reconciliation`, `/webhooks`), `scripts/check-edge.sh` e seção Nginx do README
- [x] **Manutenção via BullMQ**: `purge-user-deletions` (03:00) e `purge-idempotency-keys` (03:30); removidos `@Cron`/`ScheduleModule`/`@nestjs/schedule`
- [x] Testes: `npm test` (**37 suítes / 314 testes**) e `npm run test:e2e` determinístico (11 suítes passam / 1 skipped; 145 passam / 3 skipped). Specs novos por assunto: `src/outbox/outbox-relay.service.spec.ts`, `src/settlements/handlers/*.spec.ts` e `settlements.service.spec.ts`, `src/reconciliation/reconciliation.service.spec.ts` e `handlers/reconciliation.handler.spec.ts`, `src/webhooks/{signature,webhooks.service}.spec.ts`, `handlers/*.spec.ts`, `ssrf/webhook-url.validator.spec.ts`, `transport/webhook.transport.spec.ts`, `src/notifications/notifications.service.spec.ts`, `src/queues/*.spec.ts`, `src/maintenance/handlers/*.spec.ts` e `test/phase7.e2e-spec.ts`
- [ ] Depois: DLQ dedicada, painel de filas, gateways reais (hoje fakes atrás de interface) e publicação do relay fora da transação (estado `PUBLISHING`)

---

**Documento gerado em:** 2026-12-03
**Última atualização:** 2026-12-09

Este roadmap reflete fielmente o estado atual dos arquivos encontrados no repositório, marcando como concluído (`[x]`) tudo que já existe implementado e documentando as fases futuras de aprendizagem e implementação gradual.
