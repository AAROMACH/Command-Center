/**
 * An amount for reading, without the $: 1012.94 → "1,012.94". Rounds exactly as
 * toFixed(2) does, so a figure never changes by a cent from what's stored.
 * Display only: never use it for input values, CSV exports or sums.
 */
export function cents(value: number): string {
  const [whole, dec] = Number(value).toFixed(2).split('.');
  return dec === undefined ? whole : `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${dec}`;
}
