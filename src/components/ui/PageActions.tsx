// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A page's actions: every one a button above a phone's width; on a phone the main one and a labelled More menu.
import * as Menu from '@radix-ui/react-dropdown-menu';
import { MoreHorizontal } from 'lucide-react';
import { type ReactNode, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { usePhone } from '../../app/useWide';
import { Button } from './primitives/button';
import { TapMenu, TapTrigger } from './TapMenu';

export type PageAction = {
  id: string;
  label: string;
  icon: ReactNode;
  run: () => void;
  /** The one that stays a button on a phone. */
  main?: boolean;
  primary?: boolean;
};

/** One other action still fits beside the main one on a phone; from two the others fold into More. */
export function PageActions({ actions }: { actions: PageAction[] }) {
  const phone = usePhone();
  const button = (a: PageAction) => (
    <Button key={a.id} variant={a.primary ? 'primary' : 'secondary'} onClick={a.run}>
      {a.icon} {a.label}
    </Button>
  );
  const main = actions.find(a => a.main);
  const rest = actions.filter(a => a !== main);
  if (!phone || !main || rest.length < 2) return <div className="page-actions">{actions.map(button)}</div>;
  return (
    <div className="page-actions">
      {button(main)}
      <MoreMenu className="page-more" actions={rest} />
    </div>
  );
}

/** The three-dot menu of what is pressed less often. */
export function MoreMenu({ actions, className }: { actions: PageAction[]; className?: string }) {
  const { t } = useTranslation('common');
  const trigger = useRef<HTMLButtonElement>(null);
  // What was picked runs once the menu has let go of focus, so a dialog it opens keeps it.
  const picked = useRef<(() => void) | null>(null);
  return (
    <TapMenu>
      <TapTrigger
        ref={trigger}
        className={`icon-btn${className ? ` ${className}` : ''}`}
        aria-label={t('shell.moreActions')}
      >
        <MoreHorizontal size={18} />
      </TapTrigger>
      <Menu.Portal>
        <Menu.Content
          className="menu menu-sheet"
          align="end"
          sideOffset={6}
          onCloseAutoFocus={event => {
            const run = picked.current;
            picked.current = null;
            if (!run) return;
            event.preventDefault();
            trigger.current?.focus();
            run();
          }}
        >
          {actions.map(a => (
            <Menu.Item key={a.id} className="menu-item" onSelect={() => (picked.current = a.run)}>
              {a.icon}
              {a.label}
            </Menu.Item>
          ))}
        </Menu.Content>
      </Menu.Portal>
    </TapMenu>
  );
}
