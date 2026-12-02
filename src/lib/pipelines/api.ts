import type { Deal, Pipeline, PipelineStage } from '@/types';

export class PipelineRequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function read<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new PipelineRequestError(body?.error || 'Pipeline request failed', response.status);
  return body as T;
}

export async function fetchPipelines() {
  return read<{ pipelines: Pipeline[]; stages: PipelineStage[] }>(
    await fetch('/api/crm/pipelines', { cache: 'no-store' })
  );
}

export async function fetchDeals(filter: { pipelineId?: string; contactId?: string } = {}) {
  const params = new URLSearchParams();
  if (filter.pipelineId) params.set('pipelineId', filter.pipelineId);
  if (filter.contactId) params.set('contactId', filter.contactId);
  return (await read<{ deals: Deal[] }>(
    await fetch(`/api/crm/pipelines/data?${params}`, { cache: 'no-store' })
  )).deals;
}

export async function createPipeline(name: string, stages: { name: string; color: string }[], seed = false) {
  return read<{ pipeline: Pipeline; created: boolean }>(
    await fetch('/api/crm/pipelines', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, stages, seed }),
    })
  );
}

export async function pipelineAction<T = { ok: true }>(action: string, data: Record<string, unknown>) {
  return read<T>(await fetch('/api/crm/pipelines/data', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action, ...data }),
  }));
}
