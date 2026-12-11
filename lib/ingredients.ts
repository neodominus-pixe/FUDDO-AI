/**
 * One key per ingredient, however it was typed: "Seared Duck  Breast!" and "seared duck breast" are the same food
 * and share one texture. Deliberately conservative: it does not strip words, because "duck breast" and "duck
 * leg" must not share a picture.
 */
export function normalizeIngredient(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9%&' -]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
    .trim()
}

