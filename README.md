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
| **PostgreSQL** | Banco de dados relacional principal. Contas, usuários, `journal_entries`, `ledger_postings`, constraints de integridade e triggers de imutabilidade. |
| **Nginx** | Proxy reverso que expõe a aplicação pela porta `8080` no host (→ `80` no container), encaminhando tráfego para o container NestJS na porta `3030` com headers `X-Real-IP`, `X-Forwarded-For` e `X-Forwarded-Proto`. |
| **Docker** | Containerização completa — `docker-compose.yml` orquestra PostgreSQL, NestJS e Nginx com `restart: unless-stopped` e healthcheck no banco. |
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
│   ├── accounts/        ← contas, saldos, transferências, hold/release/capture e aritmética decimal
│   ├── ledger/          ← registro de partidas dobradas e auditoria de invariantes
│   ├── guard/           ← JwtAuthGuard, RolesGuard, @Roles e configuração do JWT
│   ├── common/          ← ZodValidationPipe, schemas compartilhados e mapeamento de erros PostgreSQL
│   ├── config/          ← leitura e validação fail-fast de variáveis de ambiente
│   ├── db/
│   │   └── schema/      ← schemas Drizzle (users, accounts, journal-entries, ledger-postings)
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
| `POSTGRES_USER` | `stabecoin_user` | Usuário do PostgreSQL |
| `POSTGRES_PASSWORD` | `stabecoin_pass` | Senha do PostgreSQL |
| `POSTGRES_DB` | `stabecoin_dev` | Nome do banco de dados |
| `POSTGRES_PORT` | `5432` | Porta do PostgreSQL (uso local/interno) |
| `NGINX_PORT` | `8080` | Porta exposta pelo Nginx no host |
| `JWT_SECRET` | *(obrigatório)* | Segredo de assinatura/verificação dos tokens JWT |
| `DATABASE_URL` | `postgresql://...` | URL de conexão usada localmente e pelo `drizzle-kit` |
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
- `moeda-nestjs` — rodando na porta interna `3030` (aplica as migrations de `./drizzle` automaticamente no boot via `src/main.ts`)
- `moeda-nginx` — proxy reverso expondo a porta `8080` no host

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
| `POST` | `/accounts/:id/credit` | `admin` | Credita conta com transação atômica e lançamento dobrado (`SYSTEM` → `USER`) |
| `POST` | `/accounts/:id/debit` | `admin` | Debita conta respeitando saldo disponível (`USER` → `SYSTEM`) |
| `POST` | `/accounts/:id/transfer` | Dono da origem | Transfere entre contas de mesma moeda com lock ordenado por UUID |
| `POST` | `/accounts/:id/hold` | `admin` | Bloqueia saldo disponível (`USER` → `ESCROW`, incrementa `lockedBalance`) |
| `POST` | `/accounts/:id/release` | `admin` | Libera saldo bloqueado (`ESCROW` → `USER`, reduz `lockedBalance`) |
| `POST` | `/accounts/:id/capture` | `admin` | Captura saldo bloqueado (`ESCROW` → `SYSTEM`, reduz `balance` e `lockedBalance`) |

### `/ledger/audit` — Auditoria do ledger (`admin`)

| Método | Rota | Descrição |
|---|---|---|
| `GET` | `/ledger/audit/:currency` | Verifica invariantes contábeis da moeda (`global_balance`, `account_mismatch`, `unbalanced_entry`, `insufficient_legs`, `mixed_currency`) |

Formato da resposta (`200 OK`):

```json
{
  "ok": true,
  "violations": []
}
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
| **Fase 6** — Idempotência e Fluxos de Mint/Burn | 🟥 Por iniciar | `idempotency_keys`, lastro/reservas e regras de mint/burn |
| **Fase 7** — Filas Assíncronas com BullMQ | 🟥 Por iniciar | Redis, filas de liquidação/conciliação/webhooks e padrão Outbox |
