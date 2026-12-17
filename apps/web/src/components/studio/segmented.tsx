"use client";

export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
  format,
  label,
}: {
  options: readonly T[];
  value: T;
  onChange: (v: T) => void;
  format?: (v: T) => string;
  label?: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="grid gap-1 rounded-xl border border-border bg-pill p-1"
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      {options.map((o) => (
        <button
          key={o}
          type="button"
          role="radio"
          aria-checked={o === value}
          onClick={() => onChange(o)}
          className={`h-7.5 rounded-lg text-xs font-medium transition-colors duration-150 ${
            o === value ? "bg-pill-active text-fg shadow-xs" : "text-fg-3 hover:text-fg"
          }`}
        >
          {format ? format(o) : o}
        </button>
      ))}
    </div>
  );
}
