import type { SessionInfo } from '@shared/types';
import { basename } from './path-utils';

export function getSessionProject(session: SessionInfo): string | undefined {
  return session.projectOverride ?? session.projectPath;
}

export function getProjectName(path: string): string {
  if (path === '') return 'Unassigned';
  return basename(path.replaceAll('\\', '/')) || path;
}

export function getProjectOptions(paths: string[]): { path: string; label: string }[] {
  const names = paths.map(getProjectName);
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  return paths.map((path, index) => {
    const name = names[index];
    return { path, label: path && ((counts.get(name) ?? 0) > 1 || name === 'All Sessions') ? path : name };
  }).sort((a, b) => a.label.localeCompare(b.label));
}
