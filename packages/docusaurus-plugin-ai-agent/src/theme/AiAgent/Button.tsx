import React, { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import styles from './styles.module.css';

/**
 * The plugin's one button standard. Every control is the same height, size
 * and weight, so buttons line up with each other, with selects and with the
 * host theme regardless of where they appear (navbar panel, chat page, dialog).
 *
 *  - default: outlined, for secondary actions ("API key", "Cancel")
 *  - primary: filled, at most one per area ("Save key", "Retry")
 *  - ghost:   no border until hovered, for toolbars and inline actions
 *  - danger:  destructive confirmation only ("Delete", "Forget key")
 *  - link:    an action inside a sentence or table cell; looks like a link,
 *             takes the surrounding font size
 *
 * A raw <button> is fine only when it is not visually a button: tabs, list
 * rows, checkboxes, chips with their own pressed state.
 */
export type ButtonVariant = 'default' | 'primary' | 'ghost' | 'danger' | 'link';

const VARIANT: Record<ButtonVariant, string | undefined> = {
  default: undefined,
  primary: styles.btnPrimary,
  ghost: styles.btnGhost,
  danger: styles.btnDanger,
  link: styles.btnLink,
};

/** Class names for a button-looking element (e.g. a `<Link>`). */
export function buttonClass(variant: ButtonVariant = 'default', extra?: string): string {
  return [styles.btn, VARIANT[variant], extra].filter(Boolean).join(' ');
}

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  /** `lg` only next to a large input (the search page). */
  size?: 'md' | 'lg';
  icon?: ReactNode;
};

export default function Button({
  variant = 'default',
  size = 'md',
  icon,
  className,
  children,
  ...rest
}: Props) {
  const cls = buttonClass(
    variant,
    size === 'lg' ? `${styles.btnLg} ${className ?? ''}` : className,
  );
  return (
    <button type="button" {...rest} className={cls.trim()}>
      {icon}
      {children}
    </button>
  );
}

/** Square, icon-only button. `label` is required: it is the accessible name and tooltip. */
export const IconButton = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { label: string }
>(function IconButton({ label, className, children, ...rest }, ref) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      {...rest}
      ref={ref}
      className={[styles.iconButton, className].filter(Boolean).join(' ')}
    >
      {children}
    </button>
  );
});
