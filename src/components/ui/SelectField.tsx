// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Accessible dropdown for every choice: Radix Select, or a searchable list above 10 options.
import * as Popover from '@radix-ui/react-popover';
import * as Select from '@radix-ui/react-select';
import { Check, ChevronDown, Search } from 'lucide-react';
import { type KeyboardEvent, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { directionNow } from '../../lib/direction.mjs';

/** `hint` shows in the list only (the closed control shows `label`); `group` sections the list. */
type Option = { value: string; label: string; hint?: string; group?: string };
type Props = {
  label: string;
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  options: Option[];
  name?: string;
  required?: boolean;
  disabled?: boolean;
  /** Shown while nothing is chosen. */
  placeholder?: string;
};

const SEARCHABLE_AFTER = 10;

export function SelectField({ value, defaultValue, onChange, ...props }: Props) {
  // Held here, not in either list: options that grow past the limit swap one list for the other, and the choice stays.
  const [own, setOwn] = useState(defaultValue ?? '');
  const field = {
    ...props,
    value: value ?? own,
    onChange: (next: string) => {
      setOwn(next);
      onChange?.(next);
    },
  };
  return props.options.length > SEARCHABLE_AFTER ? <SearchableSelect {...field} /> : <SimpleSelect {...field} />;
}
type Field = Omit<Props, 'defaultValue' | 'value' | 'onChange'> & { value: string; onChange: (value: string) => void };

function SimpleSelect({ label, value, onChange, options, name, required, disabled, placeholder }: Field) {
  return (
    <Select.Root
      dir={directionNow()}
      value={value}
      onValueChange={onChange}
      name={name}
      required={required}
      disabled={disabled}
    >
      {/* On the trigger, so a guarded dialog can tell the form changed. */}
      <Select.Trigger className="select-trigger" aria-label={label} data-value={value}>
        <Select.Value placeholder={<span className="select-placeholder">{placeholder}</span>} />
        <Select.Icon className="select-chevron">
          <ChevronDown size={15} />
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Content
          position="popper"
          sideOffset={6}
          collisionPadding={12}
          className="select-content"
          onEscapeKeyDown={event => event.stopPropagation()}
        >
          <Select.Viewport className="select-viewport">
            {groups(options).map(([group, items], i) => (
              <Select.Group key={group || i}>
                {i > 0 && <Select.Separator className="select-separator" />}
                {group && <Select.Label className="select-label">{group}</Select.Label>}
                {items.map(o => (
                  <Select.Item className="select-item" key={o.value} value={o.value}>
                    {/* The check cell is always present, so labels and hints keep their columns. */}
                    <span className="select-check">
                      <Select.ItemIndicator>
                        <Check size={14} />
                      </Select.ItemIndicator>
                    </span>
                    <Select.ItemText>{o.label}</Select.ItemText>
                    {o.hint && <span className="select-hint">{o.hint}</span>}
                  </Select.Item>
                ))}
              </Select.Group>
            ))}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}

function SearchableSelect({ label, value: current, onChange, options, name, required, disabled, placeholder }: Field) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  const selected = options.find(o => o.value === current);
  // In the order drawn, so the arrow keys follow what is seen; a search lists its matches without their groups.
  const sections = useMemo((): (readonly [string, Option[]])[] => {
    const q = query.trim().toLowerCase();
    if (!q) return groups(options);
    return [['', options.filter(o => `${o.label} ${o.hint ?? ''} ${o.value}`.toLowerCase().includes(q))]];
  }, [options, query]);
  const shown = sections.flatMap(([, items]) => items);

  function choose(next: string) {
    onChange(next);
    setOpen(false);
  }
  function onKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = Math.max(0, Math.min(shown.length - 1, active + (event.key === 'ArrowDown' ? 1 : -1)));
      setActive(next);
      list.current?.querySelectorAll('[role="option"]')[next]?.scrollIntoView({ block: 'nearest' });
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (shown[active]) choose(shown[active].value);
    }
  }

  return (
    <Popover.Root
      open={open}
      onOpenChange={next => {
        setOpen(next);
        if (next) {
          setQuery('');
          setActive(
            Math.max(
              0,
              groups(options)
                .flatMap(([, items]) => items)
                .findIndex(o => o.value === current),
            ),
          );
        }
      }}
    >
      <Popover.Trigger
        className="select-trigger"
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-required={required}
        disabled={disabled}
        data-value={current}
      >
        {selected ? <span>{selected.label}</span> : <span className="select-placeholder">{placeholder ?? ''}</span>}
        <ChevronDown size={15} className="select-chevron" />
      </Popover.Trigger>
      {name && <input type="hidden" name={name} value={current} disabled={disabled} />}
      <Popover.Portal>
        <Popover.Content
          className="select-content searchable"
          align="start"
          sideOffset={6}
          collisionPadding={12}
          onEscapeKeyDown={event => event.stopPropagation()}
          onOpenAutoFocus={event => {
            event.preventDefault();
            (event.currentTarget as HTMLElement).querySelector('input')?.focus();
          }}
        >
          <label className="select-search">
            <Search size={14} />
            <input
              role="combobox"
              aria-expanded="true"
              aria-autocomplete="list"
              aria-controls={`${id}-list`}
              aria-activedescendant={shown[active] ? `${id}-${active}` : undefined}
              aria-label={t('select.search', { label })}
              placeholder={t('select.searchPlaceholder')}
              value={query}
              onChange={e => {
                setQuery(e.target.value);
                setActive(0);
              }}
              onKeyDown={onKey}
            />
          </label>
          <div className="select-viewport" role="listbox" id={`${id}-list`} aria-label={label} ref={list}>
            {sections.map(([group, items], i) => (
              <div key={group || i} role="group" aria-label={group || undefined}>
                {i > 0 && <div className="select-separator" />}
                {group && <div className="select-label">{group}</div>}
                {items.map(o => {
                  const index = shown.indexOf(o);
                  return (
                    <div
                      key={o.value}
                      id={`${id}-${index}`}
                      role="option"
                      aria-label={o.label}
                      aria-selected={o.value === current}
                      data-highlighted={index === active ? '' : undefined}
                      className="select-item"
                      onMouseMove={() => setActive(index)}
                      onClick={() => choose(o.value)}
                    >
                      <span className="select-check">{o.value === current && <Check size={14} />}</span>
                      <span>{o.label}</span>
                      {o.hint && <span className="select-hint">{o.hint}</span>}
                    </div>
                  );
                })}
              </div>
            ))}
            {!shown.length && <div className="select-empty">{t('select.noMatch', { query })}</div>}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** Options in groups, keeping the order in which groups first appear. */
function groups(options: Option[]) {
  const map = new Map<string, Option[]>();
  for (const o of options) map.set(o.group ?? '', [...(map.get(o.group ?? '') ?? []), o]);
  return [...map.entries()];
}
