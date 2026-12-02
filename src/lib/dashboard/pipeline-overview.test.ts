import { describe, expect, it } from 'vitest';
import type { Deal, Pipeline, PipelineStage } from '@/types';
import type { DashboardOverview } from './overview';
import { withPipelineOverview } from './pipeline-overview';

describe('withPipelineOverview', () => {
  it('replaces legacy pipeline totals, won metrics and timezone buckets with PostgreSQL data', () => {
    const base = {
      periodStart: '2026-02-01T00:00:00Z',
      previousStart: '2026-01-01T00:00:00Z', previousEnd: '2026-02-01T00:00:00Z',
      timeZone: 'America/New_York', unit: 'day',
      kpis: { dealsWon: 999, dealsWonPrevious: 999, dealsWonValue: 999, resolved: 8 },
      volume: { series: [{ t: '2026-02-02T00:00', dealsWon: 999, incoming: 7 }], hourly: [3] },
      attention: { waiting: 2 },
    } as DashboardOverview;
    const pipelines = [{ id: 'p', name: 'Sales' }] as Pipeline[];
    const stages = [{ id: 's', pipeline_id: 'p', name: 'New', color: '#000000' }] as PipelineStage[];
    const deals = [
      { pipeline_id: 'p', stage_id: 's', status: 'open', value: 10, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' },
      { pipeline_id: 'p', stage_id: 's', status: 'won', value: 30, created_at: '2026-02-01T00:00:00Z', closed_at: '2026-02-03T02:00:00Z' },
      { pipeline_id: 'p', stage_id: 's', status: 'won', value: 20, created_at: '2026-01-01T00:00:00Z', closed_at: '2026-01-15T00:00:00Z' },
    ] as (Deal & { closed_at?: string })[];
    const result = withPipelineOverview(base, pipelines, stages, deals, Date.parse('2026-02-04T00:00:00Z'));
    expect(result.kpis).toMatchObject({ dealsWon: 1, dealsWonPrevious: 1, dealsWonValue: 30 });
    expect(result.volume.series[0].dealsWon).toBe(1);
    expect(result.pipeline.stages[0]).toMatchObject({ dealCount: 1, totalValue: 10 });
    expect(result.pipeline.stats[0]).toMatchObject({ won: 1, lost: 0, idleDeals: 1 });
    expect(result.kpis.resolved).toBe(8);
    expect(result.volume.series[0].incoming).toBe(7);
    expect(result.volume.hourly).toEqual([3]);
    expect(result.attention).toEqual({ waiting: 2 });
  });

  it('uses the requested timezone for hourly win buckets and clears placeholder metrics', () => {
    const base = {
      periodStart: '2026-02-02T00:00:00Z',
      previousStart: '2026-02-01T00:00:00Z', previousEnd: '2026-02-02T00:00:00Z',
      timeZone: 'America/New_York', unit: 'hour',
      kpis: { dealsWon: 20, dealsWonPrevious: 20, dealsWonValue: 20 },
      volume: { series: [{ t: '2026-02-02T21:00', dealsWon: 20 }] },
    } as DashboardOverview;
    const deals = [{
      pipeline_id: 'p', stage_id: 's', status: 'won', value: 50,
      created_at: '2026-02-02T00:00:00Z', closed_at: '2026-02-03T02:25:00Z',
    }] as (Deal & { closed_at: string })[];
    const result = withPipelineOverview(base, [], [], deals);
    expect(result.kpis).toMatchObject({ dealsWon: 1, dealsWonPrevious: 0, dealsWonValue: 50 });
    expect(result.volume.series[0].dealsWon).toBe(1);
    expect(result.pipeline).toEqual({ pipelines: [], stages: [], stats: [] });
  });
});
