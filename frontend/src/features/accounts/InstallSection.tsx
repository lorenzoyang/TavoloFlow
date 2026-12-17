import { useId, useState } from "react";
import { ChevronDown, Download } from "lucide-react";
import { Notice } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import { cn } from "@/lib/utils";
import { platformPwaMessages } from "@/features/push/messages";
import { accountMessages } from "./messages";
import { installDevice, type InstallDevice } from "./state";
import { useInstallOffer, type AppScope } from "./useInstallApp";

// Hidden inside the installed app. Chromium offers a one-tap installation once the site has seen
// some use (a tap and about 30 seconds); until then, and in other browsers, the page shows this
// device's steps, with the other devices' steps folded below.
export function InstallSection({ scope = "/staff" }: { scope?: AppScope }) {
  const language = useStaffLanguage();
  const m = accountMessages[language];
  const { standalone, installed, canInstall, install } = useInstallOffer(scope);
  const [others, setOthers] = useState(false);
  const othersId = useId();
  if (standalone) return null;
  const steps = { apple: m.installIos, android: m.installAndroid, desktop: m.installDesktop };
  const device = installDevice(navigator.userAgent, navigator.maxTouchPoints);
  return (
    <section aria-labelledby="home-install" className="space-y-3">
      <h2 id="home-install" className="text-sm font-medium text-muted-foreground">
        {m.installSection}
      </h2>
      <Card>
        <CardContent className="space-y-4">
          <p className="text-sm leading-6">
            {scope === "/platform"
              ? platformPwaMessages[language].installDescription
              : m.installDescription}
          </p>
          {installed ? (
            <Notice tone="success">{m.installed}</Notice>
          ) : (
            <>
              {canInstall ? (
                <Button className="w-full sm:w-auto" onClick={install}>
                  <Download aria-hidden="true" />
                  {m.install}
                </Button>
              ) : (
                <p className="text-sm leading-6">{steps[device]}</p>
              )}
              <div className="space-y-2">
                <Button
                  variant="ghost"
                  className="-ml-3"
                  aria-expanded={others}
                  aria-controls={othersId}
                  onClick={() => setOthers(!others)}
                >
                  {m.installOtherDevices}
                  <ChevronDown className={cn("transition-transform", others && "rotate-180")} />
                </Button>
                <ul
                  id={othersId}
                  hidden={!others}
                  className="space-y-2 text-sm leading-6 text-muted-foreground"
                >
                  {(Object.keys(steps) as InstallDevice[])
                    .filter((other) => other !== device)
                    .map((other) => (
                      <li key={other}>{steps[other]}</li>
                    ))}
                </ul>
              </div>
            </>
          )}
          {scope === "/staff" && (
            <p className="text-xs leading-5 text-muted-foreground">{m.installKitchenSound}</p>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
