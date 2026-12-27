// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What a sheet says when the sample can't take a real entry, with the way on beside it for whoever may start over.
import { useTranslation } from 'react-i18next';

import { requestStartOwn } from '../../lib/startOwn';
import { Button } from './primitives/button';

export function SampleRefusal({ text, member, onClose }: { text: string; member: boolean; onClose: () => void }) {
  const { t } = useTranslation('common');
  return (
    <>
      <p className="alert note">{text}</p>
      {/* Starting over is the household admin's; a member is only told. */}
      {!member && (
        <div className="form-actions">
          <Button
            onClick={() => {
              onClose();
              requestStartOwn();
            }}
          >
            {t('shell.startOwn')}
          </Button>
        </div>
      )}
    </>
  );
}
