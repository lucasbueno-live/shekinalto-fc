/**
 * Patch de campeão da Copa Shekinalto, no espírito dos patches de manga de quem
 * já ganhou o torneio: escudo esmaltado, taça e o número de títulos. Desenho próprio.
 */
export function TitlesPatch({ titles, className = "w-10" }: { titles: number; className?: string }) {
  const label = `Campeão da Copa Shekinalto${titles > 1 ? `, ${titles} vezes` : ""}`;
  const big = titles > 9;
  return (
    <svg viewBox="0 0 40 48" className={`block drop-shadow-[0_2px_3px_rgb(0_0_0/0.45)] ${className}`} role="img" aria-label={label}>
      <title>{label}</title>
      <defs>
        <linearGradient id="patch-rim" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--color-card-campeao-foil)" />
          <stop offset="0.5" stopColor="var(--color-card-campeao-edge)" />
          <stop offset="1" stopColor="#8a6418" />
        </linearGradient>
        <linearGradient id="patch-enamel" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--color-card-campeao-hi)" />
          <stop offset="1" stopColor="var(--color-card-campeao-lo)" />
        </linearGradient>
      </defs>
      {/* escudo: aro dourado e esmalte por dentro */}
      <path d="M20 1.5 37.5 7v16.5C37.5 35 29.5 42.5 20 46.5 10.5 42.5 2.5 35 2.5 23.5V7z" fill="url(#patch-rim)" />
      <path d="M20 4.6 34.6 9.2v14.3c0 9.6-6.6 16-14.6 19.8C12 39.5 5.4 33.1 5.4 23.5V9.2z" fill="url(#patch-enamel)" />
      {/* taça */}
      <path
        d="M14.6 9.6h10.8v2.6a5.4 5.4 0 0 1-4 5.2v2.1h2.3v1.9h-7.4v-1.9h2.3v-2.1a5.4 5.4 0 0 1-4-5.2zM14.6 10.9h-2.1a2.6 2.6 0 0 0 2.6 2.9M25.4 10.9h2.1a2.6 2.6 0 0 1-2.6 2.9"
        fill="var(--color-card-campeao-edge)"
        stroke="var(--color-card-campeao-edge)"
        strokeWidth="0.6"
        strokeLinejoin="round"
      />
      {/* número de títulos */}
      <text
        x="20"
        y="35.6"
        textAnchor="middle"
        className="font-display"
        fontWeight="900"
        fontSize={big ? 13 : 16}
        letterSpacing="-0.02em"
        fill="var(--color-card-campeao-ink)"
      >
        {titles}
      </text>
    </svg>
  );
}
