import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // Os testes de banco dividem um único banco e recriam o esquema.
    fileParallelism: false,
    env: { TZ: 'America/Sao_Paulo' },
  },
});
