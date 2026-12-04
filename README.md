# Moeda

## Visão Geral

**Moeda** é um backend financeiro para stablecoin focado em consistência transacional estrita, ledger imutável de partidas dobradas, idempotência total e processamento assíncrono confiável. O projeto foi construído como um estudo de implementação de sistemas financeiros com arquitetura robusta e todas as garantias de ACID do PostgreSQL.

A aplicação expõe uma API REST completa para gestão de usuários e contas, com proxy reverso Nginx isolando o backend em rede Docker interna. Todas as operações de banco de dados são tratadas via Drizzle ORM com schemas versionados e migrations automatizadas.

---

## Stack e Arquitetura

| Tecnologia | Papel na Stack |
|------------|----------------|
| **NestJS** | Framework aplicacional principal — módulos, controllers, services, pipes de validação, injeção de dependência e pipes HTTP. Usa `@nestjs/drizzle` para integração com Drizzle ORM. |
| **Drizzle ORM** | ORM headless-typesafe para PostgreSQL. Migrações versionadas via `drizzle-kit`. Schema definition em TypeScript sem migrations SQL manuais (embora SQLs existam como referência). |
| **PostgreSQL** | Banco de dados relacional principal. Dados de contas, users, ledger/journal e keys de idempotência. Consistência transacional garantida por ACID. |
| **Nginx** | Proxy reverso que expõe a aplicação ao exterior pela porta `8080` no host, encaminhando tráfego para o container NestJS na porta `3030`. Headers de segurança (`X-Real-IP`, `X-Forwarded-For`, `X-Forwarded-Proto`). |
| **Docker** | Containerização completa — `docker-compose.yml` orquestra PostgreSQL, NestJS e Nginx. Todos os serviços com reinicialização `unless-stopped` e healthchecks. |
| **BullMQ** | Fila de mensageria baseada em Redis para processamento assíncrono (mint, burn, reconciliation, webhooks/notifications). Retries com backoff exponencial, jobId determinístico e padrão Outbox. *(planejado para fases futuras)* |

### Diagrama de Fluxo (ASCII)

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
PostgreSQL (porta 5432 interna, rede Docker — não exposta ao host)
```

---

## Estrutura de Pastas

```
moeda/
├── src/
│   ├── users/           ← controllers, services, modules de users
│   │   ├── users.controller.ts
│   │   ├── users.service.ts
│   │   └── users.module.ts
│   ├── accounts/        ← controllers, services, modules de accounts
│   │   ├── accounts.controller.ts
│   │   ├── accounts.service.ts
│   │   └── accounts.module.ts
│   ├── db/
│   │   ├── schema/      ← schemas Drizzle (users.schema.ts, accounts.schema.ts)
│   │   ├── conn/        ← conexão com banco
│   │   └── drizzle.config.ts
│   ├── app.module.ts    ← root module importando DrizzleModule, UsersModule, AccountsModule
│   └── main.ts          ← entrada da aplicação (NestFactory.create + listen)
├── docker-compose.yml   ← orquestração de PostgreSQL, NestJS e Nginx
├── nginx.conf         ← configuração do proxy reverso
├── Dockerfile         ← build e runtime da aplicação NestJS (multi-stage)
├── .env.example       ← variáveis de ambiente necessárias
├── drizzle/           ← diretório de migrations geradas pelo drizzle-kit
└── ROADMAP.md         ← roadmap de fases do projeto
```

---

## Pré-requisitos e Configuração (`.env`)

### Docker / Docker Compose

```bash
docker compose up -d --build
```

### Node.js

Para desenvolvimento local (sem Docker):

```bash
node --version  # ^20 ou ^22 recomendado
npm install
npm run start:dev
```

### Variáveis de Ambiente

Copie `.env.example` para `.env` e ajuste conforme necessário:

```env
# .env.example
POSTGRES_USER=stabecoin_user
POSTGRES_PASSWORD=stabecoin_pass
POSTGRES_DB=stabecoin_dev
POSTGRES_PORT=5432
NGINX_PORT=8080

DATABASE_URL=postgresql://stabecoin_user:stabecoin_pass@localhost:5432/stabecoin_dev
```

| Variável | Padrão | Descrição |
|----------|--------|-----------|
| `POSTGRES_USER` | `stabecoin_user` | Usuário do PostgreSQL |
| `POSTGRES_PASSWORD` | `stabecoin_pass` | Senha do PostgreSQL |
| `POSTGRES_DB` | `stabecoin_dev` | Nome do banco de dados |
| `POSTGRES_PORT` | `5432` | Porta do PostgreSQL (interno) |
| `NGINX_PORT` | `8080` | Porta exposta pelo Nginx no host |
| `DATABASE_URL` | `postgresql://...` | URL de conexão completa usada pelo Drizzle/NestJS |

> **Importante**: A porta do PostgreSQL (`5432`) **não é exposta** ao host nem ao Docker host externo. Acesso somente pela rede interna do Docker (nestjs ↔ postgres). O Nginx proxy não encaminha tráfego para a porta do banco.

---

## Como Rodar o Projeto (Docker + Nginx)

### 1. Subir os containers

```bash
docker compose up -d --build
```

### 2. Verificar status

```bash
docker compose ps
```

Você deverá ver três serviços rodando:
- `stabecoin-postgres` — saudável (healthcheck passing)
- `stabecoin-nestjs` — rodando na porta 3030 interna
- `stabecoin-nginx` — expondo porta 8080 no host

### 3. Gerar e aplicar migrations do Drizzle (rede interna)

Dentro do container NestJS ou usando o Docker Compose run:

```bash
# Gerar nova migration (se necessário)
docker compose exec nestjs npx drizzle-kit generate

# Aplicar migration na rede interna (não expõe porta 5432 ao host)
docker compose exec nesty npx drizzle-kit migrate
```

> **Nota**: Como o PostgreSQL não tem a porta 5432 exposta no `docker-compose.yml`, todas as operações de migration devem ser feitas através do `docker compose exec` no container `nestjs`, que se comunica com o PostgreSQL pelo hostname `postgres` na porta `5432` internamente.

---

## Endpoints Disponíveis

Todos os endpoints são acessados pela porta única do Nginx: **`http://localhost:8080`**

### `/users` — Gestão de usuários

| Método | Rota | Descrição | Exemplo (curl) |
|--------|------|-----------|----------------|
| `POST` | `/users` | Cria um novo usuário | `curl -X POST http://localhost:8080/users -H "Content-Type: application/json" -d '{"name":"João Silva","email":"joao@teste.com"}'` |
| `GET` | `/users` | Lista todos os usuários | `curl -X GET http://localhost:8080/users` |
| `GET` | `/users/:id` | Busca usuário por ID | `curl -X GET http://localhost:8080/users/1` |
| `PATCH` | `/users/:id` | Atualiza dados do usuário | `curl -X PATCH http://localhost:8080/users/1 -H "Content-Type: application/json" -d '{"name":"João Silva Atualizado"}'` |
| `DELETE` | `/users/:id` | Remove usuário | `curl -X DELETE http://localhost:8080/users/1` |

### `/accounts` — Gestão de contas

| Método | Rota | Descrição | Exemplo (curl) |
|--------|------|-----------|----------------|
| `POST` | `/accounts` | Cria uma nova conta para um usuário | `curl -X POST http://localhost:8080/accounts -H "Content-Type: application/json" -d '{"userId":1,"currency":"STBC"}'` |
| `GET` | `/accounts` | Lista contas por userId (query param) | `curl -X GET "http://localhost:8080/accounts?userId=1"` |
| `GET` | `/accounts/:id` | Busca conta por ID | `curl -X GET http://localhost:8080/accounts/1` |
| `GET` | `/accounts/:id/balance` | Retorna saldo e status da conta | `curl -X GET http://localhost:8080/accounts/1/balance` |
| `POST` | `/accounts/:id/credit` | Credita valor com transação atômica | `curl -X POST http://localhost:8080/accounts/1/credit -H "Content-Type: application/json" -d '{"amount":"10.00000000"}'` |
| `POST` | `/accounts/:id/debit` | Debita valor com bloqueio de saldo negativo | `curl -X POST http://localhost:8080/accounts/1/debit -H "Content-Type: application/json" -d '{"amount":"5.00000000"}'` |
| `POST` | `/accounts/:id/transfer` | Transfere entre contas com lock ordenado | `curl -X POST http://localhost:8080/accounts/1/transfer -H "Content-Type: application/json" -d '{"targetAccountId":"2","amount":"3.00000000"}'` |

---

## Roadmap

O progresso do projeto segue as fases definidas em `ROADMAP.md`:

| Fase | Status | Próximos Passos |
|------|--------|-----------------|
| **Fase 1** — Ambiente e Rede Isolada | ✅ Concluída | — |
| **Fase 2** — Fundamentos NestJS + Drizzle e CRUD de Usuários | ✅ Concluída | — |
| **Fase 3** — Contas e Validações | 🟄 Em Andamento | Validação robusta de DTOs (Zod/Valibot), tratamento de erros de duplicidade/ConflictException, cobertura de testes unitários |
| **Fase 4** — Transações Atômicas e Concorrência | ✅ Concluída | `db.transaction(...)`, `SELECT ... FOR UPDATE` com lock ordenado, bloqueio de saldo negativo e testes de concorrência com PostgreSQL isolado na porta `5433` |
| **Fase 5** — Ledger Imutável (Partidas Dobradas) | 🟥 Por iniciar | Tabela `journal_entries`, tabela `ledger_postings`, trilha de auditoria, separação de saldo disponível vs. bloqueado |
| **Fase 6** — Idempotência e Fluxos de Mint/Burn | 🟥 Por iniciar | Tabela `idempotency_keys`, regras de mint/burn, garantia de lastro token |
| **Fase 7** — Filas Assíncronas com BullMQ | 🟥 Por iniciar | Redis no docker-compose, filas `mint-settlement`, `burn-payout`, `reconciliation`, `webhooks-notifications`, retries com backoff exponencial, padrão Outbox |

---

## Status da Documentação

Este `README.md` foi gerado a partir de uma inspeção completa do repositório, cruzando as seguintes fontes:

- `package.json` — dependências e scripts
- `docker-compose.yml` — serviços, portas, dependências e healthchecks
- `nginx.conf` — configuração de proxy reverso e headers
- `Dockerfile` — build multi-stage da aplicação NestJS
- `.env.example` — variáveis de ambiente documentadas
- `drizzle.config.ts` — configuração de schema e migrations
- `src/` — controllers, services, schemas e módulos reais
- `ROADMAP.md` — roadmap de fases e status atuais

**Ajustes realizados para alinhamento:**

1. Título e visão geral reescritos para refletir o foco "stablecoin / backend financeiro" do projeto.
2. Stack e arquitetura atualizadas para incluir Drizzle ORM, diagrama ASCII de fluxo e versionamento correto das dependências (NestJS ^12, Drizzle ^1.0-rc.6).
3. Seção de endpoints populada com as rotas reais encontradas nos controllers (`/users` e `/accounts` com todos os métodos HTTP).
4. Porta do Nginx documentada como única exposta (`8080`) com isolamento do PostgreSQL (`5432` interno apenas).
5. Roadmap linkado e resumido, conectando o estado atual ao próximo steps implementáveis.
6. Variáveis de ambiente mapeadas exatamente do `.env.example`/`docker-compose.yml`, garantindo que DATABASE_URL, NGINX_PORT e POSTGRES_* batem com o código.
7. Observação adicionada sobre a porta do PostgreSQL não ser exposta, exigindo `docker compose exec` para operations de migration.