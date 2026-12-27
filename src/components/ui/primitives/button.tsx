// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// SPDX-FileCopyrightText: 2023 shadcn
// shadcn/ui Button, adapted: pill shape and the app's tokens, with variants named for their intent (primary,
// secondary, soft, ghost, danger, link).
import { cva, type VariantProps } from 'class-variance-authority';
import { type ButtonHTMLAttributes, forwardRef } from 'react';

import { cn } from '../../../lib/cn';

export const buttonVariants = cva(
  'inline-flex shrink-0 cursor-pointer appearance-none items-center justify-center gap-2 whitespace-nowrap rounded-full border-0 bg-transparent font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:pointer-events-none disabled:opacity-55 aria-disabled:opacity-55 [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        primary: 'bg-primary text-primary-foreground hover:bg-primary/90',
        secondary:
          'bg-card text-foreground shadow-sm hover:bg-muted [.card_&]:bg-muted [.card_&]:shadow-none [.card_&]:hover:bg-hover [.dialog_&]:bg-muted [.dialog_&]:shadow-none [.dialog_&]:hover:bg-hover',
        soft: 'bg-muted text-foreground hover:bg-secondary/80',
        ghost: 'text-foreground-secondary hover:bg-muted hover:text-foreground',
        danger:
          'bg-card text-destructive shadow-sm hover:bg-destructive-foreground [.card_&]:bg-muted [.card_&]:shadow-none [.dialog_&]:bg-muted [.dialog_&]:shadow-none',
        link: 'h-auto px-0 text-accent-foreground underline-offset-4 hover:underline',
      },
      size: {
        default: 'h-9 px-4 text-base',
        sm: 'h-8 px-3 text-sm',
        lg: 'h-10 px-6 text-base',
        icon: 'size-9',
      },
    },
    defaultVariants: { variant: 'secondary', size: 'default' },
  },
);

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof buttonVariants>;

// No default type: like a plain <button>, one inside a form submits it unless told otherwise, which the forms rely on.
// data-variant lets the few contextual rules left in app.css (sign-in height, dialog actions on phones) find it.
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant, size, ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      data-variant={variant ?? 'secondary'}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
});
