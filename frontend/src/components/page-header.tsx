import type { ReactNode } from "react";
import { Link, type LinkProps } from "@tanstack/react-router";
import { ChevronLeft } from "lucide-react";
import { cn } from "@/lib/utils";

// Pages outside the main navigation link back explicitly: an installed web app has no browser back button on iOS.
// A live page adds its sync status beside the title and may add its view tabs, which share the title's row
// from lg and take a row of their own below it.
export function PageHeader({
  title,
  description,
  back,
  status,
  tabs,
  actions,
}: {
  title: ReactNode;
  description?: ReactNode;
  back?: { to: LinkProps["to"]; search?: LinkProps["search"]; label: string };
  status?: ReactNode;
  tabs?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="mb-5">
      {back && (
        <Link
          to={back.to}
          search={back.search}
          className="-ml-2 inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-sm text-muted-foreground hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <ChevronLeft aria-hidden="true" className="size-4" />
          {back.label}
        </Link>
      )}
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <div className={cn("min-w-0 flex-1", tabs && "lg:flex-none")}>
          <div className="flex min-h-11 flex-wrap items-center gap-x-3">
            <h1 className="min-w-0 text-2xl leading-tight font-bold tracking-tight wrap-break-word">
              {title}
            </h1>
            {status}
          </div>
          {description && (
            <p className="text-sm leading-6 wrap-break-word text-muted-foreground">{description}</p>
          )}
        </div>
        {tabs && <div className="order-last w-full lg:order-none lg:w-auto">{tabs}</div>}
        {actions && <div className="ml-auto flex shrink-0 items-center gap-1">{actions}</div>}
      </div>
    </header>
  );
}
