import type { SessionType } from '@shared/types';
import { canDisplaySessionModel } from '@shared/session-capabilities';
import { MODEL_FAMILY_CHIP_CLASSES } from '../../utils/model-family-colors';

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
  const color = MODEL_FAMILY_CHIP_CLASSES[family] ?? MODEL_FAMILY_CHIP_CLASSES.unknown;
  return (
    <span className={`text-2xs leading-tight px-1 py-px rounded shrink-0 ml-1 ${color}`}>
      {model}
    </span>
  );
}

export default ModelPill;
