import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { every } from '../src/every.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('every', () => {
  it('repete a tarefa no intervalo até ser parado', async () => {
    const task = vi.fn(async () => {});
    const stop = every(500, task, () => {});

    await vi.advanceTimersByTimeAsync(1500);
    expect(task).toHaveBeenCalledTimes(3);

    stop();
    await vi.advanceTimersByTimeAsync(1500);
    expect(task).toHaveBeenCalledTimes(3);
  });

  it('não sobrepõe execuções', async () => {
    const task = vi.fn(() => new Promise<void>((done) => setTimeout(done, 2000)));
    const stop = every(500, task, () => {});

    await vi.advanceTimersByTimeAsync(2400);

    expect(task).toHaveBeenCalledTimes(1);
    stop();
  });

  it('informa o erro e continua', async () => {
    const onError = vi.fn();
    const task = vi.fn(async () => {
      throw new Error('falhou');
    });
    const stop = every(500, task, onError);

    await vi.advanceTimersByTimeAsync(1000);

    expect(task).toHaveBeenCalledTimes(2);
    expect(onError).toHaveBeenCalledTimes(2);
    stop();
  });
});
