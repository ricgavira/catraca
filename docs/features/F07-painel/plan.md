# F07: plano

TDD: cada passo começa por um teste que falha, depois o mínimo de código, depois verde e commit.

1. Spec, plano e contrato (primeiro commit); PR aberto contra `main`.
2. Testes que falham (`test/dashboard/dashboard.test.ts`), via HTTP (`inject`) em Postgres real:
   - R$ 350,00 com três confirmados a 10000, 10000 e 15000; Pendentes 0, Check-ins 0, Vagas 0;
   - check-ins contam só confirmados (estornado que tinha entrado não conta);
   - evento cancelado dá zeros e Estornados com os antigos confirmados;
   - vendas da API e da vitrine somam juntas (compra real pelas duas portas);
   - preço mudado de R$ 100,00 para R$ 150,00 no meio das vendas;
   - recusados e cancelados não entram; pendentes ocupam vaga; vagas nunca negativas;
   - organizador alheio e evento inexistente: 404 sem número; visitante 302; participante 403;
   - número da seção igual ao do banco para uma mistura aleatória de status;
   - HTML: seis rótulos exatos, `data-metric`, `R$ 1.234,50`, reflete o banco ao recarregar;
   - `eventDashboard` faz uma única consulta (espiada) e não usa contadores.
3. `src/dashboard/service.ts`: `eventDashboard` com uma consulta agregada.
4. `src/dashboard/routes.ts`: seção `painel` (ordem 300) via `app.manageSections.register`.
5. Verificação: `gates.sh`; pilha própria (`COMPOSE_PROJECT_NAME=catraca-f07 CATRACA_PORT=3107`)
   com atrasos reais, executando o Fluxo do avaliador (passos 1 a 16) por `curl`; `down.sh`.
6. PR pronto para revisão; avaliação por outro agente; sem merge pelo implementador.
