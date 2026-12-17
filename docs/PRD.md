# PRD: Catraca (MVP)

## Problema
Eventos pequenos (shows em bar, workshops, meetups) precisam vender ingressos, controlar a entrada e acompanhar as vendas sem vender além da lotação.

## Usuários
- **Visitante:** vê a vitrine.
- **Participante:** cria conta, entra, sai, compra e vê os próprios ingressos.
- **Organizador:** vem da seed; cria e opera os próprios eventos.
- **Parceiro:** sistema externo que usa a API com uma chave.

## Regras do brief
- **R01** Evento: nome, data e hora de início, local, lotação (inteiro, mínimo 1), preço em reais maior que zero. Data de início no futuro ao criar e ao editar.
- **R02** Nasce rascunho. Só publicado e não cancelado aparece na vitrine e na API e aceita compras.
- **R03** Lotação nunca menor que as vagas ocupadas. Preço novo vale só para compras posteriores.
- **R04** Cada evento tem página de gestão com URL própria (editar, publicar, cancelar, check-in, painel).
- **R05** Vagas ocupadas = pendentes + confirmados. Disponíveis = lotação - ocupadas; zero em evento cancelado.
- **R06** Uma compra é um ingresso (vitrine ou API). Nasce pendente, ocupa vaga e é respondida sem esperar o gateway.
- **R07** Sem vaga, recusa: `Ingressos esgotados` na vitrine, `sold_out` na API. Ocupadas nunca passam da lotação, nem com compras simultâneas.
- **R08** Aprovado: confirmado. Recusado: recusado e a vaga é liberada.
- **R09** Ingresso tem código único. "Meus ingressos" mostra evento, status e código.
- **R10** Check-in: a primeira situação verdadeira define a mensagem: código inexistente ou de outro evento (`Ingresso inválido para este evento`); evento cancelado (`Evento cancelado`); não confirmado (`Ingresso não confirmado`); já passou (`Ingresso já utilizado`); senão `Entrada liberada`.
- **R11** Só evento publicado pode ser cancelado, sem volta: sai da vitrine e da API, não vende, não edita, não republica. Em até 10 s confirmados viram estornados e pendentes viram cancelados. Resposta posterior do gateway não muda status.
- **R12** Painel (vitrine + API): Confirmados (inclui os com check-in), Pendentes, Check-ins (confirmados com check-in), Vagas disponíveis (R05), Receita (valor pago pelos confirmados, preço da época), Estornados.
- **R13** Cada organizador só vê e opera os próprios eventos, inclusive pela URL direta. Participante e visitante não acessam a área.

Status (rótulo / API): pendente `pending`, confirmado `confirmed`, recusado `declined`, cancelado `cancelled`, estornado `refunded`. Check-in não é status (`checkedIn`).

## Features

| ID | Nome | Provides | Consumes | Wave |
|---|---|---|---|---|
| F01 | Base, harness, contas e seed | esquema do banco, sessão, papéis, comandos, seed | nada | 1 |
| F02 | Eventos, vitrine e gestão | evento publicado, trava e contagem de vagas, lista à venda, posse do evento, página de gestão | F01: sessão e papéis | 2 |
| F03 | Compra, gateway e Meus ingressos | serviço de compra, ingresso com código e status, processador do gateway | F02: evento publicado, trava, contagem | 3 |
| F04 | API de parceiros | três rotas do contrato fixo | F02: lista à venda; F03: compra e ingresso | 4 |
| F05 | Check-in | marca de entrada no ingresso | F02: posse e página de gestão; F03: código e status | 4 |
| F06 | Cancelamento | evento cancelado, ingressos estornados e cancelados | F02: trava e página de gestão; F03: ingressos e processador | 4 |
| F07 | Painel | números do evento | F04: vendas da API; F05: check-ins; F06: estornos | 5 |

## Grafo e waves

```
F01 -> F02 -> F03 -> F04 --\
        |       |--> F05 ---> F07
        |       \--> F06 --/
        \--> F04, F05, F06
```
Waves: 1 = F01; 2 = F02; 3 = F03; 4 = **F04, F05, F06 em paralelo**; 5 = F07.

## Critérios de aceite por feature

### F01
- F01-AC1 `up.sh` em clone limpo deixa o produto em `http://localhost:3000` com a seed carregada.
- F01-AC2 `down.sh` encerra tudo; subir de novo funciona, inclusive a seed (2 organizadores, 1 participante).
- F01-AC3 `gates.sh` passa e roda testes automatizados; nenhuma chave de pagamento é necessária.
- F01-AC4 Participante cria conta com nome, e-mail e senha, entra e sai.
- F01-AC5 (R13) Visitante e participante não acessam `/organizador`.
- F01-AC6 `AGENTS.md` tem comandos e mapa dos artefatos; `CLAUDE.md` aponta para ele.

### F02
- F02-AC1 (R01) Cria e edita com os cinco campos; data passada, lotação menor que 1 ou não inteira e preço não positivo são rejeitados.
- F02-AC2 (R02) Rascunho fica fora da vitrine; publicado aparece.
- F02-AC3 (R03) Lotação abaixo das ocupadas é rejeitada; aumento é aceito.
- F02-AC4 (R04) Cada evento tem a página `/organizador/eventos/:id` com editar e publicar.
- F02-AC5 (R13) Outro organizador não vê o evento na lista nem pela URL.

### F03
- F03-AC1 (R06) A compra responde sem esperar o gateway, nasce pendente e ocupa vaga.
- F03-AC2 (R07) Sem vaga, `Ingressos esgotados`.
- F03-AC3 (R07) 30 compras simultâneas para lotação 5 resultam em exatamente 5 aceitas, repetido em 10 eventos.
- F03-AC4 (R08, R05) Cartão 0001 confirma em até 5 s; recusa libera a vaga; 0003 e 0004 respondem entre 30 e 40 s.
- F03-AC5 (R09) "Meus ingressos" mostra evento, status e código único.
- F03-AC6 Cartão sem 16 dígitos é rejeitado sem criar ingresso.
- F03-AC7 (R03) O ingresso guarda o preço da compra; mudança posterior não o altera.

### F04
- F04-AC1 As três rotas seguem o contrato fixo (campos, status HTTP, códigos).
- F04-AC2 Sem chave ou com chave errada: 401 `{"error":"unauthorized"}`, mesmo com corpo inválido.
- F04-AC3 Ordem dos erros da compra: 422 `invalid_request`, 404 `event_not_available`, 409 `sold_out`.
- F04-AC4 (R02) A listagem só traz publicados e não cancelados, com `availableSeats` de R05.
- F04-AC5 (R07) A rajada de 30 compras pela API dá 5 respostas 202 e 25 respostas 409.

### F05
- F05-AC1 (R10) Cada uma das cinco mensagens aparece na situação e na ordem definidas.
- F05-AC2 Dois check-ins simultâneos do mesmo código liberam uma única entrada.
- F05-AC3 Código com minúsculas ou espaços nas pontas é aceito.

### F06
- F06-AC1 (R11) Só evento publicado é cancelado, pelo dono.
- F06-AC2 (R11) Em até 10 s confirmados viram estornados e pendentes viram cancelados.
- F06-AC3 (R11) Resposta atrasada do gateway não muda status.
- F06-AC4 (R11, R05) Evento cancelado sai da vitrine, não vende, não edita, não republica e tem zero vagas.

### F07
- F07-AC1 (R12) Os seis números seguem as definições.
- F07-AC2 (R12) A receita usa o preço de cada compra (10000 + 10000 + 15000 = R$ 350,00).
- F07-AC3 (R04) O painel aparece na página de gestão e só para o dono (R13).

## Critérios cross-feature

| ID | Aresta | Critério | Coberto no contrato de |
|---|---|---|---|
| X-1 | F01→F02 | Organizador da seed entra e cria evento que fica registrado como dele | F02 |
| X-2 | F02→F03 | Evento publicado é comprável; rascunho não; a última vaga aparece como esgotada | F03 |
| X-3 | F02→F04 | Evento publicado pela gestão aparece na API com o mesmo nome, data, preço e vagas | F04 |
| X-4 | F03→F04 | Compra pela API ocupa vaga, passa pelo gateway e é consultável; compra da vitrine também é consultável | F04 |
| X-5 | F02→F05 | O check-in só é operável pelo dono, na página de gestão | F05 |
| X-6 | F03→F05 | Código comprado e confirmado libera entrada; pendente ou recusado não | F05 |
| X-7 | F02→F06 | O cancelamento feito na gestão tira o evento da vitrine e bloqueia a edição | F06 |
| X-8 | F03→F06 | Ingressos comprados mudam de status e o gateway não os reverte | F06 |
| X-9 | F04→F07 | Vendas da API somam no painel junto com as da vitrine | F07 |
| X-10 | F05→F07 | Entrada liberada aumenta Check-ins | F07 |
| X-11 | F06→F07 | Após cancelar: Confirmados, Pendentes, Check-ins, Vagas e Receita zeram; Estornados conta os antigos confirmados | F07 |
| X-12 | F06→F05 | No evento cancelado, o check-in responde `Evento cancelado`; código de outro evento continua inválido | F07 |
| X-13 | F06→F04 | Evento cancelado sai da listagem e a compra responde 404 `event_not_available` | F07 |

## Fora de escopo
Deploy; gateway real; e-mail e notificações; app mobile e qualidade visual; cadastro de organizador; mais de um ingresso por compra; mapa de assentos; cancelamento ou transferência pelo participante; atualização em tempo real.
