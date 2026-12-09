interface SegmentedControlProps<T extends string> {
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange(value: T): void;
  label?: string;
  id?: string;
}

function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  label,
  id,
}: SegmentedControlProps<T>): React.JSX.Element {
  return (
    <div
      role="radiogroup"
      id={id}
      aria-label={label}
      className="inline-flex shrink-0 rounded-md border border-border-default bg-bg-primary p-0.5"
    >
      {options.map((opt) => {
        const selected = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(opt.value)}
            className={`rounded px-2.5 py-0.5 text-xs whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus ${
              selected
                ? 'bg-bg-hover text-text-primary ring-1 ring-inset ring-border-strong'
                : 'text-text-secondary hover:text-text-primary'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export default SegmentedControl;
