import type { SessionType } from '@shared/types';
import { canDisplaySessionModel } from '@shared/session-capabilities';

const familyColors: Record<string, string> = {
  fable: 'bg-fuchsia-900/80 text-fuchsia-300',
  mythos: 'bg-rose-900/80 text-rose-300',
  opus: 'bg-purple-900/80 text-purple-300',
  sonnet: 'bg-blue-900/80 text-blue-300',
  haiku: 'bg-green-900/80 text-green-300',
  gemini: 'bg-amber-900/80 text-amber-300',
  gpt: 'bg-teal-900/80 text-teal-300',
  unknown: 'bg-gray-700/80 text-gray-300',
};

function getFamily(model: string): string {
  if (model.startsWith('fable')) return 'fable';
  if (model.startsWith('mythos')) return 'mythos';
  if (model.startsWith('opus')) return 'opus';
  if (model.startsWith('sonnet')) return 'sonnet';
  if (model.startsWith('haiku')) return 'haiku';
  if (model.startsWith('gemini')) return 'gemini';
  if (model.startsWith('gpt')) return 'gpt';
  return 'unknown';
}

interface ModelPillProps {
  model: string | null;
  sessionType: SessionType;
}

function ModelPill({ model, sessionType }: ModelPillProps): React.JSX.Element | null {
  if (!model || !canDisplaySessionModel({ model, sessionType })) return null;
  const family = getFamily(model);
  const color = familyColors[family] ?? familyColors.unknown;
  return (
    <span className={`text-[10px] leading-tight px-1 py-px rounded shrink-0 ml-1 ${color}`}>
      {model}
    </span>
  );
}

export default ModelPill;
