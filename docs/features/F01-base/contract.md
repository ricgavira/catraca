# F01: contrato de avaliação

## Pré-requisitos de ambiente
- Linux (ou WSL) ou macOS com Docker (Compose v2 com `--wait`), Git, Node LTS e `curl`.
- Porta 3000 livre e acesso à internet para baixar imagens e pacotes.
- Clone limpo do commit avaliado; comandos executados na raiz do clone.
- Nenhuma variável de ambiente e nenhuma chave de pagamento são necessárias.
- O nome do projeto Compose é `catraca` e o volume do banco é `catraca_db`. Para partir de um
  banco vazio, rode `docker compose down -v` antes do item 1.

Nos itens abaixo, `WEB=http://localhost:3000`. Os itens são executados na ordem.

## Itens

1. **Subida.** `./scripts/up.sh` termina com código 0.
   `curl -s -o /dev/null -w '%{http_code}\n' $WEB/` responde `200`, e `curl -s $WEB/health`
   responde `{"status":"ok"}`.
2. **Seed.** O comando abaixo lista exatamente `organizer|org-a@catraca.test`,
   `organizer|org-b@catraca.test` e `participant|participante@catraca.test`:
   `docker compose exec -T db psql -U catraca -d catraca -Atc "select role, email from users where email like '%@catraca.test' order by email"`
3. **Contas da seed entram.** Para cada um dos três e-mails,
   `curl -s -i -d email=org-a@catraca.test -d password=catraca123 $WEB/entrar` responde `302`
   com `Set-Cookie: session=...; HttpOnly; SameSite=Lax`, e `Location: /organizador` para os
   organizadores ou `/` para o participante.
4. **Senha errada.** `curl -s -i -d email=org-a@catraca.test -d password=errada $WEB/entrar`
   responde `401`, contém `E-mail ou senha inválidos` e não envia `Set-Cookie`.
5. **Cadastro.** O comando abaixo responde `302` para `/` e grava o cookie; depois,
   `curl -s -b jar.txt $WEB/` mostra `Ana Teste` e o botão `Sair`.
   `curl -s -i -c jar.txt --data-urlencode 'name=Ana Teste' -d email=ana@example.com -d password=segredo1 $WEB/cadastro`
6. **E-mail repetido.** Repetir o cadastro trocando o e-mail por `ANA@example.com` responde
   `409`, contém `E-mail já cadastrado` e não envia `Set-Cookie`.
7. **Sair e entrar.** `cp jar.txt antigo.txt; curl -s -i -b jar.txt -c jar.txt -X POST $WEB/sair`
   responde `302` para `/`. `curl -s -b antigo.txt $WEB/` não mostra `Ana Teste` (a sessão foi
   apagada no servidor). `POST /entrar` com `ana@example.com` e `segredo1` volta a responder
   `302` com cookie.
8. **Visitante fora da área de organizador.** `curl -s -i $WEB/organizador` responde `302` com
   `Location: /entrar`.
9. **Participante fora da área de organizador.** Com o cookie de um participante,
   `GET /organizador` responde `403`. Com o cookie de `org-a@catraca.test`, responde `200`.
10. **Interface.** No navegador, `/cadastro`, `/entrar` e o botão `Sair` permitem criar a conta,
    sair e entrar de novo. Um nome como `<script>alert(1)</script>` aparece como texto.
11. **Derrubada.** `./scripts/down.sh` termina com código 0;
    `docker ps --filter label=com.docker.compose.project=catraca -q` não lista nada;
    `curl -s $WEB/` falha na conexão; `docker volume ls -q` ainda lista `catraca_db`.
12. **Subir de novo.** `./scripts/up.sh` termina com código 0, o item 2 dá o mesmo resultado, o
    item 3 continua passando e a conta `ana@example.com` continua entrando.
    `docker compose restart app && docker compose up -d --wait` também termina com código 0
    (a seed roda de novo sem erro).
13. **Gates com o produto no ar.** `./scripts/gates.sh` termina com código 0 e a saída mostra
    `tsc`, `eslint` e o Vitest com os testes aprovados. Depois, `curl -s $WEB/health` continua
    respondendo e `docker ps -a --format '{{.Names}}' | grep catraca-gates` não lista nada.
14. **Gates em clone limpo, sem o produto no ar.** Após `./scripts/down.sh`, em um clone novo
    (sem `node_modules`), `./scripts/gates.sh` termina com código 0 e não deixa containers,
    redes ou volumes `catraca-gates-*`.
15. **Sem chave de pagamento.** `compose.yaml`, `compose.gates.yaml` e `Dockerfile` não exigem
    nenhuma credencial de gateway; os itens 1 e 13 passam sem arquivo `.env`.
16. **Documentos para agentes.** `AGENTS.md` cita `./scripts/up.sh`, `./scripts/down.sh` e
    `./scripts/gates.sh` e tem o mapa dos artefatos; `CLAUDE.md` aponta para `AGENTS.md`.
17. **Encerramento.** Após `./scripts/down.sh`, nenhum container do projeto fica rodando e a
    porta 3000 não responde.

## Mapa dos critérios do PRD

| Critério | Itens |
|---|---|
| F01-AC1 (`up.sh` em clone limpo, com seed) | 1, 2, 3 |
| F01-AC2 (`down.sh` encerra tudo; subir de novo, com seed) | 11, 12, 17 |
| F01-AC3 (`gates.sh` passa com testes; sem chave de pagamento) | 13, 14, 15 |
| F01-AC4 (cadastro, entrar e sair) | 3, 4, 5, 6, 7, 10 |
| F01-AC5 (R13: visitante e participante fora de `/organizador`) | 8, 9 |
| F01-AC6 (`AGENTS.md` e `CLAUDE.md`) | 16 |
