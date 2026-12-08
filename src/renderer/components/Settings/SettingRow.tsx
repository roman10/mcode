import { useId } from 'react';

interface SettingRowProps {
  title: string;
  description?: React.ReactNode;
  /** The control. Receives the id its title labels, so clicking the title focuses / toggles it. */
  control(id: string): React.ReactNode;
  /** Extra content under the description (status chips, code snippets). */
  children?: React.ReactNode;
}

function SettingRow({ title, description, control, children }: SettingRowProps): React.JSX.Element {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4 py-2">
      <div className="min-w-0 flex-1">
        <label htmlFor={id} className="text-sm text-text-primary cursor-pointer">
          {title}
        </label>
        {description && <div className="text-xs text-text-muted mt-0.5">{description}</div>}
        {children}
      </div>
      <div className="shrink-0 pt-0.5">{control(id)}</div>
    </div>
  );
}

export default SettingRow;
