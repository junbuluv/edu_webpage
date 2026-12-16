import { useEffect, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';

// Interface pieces the two CLO games in the Finance Lab share, so the
// manager's page and the investor's page look and behave alike.

export const primary =
  'rounded bg-accent px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-strong disabled:opacity-50';
export const outline =
  'rounded border border-accent bg-white px-3 py-1.5 text-sm font-medium text-accent hover:bg-accent/5 disabled:opacity-50';
export const secondary =
  'rounded border border-slate-300 bg-white px-3 py-1.5 text-sm text-ink hover:border-accent disabled:opacity-50';
export const small =
  'rounded border border-slate-300 bg-white px-2 py-1 text-sm text-ink hover:border-accent disabled:opacity-50';
/** A heading that takes focus when the game moves to a new stage. */
export const stageHeading =
  'rounded text-xl font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40';
// `text-pretty` keeps a single word from being left alone on a last line;
// these notes hold names and amounts, so their line breaks vary.
export const note = 'max-w-measure text-pretty text-sm text-ink-muted';

/** The heading that a stage of a game puts focus on. */
export type HeadingRef = RefObject<HTMLHeadingElement | null>;

/** What a game shows until its saved game has loaded. */
export function SettingUp() {
  return <p className="text-sm text-ink-muted">Setting up your game…</p>;
}

/**
 * A game, with a warning above it when this browser cannot save it and
 * "New game" below it.
 */
export function GameFrame({
  storageOk,
  seed,
  onNewGame,
  children,
}: {
  storageOk: boolean;
  seed: number;
  onNewGame: () => void;
  children: ReactNode;
}) {
  return (
    <div className="space-y-8">
      {!storageOk && (
        <p className="max-w-measure rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          This browser is not saving your game (storage is blocked or full). It
          will reset when you leave the page.
        </p>
      )}
      {children}
      <div className="border-t border-slate-200 pt-4">
        <NewGame key={seed} onConfirm={onNewGame} />
      </div>
    </div>
  );
}

/** A row of labeled figures, each with an optional line of detail. */
export function Figures({
  items,
}: {
  items: [label: string, value: string, detail?: string][];
}) {
  return (
    <dl className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
      {items.map(([label, value, detail]) => (
        <div
          key={label}
          className="rounded-lg border border-slate-200 bg-white p-3"
        >
          <dt className="text-xs font-medium text-ink-muted">{label}</dt>
          <dd className="mt-1 text-lg font-semibold tabular-nums">{value}</dd>
          {detail && (
            <dd className="text-pretty text-xs text-ink-muted">{detail}</dd>
          )}
        </div>
      ))}
    </dl>
  );
}

/**
 * A button that asks before it acts, for a step that cannot be undone. The
 * question replaces the button, and focus follows the buttons as they swap.
 */
export function ConfirmButton({
  label,
  question,
  yes,
  no,
  onConfirm,
  className = secondary,
  danger = false,
}: {
  label: string;
  question: string;
  yes: string;
  no: string;
  onConfirm: () => void;
  /** The classes of the first button. */
  className?: string;
  /** Whether the step erases something, which colors the "yes" red. */
  danger?: boolean;
}) {
  const [asking, setAsking] = useState(false);
  const start = useRef<HTMLButtonElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const clicked = useRef(false);
  // Follow the buttons as they swap, but never take focus as the page loads.
  useEffect(() => {
    if (clicked.current) (asking ? keep : start).current?.focus();
  }, [asking]);

  if (!asking)
    return (
      <button
        ref={start}
        type="button"
        onClick={() => {
          clicked.current = true;
          setAsking(true);
        }}
        className={className}
      >
        {label}
      </button>
    );
  return (
    <p className="flex flex-wrap items-center gap-2 text-sm">
      {question}
      <button
        type="button"
        onClick={() => {
          setAsking(false);
          onConfirm();
        }}
        className={
          danger
            ? 'rounded border border-red-300 bg-white px-2 py-1 text-red-700 hover:bg-red-50'
            : 'rounded bg-accent px-2 py-1 font-medium text-white hover:bg-accent-strong'
        }
      >
        {yes}
      </button>
      <button
        ref={keep}
        type="button"
        onClick={() => setAsking(false)}
        className={small}
      >
        {no}
      </button>
    </p>
  );
}

/** "New game", which asks before it erases the game on the page. */
export function NewGame({ onConfirm }: { onConfirm: () => void }) {
  return (
    <ConfirmButton
      label="New game"
      question="Erase this game and start a new one?"
      yes="Yes, new game"
      no="Keep this game"
      onConfirm={onConfirm}
      danger
    />
  );
}
