# Moeda

## Visão Geral

**Moeda** é um backend financeiro para stablecoin focado em consistência transacional estrita, ledger imutável de partidas dobradas, controle de acesso por papéis (`admin` / `client`) e garantias ACID do PostgreSQL.

A aplicação expõe uma API REST autenticada via JWT para gestão de usuários, contas e operações financeiras, com proxy reverso Nginx isolando o backend em rede Docker interna. Todas as operações de banco de dados são tratadas via Drizzle ORM com schemas versionados e migrations aplicadas automaticamente no boot.

---

## Stack e Arquitetura

| Tecnologia      | Papel na Stack                                                                                                                                                                                                                                                                                                                            |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **NestJS**      | Framework aplicacional principal — módulos, controllers, services, guards (`JwtAuthGuard`, `RolesGuard`), rate limiting (`ThrottlerModule`), filas BullMQ (`QueuesModule`) e `@nestjs/drizzle`.                                                                                                                                           |
| **Drizzle ORM** | ORM headless-typesafe para PostgreSQL com schemas em TypeScript e migrations versionadas via `drizzle-kit`.                                                                                                                                                                                                                               |
| **PostgreSQL**  | Banco de dados relacional principal. Contas, usuários, `journal_entries`, `ledger_postings`, `holds`, `reserves`, `reserve_entries`, `idempotency_keys`, constraints de integridade e triggers de imutabilidade.                                                                                                                          |
| **Nginx**       | Proxy reverso que expõe a aplicação pela porta `8080` no host (→ `80` no container), encaminhando tráfego para o container NestJS na porta `3030` com headers `X-Real-IP`, `X-Forwarded-For` e `X-Forwarded-Proto`. Também barra cedo as rotas administrativas, desliga o banner de versão (`server_tokens off`) e limita o corpo a `1m`. |
| **Docker**      | Containerização completa — `docker-compose.yml` orquestra PostgreSQL, NestJS e Nginx com `restart: unless-stopped` e healthchecks encadeados (`postgres` → `nestjs` → `nginx` via `condition: service_healthy`).                                                                                                                          |
| **BullMQ**      | Fila de mensageria baseada em Redis (Fase 7): `mint-settlement`, `burn-payout`, `reconciliation`, `webhooks-notifications`, `maintenance`, com padrão Outbox transacional.                                                                                                                                                                |
| **Redis**       | `redis:7-alpine` interno (sem porta publicada), `--appendonly yes`, senha via `REDIS_PASSWORD`, healthcheck.                                                                                                                                                                                                                              |

### Diagrama de Fluxo

```
Cliente
  │
  ▼
Nginx (porta 8080 no host)
  │
  ▼
NestJS (porta 3030 interno, rede Docker)
  │
  ▼
PostgreSQL (porta 5432 interno, rede Docker — não exposta ao host)
```

---

## Estrutura de Pastas

```
moeda/
├── src/
│   ├── auth/            ← registro, login e emissão de JWT
│   ├── users/           ← gestão de usuários, seed de admin e purga/anonimização agendada
│   ├── accounts/        ← contas, saldos, transferências e aritmética decimal
│   ├── issuance/        ← mint/burn com lastro e idempotência
│   ├── reserves/        ← reservas/lastro por moeda (depósitos e retiradas)
│   ├── holds/           ← ciclo de vida de holds (create/release/capture)
│   ├── ledger/          ← registro de partidas dobradas e auditoria de invariantes
│   ├── guard/           ← JwtAuthGuard, RolesGuard, @Roles e configuração do JWT
│   ├── common/          ← ZodValidationPipe, schemas compartilhados, idempotência e mapeamento de erros PostgreSQL
│   ├── config/          ← leitura e validação fail-fast de variáveis de ambiente
│   ├── db/
│   │   └── schema/      ← schemas Drizzle (users, accounts, journal-entries, ledger-postings, holds, reserves, reserve-entries, idempotency-keys)
│   ├── app.module.ts    ← root module (DrizzleModule, ThrottlerModule e módulos de domínio)
│   └── main.ts          ← bootstrap (helmet, trust proxy, migrate() e listen)
├── test/                ← suíte E2E determinística (in-memory) e contra PostgreSQL real
├── drizzle/             ← migrations geradas pelo drizzle-kit + triggers SQL
├── drizzle.config.ts    ← configuração do drizzle-kit
├── docker-compose.yml   ← orquestração de PostgreSQL, NestJS e Nginx
├── nginx.conf         ← configuração do proxy reverso
├── Dockerfile         ← build multi-stage (check de migrations + build NestJS + runtime)
├── .env.example       ← variáveis de ambiente necessárias
└── ROADMAP.md         ← roadmap detalhado de fases do projeto
```

---

## Pré-requisitos e Configuração (`.env`)

### Variáveis de Ambiente

Copie `.env.example` para `.env` e ajuste os segredos antes de subir os containers:

| Variável                                       | Padrão / Exemplo                                              | Descrição                                                                          |
| ---------------------------------------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `POSTGRES_USER`                                | `moeda_user`                                                  | Usuário do PostgreSQL                                                              |
| `POSTGRES_PASSWORD`                            | `moeda_pass`                                                  | Senha do PostgreSQL                                                                |
| `POSTGRES_DB`                                  | `moeda_dev`                                                   | Nome do banco de dados                                                             |
| `POSTGRES_PORT`                                | `5432`                                                        | Porta do PostgreSQL (uso local/interno)                                            |
| `NGINX_PORT`                                   | `8080`                                                        | Porta exposta pelo Nginx no host                                                   |
| `JWT_SECRET`                                   | _(obrigatório)_                                               | Segredo de assinatura/verificação dos tokens JWT                                   |
| `DATABASE_URL`                                 | `postgresql://moeda_user:moeda_pass@localhost:5432/moeda_dev` | URL de conexão usada localmente e pelo `drizzle-kit`                               |
| `ADMIN_EMAIL`                                  | `admin@moeda.local`                                           | E-mail do administrador inicial criado de forma idempotente no boot                |
| `ADMIN_PASSWORD`                               | _(opcional no boot)_                                          | Senha do administrador inicial (se ausente, nenhum admin é criado automaticamente) |
| `REDIS_HOST` / `REDIS_PORT` / `REDIS_PASSWORD` | `redis` / `6379` / `moeda_redis_pass`                         | Conexão BullMQ (`requireEnv` no boot com driver `bullmq`)                          |
| `QUEUES_DRIVER`                                | `bullmq` (`memory` em testes)                                 | Driver real ou em memória determinístico                                           |
| `GATEWAY_MODE`                                 | `fake`                                                        | Gateways externos fake atrás das interfaces `SettlementGateway`/`PayoutGateway`    |
| `WEBHOOKS_ALLOW_INSECURE`                      | _(ausente)_                                                   | `true` permite `http` em webhooks (só teste local)                                 |

> **Importante**: A porta do PostgreSQL (`5432`) **não é exposta** ao host no `docker-compose.yml`. O acesso ao banco ocorre apenas pela rede interna do Docker (`nestjs` ↔ `postgres`).

---

## Como Rodar o Projeto

### Docker + Nginx (recomendado)

```bash
docker compose up -d --build
docker compose ps
```

Serviços ativos esperados:

- `moeda-postgres` — saudável (`healthy`)
- `moeda-nestjs` — rodando na porta interna `3030` (aplica as migrations de `./drizzle` automaticamente no boot via `src/main.ts`) e saudável
- `moeda-nginx` — proxy reverso expondo a porta `8080` no host (sobe após o `nestjs` ficar saudável)

> Os healthchecks encadeiam a subida: o Nginx só inicia quando o NestJS responde em `GET /`, e o NestJS só inicia quando o PostgreSQL aceita conexões.

Para executar comandos Drizzle manualmente na rede interna:

```bash
docker compose exec nestjs npx drizzle-kit check
docker compose exec nestjs npx drizzle-kit migrate
```

### Desenvolvimento local (sem Docker)

```bash
npm install
npm run start:dev
```

---

## Endpoints Disponíveis

Todos os endpoints são acessados via Nginx em **`http://localhost:8080`**. Rotas protegidas exigem `Authorization: Bearer <token>`.

### Idempotência (`Idempotency-Key`)

Todo endpoint que movimenta dinheiro exige o cabeçalho **`Idempotency-Key`** (`8` a `255` caracteres de `[A-Za-z0-9_.:-]`). Sem ele, ou com valor inválido, a resposta é `400` com `"Cabeçalho Idempotency-Key obrigatório"`.

- A chave e a operação de negócio são gravadas na **mesma transação**: não existe estado "em processamento" nem cache de falha.
- Repetir a mesma chave com o mesmo payload devolve o corpo/status originais e o cabeçalho `Idempotent-Replayed: true`.
- Reutilizar a chave com payload diferente responde `422` com `"Idempotency-Key reutilizada com um payload diferente"`.
- O escopo é `(ator, operação, chave)` e as chaves expiram em **24h**; um job diário às **03:30** remove as expiradas.

### Ordem global de locks

As transações financeiras adquirem locks sempre na mesma ordem, documentada no código:

1. linha de `idempotency_keys`;
2. linha de `reserves` (quando a operação mexe em lastro);
3. linha de `holds` (quando a operação mexe em hold);
4. contas por UUID crescente (`SELECT ... WHERE id IN (...) ORDER BY id FOR UPDATE`).

Isso evita deadlocks entre operações que tocam as mesmas contas em papéis diferentes (transferência A→B vs. B→A, hold vs. capture etc.).

### `/auth` — Autenticação (público, rate limit 5/min)

| Método | Rota             | Descrição                                                                |
| ------ | ---------------- | ------------------------------------------------------------------------ |
| `POST` | `/auth/register` | Registra um usuário com papel `client` e retorna `{ user, accessToken }` |
| `POST` | `/auth/login`    | Autentica usuário `ACTIVE` e retorna `{ user, accessToken }`             |

### `/users` — Gestão de usuários (autenticado)

| Método  | Rota                 | Permissão                  | Descrição                                                                                                                            |
| ------- | -------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `GET`   | `/users`             | `admin`                    | Lista usuários com paginação (`limit`, `offset`)                                                                                     |
| `GET`   | `/users/me`          | Autenticado                | Retorna o usuário autenticado                                                                                                        |
| `GET`   | `/users/:id`         | Próprio usuário ou `admin` | Busca usuário por UUID (`404` para terceiros quando `client`)                                                                        |
| `PATCH` | `/users/:id`         | Próprio usuário ou `admin` | `client` atualiza `email`/`password` confirmando `currentPassword`; `admin` altera `status` (`ACTIVE`/`DISABLED`) de outros usuários |
| `POST`  | `/users/me/deletion` | `client`                   | Agenda exclusão com carência de 30 dias (exige saldo zerado e desativa contas)                                                       |

### `/accounts` — Gestão de contas e operações financeiras (autenticado)

| Método | Rota                                 | Permissão      | Descrição                                                                                  |
| ------ | ------------------------------------ | -------------- | ------------------------------------------------------------------------------------------ |
| `POST` | `/accounts`                          | Autenticado    | Cria conta `USER` para o usuário autenticado (moeda padrão `STBC`)                         |
| `GET`  | `/accounts`                          | Autenticado    | Lista as contas do usuário autenticado                                                     |
| `GET`  | `/accounts/system/:currency/summary` | `admin`        | Retorna saldo da conta `SYSTEM` e emissão líquida da moeda                                 |
| `GET`  | `/accounts/:id`                      | Dono da conta  | Retorna dados da conta (`404` para conta alheia, `400` para conta interna)                 |
| `GET`  | `/accounts/:id/balance`              | Dono da conta  | Retorna `balance`, `lockedBalance`, `availableBalance` e `status`                          |
| `POST` | `/accounts/:id/transfer`             | Dono da origem | Transfere entre contas de mesma moeda com lock ordenado por UUID (exige `Idempotency-Key`) |

### `/issuance` — Emissão e queima (`admin`, exige `Idempotency-Key`)

| Método | Rota             | Descrição                                                                                     |
| ------ | ---------------- | --------------------------------------------------------------------------------------------- |
| `POST` | `/issuance/mint` | Emite contra o lastro disponível; falha com `409` se `netIssuance + valor > reserves.balance` |
| `POST` | `/issuance/burn` | Queima até o saldo disponível da conta; o lastro sobra e pode ser retirado depois             |

A moeda é sempre derivada da conta informada (`accountId`); um campo `currency` no corpo é ignorado.

### `/reserves` — Lastro por moeda (`admin`, exige `Idempotency-Key`)

| Método | Rota                              | Descrição                                                    |
| ------ | --------------------------------- | ------------------------------------------------------------ |
| `POST` | `/reserves/:currency/deposits`    | Aumenta o lastro da moeda                                    |
| `POST` | `/reserves/:currency/withdrawals` | Retira lastro somente até `reserveBalance - netIssuance`     |
| `GET`  | `/reserves/:currency`             | Retorna `reserveBalance`, `netIssuance` e `availableBacking` |

### `/holds` — Bloqueios com `hold_id` (`admin`, exige `Idempotency-Key`)

| Método | Rota                  | Descrição                                                                              |
| ------ | --------------------- | -------------------------------------------------------------------------------------- |
| `POST` | `/accounts/:id/holds` | Cria um hold e incrementa `lockedBalance` (`USER` → `ESCROW`)                          |
| `POST` | `/holds/:id/release`  | Libera total ou parcialmente o valor restante (`ESCROW` → `USER`)                      |
| `POST` | `/holds/:id/capture`  | Captura total ou parcialmente (`ESCROW` → `SYSTEM`, reduz `balance` e `lockedBalance`) |
| `GET`  | `/holds/:id`          | Retorna o hold                                                                         |
| `GET`  | `/accounts/:id/holds` | Lista os holds da conta                                                                |

Todo lançamento de hold/release/capture grava `hold_id` em `journal_entries`. O invariante auditado é `locked_balance = Σ(amount − released_amount − captured_amount)` para holds `ACTIVE`.

**Contas desativadas não deixam saldo preso:** `create` continua exigindo conta `USER` com status `ACTIVE`, mas `release` e `capture` aceitam conta `USER` `ACTIVE` **ou** `INACTIVE` (a conta ainda precisa existir e ser do tipo `USER`). Assim, quando um usuário é desativado com holds abertos, o administrador consegue liberar ou capturar o valor bloqueado em vez de deixá-lo preso para sempre.

### `/ledger/audit` — Auditoria do ledger (`admin`)

| Método | Rota                      | Descrição                                           |
| ------ | ------------------------- | --------------------------------------------------- |
| `GET`  | `/ledger/audit/:currency` | Verifica invariantes contábeis e de lastro da moeda |

Violações possíveis: `global_balance`, `account_mismatch`, `unbalanced_entry`, `insufficient_legs`, `mixed_currency`, `reserve_mismatch`, `reserve_shortfall` e `locked_mismatch`.

Formato da resposta (`200 OK`):

```json
{
  "ok": true,
  "violations": []
}
```

---

## Filas, Outbox e Webhooks (Fase 7)

```mermaid
flowchart LR
  Op[Operação de negócio] -->|mesma transação| Outbox[(outbox_events)]
  Outbox --> Relay[OutboxRelayService]
  Relay -->|jobId determinístico| Q[Filas BullMQ]
  Q --> H[Handlers idempotentes]
  H --> G[Gateways fake / Webhooks / Reservas]
```

Semântica **pelo menos uma vez + consumidores idempotentes**: o relay reivindica lotes com `FOR UPDATE SKIP LOCKED` e publica com `jobId = sha256(queue|eventType|aggregateId|dedupeKey)` em **hex puro** (o BullMQ rejeita `:` em ids), logo republicar o mesmo evento não duplica o job; handlers travam a linha e retornam cedo se já concluídos. Rollback da operação não deixa evento; replay idempotente não reexecuta o `work(tx)`.

> **Nota sobre o relay:** o `enqueue` roda dentro da transação que reivindica o lote (a linha fica travada até o commit). Isso é aceitável neste projeto — o lote é pequeno e o `jobId` determinístico cobre a janela de falha — mas mantém uma transação aberta durante I/O no Redis. A evolução futura é publicar fora da transação com um estado intermediário `PUBLISHING` e confirmar depois.

| Fila                     | Produtor                 | Consumidor                                                | Tentativas/backoff | Concorrência |
| ------------------------ | ------------------------ | --------------------------------------------------------- | ------------------ | ------------ |
| `mint-settlement`        | relay (`mint.completed`) | `MintSettlementHandler`                                   | 5 × 2s             | 5            |
| `burn-payout`            | relay (`burn.completed`) | `BurnPayoutHandler` (payout → retirada de lastro uma vez) | 8 × 5s             | 1            |
| `reconciliation`         | scheduler diário/manual  | `ReconciliationHandler`                                   | 3 × 10s            | 5            |
| `webhooks-notifications` | relay/eventos            | dispatch + delivery                                       | 10 × 3s            | 5            |
| `maintenance`            | schedulers 03:00/03:30   | purga de exclusões/chaves                                 | 3 × 10s            | 5            |

**Webhooks:** header `X-Moeda-Signature: t=<ts>,v1=<HMAC-SHA256(secret, "<ts>.<body>")>`, mais `X-Moeda-Event-Id`/`X-Moeda-Event-Type`. Verificação (Node):

```js
const crypto = require('node:crypto');
const expected = crypto
  .createHmac('sha256', secret)
  .update(`${ts}.${rawBody}`)
  .digest('hex');
const ok = sig === `t=${ts},v1=${expected}`;
```

2xx entrega; 4xx (exceto 408/429) é permanente; 5xx/timeout repete com backoff; **`3xx` é falha permanente** (`last_error = 'Redirecionamento não permitido'`), pois redirecionamentos nunca são seguidos. Proteção **SSRF**: só `https` (salvo `WEBHOOKS_ALLOW_INSECURE=true`), IPs privados/loopback/link-local/metadata bloqueados após resolução DNS, no cadastro e em cada entrega; segredo só é devolvido no `POST /webhooks/endpoints`.

> **IP fixado na conexão:** validar o hostname não basta (DNS rebinding troca o registro entre a validação e o `fetch`). O `HttpWebhookTransport` usa um `Agent` do `undici` cujo `connect.lookup` re-resolve o host, **rejeita a conexão se qualquer endereço resolvido for privado** (`SsrfBlockedError`) e conecta exatamente ao IP validado. A resolução é injetável (`DNS_LOOKUP`), então o teste simula rebinding: cadastro resolve público, conexão resolve `127.0.0.1` e é bloqueada.

**Rotas novas:** `GET /queues/stats`; `GET /settlements`, `GET /settlements/:id`, `POST /settlements/:id/retry` (`FAILED` + `Idempotency-Key`); `GET /reconciliation/runs`, `POST /reconciliation/runs` (`{currency}`, manual); `POST/GET/PATCH/DELETE /webhooks/endpoints`, `GET /webhooks/deliveries`, `POST /webhooks/deliveries/:id/retry`; próprias do usuário: `GET /notifications`, `PATCH /notifications/:id/read`. Todas as administrativas exigem token `admin` (NestJS + Nginx).

**Inspecionar/reprocessar:** `GET /queues/stats` (admin) mostra contagens; settlements/entregas `FAILED` voltam a `PENDING` pelos endpoints `…/retry` com nova `jobId` derivada da tentativa. Subir o stack: `docker compose up -d --build` (Redis consta como serviço `redis`, sem porta publicada; `nestjs` espera `service_healthy`).

### Runbook — payout de burn

1. **Ordem das operações:** o `BurnPayoutHandler` chama o `PayoutGateway` **antes** de abrir a transação de banco, passando `settlementId` como chave de idempotência. O gateway fake respeita essa chave e nunca paga duas vezes o mesmo `settlementId`.
2. **Falha depois do payout externo:** se o gateway confirmar o pagamento mas a transação seguinte falhar (por exemplo, lastro insuficiente ou queda do processo), o settlement pode ficar `FAILED` com o dinheiro já enviado e o lastro **ainda não retirado**. Isso é seguro: o pagamento é idempotente por `settlementId`.
3. **Concluir manualmente:** `POST /settlements/:id/retry` (somente `FAILED`, com `Idempotency-Key`) volta o settlement para `PENDING` e o reenfileira. O handler chama o gateway com a **mesma** chave (não paga de novo) e, no sucesso, conclui o settlement e retira o lastro uma única vez (`Idempotency` `payout-<settlementId>`, ator = primeiro admin ativo).
4. **Diagnóstico:** `GET /settlements?status=FAILED` lista as falhas; `GET /settlements/:id` mostra `last_error` e `attempts`; o evento `settlement.failed` na outbox (e a notificação correspondente) registra o motivo. Antes de reprocessar, confirme no provedor de pagamento se o `external_reference` já foi liquidado.

---

## Nginx — camada de borda

O `nginx.conf` é a única porta de entrada pública da aplicação. Ele não substitui a autorização do NestJS: aplica uma **primeira barreira** que barra cedo chamadas administrativas sem JWT válido de `admin`, reduz carga no app e mantém headers/limites de proxy consistentes.

### Papel do Nginx

- Terminar HTTP na porta `80` do container (exposta como `8080` no host) e encaminhar para `nestjs:3030`.
- Normalizar caminhos (`merge_slashes on`), limitar corpo (`client_max_body_size 1m`) e esconder a versão (`server_tokens off`).
- Encaminhar `X-Real-IP`, `X-Forwarded-For $remote_addr` e `X-Forwarded-Proto`, sem confiar em valores enviados pelo cliente.
- Executar `auth_request` nas rotas exclusivamente administrativas antes de encaminhar a requisição de negócio.
- Nunca expor o prefixo interno `/internal/` ao cliente.

### Fluxo de uma chamada administrativa

```text
cliente
  │  Authorization: Bearer <jwt>
  ▼
Nginx (location administrativo)
  │  1. auth_request /_auth/admin (subrequest interno)
  ▼
NestJS  GET /internal/auth/admin
  │  JwtAuthGuard + RolesGuard + @Roles('admin')
  ├── 204 → Nginx encaminha a requisição original ao NestJS
  ├── 401 → Nginx devolve 401 ao cliente
  ├── 403 → Nginx devolve 403 ao cliente
  └── qualquer outro status/erro → Nginx devolve 503 (falha fechada)

cliente ◀── Nginx ◀── NestJS (rota de negócio, autorização real)
```

O subrequest usa `proxy_pass_request_body off`, `Content-Length ""` e repassa apenas `Authorization`; ele não reutiliza uma rota de negócio (nada de paginação nem consumo duplicado de rate limit). O endpoint `/internal/auth/admin` é dedicado, responde `204` sem corpo e usa `@SkipThrottle()`.

### Regras do `nginx.conf`

| `location`                            | Critério                                   | Efeito                                | Motivo                                                      |
| ------------------------------------- | ------------------------------------------ | ------------------------------------- | ----------------------------------------------------------- |
| `= /_auth/admin`                      | Apenas subrequest interno (`internal;`)    | Proxy para `GET /internal/auth/admin` | Validar JWT/role sem expor o endpoint                       |
| `^~ /internal/`                       | Qualquer acesso externo ao prefixo interno | `404`                                 | O cliente não pode chamar o probe interno diretamente       |
| regex administrativa (`~*`, ancorada) | Rotas exclusivas de admin                  | `auth_request` + proxy                | Barreira antecipada; 401/403 passam, outros erros viram 503 |
| `/`                                   | Demais rotas (inclui papéis mistos)        | Proxy direto                          | O NestJS decide a autorização                               |

Detalhes que fecham brechas:

- `merge_slashes on` normaliza `//users` antes do matching de `location`.
- A regex administrativa é ancorada e case-insensitive, cobrindo `/users/`, `/USERS`, `/UsErS` e equivalentes.
- `%75sers` e `%2e` são decodificados/normalizados pelo Nginx antes do matching; a barreira não depende de o app normalizar o path.
- O subrequest só é acessível internamente (`internal;`) e `/internal/` responde `404` de fora.
- `error_page 400 404 405 409 422 429 500 502 503 504 = @edge_unavailable` no location administrativo converte falhas inesperadas do subrequest em `503`; nunca libera a rota.

### Rotas administrativas protegidas nas duas camadas

| Rota                                                                                                                          | Nginx (`auth_request`) | NestJS (`JwtAuthGuard` + `RolesGuard`) |
| ----------------------------------------------------------------------------------------------------------------------------- | ---------------------- | -------------------------------------- |
| `GET /users` (e `/users/`)                                                                                                    | Sim                    | `@Roles('admin')`                      |
| `POST /users`                                                                                                                 | Sim                    | `@Roles('admin')`                      |
| `POST /issuance/mint` e `POST /issuance/burn`                                                                                 | Sim                    | `@Roles('admin')`                      |
| `POST /reserves/:currency/deposits`, `POST /reserves/:currency/withdrawals` e `GET /reserves/:currency`                       | Sim                    | `@Roles('admin')`                      |
| `POST /accounts/:id/holds`, `POST /holds/:id/release`, `POST /holds/:id/capture`                                              | Sim                    | `@Roles('admin')`                      |
| `GET /holds/:id` e `GET /accounts/:id/holds`                                                                                  | Sim                    | `@Roles('admin')`                      |
| `GET /accounts/system/:currency/summary`                                                                                      | Sim                    | `@Roles('admin')`                      |
| `GET /ledger/audit/:currency`                                                                                                 | Sim                    | `@Roles('admin')`                      |
| `GET /queues/stats`                                                                                                           | Sim                    | `@Roles('admin')`                      |
| `GET /settlements`, `GET /settlements/:id`, `POST /settlements/:id/retry`                                                     | Sim                    | `@Roles('admin')`                      |
| `GET /reconciliation/runs`, `GET /reconciliation/runs/:id`, `POST /reconciliation/runs`, `POST /reconciliation/:currency/run` | Sim                    | `@Roles('admin')`                      |
| `POST/GET/PATCH/DELETE /webhooks/endpoints`, `GET /webhooks/deliveries`, `POST /webhooks/deliveries/:id/retry`                | Sim                    | `@Roles('admin')`                      |

> **A autorização real é do NestJS.** O Nginx é defesa em profundidade e pode ser contornado por acesso direto à porta interna do app em uma rede mal configurada; por isso todo controller/handler administrativo precisa de `JwtAuthGuard` + `RolesGuard` + `@Roles('admin')`.

Rotas de **papéis mistos** não são separáveis por path no Nginx e ficam somente na camada da aplicação:

- `PATCH /users/:id` — cliente edita a própria conta; admin altera status de outro usuário.
- `GET /notifications` (alias `/users/me/notifications`) — qualquer autenticado, apenas as próprias notificações.
- `GET /users/:id` — o app decide entre acesso do dono e acesso administrativo.

### Efeitos do `auth_request`

- Uma subrequest interna por chamada a rota administrativa (sem cache).
- A subrequest valida o JWT e o status/role atuais no banco; token revogado/desativado falha fechado.
- Falha do subrequest (timeout, conexão recusada, 5xx) vira `503`, nunca acesso liberado.
- O cliente não vê a subrequest nem consegue chamá-la diretamente.

### Como validar

Configuração sintática (com o stack no ar):

```bash
docker compose exec nginx nginx -t
```

Verificação funcional da borda (precisa de um JWT de admin e um de client válidos):

```bash
BASE_URL=http://localhost:8080 \
ADMIN_TOKEN="<jwt-admin>" \
CLIENT_TOKEN="<jwt-client>" \
bash scripts/check-edge.sh
```

O script confere: `401` sem token, `403` com token de client em rota admin, `2xx` com admin, variações `//users`, `/users/`, `/USERS`, `/%75sers`, `/UsErS`, `404` externo em `/internal/auth/admin` e se `PATCH /users/:id` chega ao app (não é bloqueado no Nginx). Ele imprime uma tabela `OK`/`FALHA` e sai com código `≠ 0` em qualquer divergência.

### Checklist — ao criar uma nova rota administrativa

1. No NestJS, aplicar `JwtAuthGuard` + `RolesGuard` e `@Roles('admin')` no controller/handler.
2. Se a rota for **exclusivamente** admin, adicionar o path à regex administrativa do `nginx.conf` (com `auth_request`) e cobrir variações de caixa/barra.
3. Se for **papel misto**, não adicionar ao Nginx; documentar que a decisão é da aplicação.
4. Adicionar o caso em `scripts/check-edge.sh`: sem token `401`, client `403`, admin `2xx` (e variações de path quando aplicável).
5. Documentar a rota nas tabelas do README e atualizar o ROADMAP.

---

## Testes e Qualidade

Consulte [test/README.md](test/README.md) para detalhes da suíte unitária, suíte E2E determinística e execução contra PostgreSQL real (`E2E_USE_REAL_DB=true`).

```bash
npm run lint
npm run build
npm test
npm run test:e2e
```

---

## Roadmap

Progresso detalhado em [ROADMAP.md](ROADMAP.md):

| Fase                                                 | Status       | Resumo                                                                                                |
| ---------------------------------------------------- | ------------ | ----------------------------------------------------------------------------------------------------- |
| **Fase 1** — Ambiente e Rede Isolada                 | ✅ Concluída | Docker Compose (PostgreSQL, NestJS, Nginx), healthcheck e rede interna                                |
| **Fase 2** — Fundamentos NestJS + Drizzle e Usuários | ✅ Concluída | Schemas Drizzle, migrations no boot, JWT + bcrypt                                                     |
| **Fase 3** — Contas, Validações e Guards             | ✅ Concluída | Zod pipes, UUIDs, ownership e isolamento por usuário                                                  |
| **Fase 4** — Transações Atômicas e Concorrência      | ✅ Concluída | `db.transaction`, `FOR UPDATE` ordenado por UUID e aritmética `BigInt`                                |
| **Fase 5** — Ledger Imutável (Partidas Dobradas)     | ✅ Concluída | `journal_entries`, `ledger_postings`, `SYSTEM`/`ESCROW`, `hold`/`release`/`capture` e triggers SQL    |
| **Fase 5.1** — Segurança, Papéis e Integridade       | ✅ Concluída | RBAC (`admin`/`client`), exclusão lógica com carência, auditoria do ledger e `Helmet`/`Throttler`     |
| **Fase 6** — Idempotência, Lastro e Mint/Burn        | ✅ Concluída | `idempotency_keys` atômica, reservas/lastro, `mint`/`burn`, holds com `hold_id` e auditoria estendida |
| **Fase 7** — Filas Assíncronas com BullMQ            | ✅ Concluída | Redis, filas de liquidação/conciliação/webhooks/manutenção e padrão Outbox                            |
