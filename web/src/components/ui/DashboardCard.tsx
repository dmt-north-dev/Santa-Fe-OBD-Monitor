import type { ReactNode } from 'react';
import type { CardAlertLevel } from '../../types/dashboard';

interface DashboardCardProps {
  title?: string;
  icon?: ReactNode;
  titlePrefix?: ReactNode;
  headerRight?: ReactNode;
  alertLevel?: CardAlertLevel;
  backdrop?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  noDivider?: boolean;
}

export function DashboardCard({
  title,
  icon,
  titlePrefix,
  headerRight,
  alertLevel,
  backdrop,
  children,
  className = '',
  bodyClassName = '',
  noDivider = false,
}: DashboardCardProps) {
  return (
    <section
      data-alert={alertLevel ?? 'none'}
      className={`oem-dashboard-card flex flex-col px-5 py-4 [@media(max-height:640px)]:px-4 [@media(max-height:640px)]:py-3 ${className}`}
    >
      {backdrop}
      {(title || headerRight || icon) && (
        <header
          className={`relative z-[1] flex items-center justify-between gap-3 ${
            noDivider
              ? 'pb-2'
              : 'oem-dashboard-card-header--divided pb-2.5 [@media(max-height:640px)]:pb-2'
          }`}
        >
          <div className="flex min-w-0 items-center gap-2">
            {icon && (
              <span
                className="flex shrink-0 items-center text-[var(--text-secondary)]"
                aria-hidden="true"
              >
                {icon}
              </span>
            )}
            {titlePrefix}
            {title && (
              <h2 className="truncate text-[13px] font-bold uppercase tracking-[0.08em] text-[var(--text-primary)]">
                {title}
              </h2>
            )}
          </div>
          {headerRight && <div className="shrink-0">{headerRight}</div>}
        </header>
      )}
      <div className={`relative z-[1] flex flex-1 flex-col ${bodyClassName}`}>
        {children}
      </div>
    </section>
  );
}
