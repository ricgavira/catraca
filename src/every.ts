/**
 * Roda `task` a cada `ms`, contados do fim da execução anterior (sem sobreposição).
 * Um erro é informado e não interrompe o ciclo. Devolve a função que para.
 */
export function every(
  ms: number,
  task: () => Promise<unknown>,
  onError: (err: unknown) => void,
): () => void {
  let stopped = false;
  let timer = setTimeout(run, ms);

  async function run() {
    try {
      await task();
    } catch (err) {
      onError(err);
    }
    if (!stopped) timer = setTimeout(run, ms);
  }

  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
