# Moeda

## Visão Geral

**Moeda** é um backend financeiro para stablecoin focado em consistência transacional estrita, ledger imutável de partidas dobradas, controle de acesso por papéis (`admin` / `client`) e garantias ACID do PostgreSQL.

A aplicação expõe uma API REST autenticada via JWT para gestão de usuários, contas e operações financeiras, com proxy reverso Nginx isolando o backend em rede Docker interna. Todas as operações de banco de dados são tratadas via Drizzle ORM com schemas versionados e migrations aplicadas automaticamente no boot.

---

## Stack e Arquitetura

| Tecnologia | Papel na Stack |
|---|---|
| **NestJS** | Framework aplicacional principal — módulos, controllers, services, guards (`JwtAuthGuard`, `RolesGuard`), rate limiting (`ThrottlerModule`), scheduler (`@nestjs/schedule`) e `@nestjs/drizzle`. |
| **Drizzle ORM** | ORM headless-typesafe para PostgreSQL com schemas em TypeScript e migrations versionadas via `drizzle-kit`. |
| **PostgreSQL** | Banco de dados relacional principal. Contas, usuários, `journal_entries`, `ledger_postings`, `holds`, `reserves`, `reserve_entries`, `idempotency_keys`, constraints de integridade e triggers de imutabilidade. |
| **Nginx** | Proxy reverso que expõe a aplicação pela porta `8080` no host (→ `80` no container), encaminhando tráfego para o container NestJS na porta `3030` com headers `X-Real-IP`, `X-Forwarded-For` e `X-Forwarded-Proto`. Também barra cedo as rotas administrativas, desliga o banner de versão (`server_tokens off`) e limita o corpo a `1m`. |
| **Docker** | Containerização completa — `docker-compose.yml` orquestra PostgreSQL, NestJS e Nginx com `restart: unless-stopped` e healthchecks encadeados (`postgres` → `nestjs` → `nginx` via `condition: service_healthy`). |
| **BullMQ** | Fila de mensageria baseada em Redis para processamento assíncrono (mint, burn, reconciliation, webhooks/notifications). *(planejado para a Fase 7)* |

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
│   ├── app.module.ts    ← root module (DrizzleModule, ScheduleModule, ThrottlerModule e módulos de domínio)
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

| Variável | Padrão / Exemplo | Descrição |
|---|---|---|
| `POSTGRES_USER` | `moeda_user` | Usuário do PostgreSQL |
| `POSTGRES_PASSWORD` | `moeda_pass` | Senha do PostgreSQL |
| `POSTGRES_DB` | `moeda_dev` | Nome do banco de dados |
| `POSTGRES_PORT` | `5432` | Porta do PostgreSQL (uso local/interno) |
| `NGINX_PORT` | `8080` | Porta exposta pelo Nginx no host |
| `JWT_SECRET` | *(obrigatório)* | Segredo de assinatura/verificação dos tokens JWT |
| `DATABASE_URL` | `postgresql://moeda_user:moeda_pass@localhost:5432/moeda_dev` | URL de conexão usada localmente e pelo `drizzle-kit` |
| `ADMIN_EMAIL` | `admin@moeda.local` | E-mail do administrador inicial criado de forma idempotente no boot |
| `ADMIN_PASSWORD` | *(opcional no boot)* | Senha do administrador inicial (se ausente, nenhum admin é criado automaticamente) |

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

| Método | Rota | Descrição |
|---|---|---|
| `POST` | `/auth/register` | Registra um usuário com papel `client` e retorna `{ user, accessToken }` |
| `POST` | `/auth/login` | Autentica usuário `ACTIVE` e retorna `{ user, accessToken }` |

### `/users` — Gestão de usuários (autenticado)

| Método | Rota | Permissão | Descrição |
|---|---|---|---|
| `GET` | `/users` | `admin` | Lista usuários com paginação (`limit`, `offset`) |
| `GET` | `/users/me` | Autenticado | Retorna o usuário autenticado |
| `GET` | `/users/:id` | Próprio usuário ou `admin` | Busca usuário por UUID (`404` para terceiros quando `client`) |
| `PATCH` | `/users/:id` | Próprio usuário ou `admin` | `client` atualiza `email`/`password` confirmando `currentPassword`; `admin` altera `status` (`ACTIVE`/`DISABLED`) de outros usuários |
| `POST` | `/users/me/deletion` | `client` | Agenda exclusão com carência de 30 dias (exige saldo zerado e desativa contas) |

### `/accounts` — Gestão de contas e operações financeiras (autenticado)

| Método | Rota | Permissão | Descrição |
|---|---|---|---|
| `POST` | `/accounts` | Autenticado | Cria conta `USER` para o usuário autenticado (moeda padrão `STBC`) |
| `GET` | `/accounts` | Autenticado | Lista as contas do usuário autenticado |
| `GET` | `/accounts/system/:currency/summary` | `admin` | Retorna saldo da conta `SYSTEM` e emissão líquida da moeda |
| `GET` | `/accounts/:id` | Dono da conta | Retorna dados da conta (`404` para conta alheia, `400` para conta interna) |
| `GET` | `/accounts/:id/balance` | Dono da conta | Retorna `balance`, `lockedBalance`, `availableBalance` e `status` |
| `POST` | `/accounts/:id/transfer` | Dono da origem | Transfere entre contas de mesma moeda com lock ordenado por UUID (exige `Idempotency-Key`) |

### `/issuance` — Emissão e queima (`admin`, exige `Idempotency-Key`)

| Método | Rota | Descrição |
|---|---|---|
| `POST` | `/issuance/mint` | Emite contra o lastro disponível; falha com `409` se `netIssuance + valor > reserves.balance` |
| `POST` | `/issuance/burn` | Queima até o saldo disponível da conta; o lastro sobra e pode ser retirado depois |

A moeda é sempre derivada da conta informada (`accountId`); um campo `currency` no corpo é ignorado.

### `/reserves` — Lastro por moeda (`admin`, exige `Idempotency-Key`)

| Método | Rota | Descrição |
|---|---|---|
| `POST` | `/reserves/:currency/deposits` | Aumenta o lastro da moeda |
| `POST` | `/reserves/:currency/withdrawals` | Retira lastro somente até `reserveBalance - netIssuance` |
| `GET` | `/reserves/:currency` | Retorna `reserveBalance`, `netIssuance` e `availableBacking` |

### `/holds` — Bloqueios com `hold_id` (`admin`, exige `Idempotency-Key`)

| Método | Rota | Descrição |
|---|---|---|
| `POST` | `/accounts/:id/holds` | Cria um hold e incrementa `lockedBalance` (`USER` → `ESCROW`) |
| `POST` | `/holds/:id/release` | Libera total ou parcialmente o valor restante (`ESCROW` → `USER`) |
| `POST` | `/holds/:id/capture` | Captura total ou parcialmente (`ESCROW` → `SYSTEM`, reduz `balance` e `lockedBalance`) |
| `GET` | `/holds/:id` | Retorna o hold |
| `GET` | `/accounts/:id/holds` | Lista os holds da conta |

Todo lançamento de hold/release/capture grava `hold_id` em `journal_entries`. O invariante auditado é `locked_balance = Σ(amount − released_amount − captured_amount)` para holds `ACTIVE`.

### `/ledger/audit` — Auditoria do ledger (`admin`)

| Método | Rota | Descrição |
|---|---|---|
| `GET` | `/ledger/audit/:currency` | Verifica invariantes contábeis e de lastro da moeda |

Violações possíveis: `global_balance`, `account_mismatch`, `unbalanced_entry`, `insufficient_legs`, `mixed_currency`, `reserve_mismatch`, `reserve_shortfall` e `locked_mismatch`.

Formato da resposta (`200 OK`):

```json
{
  "ok": true,
  "violations": []
}
```

---

## Nginx — camada de borda

O `nginx.conf` é a única porta de entrada da aplicação e aplica defesa em profundidade antes do NestJS:

- `server_tokens off` — não expõe a versão do Nginx.
- `client_max_body_size 1m` — limita o corpo das requisições.
- `X-Forwarded-For $remote_addr` — como o Nginx é a borda, o IP confiável é o do socket; encaminhar `$remote_addr` (e não `$proxy_add_x_forwarded_for`) impede spoofing do cabeçalho para burlar o rate limiting.
- `auth_request /_auth/admin` nas rotas administrativas, bloqueando cedo quem não tem `role = admin`: `/users` (exato), `/issuance`, `/reserves`, `/holds`, `/ledger/audit`, `/accounts/system/...` e `/accounts/:id/holds`.
- O `RolesGuard`/`JwtAuthGuard` do NestJS continua sendo a fonte da verdade; o Nginx é apenas a primeira barreira.

Valide a configuração com:

```bash
docker compose exec nginx nginx -t
```

---

## Testes e Qualidade

Consulte [test/README.md](file:///c:/Users/AES-Vinicius/StudioProjects/NestJS/moeda/test/README.md) para detalhes da suíte unitária, suíte E2E determinística e execução contra PostgreSQL real (`E2E_USE_REAL_DB=true`).

```bash
npm run lint
npm run build
npm test
npm run test:e2e
```

---

## Roadmap

Progresso detalhado em [ROADMAP.md](file:///c:/Users/AES-Vinicius/StudioProjects/NestJS/moeda/ROADMAP.md):

| Fase | Status | Resumo |
|---|---|---|
| **Fase 1** — Ambiente e Rede Isolada | ✅ Concluída | Docker Compose (PostgreSQL, NestJS, Nginx), healthcheck e rede interna |
| **Fase 2** — Fundamentos NestJS + Drizzle e Usuários | ✅ Concluída | Schemas Drizzle, migrations no boot, JWT + bcrypt |
| **Fase 3** — Contas, Validações e Guards | ✅ Concluída | Zod pipes, UUIDs, ownership e isolamento por usuário |
| **Fase 4** — Transações Atômicas e Concorrência | ✅ Concluída | `db.transaction`, `FOR UPDATE` ordenado por UUID e aritmética `BigInt` |
| **Fase 5** — Ledger Imutável (Partidas Dobradas) | ✅ Concluída | `journal_entries`, `ledger_postings`, `SYSTEM`/`ESCROW`, `hold`/`release`/`capture` e triggers SQL |
| **Fase 5.1** — Segurança, Papéis e Integridade | ✅ Concluída | RBAC (`admin`/`client`), exclusão lógica com carência, auditoria do ledger e `Helmet`/`Throttler` |
| **Fase 6** — Idempotência, Lastro e Mint/Burn | ✅ Concluída | `idempotency_keys` atômica, reservas/lastro, `mint`/`burn`, holds com `hold_id` e auditoria estendida |
| **Fase 7** — Filas Assíncronas com BullMQ | 🟥 Por iniciar | Redis, filas de liquidação/conciliação/webhooks e padrão Outbox |
