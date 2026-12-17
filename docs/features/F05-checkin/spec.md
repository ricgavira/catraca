# F05: check-in (spec)

## Escopo
O organizador dono do evento confere o código de um ingresso na página de gestão e marca a
entrada. Regras: R10 (mensagens e ordem), R04 (só o dono opera) e R13 (papéis). Critérios:
F05-AC1 a AC3 e cruzados X-5 (F02→F05) e X-6 (F03→F05) do PRD.

## Decisões

### Mensagens e ordem (R10)
`checkIn` avalia nesta ordem e para na primeira que vale:
1. código inexistente **ou** de outro evento: `Ingresso inválido para este evento`;
2. evento cancelado (`events.cancelled_at` não nulo): `Evento cancelado`;
3. ingresso com status diferente de `confirmed` (pendente, recusado, cancelado, estornado):
   `Ingresso não confirmado`;
4. ingresso já com `checked_in_at`: `Ingresso já utilizado`;
5. senão grava `checked_in_at = now` e responde `Entrada liberada`.

Consequência da ordem: em evento cancelado, código **deste** evento responde `Evento cancelado`
(mesmo se estiver estornado ou já usado); código de outro evento continua inválido.

### Código digitado (F05-AC3)
`trim` e caixa alta antes da busca: `" ab12cd34 "` vale `AB12CD34`. Texto vazio é código
inexistente (mensagem 1). O código ecoado na tela é o digitado, escapado.

### Atomicidade (F05-AC2)
A marca é um único `UPDATE tickets SET checked_in_at = $now WHERE id = $id AND status =
'confirmed' AND checked_in_at IS NULL RETURNING id`. Duas requisições simultâneas: o banco
serializa na linha do ingresso e só uma recebe a linha de volta (`Entrada liberada`); a outra
relê o ingresso e responde `Ingresso já utilizado`. Não há trava no evento (a F06 trava o
evento ao cancelar). Sem coluna nova nem migração: `checked_in_at` existe desde a F01.
O evento é lido sem trava de linha: o cancelamento da F06 grava `cancelled_at` em paralelo; o
resultado vale para o instante da leitura.

### Posse e papéis (R04, R13, X-5)
`POST /organizador/eventos/:id/checkin` exige papel organizador (`requireRole`: visitante
`302 /entrar`, participante `403`) e usa `getOwnedEvent`: evento alheio ou inexistente dá
`404` igual ao da F02, sem dado algum. O check-in só existe como seção da página de gestão,
registrada com `app.manageSections.register({ id: 'checkin', order: 100 })`; a F02 não é editada.

### Tela
A seção traz um formulário (campo `code`, botão) e uma área de resultado vazia. O POST responde
`200` com a página (`views/checkin/resultado.eta`): o formulário de novo, o código digitado e a
mensagem em `<p data-checkin-result="...">`. O formulário continua disponível em evento
cancelado, para valer a regra 2. Todo texto de usuário é escapado.

## Fora do escopo
Contagem de check-ins no painel (F07), cancelamento (F06), desfazer check-in.
