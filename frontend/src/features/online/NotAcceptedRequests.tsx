import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatMoney, formatNearTime, formatPickupDateTime } from "@/lib/format";
import { displayName } from "@/lib/language";
import { formatPhone } from "@/lib/phone";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import { cn } from "@/lib/utils";
import type { OnlineNotAcceptedRequest } from "./api";
import { CallIcon } from "./DeliveryAddress";
import { onlineOrdersMessages } from "./messages";
import { pickupMessages } from "./pickup-messages";

// Read only and muted: a request that ended without acceptance in the last day, so a late notification
// tap still finds it and staff can call the customer back. Calling is the only action.
function NotAcceptedCard({ request }: { request: OnlineNotAcceptedRequest }) {
  const language = useStaffLanguage();
  const m = onlineOrdersMessages[language];
  const pickup = pickupMessages[language];
  const dishes = request.items
    .map(
      (line) => `${line.quantity} × ${displayName(line, request.defaultLanguage, language).text}`,
    )
    .join(m.itemSeparator);
  const ended = formatNearTime(request.endedAt, language);
  return (
    <article className="min-w-0 space-y-2 rounded-2xl border bg-muted/40 p-4 text-sm">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h3 className="flex flex-wrap items-center gap-2 text-lg font-semibold">
            <span className="tabular-nums">#{request.number}</span>
            <Badge variant="secondary">{m.fulfillment[request.fulfillment]}</Badge>
            <Badge variant="outline" className="whitespace-nowrap">
              {m.outcome[request.outcome]}
            </Badge>
          </h3>
          {request.customerName && (
            <p className="font-medium wrap-break-word">{request.customerName}</p>
          )}
          {request.customerPhone && (
            <p className="text-muted-foreground tabular-nums">
              {formatPhone(request.customerPhone)}
            </p>
          )}
        </div>
        {request.customerPhone && <CallIcon phone={request.customerPhone} />}
      </header>
      {request.requestedPickupAt && (
        <p className="font-medium tabular-nums">
          {pickup.appointment(formatPickupDateTime(request.requestedPickupAt, language))}
        </p>
      )}
      <p className="text-muted-foreground wrap-break-word">{dishes}</p>
      <p className="text-muted-foreground tabular-nums">
        {m.endedTimes(formatNearTime(request.submittedAt, language), ended, request.outcome)}
        {request.rejectReason && ` · ${m.reasons[request.rejectReason]}`}
      </p>
      <p className="font-medium tabular-nums">{formatMoney(request.amountCents, language)}</p>
      {request.paid && <p className="text-muted-foreground">{m.notAcceptedPaid}</p>}
    </article>
  );
}

// Collapsed by default below the orders that matter now; shown only while it has something.
export function NotAcceptedRequests({ requests }: { requests: OnlineNotAcceptedRequest[] }) {
  const m = onlineOrdersMessages[useStaffLanguage()];
  const [open, setOpen] = useState(false);
  if (requests.length === 0) return null;
  return (
    <section aria-label={m.notAcceptedTitle(requests.length)} className="mt-8 space-y-3">
      <Button
        variant="outline"
        className="w-full justify-between text-muted-foreground"
        aria-expanded={open}
        aria-controls="online-not-accepted"
        onClick={() => setOpen(!open)}
      >
        {m.notAcceptedTitle(requests.length)}
        <ChevronDown
          data-icon="inline-end"
          className={cn("transition-transform", open && "rotate-180")}
        />
      </Button>
      {open && (
        <div id="online-not-accepted" className="space-y-3">
          <p className="text-sm text-muted-foreground">{m.notAcceptedHint}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {requests.map((request) => (
              <NotAcceptedCard key={request.id} request={request} />
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
