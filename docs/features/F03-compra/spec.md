# F03: compra, gateway simulado e Meus ingressos

Cobre R05 a R09 e R03 (preço pago) do PRD; critérios F03-AC1 a F03-AC7 e X-2.

## Comportamento

- **Compra** (`purchase`): uma compra é um ingresso. Roda em uma transação que trava a linha do
  evento (`lockEvent`, `SELECT ... FOR UPDATE`) **antes** de contar as vagas (`occupiedSeats`) e
  só então insere. Não existe contador de vagas guardado. Compras simultâneas do mesmo evento
  se enfileiram na trava, então as ocupadas nunca passam da lotação.
- **Ordem dos erros** (contrato fixo que a F04 mapeia): `invalid_request` (cartão que não tem
  exatamente 16 dígitos ou e-mail inválido; checado primeiro e sem tocar no banco),
  `event_not_available` (evento inexistente, rascunho ou cancelado), `sold_out` (sem vaga).
- **Ingresso**: `id` `tkt_` + minúsculas e dígitos; `code` de 8 caracteres A-Z0-9, único (nova
  tentativa em colisão); `status` `pending`; `price_cents` é o preço do evento no momento da
  compra e nunca muda depois; `gateway_outcome` e `gateway_due_at` vêm de `simulateGateway`,
  com o atraso multiplicado por `delayScale` (`GATEWAY_DELAY_SCALE`, padrão 1; só testes mudam).
- **Gateway simulado** (`simulateGateway`): finais 0001 e 0003 aprovam, qualquer outro final
  recusa. Atraso: finais 0001, 0002 e demais, 2000 a 4000 ms; 0003 e 0004, 31000 a 39000 ms.
  A resposta da compra nunca espera o gateway.
- **Processador** (`settleDueTickets`): um único `UPDATE ... WHERE status = 'pending' AND
  gateway_due_at <= now`, que grava `confirmed` (aprovado) ou `declined`. Só altera ingresso
  ainda pendente, então cancelamentos e check-ins posteriores nunca são revertidos. O horário
  está no banco: sobrevive a reinício do servidor. `server.ts` o chama a cada 500 ms
  (`gatewayTick` em `src/tickets/tick.ts`).
- **Recusa libera a vaga**: `declined` não conta em `occupiedSeats`.

## Telas e rotas

- Vitrine (`/`, da F02): cada evento com vaga ganha um formulário de compra (campo do cartão);
  sem vaga mostra `Ingressos esgotados` no lugar do formulário. Gancho mínimo na F02: o
  `include` de `ingressos/_comprar` em `views/eventos/vitrine.eta` e `availableSeats` em
  `listItem` (`src/events/view.ts`).
- `POST /eventos/:id/comprar` (campo `card`): visitante vai para `/entrar`; organizador recebe
  403; participante compra. Sucesso: `302` para `/meus-ingressos`. `sold_out`: `409` com
  `Ingressos esgotados`. Cartão inválido: `422` com mensagem, sem ingresso. Evento
  indisponível: `404`.
- `GET /meus-ingressos` (só participante): evento, status (rótulo) e código dos próprios
  ingressos, mais recentes primeiro. `STATUS_LABEL` em `src/tickets/status.ts`.
- `buyer_user_id` e `buyer_email` vêm do participante logado.

## Fora do escopo

Idempotência de envio duplo (só segurança: dois envios são duas compras válidas); cobrança real;
e-mail; API de parceiros (F04).
