const TIME_ZONE = 'America/Sao_Paulo';

const parts = new Intl.DateTimeFormat('pt-BR', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function partsOf(date: Date): Record<string, string> {
  return Object.fromEntries(parts.formatToParts(date).map((p) => [p.type, p.value]));
}

/** `15/01/2030 20:30`, no fuso de São Paulo. */
export function formatDateTime(date: Date): string {
  const p = partsOf(date);
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`;
}

/** `2030-01-15T20:30`: valor de um `<input type="datetime-local">`, no fuso de São Paulo. */
export function toInputValue(date: Date): string {
  const p = partsOf(date);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/** Escapa texto para HTML (`& < > " '`), para as seções da página de gestão. */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Centavos como `R$ 1.234,56` (espaço comum, vírgula decimal, ponto no milhar). */
export function formatBRL(cents: number): string {
  const reais = String(Math.trunc(cents / 100)).replace(/\B(?=(\d{3})+$)/g, '.');
  return `R$ ${reais},${String(cents % 100).padStart(2, '0')}`;
}

/** Centavos como `100,00`: valor de um campo de preço. */
export function formatPriceInput(cents: number): string {
  return formatBRL(cents).slice(3).replace(/\./g, '');
}
