// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What an address that names nothing shows: said plainly, with the way to the page it belongs to.
import { Compass } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Button } from './primitives/button';
import { Empty } from './ui';

export function NotFound({ to, onGo }: { to: string; onGo: () => void }) {
  const { t } = useTranslation();
  return (
    <section className="card not-found" aria-labelledby="not-found-title">
      <h1 id="not-found-title" className="sr-only">
        {t('notFound.title')}
      </h1>
      <Empty
        icon={<Compass size={22} aria-hidden />}
        title={t('notFound.title')}
        actions={
          <Button variant="secondary" onClick={onGo}>
            {t('notFound.go', { page: to })}
          </Button>
        }
      >
        {t('notFound.text')}
      </Empty>
    </section>
  );
}
