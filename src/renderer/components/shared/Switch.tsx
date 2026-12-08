interface SwitchProps {
  checked: boolean;
  onChange(checked: boolean): void;
  /** Accessible name when the switch is not inside a labelled row. */
  label?: string;
  id?: string;
}

function Switch({ checked, onChange, label, id }: SwitchProps): React.JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      id={id}
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus ${
        checked ? 'bg-accent' : 'bg-bg-primary'
      }`}
    >
      <span
        className={`pointer-events-none inline-block h-4 w-4 rounded-full bg-text-primary shadow-sm transition-transform ${
          checked ? 'translate-x-4' : 'translate-x-0'
        }`}
      />
    </button>
  );
}

export default Switch;
