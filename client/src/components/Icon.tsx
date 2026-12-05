/** Google Material Symbols (Rounded), bundled locally so it works offline.
 * Names: https://fonts.google.com/icons */
export function Icon({
  name,
  size = 20,
  fill = false,
  className = '',
}: {
  name: string;
  size?: number;
  fill?: boolean;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={`material-symbols-rounded select-none leading-none ${className}`}
      style={{ fontSize: size, fontVariationSettings: `'FILL' ${fill ? 1 : 0}, 'wght' 400, 'GRAD' 0, 'opsz' ${Math.min(48, Math.max(20, size))}` }}
    >
      {name}
    </span>
  );
}
