// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A menu that opens with a tap or click, not on press: a scroll that starts on its button leaves it shut.
import * as Menu from '@radix-ui/react-dropdown-menu';
import {
  type ComponentPropsWithoutRef,
  createContext,
  forwardRef,
  type PointerEvent as ReactPointerEvent,
  useContext,
  useRef,
  useState,
} from 'react';

import { directionNow } from '../../lib/direction.mjs';

const Toggle = createContext<() => void>(() => {});

/** In place of Menu.Root: the same menu, its open state held here so a tap can toggle it. */
export function TapMenu(props: Omit<ComponentPropsWithoutRef<typeof Menu.Root>, 'open' | 'onOpenChange'>) {
  const [open, setOpen] = useState(false);
  return (
    <Toggle.Provider value={() => setOpen(was => !was)}>
      <Menu.Root dir={directionNow()} {...props} open={open} onOpenChange={setOpen} />
    </Toggle.Provider>
  );
}

/** In place of Menu.Trigger inside a TapMenu: every pointer opens it on click, a key on Enter, Space or Down. On press
 * a phone's sheet could open under the pointer and take the release as a choice. */
export const TapTrigger = forwardRef<HTMLButtonElement, ComponentPropsWithoutRef<typeof Menu.Trigger>>(
  function TapTrigger({ onPointerDown, onKeyDown, onClick, ...props }, ref) {
    const toggle = useContext(Toggle);
    const pressed = useRef(false);
    const keyed = useRef(0);
    return (
      <Menu.Trigger
        ref={ref}
        {...props}
        onPointerDown={(event: ReactPointerEvent<HTMLButtonElement>) => {
          onPointerDown?.(event);
          pressed.current = true;
          // Stops the menu's own open-on-press; a scroll that starts here is unaffected.
          event.preventDefault();
        }}
        onKeyDown={event => {
          onKeyDown?.(event);
          keyed.current = event.timeStamp;
        }}
        onClick={event => {
          onClick?.(event);
          // Voice control and screen readers send a click with no press before it; a key's own click has opened it already.
          if (pressed.current || event.timeStamp - keyed.current > 1000) toggle();
          pressed.current = false;
        }}
      />
    );
  },
);
