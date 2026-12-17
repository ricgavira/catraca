# F02: contrato de avaliação

## Pré-requisitos de ambiente
- Linux (ou WSL) ou macOS com Docker (Compose v2 com `--wait`), Git, Node LTS e `curl`.
- Porta 3000 livre; acesso à internet para baixar imagens e pacotes.
- Clone limpo do commit avaliado; comandos na raiz do clone. Nenhuma variável de ambiente nem
  chave de pagamento.
- Banco vazio: `docker compose down -v` antes do item 1, depois `./scripts/up.sh`.
- Os itens são executados na ordem e dividem o mesmo estado. `WEB=http://localhost:3000`.
  `PSQL="docker compose exec -T db psql -U catraca -d catraca -Atc"`.
- Datas dos exemplos (2030) estão no futuro; se o relógio passar de 2030, use outra data futura.

## Itens

1. **Contas.** Para cada conta abaixo, o comando responde `302` com `Set-Cookie: session=`.
   `curl -s -i -c a.jar -d email=org-a@catraca.test -d password=catraca123 $WEB/entrar`
   (`Location: /organizador`); o mesmo para `org-b@catraca.test` com `-c b.jar`; e
   `participante@catraca.test` com `-c p.jar` (`Location: /`).
2. **Área vazia.** `curl -s -b a.jar $WEB/organizador` responde `200` e contém
   `Nenhum evento`. `curl -s $WEB/` responde `200` e contém `Nenhum evento à venda`.
3. **Criar (X-1, F02-AC1).**
   `curl -s -i -b a.jar --data-urlencode 'name=Show do Bar' -d startsAt=2030-01-15T20:00 --data-urlencode 'venue=Bar do Zé' -d capacity=5 --data-urlencode 'price=100,00' $WEB/organizador/eventos/novo`
   responde `302` com
   `Location: /organizador/eventos/<ID>`. Guarde `ID`. Então
   `$PSQL "select price_cents, capacity, to_char(starts_at at time zone 'America/Sao_Paulo','YYYY-MM-DD HH24:MI'), venue, published_at is null, organizer_id = (select id from users where email='org-a@catraca.test') from events where id='$ID'"`
   imprime `10000|5|2030-01-15 20:00|Bar do Zé|t|t`. `curl -s -b a.jar $WEB/organizador` lista
   `Show do Bar`, e `curl -s -b b.jar $WEB/organizador` não.
4. **Rejeições na criação (F02-AC1).** Repita o POST do item 3 (mesma URL) trocando apenas um
   campo por vez; cada um responde `422`, mostra uma mensagem sobre o campo e não cria evento
   (`$PSQL "select count(*) from events"` continua `1`):
   `price=0`, `price=0,00`, `price=-1`, `price=abc`, `price=10,999`, `capacity=1.5`,
   `capacity=0`, `capacity=-2`, `capacity=` (vazio), `startsAt=2020-01-01T10:00` (passado),
   `startsAt=2030-02-31T10:00` (data inexistente), `name=` (vazio), `venue=` (vazio).
   Com `price=100.5` e `price=1000` o POST é aceito (`302`) e grava `10050` e `100000`
   centavos; apague-os depois com `$PSQL "delete from events where id <> '$ID'"`.
5. **Rascunho fora da vitrine (F02-AC2).** `curl -s $WEB/` não contém `Show do Bar`.
   `curl -s -b a.jar $WEB/organizador/eventos/$ID` contém `Rascunho`.
6. **Publicar (F02-AC2, F02-AC4).**
   `curl -s -i -b a.jar -X POST $WEB/organizador/eventos/$ID/publicar` responde `302` para
   `/organizador/eventos/$ID`. `curl -s $WEB/` agora contém `Show do Bar`, `Bar do Zé`,
   `R$ 100,00`, `15/01/2030 20:00` e `5 vagas disponíveis`, e não contém
   `Ingressos esgotados`. A página de gestão contém `Publicado`.
7. **Página de gestão (F02-AC4).** `curl -s -b a.jar $WEB/organizador/eventos/$ID` responde `200`
   e contém `action="/organizador/eventos/$ID/editar"` com os cinco campos
   (`name`, `startsAt` com `type="datetime-local"`, `venue`, `capacity`, `price`) já
   preenchidos, entre eles `value="100,00"` e `value="2030-01-15T20:00"`.
8. **Editar (F02-AC1, F02-AC4).** POST em `$WEB/organizador/eventos/$ID/editar` (cookie `a.jar`)
   com `name=Show do Bar`, `startsAt=2030-01-15T20:00`, `venue=Bar do Zé`, `capacity=8`,
   `price=120,00` responde `302`; `$PSQL "select price_cents, capacity from events where id='$ID'"`
   imprime `12000|8`. Repetido com `startsAt=2020-01-01T10:00` responde `422` e o banco continua
   `12000|8`; o mesmo vale para `price=0`, `capacity=1.5` e `capacity=0`.
9. **Lotação abaixo das ocupadas (F02-AC3).** Insira três ingressos:
   `$PSQL "insert into tickets (id,code,event_id,buyer_email,price_cents,status,gateway_outcome,gateway_due_at) values ('t1','AAAAAAA1','$ID','x@x.com',12000,'pending','approved',now()+interval '1 hour'),('t2','AAAAAAA2','$ID','x@x.com',12000,'confirmed','approved',now()),('t3','AAAAAAA3','$ID','x@x.com',12000,'declined','declined',now())"`.
   Ocupadas = 2 (pendente + confirmado; o recusado não conta). Editar com `capacity=1` responde
   `422` com mensagem que cita as vagas ocupadas (`2`) e o banco continua `capacity = 8`.
   Editar com `capacity=2` responde `302` (igual às ocupadas é aceito). Nesse ponto
   `curl -s $WEB/` mostra `Ingressos esgotados` para o evento e não mostra `vagas disponíveis`
   para ele. Editar com `capacity=10` responde `302`, o banco grava `10`, e a vitrine mostra
   `8 vagas disponíveis` e não mostra `Ingressos esgotados`.
10. **Outro organizador (F02-AC5, R13).** Com `b.jar`: `GET /organizador/eventos/$ID` responde
    `404` e o corpo não contém `Show do Bar`; `POST .../editar` (com campos válidos e
    `name=Invadido`) e `POST .../publicar` respondem `404` e o banco mantém o nome e os valores;
    `GET /organizador` não lista o evento. `GET /organizador/eventos/inexistente` com `a.jar`
    responde `404`.
11. **Visitante e participante (R13).** Sem cookie, `GET /organizador`,
    `GET /organizador/eventos/novo` e `GET /organizador/eventos/$ID` respondem `302` com
    `Location: /entrar`; um `POST .../editar` sem cookie também. Com `p.jar`, os mesmos
    endereços respondem `403`.
12. **Evento cancelado não edita nem publica.** `$PSQL "update events set cancelled_at = now() where id='$ID'"`
    (a F06 só faz isso). `curl -s $WEB/` deixa de conter `Show do Bar`.
    `POST .../editar` com campos válidos responde `409` e o banco mantém os valores;
    `POST .../publicar` responde `409`. A página de gestão (`a.jar`) responde `200` e contém
    `Cancelado`.
13. **Escape.** Crie e publique (itens 3 e 6) um evento com
    `name=<script>alert(1)</script>`. `curl -s $WEB/` e a página de gestão contêm
    `&lt;script&gt;` e não contêm `<script>alert(1)`.
14. **Seção extra na gestão (ponto de extensão).** `./scripts/gates.sh` termina com código 0 e o
    Vitest mostra aprovados os arquivos `test/events/sections.test.ts` (seção falsa aparece na
    página, em ordem, e não renderiza para evento inexistente ou de outro organizador) e
    `test/events/routes.test.ts`. `AGENTS.md` tem a seção que documenta
    `manageSections.register({ id, order, render })`, o contexto, o HTML confiável e as rotas
    `POST /organizador/eventos/:id/...`.
15. **Gates.** `./scripts/gates.sh` termina com código 0 (tipos, lint e testes) e não deixa
    containers `catraca-gates-*` (`docker ps -a --format '{{.Names}}' | grep catraca-gates` vazio).
    Os testes `preço "100,00" vira 10000; "0", "-1" e lotação "1.5" são rejeitados`,
    `data no passado é rejeitada ao criar e editar`,
    `lotação abaixo das ocupadas é rejeitada e aumento é aceito`,
    `rascunho não aparece na vitrine e publicado aparece` e
    `evento de outro organizador responde 404 sem o nome do evento` estão na saída.
16. **Encerramento.** `./scripts/down.sh` termina com código 0, nenhum container do projeto
    fica rodando e a porta 3000 não responde.

## Mapa dos critérios do PRD

| Critério | Itens |
|---|---|
| F02-AC1 (R01: cinco campos; rejeita data passada, lotação < 1 ou não inteira, preço não positivo) | 3, 4, 8, 15 |
| F02-AC2 (R02: rascunho fora da vitrine; publicado aparece) | 5, 6, 12, 15 |
| F02-AC3 (R03: lotação abaixo das ocupadas rejeitada; aumento aceito) | 9, 15 |
| F02-AC4 (R04: página `/organizador/eventos/:id` com editar e publicar) | 6, 7, 8, 14 |
| F02-AC5 (R13: outro organizador não vê o evento na lista nem pela URL) | 3, 10, 11, 15 |
| X-1 (organizador da seed entra e cria evento registrado como dele) | 1, 3 |
