import type { Contact, Tag } from '@/types';

interface ContactsResponse {
  contacts: (Contact & { tags: Tag[] })[];
  totalCount: number;
}

export async function readJson<T>(response: Response): Promise<T> {
  const body = (await response.json().catch(() => null)) as
    ({ error?: string } & T) | null;
  if (!response.ok) {
    throw new Error(body?.error || 'The contacts request failed');
  }
  if (!body) throw new Error('The contacts response was invalid');
  return body;
}

export async function crmRequest<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  return readJson<T>(await fetch(`/api/crm${path}`, {
    method,
    ...(body === undefined ? {} : {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  }));
}

export async function fetchContacts(input: {
  page: number;
  pageSize: number;
  search: string;
  tagIds: string[];
}): Promise<ContactsResponse> {
  const params = new URLSearchParams({
    page: String(input.page),
    pageSize: String(input.pageSize),
  });
  if (input.search.trim()) params.set('search', input.search.trim());
  if (input.tagIds.length) params.set('tagIds', input.tagIds.join(','));
  return readJson<ContactsResponse>(
    await fetch(`/api/crm/contacts?${params.toString()}`)
  );
}

export async function fetchContactTags(): Promise<Tag[]> {
  const result = await readJson<{ tags: Tag[] }>(await fetch('/api/crm/tags'));
  return result.tags;
}

export async function findContactByPhone(phone: string) {
  const params = new URLSearchParams({ phone });
  const result = await readJson<{ contact: Contact | null }>(
    await fetch(`/api/crm/contacts/duplicate?${params.toString()}`)
  );
  return result.contact;
}

export async function saveContact(input: {
  id?: string;
  phone: string;
  name: string | null;
  email: string | null;
  company: string | null;
  tagIds?: string[];
}) {
  const { id, ...body } = input;
  const response = await fetch(
    id ? `/api/crm/contacts/${encodeURIComponent(id)}` : '/api/crm/contacts',
    {
      method: id ? 'PATCH' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }
  );
  return readJson<{ contact: Contact }>(response);
}

export async function deleteContact(id: string) {
  const response = await fetch(`/api/crm/contacts/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  return readJson<{ ok: true }>(response);
}

export async function deleteContacts(ids: string[]) {
  const response = await fetch('/api/crm/contacts/bulk-delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids }),
  });
  return readJson<{ deleted: number }>(response);
}
