import { useEffect, useRef, useState } from 'react';
import type { MouseEvent } from 'react';

// What the two CLO games in the Finance Lab do with their saved game: load
// it from this browser once, keep every change there, put focus on the new
// stage's heading when a click changes the stage, and ignore the second
// click of a double click that changed it.

export function useSavedGame<T extends { seed: number }>(game: {
  /** Where the game is kept in localStorage. */
  key: string;
  /** The saved game, or null when the text is not one. */
  parse: (raw: unknown) => T | null;
  /** A saved game at a quarter the page can show. */
  settled: (save: T) => T;
  fresh: () => T;
  /** Which stage of the game the page shows. */
  stageOf: (save: T) => string;
}) {
  const [save, setSave] = useState<T | null>(null);
  const [storageOk, setStorageOk] = useState(true);
  // The game as of the last change, so that two clicks before the page
  // redraws both count.
  const latest = useRef<T | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const moveFocus = useRef(false);
  // True from a click that changes the stage until the next fresh click.
  const staged = useRef(false);

  function persist(next: T) {
    latest.current = next;
    setSave(next);
    try {
      window.localStorage.setItem(game.key, JSON.stringify(next));
      setStorageOk(true);
    } catch {
      setStorageOk(false);
    }
  }

  useEffect(() => {
    let saved: T | null = null;
    try {
      const text = window.localStorage.getItem(game.key);
      saved = text ? game.parse(JSON.parse(text)) : null;
    } catch {
      // Storage that cannot be read, or text that is not JSON: a fresh game.
    }
    persist(saved ? game.settled(saved) : game.fresh());
  }, []);

  // When a click moves the game to a new stage, the old buttons are gone:
  // put focus, and so the view, on the new stage's heading. Never on load.
  const stage = save ? game.stageOf(save) : null;
  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    heading.current?.focus();
  }, [stage, save?.seed]);

  /** Change the game from its latest state; `next` returns null to refuse. */
  function change(next: (now: T) => T | null) {
    const now = latest.current;
    const after = now && next(now);
    if (after) persist(after);
  }

  /**
   * Whether a click is the second click of a double click whose first click
   * changed the stage. The page under the pointer is new by then, so that
   * click must not press whatever button now lies there.
   */
  function stray(e: MouseEvent): boolean {
    if (e.detail <= 1) staged.current = false;
    return staged.current;
  }

  /** Call when a click moves the game to a new stage. */
  function newStage() {
    moveFocus.current = true;
    staged.current = true;
  }

  function newGame() {
    newStage();
    persist(game.fresh());
  }

  return {
    save,
    storageOk,
    heading,
    latest,
    persist,
    change,
    stray,
    newStage,
    newGame,
  };
}
