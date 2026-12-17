# Catraca: desenho do projeto

## Intenção
Entregar o desafio "Catraca: do brief ao produto em modo agente" (MBA IA): um MVP de venda de ingressos, construído por agentes, num repositório público em `ricgavira`. A referência é o enunciado em PDF. As regras R01 a R13, o gateway simulado, a API de parceiros e o Fluxo do avaliador valem como estão lá e não são repetidos aqui. O PDF será a fonte do PRD.

## Objetivos
- Passos 1 a 18 do Fluxo do avaliador passando na `main`, a partir de um clone limpo.
- Todos os artefatos exigidos: PRD, spec, plano e contrato por feature, relatórios, arquivo de estado, AGENTS.md e README.

## Não objetivos
O "Fora de escopo" do enunciado: deploy, gateway real, e-mail, design visual, tempo real, mais de um ingresso por compra.

## Anti-objetivos
- Features que passam sozinhas e quebram juntas.
- Avaliador que conserta código ou relatório editado depois do commit.
- Peças que o enunciado não pede (fila externa, cache, SPA).

## Restrições
- A máquina do avaliador tem só Linux ou macOS, Docker, Git e Node LTS.
- Desenvolvimento no WSL (Ubuntu 22.04), em `~/projetos/catraca`.
- Scripts com fim de linha LF (`.gitattributes`).

## Abordagens consideradas
| Abordagem | Troca | Decisão |
|---|---|---|
| **A. Um servidor Fastify com HTML gerado no servidor e a API JSON** | Menos peças; visual simples | **Escolhida**: design não é avaliado e recarregar a página basta |
| B. Next.js | Tudo integrado, mas com cache e renderização que complicam a avaliação | Descartada |
| C. SPA React + API separada | Interface melhor, com dois builds e mais integração | Descartada |

## Decisões
Você escolheu TypeScript. O restante abaixo é proposta minha.

**Base**
- Node LTS, TypeScript, Fastify, templates no servidor (Eta).
- PostgreSQL com SQL direto (`pg`) e migrações em arquivos `.sql`.
- `$WEB` e `$API` no mesmo endereço: `http://localhost:3000`.
- Dinheiro em centavos (inteiro). Cada ingresso guarda o preço pago.

**Lotação sob concorrência (R07, R03, R05)**
- A compra abre uma transação, trava a linha do evento (`SELECT ... FOR UPDATE`), conta pendentes e confirmados e insere o ingresso.
- Editar a lotação e cancelar usam a mesma trava.
- Vitrine e API chamam o mesmo serviço de compra.
- Não há contador de vagas guardado: a contagem vem sempre dos ingressos.
- Alternativas: contador com atualização condicional (mais rápido, pode dessincronizar) e isolamento serializável (exige repetir transações).
- Prova: teste que dispara 30 compras para 5 vagas, repetido em vários eventos.

**Gateway assíncrono (R06, R08)**
- A compra grava no ingresso o resultado simulado e o horário da resposta.
- Um processador no mesmo servidor lê os vencidos a cada 500 ms e só altera ingressos ainda pendentes.
- Nada se perde se o servidor reiniciar.
- Atrasos: 2 a 4 s nos cartões rápidos e 31 a 39 s nos lentos. Há um fator de escala só para testes; o padrão é 1.

**Cancelamento (R11)**
- Uma única transação marca o evento, passa pendentes a cancelados e confirmados a estornados.
- Resposta atrasada do gateway é ignorada, porque o ingresso já não está pendente.

**Check-in e painel (R10, R12)**
- O check-in segue a ordem de R10 e não admite duas entradas com o mesmo código.
- O painel é calculado por consulta. Check-ins contam só ingressos confirmados.

**Acesso (R13)**
- Sessão por cookie; senhas com `scrypt`.
- Evento de outro organizador responde 404.

**Regra em aberto no enunciado**
- A data futura é validada ao criar e ao editar, como diz R01. Publicar não valida de novo.

## Harness
- `./scripts/up.sh`: `docker compose up` com app e banco, migra, roda a seed e espera ficar saudável.
- `./scripts/down.sh`: derruba tudo e mantém o volume, para a nova subida exercitar a seed repetida.
- `./scripts/gates.sh`: tipos, lint e testes (unitários, integração com banco e concorrência) em containers, que ele mesmo remove.
- Um script que executa o Fluxo do avaliador contra o ambiente no ar.

## Features e waves
| ID | Feature | Regras | Depende de | Wave |
|---|---|---|---|---|
| F01 | Base, harness, contas e seed | R13 (login e papéis) | nenhuma | 1 |
| F02 | Eventos, vitrine e gestão | R01 a R04, R13 | F01 | 2 |
| F03 | Compra, gateway e "Meus ingressos" | R05 a R09 | F02 | 3 |
| F04 | API de parceiros | contrato fixo, R07 | F03 | 4, em paralelo |
| F05 | Check-in | R10 | F03 | 4, em paralelo |
| F06 | Cancelamento | R11 | F03 | 4, em paralelo |
| F07 | Painel | R12 | F04, F05, F06 | 5 |

Para reduzir conflitos na wave 4, cada feature tem seus próprios arquivos de rota e de trecho de página. O esquema do banco é definido até a F03.

## Ciclo por feature
1. Spec, plano e contrato.
2. Um agente implementa na própria branch (worktree na wave 4) e abre o PR.
3. Um subagente novo, sem o contexto do implementador, avalia contra o contrato e grava um relatório novo em `docs/features/FNN/evaluations/`, com data, commit, ferramenta, modelo e evidências.
4. Reprovou: o implementador corrige e há nova avaliação, com outro relatório.
5. Aprovou: merge e atualização de `docs/state.json`.

Na wave 4, as três branches começam juntas, então os commits dos PRs se sobrepõem no tempo. Ao final, o Fluxo do avaliador roda na `main` a partir de um clone limpo.

## Publicação
- O repositório público `ricgavira/catraca` é criado logo no início, porque os PRs dependem dele.
- O README traz só credenciais fictícias de seed e a chave de parceiro local.
- O PDF do curso não vai para o repositório.

## Fica a cargo de quem implementa
Nomes de tabelas e rotas internas, formato dos IDs, biblioteca de testes e lint, e o HTML das telas.
