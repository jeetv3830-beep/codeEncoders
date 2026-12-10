/** Stable id: the same question text keeps the same id across calls. */
export function makeQuestionId(category: string, text: string): string {
  const slug = (value: string) =>
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40);

  let hash = 0;
  for (let i = 0; i < text.length; i++) {
    hash = (hash << 5) - hash + text.charCodeAt(i);
    hash |= 0;
  }

  return `q-${slug(category)}-${slug(text)}-${Math.abs(hash).toString(36).slice(0, 5)}`;
}
