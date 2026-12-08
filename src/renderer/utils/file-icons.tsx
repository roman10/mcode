import {
  FileCode,
  FileCog,
  FileImage,
  FileJson,
  FileSpreadsheet,
  FileTerminal,
  FileText,
  FileType,
  Folder,
  type LucideIcon,
} from 'lucide-react';
import { SERIES_COLORS } from '../styles/chart-colors';

interface IconDef {
  icon: LucideIcon;
  color: string;
}

const extMap: Record<string, IconDef> = {};

function register(exts: string[], def: IconDef): void {
  for (const ext of exts) extMap[ext] = def;
}

register(['.ts', '.tsx'], { icon: FileCode, color: SERIES_COLORS.blue });
register(['.js', '.jsx', '.mjs', '.cjs'], { icon: FileCode, color: SERIES_COLORS.amber });
register(['.json'], { icon: FileJson, color: SERIES_COLORS.green });
register(['.css', '.scss', '.less'], { icon: FileType, color: SERIES_COLORS.teal });
register(['.html', '.htm', '.xml', '.svg'], { icon: FileCode, color: SERIES_COLORS.rose });
register(['.md', '.mdx', '.txt', '.rst'], { icon: FileText, color: SERIES_COLORS.grey });
register(['.png', '.jpg', '.jpeg', '.gif', '.ico', '.webp'], { icon: FileImage, color: SERIES_COLORS.purple });
register(['.yml', '.yaml', '.toml'], { icon: FileCog, color: SERIES_COLORS.grey });
register(['.sh', '.bash', '.zsh', '.fish'], { icon: FileTerminal, color: SERIES_COLORS.emerald });
register(['.sql'], { icon: FileSpreadsheet, color: SERIES_COLORS.sky });

const defaultDef: IconDef = { icon: FileText, color: 'var(--color-text-muted)' };

export function getFileIcon(filename: string): React.JSX.Element {
  if (filename.endsWith('/')) {
    return <Folder size={16} style={{ color: SERIES_COLORS.amber }} className="shrink-0" />;
  }
  const dot = filename.lastIndexOf('.');
  const ext = dot >= 0 ? filename.slice(dot).toLowerCase() : '';
  const { icon: Icon, color } = extMap[ext] ?? defaultDef;
  return <Icon size={16} style={{ color }} className="shrink-0" />;
}
