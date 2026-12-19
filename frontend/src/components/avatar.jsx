import { cn } from '@/lib/utils';

/** Initiales d'un nom : « Ali Benali » → « AB », « admin » → « AD ». */
export function initiales(nom = '') {
  const mots = nom.trim().split(/[\s.\-_]+/).filter(Boolean);
  if (mots.length >= 2) return (mots[0][0] + mots[mots.length - 1][0]).toUpperCase();
  return (mots[0] ?? '?').slice(0, 2).toUpperCase();
}

/** Pastille ronde aux initiales, sur fond vert pâle. */
export function Avatar({ nom, className }) {
  return (
    <span
      aria-hidden
      className={cn(
        'inline-flex size-8 shrink-0 select-none items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary ring-1 ring-primary/20',
        className,
      )}
    >
      {initiales(nom)}
    </span>
  );
}
