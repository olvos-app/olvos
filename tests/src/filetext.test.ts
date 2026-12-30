// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Statement files from older bank systems read as they were written, whatever alphabet; synthetic text only.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { fileText } from '../../src/lib/filetext.ts';

/** `text` as bytes of a one-byte encoding, from what its own decoder makes of each byte. */
const written = (text: string, encoding: string) => {
  const byte = new Map(Array.from({ length: 256 }, (_, i) => [new TextDecoder(encoding).decode(Uint8Array.of(i)), i]));
  return new Blob([
    Uint8Array.from(text, letter => {
      const found = byte.get(letter);
      assert.notEqual(found, undefined, `${letter} is not in ${encoding}`);
      return found!;
    }),
  ]);
};

const WRITTEN: [string, string, string][] = [
  [
    'Greek',
    'windows-1253',
    'Ημερομηνία;Περιγραφή;Ποσό\n01/10/2026;ΚΑΤΑΣΤΗΜΑ ΔΟΚΙΜΗΣ;-12,50 €\n02/10/2026;Άλλη αγορά;-3,00',
  ],
  ['Greek, one word', 'windows-1253', 'Date;Description;Amount\n01/10/2026;ΑΓΟΡΑ;-12.50'],
  ['Greek (ISO)', 'iso-8859-7', 'Ημερομηνία;Περιγραφή;Ποσό\n01/10/2026;Άλλη αγορά;-12,50'],
  ['Russian', 'windows-1251', 'Дата;Описание;Сумма\n01.10.2026;Пример магазина;-12,50'],
  ['Bulgarian capitals', 'windows-1251', 'ДАТА;ОСНОВАНИЕ;СУМА\n01.10.2026;ПРИМЕРЕН МАГАЗИН;-12,50'],
  ['French', 'windows-1252', 'Date;Libellé;Débit;Crédit\n01/10/2026;Café créé à l’étage;12,50 €;'],
  ['German', 'windows-1252', 'Buchungstag;Empfänger;Betrag\n01.10.2026;BÄCKEREI MÜLLER, Größe;-12,50'],
  ['Portuguese', 'windows-1252', 'Data;Descrição;Montante\n01/10/2026;Padaria São João, refeições;-12,50'],
  ['Finnish', 'windows-1252', 'Päivä;Saaja;Määrä\n1.10.2026;Hääyöaie;-12,50'],
];
for (const [name, encoding, text] of WRITTEN) {
  test(`a statement in ${name} reads as written`, async () => {
    assert.equal(await fileText(written(text, encoding)), text);
  });
}

test('UTF-8 and UTF-16 files read as written, without their mark', async () => {
  const text = 'Ποσό;Betrag;Сумма\n12,50 €;ä;1';
  assert.equal(await fileText(new Blob([text])), text);
  assert.equal(await fileText(new Blob([`\ufeff${text}`])), text);
  const units = Uint16Array.from(`\ufeff${text}`, letter => letter.charCodeAt(0));
  assert.equal(await fileText(new Blob([units])), text);
  assert.equal(await fileText(new Blob([units.map(unit => (unit << 8) | (unit >> 8))])), text);
});
