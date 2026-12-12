import { useEffect, useRef, useState } from "react";

// A long settings card that shows a summary until the owner taps its edit button. Focus follows the
// switch: the card's heading when the form opens, the edit button when it folds again (after a save
// or Cancel), so the page stays on this card even when a long form above the viewport folds away.
export function useCardEditor(edited: () => void) {
  const [editing, setEditing] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const editRef = useRef<HTMLButtonElement>(null);
  const switched = useRef(false);
  useEffect(() => {
    if (!switched.current) return;
    switched.current = false;
    if (editing) headingRef.current?.focus({ preventScroll: true });
    else editRef.current?.focus();
  }, [editing]);
  return {
    editing,
    headingRef,
    editRef,
    // Opening clears this card's saved result: it belongs to the summary, not to the open form.
    open() {
      edited();
      switched.current = true;
      setEditing(true);
    },
    close() {
      switched.current = true;
      setEditing(false);
    },
  };
}
