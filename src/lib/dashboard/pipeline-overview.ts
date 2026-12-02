import type { Deal, Pipeline, PipelineStage } from '@/types';
import type { DashboardOverview } from './overview';

type ClosedDeal = Deal & { closed_at?: string | null };

function localBucket(date: string, timeZone: string, hour: boolean): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(date));
  const part = (key: string) => parts.find((p) => p.type === key)?.value ?? '00';
  return `${part('year')}-${part('month')}-${part('day')}T${hour ? part('hour') : '00'}:00`;
}

export function withPipelineOverview(
  overview: DashboardOverview,
  pipelines: Pipeline[],
  stages: PipelineStage[],
  deals: ClosedDeal[],
  now = Date.now(),
): DashboardOverview {
  const start = new Date(overview.periodStart).getTime();
  const previousStart = new Date(overview.previousStart).getTime();
  const previousEnd = new Date(overview.previousEnd).getTime();
  const inPeriod = (d: ClosedDeal, status: 'won' | 'lost') =>
    d.status === status && !!d.closed_at && new Date(d.closed_at).getTime() >= start;
  const won = deals.filter((d) => inPeriod(d, 'won'));
  const previousWon = deals.filter((d) => {
    if (d.status !== 'won' || !d.closed_at) return false;
    const time = new Date(d.closed_at).getTime();
    return time >= previousStart && time < previousEnd;
  });
  const buckets = new Map<string, number>();
  for (const deal of won) {
    const key = localBucket(deal.closed_at!, overview.timeZone, overview.unit === 'hour');
    buckets.set(key, (buckets.get(key) ?? 0) + 1);
  }
  return {
    ...overview,
    kpis: {
      ...overview.kpis, dealsWon: won.length, dealsWonPrevious: previousWon.length,
      dealsWonValue: won.reduce((sum, d) => sum + Number(d.value || 0), 0),
    },
    volume: {
      ...overview.volume,
      series: overview.volume.series.map((point) => ({ ...point, dealsWon: buckets.get(point.t) ?? 0 })),
    },
    pipeline: {
      pipelines: pipelines.map(({ id, name }) => ({ id, name })),
      stages: stages.map((s) => {
        const open = deals.filter((d) => d.stage_id === s.id && d.status === 'open');
        return { id: s.id, pipelineId: s.pipeline_id, name: s.name, color: s.color,
          dealCount: open.length, totalValue: open.reduce((sum, d) => sum + Number(d.value || 0), 0) };
      }),
      stats: pipelines.map((p) => {
        const own = deals.filter((d) => d.pipeline_id === p.id);
        const wins = own.filter((d) => inPeriod(d, 'won'));
        const durations = wins.map((d) => (new Date(d.closed_at!).getTime() - new Date(d.created_at).getTime()) / 86400000);
        return {
          pipelineId: p.id, won: wins.length, lost: own.filter((d) => inPeriod(d, 'lost')).length,
          avgDaysToWin: durations.length ? durations.reduce((sum, n) => sum + n, 0) / durations.length : null,
          idleDeals: own.filter((d) => d.status === 'open' && new Date(d.updated_at ?? d.created_at).getTime() < now - 7 * 86400000).length,
        };
      }),
    },
  };
}
