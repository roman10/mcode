import { LayoutList, Search, BarChart3, FileDiff, Activity, CheckSquare, Users, Settings } from 'lucide-react';
import Tooltip from '../shared/Tooltip';
import { formatKeys } from '../../utils/format-shortcut';
import type { SidebarTab } from '@shared/types';

/**
 * Badge style per meaning. Only "attention" is loud (filled amber pill);
 * "quiet" is plain information and renders as a muted numeral.
 */
const BADGE_TONE_CLASSES = {
  quiet: 'text-2xs font-medium text-text-muted tabular-nums',
  attention: 'min-w-[16px] h-4 flex items-center justify-center rounded-full bg-status-attention text-xs font-medium text-text-inverse px-1',
} as const;

function ActivityBarButton({ icon, tab, active, panelCollapsed, onSelect, tooltip, label, badge, badgeTone = 'quiet' }: {
  icon: React.ReactNode;
  tab: SidebarTab;
  active: SidebarTab;
  panelCollapsed: boolean;
  onSelect: (tab: SidebarTab) => void;
  tooltip: string;
  label: string;
  badge?: number;
  badgeTone?: keyof typeof BADGE_TONE_CLASSES;
}): React.JSX.Element {
  const isActive = active === tab && !panelCollapsed;
  const hasBadge = badge != null && badge > 0;
  const badgeText = hasBadge ? (badge > 99 ? '99+' : String(badge)) : null;
  return (
    <Tooltip content={tooltip} side="right">
      <button
        type="button"
        aria-label={hasBadge ? `${label}, ${badgeText}${badgeTone === 'attention' ? ' need attention' : ''}` : label}
        aria-pressed={isActive}
        data-testid={`activity-tab-${tab}`}
        className={`relative w-9 h-9 mx-auto my-0.5 flex items-center justify-center rounded-lg transition-colors
                    focus-visible:outline-2 focus-visible:outline-border-focus ${
          isActive
            ? 'bg-bg-elevated text-text-primary'
            : 'text-text-muted hover:text-text-secondary hover:bg-bg-hover'
        }`}
        onClick={() => onSelect(tab)}
      >
        {icon}
        {badgeText && (
          <span
            data-testid={`activity-badge-${tab}`}
            data-tone={badgeTone}
            aria-hidden="true"
            className={`absolute -top-0.5 -right-0.5 ${BADGE_TONE_CLASSES[badgeTone]}`}
          >
            {badgeText}
          </span>
        )}
      </button>
    </Tooltip>
  );
}

function ActivityBar({ activeTab, panelCollapsed, onTabSelect, onSettingsClick, onAccountsClick, attentionCount, changesCount, todoCount, showActivityTab, updateBadge }: {
  activeTab: SidebarTab;
  panelCollapsed: boolean;
  onTabSelect: (tab: SidebarTab) => void;
  onSettingsClick: () => void;
  onAccountsClick: () => void;
  attentionCount: number;
  changesCount?: number;
  todoCount?: number;
  showActivityTab?: boolean;
  updateBadge?: boolean;
}): React.JSX.Element {
  return (
    <div className="flex flex-col h-full w-11 bg-bg-primary border-r border-border-default shrink-0">
      {/* Tab icons */}
      <div className="flex flex-col pt-1">
        <ActivityBarButton
          icon={<LayoutList size={20} strokeWidth={1.5} />}
          tab="sessions"
          label="Sessions"
          active={activeTab}
          panelCollapsed={panelCollapsed}
          onSelect={onTabSelect}
          tooltip={`Sessions (${formatKeys('Shift+O', true)})`}
          badge={attentionCount}
          badgeTone="attention"
        />
        <ActivityBarButton
          icon={<Search size={20} strokeWidth={1.5} />}
          tab="search"
          label="Search in Files"
          active={activeTab}
          panelCollapsed={panelCollapsed}
          onSelect={onTabSelect}
          tooltip={`Search in Files (${formatKeys('Shift+F', true)})`}
        />
        <ActivityBarButton
          icon={<FileDiff size={20} strokeWidth={1.5} />}
          tab="changes"
          label="Changes"
          active={activeTab}
          panelCollapsed={panelCollapsed}
          onSelect={onTabSelect}
          tooltip={`Changes (${formatKeys('Shift+C', true)})`}
          badge={changesCount}
        />
        <ActivityBarButton
          icon={<BarChart3 size={20} strokeWidth={1.5} />}
          tab="stats"
          label="Stats"
          active={activeTab}
          panelCollapsed={panelCollapsed}
          onSelect={onTabSelect}
          tooltip={`Stats (${formatKeys('Shift+B', true)})`}
        />
        <ActivityBarButton
          icon={<CheckSquare size={20} strokeWidth={1.5} />}
          tab="todos"
          label="Todos"
          active={activeTab}
          panelCollapsed={panelCollapsed}
          onSelect={onTabSelect}
          tooltip={`Todos (${formatKeys('Shift+I', true)})`}
          badge={todoCount}
        />
        {showActivityTab && (
          <ActivityBarButton
            icon={<Activity size={20} strokeWidth={1.5} />}
            tab="activity"
          label="Activity"
            active={activeTab}
            panelCollapsed={panelCollapsed}
            onSelect={onTabSelect}
            tooltip={`Activity (${formatKeys('Shift+A', true)})`}
          />
        )}
      </div>

      {/* Bottom icons */}
      <div className="mt-auto flex flex-col">
        <Tooltip content="Profiles" side="right">
          <button
            type="button"
            aria-label="Profiles"
            className="w-9 h-9 mx-auto my-0.5 flex items-center justify-center rounded-lg text-text-muted hover:text-text-secondary hover:bg-bg-hover transition-colors focus-visible:outline-2 focus-visible:outline-border-focus"
            onClick={onAccountsClick}
          >
            <Users size={20} strokeWidth={1.5} />
          </button>
        </Tooltip>
        <Tooltip content={`Settings (${formatKeys(',', true)})`} side="right">
          <button
            type="button"
            aria-label={updateBadge ? 'Settings, update available' : 'Settings'}
            className="relative w-9 h-9 mx-auto my-0.5 flex items-center justify-center rounded-lg text-text-muted hover:text-text-secondary hover:bg-bg-hover transition-colors focus-visible:outline-2 focus-visible:outline-border-focus"
            onClick={onSettingsClick}
          >
            <Settings size={20} strokeWidth={1.5} />
            {updateBadge && (
              <span className="absolute top-0.5 right-0.5 w-2.5 h-2.5 rounded-full bg-accent" />
            )}
          </button>
        </Tooltip>
      </div>
    </div>
  );
}

export default ActivityBar;
