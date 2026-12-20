/**
 * Where the old Notion setup URL (`/integrations/notion/setup?type=...`) now goes: the picker
 * opens in the row on /integrations. Only `todos` is read from the query, so no query value
 * ever reaches the target.
 */
export function setupRedirect(params: { type?: string | string[] }): string {
  const type = Array.isArray(params.type) ? params.type[0] : params.type;
  return type === 'todos' ? '/integrations?pick=notion-todos' : '/integrations?pick=notion';
}
