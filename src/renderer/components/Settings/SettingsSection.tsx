interface SettingsSectionProps {
  title: string;
  children: React.ReactNode;
}

function SettingsSection({ title, children }: SettingsSectionProps): React.JSX.Element {
  return (
    <section aria-label={title} className="py-3 border-t border-border-subtle first:border-t-0 first:pt-0">
      <h3 className="text-text-secondary text-xs font-semibold uppercase tracking-wide mb-1">
        {title}
      </h3>
      {children}
    </section>
  );
}

export default SettingsSection;
