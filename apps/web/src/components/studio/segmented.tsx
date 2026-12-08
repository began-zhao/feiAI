"use client";

export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
}: {
  options: readonly T[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div
      role="radiogroup"
      className="grid gap-1 rounded-[10px] border border-border bg-card p-[3px]"
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      {options.map((o) => (
        <button
          key={o}
          type="button"
          role="radio"
          aria-checked={o === value}
          onClick={() => onChange(o)}
          className={`h-[30px] rounded-[7px] text-xs transition-colors duration-150 ${
            o === value ? "bg-selected text-fg" : "text-fg-2 hover:text-fg"
          }`}
        >
          {o}
        </button>
      ))}
    </div>
  );
}
