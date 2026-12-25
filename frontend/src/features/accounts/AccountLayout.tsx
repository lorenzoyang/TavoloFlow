import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { BrandMark } from "@/components/brand";
import { Card, CardContent } from "@/components/ui/card";
import { OnlinePendingBanner } from "@/features/online/OnlinePendingBanner";
import { PushProvider } from "@/features/push/PushProvider";
import { useDocumentLanguage } from "@/lib/useDocumentLanguage";
import { useDocumentTheme } from "@/lib/useDocumentTheme";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import { accountQuery } from "./queries";
import { accountMessages } from "./messages";
import { LanguageSwitch } from "./LanguageSwitch";
import { StaffNav } from "./StaffNav";
import { useInstallableApp } from "./useInstallApp";

// Observes the same identity query as AuthBoundary (no extra request). Signed-out, failed and
// first-password states show only the brand, because navigation would lead nowhere yet. The first
// identity read shows not even that, so a signed-in device never flashes the sign-in page.
// The shell sets the available width; each page chooses its own content width.
// Every staff page, sign-in included, makes the staff app installable. Only signed-in pages take the
// restaurant's theme; sign-in and the first password change keep the default palette.
// Before signing in, the language switch sits under the brand, so a new employee can change it
// before reading anything else. With online ordering, every signed-in page carries the pending banner,
// and a device that kept its lock-screen push subscription registers it for whoever signed in.
export function StaffLayout({ children }: { children: ReactNode }) {
  const identity = useQuery(accountQuery);
  const account = identity.data;
  // isFetched, not isPending: retrying a failed read is pending again and must keep the brand.
  const identifying = !identity.isFetched && identity.fetchStatus !== "paused";
  const signedIn = !!account && !account.mustChangePassword;
  const language = useStaffLanguage();
  useInstallableApp();
  useDocumentTheme(signedIn ? account.restaurantTheme : null);
  useDocumentLanguage(language);
  const pushScope = account ? `${account.restaurantId}:${account.userId}` : "anonymous";
  if (!signedIn)
    return (
      <PushProvider key={pushScope} account={account}>
        <div
          data-shell=""
          className="flex min-h-dvh flex-col items-center px-4 pt-[max(3rem,env(safe-area-inset-top))] pb-10"
        >
          {!identifying && (
            <header className="flex flex-col items-center">
              <BrandMark caption={accountMessages[language].brandCaption} className="mb-5" />
              <LanguageSwitch className="mb-6" />
            </header>
          )}
          <main className="w-full">{children}</main>
        </div>
      </PushProvider>
    );
  return (
    <PushProvider key={pushScope} account={account}>
      <div
        data-shell=""
        className="min-h-dvh [--staff-bottom-bar-height:calc(--spacing(15)+1px+env(safe-area-inset-bottom))] md:flex md:[--staff-bottom-bar-height:0px]"
      >
        <StaffNav account={account} />
        <main className="min-w-0 flex-1 px-4 pt-[max(1.25rem,env(safe-area-inset-top))] pb-28 sm:px-6 md:pt-8 md:pb-12 lg:px-8">
          {account.services.online && (
            <OnlinePendingBanner
              key={`${account.restaurantId}:${account.userId}`}
              account={account}
            />
          )}
          <div className="mx-auto w-full max-w-6xl">{children}</div>
        </main>
      </div>
    </PushProvider>
  );
}

export function AccountCard({ children }: { children: ReactNode }) {
  return (
    <Card className="mx-auto w-full max-w-md [--card-spacing:--spacing(6)]">
      <CardContent className="space-y-6">{children}</CardContent>
    </Card>
  );
}

export function AccountCardHeader({ title, description }: { title: string; description?: string }) {
  return (
    <div className="space-y-2">
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      {description && <p className="text-sm leading-6 text-muted-foreground">{description}</p>}
    </div>
  );
}
