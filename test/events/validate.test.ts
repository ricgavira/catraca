import { describe, expect, it } from 'vitest';
import { escapeHtml, formatBRL, formatDateTime, toInputValue } from '../../src/events/format.js';
import { parseEventForm } from '../../src/events/validate.js';

const NOW = new Date('2026-12-16T12:00:00-03:00');
const valid = {
  name: 'Show do Bar',
  startsAt: '2030-01-15T20:00',
  venue: 'Bar do Zé',
  capacity: '5',
  price: '100,00',
};
const parse = (over: Record<string, string> = {}) => parseEventForm({ ...valid, ...over }, NOW);

describe('parseEventForm', () => {
  it('preço "100,00" vira 10000; "0", "-1" e lotação "1.5" são rejeitados', () => {
    const ok = parse();
    expect(ok.ok && ok.value).toEqual({
      name: 'Show do Bar',
      startsAt: new Date('2030-01-15T20:00:00-03:00'),
      venue: 'Bar do Zé',
      capacity: 5,
      priceCents: 10000,
    });

    for (const price of ['0', '0,00', '-1', '-1,00', 'abc', '', '10,999', '1e3', '1,2,3', ' ']) {
      const r = parse({ price });
      expect(r.ok, `preço ${JSON.stringify(price)}`).toBe(false);
      expect(!r.ok && r.errors.join(' ')).toContain('Preço');
    }
    for (const capacity of ['1.5', '1,5', '0', '-1', 'abc', '', '12345678']) {
      const r = parse({ capacity });
      expect(r.ok, `lotação ${JSON.stringify(capacity)}`).toBe(false);
      expect(!r.ok && r.errors.join(' ')).toContain('Lotação');
    }
  });

  it.each([
    ['100,00', 10000],
    ['100.00', 10000],
    ['100', 10000],
    ['100,5', 10050],
    ['0,01', 1],
    ['  15,90 ', 1590],
    ['99999,99', 9999999],
  ])('preço %s vale %i centavos', (price, cents) => {
    const r = parse({ price });
    expect(r.ok && r.value.priceCents).toBe(cents);
  });

  it('lotação de 1 em diante é aceita, com espaços nas pontas', () => {
    expect(parse({ capacity: '1' }).ok).toBe(true);
    const r = parse({ capacity: ' 300 ' });
    expect(r.ok && r.value.capacity).toBe(300);
  });

  it('data no passado ou igual a agora é rejeitada; futura é aceita', () => {
    for (const startsAt of ['2020-01-01T10:00', '2026-12-16T12:00', '2026-12-16T11:59']) {
      const r = parse({ startsAt });
      expect(r.ok, startsAt).toBe(false);
      expect(!r.ok && r.errors.join(' ')).toContain('futuro');
    }
    expect(parse({ startsAt: '2026-12-16T12:01' }).ok).toBe(true);
    expect(parse({ startsAt: '2030-01-15T20:00:30' }).ok).toBe(true);
  });

  it.each(['', 'amanhã', '2030-02-31T10:00', '2030-13-01T10:00', '2030-01-15', '2030-01-15T25:00'])(
    'data inválida %j é rejeitada',
    (startsAt) => {
      const r = parse({ startsAt });
      expect(r.ok).toBe(false);
      expect(!r.ok && r.errors.join(' ')).toContain('Data');
    },
  );

  it('nome e local são obrigatórios e perdem espaços nas pontas', () => {
    expect(parse({ name: '  ' }).ok).toBe(false);
    expect(parse({ venue: '' }).ok).toBe(false);
    const r = parse({ name: '  Show  ', venue: ' Bar ' });
    expect(r.ok && [r.value.name, r.value.venue]).toEqual(['Show', 'Bar']);
  });

  it('junta todos os erros de uma vez', () => {
    const r = parseEventForm({}, NOW);
    expect(!r.ok && r.errors).toHaveLength(5);
  });
});

describe('formatação', () => {
  it('formatBRL usa vírgula, milhar com ponto e espaço comum', () => {
    expect(formatBRL(10000)).toBe('R$ 100,00');
    expect(formatBRL(35000)).toBe('R$ 350,00');
    expect(formatBRL(5)).toBe('R$ 0,05');
    expect(formatBRL(123456)).toBe('R$ 1.234,56');
    expect(formatBRL(100000000)).toBe('R$ 1.000.000,00');
  });

  it('escapeHtml escapa os cinco caracteres perigosos', () => {
    expect(escapeHtml(`<a href="x">Tom & 'Jerry'</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;Tom &amp; &#39;Jerry&#39;&lt;/a&gt;',
    );
  });

  it('datas saem no fuso de São Paulo', () => {
    const d = new Date('2030-01-15T23:30:00Z'); // 20:30 em São Paulo
    expect(formatDateTime(d)).toBe('15/01/2030 20:30');
    expect(toInputValue(d)).toBe('2030-01-15T20:30');
  });
});
