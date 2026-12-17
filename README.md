# Catraca

Venda de ingressos para eventos pequenos.

## Como rodar
Pré-requisitos: Linux ou macOS, Docker com Compose e Git.

```bash
./scripts/up.sh     # sobe tudo, com a seed carregada
./scripts/down.sh   # derruba tudo (os dados ficam no volume)
./scripts/gates.sh  # tipos, lint e testes
```

## Endereços
- Produto (`$WEB`): http://localhost:3000
- API de parceiros (`$API`): http://localhost:3000 (rotas em `/api/partner`, a partir da F04)

## Credenciais da seed
Dados fictícios, só para desenvolvimento.

| Conta | E-mail | Senha |
|---|---|---|
| Organizador A | `org-a@catraca.test` | `catraca123` |
| Organizador B | `org-b@catraca.test` | `catraca123` |
| Participante | `participante@catraca.test` | `catraca123` |

Chave de parceiro (`X-Api-Key`): `catraca-partner-dev-key`

## Artefatos
O mapa está em [AGENTS.md](AGENTS.md).
