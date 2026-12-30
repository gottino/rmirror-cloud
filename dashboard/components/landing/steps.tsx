import type { ReactNode } from 'react';

/**
 * Small drawings for the three "how it works" steps. Decorative: the text beside each one says
 * the same thing, so they are hidden from screen readers. Line art in the text colour only.
 */

const frame = 'h-[132px] w-auto text-foreground';
const line = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

/** Step 1: a thin, current laptop seen from the front, with an app being installed. */
export function StepInstall() {
  return (
    <svg viewBox="0 0 200 132" className={frame} aria-hidden="true">
      {/* lid: 16:10, slim even bezel, round top corners */}
      <path d="M38 104V19a7 7 0 0 1 7-7h110a7 7 0 0 1 7 7v85z" className="fill-card" {...line} />
      {/* screen edge, with the camera notch cut into its top */}
      <path d="M42 104V20a4 4 0 0 1 4-4h43v2.5a2.5 2.5 0 0 0 2.5 2.5h17a2.5 2.5 0 0 0 2.5-2.5V16h43a4 4 0 0 1 4 4v84" {...line} strokeWidth={1} className="text-input" />
      {/* menu bar, and the dot where the app lives afterwards */}
      <path d="M42 24h116" {...line} strokeWidth={1} className="text-input" />
      <circle cx="148" cy="20" r="1.6" className="fill-foreground" />
      {/* installer: an arrow dropping into a tray */}
      <path d="M100 44v24M91 60l9 9 9-9" {...line} />
      <path d="M83 75v8h34v-8" {...line} />
      {/* base: a thin slab, slightly wider than the lid, with the thumb scoop */}
      <path d="M22 104h156v2.5a4 4 0 0 1-4 4H26a4 4 0 0 1-4-4z" className="fill-secondary" {...line} />
      <path d="M88 104.5a12 2.6 0 0 0 24 0" {...line} strokeWidth={1} />
    </svg>
  );
}

/** Step 2: the tablet seen from above, mid-page, with its pen. */
export function StepWrite() {
  return (
    <svg viewBox="0 0 200 132" className={frame} aria-hidden="true">
      {/* body 196.6 × 274.1, 4:3 screen, deeper bezel below: the same tablet as in the hero */}
      <rect x="54" y="4" width="89" height="124" rx="2.5" className="fill-secondary" {...line} />
      <rect x="57.8" y="7.8" width="81.4" height="108.5" className="fill-card" {...line} strokeWidth={1} />
      {/* a heading, three lines and a checkbox, as loose strokes */}
      <path d="M66 22c5-4 8 3 13-1s7 2 12-1 6 2 9 0" {...line} strokeWidth={1.75} />
      <path d="M66 27h35" {...line} strokeWidth={1} />
      <path d="M66 42c6-3 9 2 15 0s9 2 15-1 10 3 17 0 9 1 12 0" {...line} strokeWidth={1.25} />
      <path d="M66 54c7-2 11 3 18 0s10 2 16 0 8 1 13 0" {...line} strokeWidth={1.25} />
      <path d="M66 66c5-3 9 2 14 0s9 2 15-1 9 2 13 1" {...line} strokeWidth={1.25} />
      <rect x="66" y="80" width="7" height="7" rx="1" transform="rotate(-3 69.5 83.5)" {...line} strokeWidth={1.25} />
      <path d="M79 84c6-3 9 2 15 0s8 1 12 0" {...line} strokeWidth={1.25} />
      {/* the pen, resting beside the tablet */}
      <g transform="rotate(14 164 66)">
        <rect x="160.5" y="20" width="7" height="82" rx="3.5" className="fill-secondary" {...line} />
        <path d="M161.5 102l2.5 9 2.5-9" className="fill-card" {...line} />
      </g>
    </svg>
  );
}

function Logo({ name, children }: { name: string; children: ReactNode }) {
  return (
    <span className="flex h-16 w-16 items-center justify-center rounded-card border border-input bg-card shadow-raised" title={name}>
      <svg viewBox="0 0 24 24" className="h-8 w-8 fill-foreground">{children}</svg>
    </span>
  );
}

/**
 * Step 3: the three apps a page can be sent to. The marks are the single-colour versions from
 * Simple Icons (CC0), shown in the text colour; the trademarks stay with their owners, which the
 * line under the steps says.
 */
export function StepFind() {
  return (
    <div className="flex h-[132px] items-center gap-3 text-foreground" aria-hidden="true">
      <Logo name="Notion"><path d="M4.459 4.208c.746.606 1.026.56 2.428.466l13.215-.793c.28 0 .047-.28-.046-.326L17.86 1.968c-.42-.326-.981-.7-2.055-.607L3.01 2.295c-.466.046-.56.28-.374.466zm.793 3.08v13.904c0 .747.373 1.027 1.214.98l14.523-.84c.841-.046.935-.56.935-1.167V6.354c0-.606-.233-.933-.748-.887l-15.177.887c-.56.047-.747.327-.747.933zm14.337.745c.093.42 0 .84-.42.888l-.7.14v10.264c-.608.327-1.168.514-1.635.514-.748 0-.935-.234-1.495-.933l-4.577-7.186v6.952L12.21 19s0 .84-1.168.84l-3.222.186c-.093-.186 0-.653.327-.746l.84-.233V9.854L7.822 9.76c-.094-.42.14-1.026.793-1.073l3.456-.233 4.764 7.279v-6.44l-1.215-.139c-.093-.514.28-.887.747-.933zM1.936 1.035l13.31-.98c1.634-.14 2.055-.047 3.082.7l4.249 2.986c.7.513.934.653.934 1.213v16.378c0 1.026-.373 1.634-1.68 1.726l-15.458.934c-.98.047-1.448-.093-1.962-.747l-3.129-4.06c-.56-.747-.793-1.306-.793-1.96V2.667c0-.839.374-1.54 1.447-1.632z" /></Logo>
      <Logo name="Obsidian"><path d="M19.355 18.538a68.967 68.959 0 0 0 1.858-2.954.81.81 0 0 0-.062-.9c-.516-.685-1.504-2.075-2.042-3.362-.553-1.321-.636-3.375-.64-4.377a1.707 1.707 0 0 0-.358-1.05l-3.198-4.064a3.744 3.744 0 0 1-.076.543c-.106.503-.307 1.004-.536 1.5-.134.29-.29.6-.446.914l-.31.626c-.516 1.068-.997 2.227-1.132 3.59-.124 1.26.046 2.73.815 4.481.128.011.257.025.386.044a6.363 6.363 0 0 1 3.326 1.505c.916.79 1.744 1.922 2.415 3.5zM8.199 22.569c.073.012.146.02.22.02.78.024 2.095.092 3.16.29.87.16 2.593.64 4.01 1.055 1.083.316 2.198-.548 2.355-1.664.114-.814.33-1.735.725-2.58l-.01.005c-.67-1.87-1.522-3.078-2.416-3.849a5.295 5.295 0 0 0-2.778-1.257c-1.54-.216-2.952.19-3.84.45.532 2.218.368 4.829-1.425 7.531zM5.533 9.938c-.023.1-.056.197-.098.29L2.82 16.059a1.602 1.602 0 0 0 .313 1.772l4.116 4.24c2.103-3.101 1.796-6.02.836-8.3-.728-1.73-1.832-3.081-2.55-3.831zM9.32 14.01c.615-.183 1.606-.465 2.745-.534-.683-1.725-.848-3.233-.716-4.577.154-1.552.7-2.847 1.235-3.95.113-.235.223-.454.328-.664.149-.297.288-.577.419-.86.217-.47.379-.885.46-1.27.08-.38.08-.72-.014-1.043-.095-.325-.297-.675-.68-1.06a1.6 1.6 0 0 0-1.475.36l-4.95 4.452a1.602 1.602 0 0 0-.513.952l-.427 2.83c.672.59 2.328 2.316 3.335 4.711.09.21.175.43.253.653z" /></Logo>
      <Logo name="Todoist"><path d="M21 0H3C1.35 0 0 1.35 0 3v3.858s3.854 2.24 4.098 2.38c.31.18.694.177 1.004 0 .26-.147 8.02-4.608 8.136-4.675.279-.161.58-.107.748-.01.164.097.606.348.84.48.232.134.221.502.013.622l-9.712 5.59c-.346.2-.69.204-1.048.002C3.478 10.907.998 9.463 0 8.882v2.02l4.098 2.38c.31.18.694.177 1.004 0 .26-.147 8.02-4.609 8.136-4.676.279-.16.58-.106.748-.008.164.096.606.347.84.48.232.133.221.5.013.62-.208.121-9.288 5.346-9.712 5.59-.346.2-.69.205-1.048.002C3.478 14.951.998 13.506 0 12.926v2.02l4.098 2.38c.31.18.694.177 1.004 0 .26-.147 8.02-4.609 8.136-4.676.279-.16.58-.106.748-.009.164.097.606.348.84.48.232.133.221.502.013.622l-9.712 5.59c-.346.199-.69.204-1.048.001C3.478 18.994.998 17.55 0 16.97V21c0 1.65 1.35 3 3 3h18c1.65 0 3-1.35 3-3V3c0-1.65-1.35-3-3-3z" /></Logo>
    </div>
  );
}
