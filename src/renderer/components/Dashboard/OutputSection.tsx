import HeatmapGrid from '../shared/HeatmapGrid';
import DailyBarChart from '../shared/DailyBarChart';
import SectionDivider from './SectionDivider';
import { formatNumber, formatHour, computeRollups } from './stats-helpers';
import type { DailyCommitStats, CommitHeatmapEntry, CommitStreakInfo, CommitCadenceInfo } from '@shared/types';

// ─── Helpers ────────────────────────────────────────────────────────────────

function commitLevel(entry: CommitHeatmapEntry): number {
  if (entry.count >= 10) return 4;
  if (entry.count >= 6) return 3;
  if (entry.count >= 3) return 2;
  if (entry.count > 0) return 1;
  return 0;
}

function commitTooltip(entry: CommitHeatmapEntry): string {
  return `${entry.date}: ${entry.count} commit${entry.count !== 1 ? 's' : ''}`;
}

function TypePill({ type, count }: { type: string; count: number }): React.JSX.Element {
  const colors: Record<string, string> = {
    feat: 'bg-series-green/15 text-series-green',
    fix: 'bg-series-rose/15 text-series-rose',
    refactor: 'bg-series-blue/15 text-series-blue',
    docs: 'bg-series-purple/15 text-series-purple',
    test: 'bg-series-amber/15 text-series-amber',
    chore: 'bg-series-grey/15 text-series-grey',
    other: 'bg-series-grey/15 text-series-grey',
  };
  const color = colors[type] ?? colors.other;
  return (
    <span className={`text-xs px-1.5 py-0.5 rounded ${color}`}>
      {type} {count}
    </span>
  );
}

function basename(path: string): string {
  return path.split('/').pop() ?? path;
}

// ─── Component ──────────────────────────────────────────────────────────────

interface OutputSectionProps {
  collapsed: boolean;
  onToggle: () => void;
  dailyStats: DailyCommitStats | null;
  commitHeatmap: CommitHeatmapEntry[];
  streaks: CommitStreakInfo | null;
  cadence: CommitCadenceInfo | null;
  viewDate: string;
  onHeatmapSelect: (date: string) => void;
  dateLabel: string;
}

function OutputSection({
  collapsed,
  onToggle,
  dailyStats,
  commitHeatmap,
  streaks,
  cadence,
  viewDate,
  onHeatmapSelect,
  dateLabel,
}: OutputSectionProps): React.JSX.Element {
  const total = dailyStats?.total ?? 0;
  const rollups = computeRollups(commitHeatmap, e => e.count);
  const totalLines = (dailyStats?.totalInsertions ?? 0) + (dailyStats?.totalDeletions ?? 0);
  const aiCount = dailyStats?.aiAssisted ?? 0;
  const soloCount = dailyStats?.soloCount ?? 0;
  const aiPct = total >= 3 && aiCount > 0 ? Math.round((aiCount / total) * 100) : null;

  return (
    <>
      <SectionDivider
        label="Output"
        collapsed={collapsed}
        onToggle={onToggle}
        summary={`${total} commit${total !== 1 ? 's' : ''} · ${formatNumber(totalLines)} lines`}
      />

      {!collapsed && (
        <>
          {/* Headline */}
          <div className="flex items-baseline justify-between">
            <div>
              <span className="text-2xl font-semibold text-text-primary">{total}</span>
              <span className="text-sm text-text-secondary ml-1.5">commit{total !== 1 ? 's' : ''}</span>
              {totalLines > 0 && (
                <span className="text-sm text-text-muted ml-1">· {formatNumber(totalLines)} lines</span>
              )}
            </div>
            {streaks && streaks.current > 0 && (
              <span className="text-xs text-series-amber font-medium">
                {streaks.current}d streak
                {streaks.longest > streaks.current && (
                  <span className="text-text-muted font-normal"> · best {streaks.longest}d</span>
                )}
              </span>
            )}
          </div>

          {/* AI-assisted vs solo */}
          {total > 0 && (
            <div className="text-xs text-text-secondary">
              {aiPct != null ? (
                <>
                  <span className="text-series-green font-medium">{aiPct}%</span>
                  <span> AI-assisted</span>
                  {soloCount > 0 && (
                    <>
                      <span className="text-text-muted"> · </span>
                      <span>{soloCount} solo</span>
                    </>
                  )}
                </>
              ) : (
                <>
                  {aiCount > 0 && <span>{aiCount} AI-assisted</span>}
                  {aiCount > 0 && soloCount > 0 && <span className="text-text-muted"> · </span>}
                  {soloCount > 0 && <span>{soloCount} solo</span>}
                </>
              )}
            </div>
          )}

          {/* Commit heatmap */}
          {commitHeatmap.length > 0 && (
            <HeatmapGrid
              entries={commitHeatmap}
              getLevel={commitLevel}
              getTooltip={commitTooltip}
              selectedDate={viewDate}
              onSelect={onHeatmapSelect}
              colorScale="green"
            />
          )}

          {/* Daily bar chart */}
          {commitHeatmap.length > 0 && (
            <DailyBarChart
              entries={commitHeatmap}
              getValue={e => e.count}
              getTooltip={(date, v, avg7, avg30) => `${date}: ${v} commit${v !== 1 ? 's' : ''}\n7d avg: ${avg7.toFixed(1)} · 30d avg: ${avg30.toFixed(1)}`}
              colorScale="green"
              selectedDate={viewDate}
              onSelect={onHeatmapSelect}
            />
          )}

          {/* Commit types */}
          {dailyStats && dailyStats.byType.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {dailyStats.byType.map((t) => (
                <TypePill key={t.type} type={t.type} count={t.count} />
              ))}
            </div>
          )}

          {/* Per-repo breakdown */}
          {dailyStats && dailyStats.byRepo.length > 0 && (
            <div className="space-y-1.5">
              {dailyStats.byRepo.map((repo) => (
                <div key={repo.repoPath} className="flex items-center text-xs">
                  <span className="text-text-secondary truncate flex-1">{basename(repo.repoPath)}</span>
                  <span className="text-text-muted shrink-0 ml-2">
                    {repo.count} commit{repo.count !== 1 ? 's' : ''}
                  </span>
                  {repo.insertions > 0 && (
                    <span className="text-success shrink-0 ml-2 text-xs">+{formatNumber(repo.insertions)}</span>
                  )}
                  {repo.deletions > 0 && (
                    <span className="text-danger shrink-0 ml-1 text-xs">-{formatNumber(repo.deletions)}</span>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Cadence */}
          {cadence?.avgMinutes != null && (
            <div className="text-xs text-text-muted">
              Cadence: every {cadence.avgMinutes} min
              {cadence.peakHour != null && <span> · Peak: {formatHour(cadence.peakHour)}</span>}
            </div>
          )}

          {/* Rolling rollups */}
          {commitHeatmap.length > 0 && (
            <div className="text-xs text-text-muted">
              7d: {formatNumber(rollups.d7)} · 30d: {formatNumber(rollups.d30)} · 90d: {formatNumber(rollups.d90)} commits
            </div>
          )}

          {total === 0 && (
            <div className="text-sm text-text-muted text-center py-2">No commits {dateLabel}</div>
          )}
        </>
      )}
    </>
  );
}

export default OutputSection;
