# F02: plano

1. Spec, plano e contrato (primeiro commit).
2. Formato e validação, em TDD (`test/events/validate.test.ts`): preço, lotação, data.
3. Serviço, em TDD (`test/events/service.test.ts`): `lockEvent`, `occupiedSeats`,
   `availableSeats`, `listOnSale`, `getOwnedEvent`, criar, editar (trava antes de contar,
   cancelado não edita) e publicar.
4. Registro de seções (`src/events/sections.ts`) e `buildApp` decorando `manageSections`.
5. Rotas e páginas, em TDD (`test/events/routes.test.ts`): vitrine, lista do organizador,
   criar, gestão, editar, publicar, 404 de outro organizador, papéis, seção falsa.
6. `AGENTS.md`: documentar o ponto de extensão e `formatBRL`.
7. Verificação: `gates.sh`; `up.sh` com rascunho fora da vitrine e publicado dentro; `down.sh`.
