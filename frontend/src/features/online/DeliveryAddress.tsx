import type { ReactNode } from "react";
import { MapPin, Navigation, Phone } from "lucide-react";
import { buttonVariants } from "@/components/ui/button-variants";
import { formatPhone } from "@/lib/phone";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import { cn } from "@/lib/utils";
import { onlineOrdersMessages } from "./messages";
import { mapsUrl, routeUrl, type Coordinates } from "./state";

// A delivery address and its doorbell and floor notes, as text; action (a map icon) sits beside it.
export function DeliveryAddress({
  address,
  notes,
  action,
}: {
  address: string;
  notes: string | null;
  action?: ReactNode;
}) {
  const m = onlineOrdersMessages[useStaffLanguage()];
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0 space-y-0.5 text-sm">
        <p className="flex items-start gap-2 font-medium">
          <MapPin className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="min-w-0 wrap-break-word">{address}</span>
        </p>
        {notes && <p className="pl-6 text-muted-foreground wrap-break-word">{m.doorbell(notes)}</p>}
      </div>
      {action}
    </div>
  );
}

// Contact actions are outlined in the restaurant's colour so they read as actions at a glance.
const contactStyle = "border-primary/40 text-primary hover:text-primary";

// With the restaurant's coordinates the map opens the driving route from the restaurant, whose road
// distance decides the fee band; otherwise a plain search for the address.
const mapHref = (address: string, origin: Coordinates | null) =>
  origin ? routeUrl(origin, address) : mapsUrl(address);

// An icon that calls the customer, beside the number it calls.
export function CallIcon({ phone }: { phone: string }) {
  const m = onlineOrdersMessages[useStaffLanguage()];
  return (
    <a
      href={`tel:${phone}`}
      aria-label={`${m.callButton} ${formatPhone(phone)}`}
      className={cn(buttonVariants({ variant: "outline", size: "icon" }), contactStyle, "shrink-0")}
    >
      <Phone aria-hidden="true" />
    </a>
  );
}

// An icon that opens the address on the map, beside the address.
export function RouteIcon({
  address,
  origin = null,
}: {
  address: string;
  origin?: Coordinates | null;
}) {
  const m = onlineOrdersMessages[useStaffLanguage()];
  return (
    <a
      href={mapHref(address, origin)}
      target="_blank"
      rel="noreferrer"
      aria-label={`${origin ? m.routeButton : m.mapButton}: ${address}`}
      className={cn(buttonVariants({ variant: "outline", size: "icon" }), contactStyle, "shrink-0")}
    >
      <Navigation aria-hidden="true" />
    </a>
  );
}

// Calling the customer and opening the address as labelled buttons side by side, where the number and
// the address show as text beside the customer (the in-progress list and the bills).
export function ContactActions({
  phone,
  address,
  origin = null,
}: {
  phone: string | null;
  address: string | null;
  origin?: Coordinates | null;
}) {
  const m = onlineOrdersMessages[useStaffLanguage()];
  if (!phone && !address) return null;
  const action = cn(buttonVariants({ variant: "outline" }), contactStyle);
  return (
    <div className={cn("grid gap-2", phone && address && "grid-cols-2")}>
      {phone && (
        <a
          href={`tel:${phone}`}
          aria-label={`${m.callButton} ${formatPhone(phone)}`}
          className={action}
        >
          <Phone aria-hidden="true" />
          {m.callButton}
        </a>
      )}
      {address && (
        <a href={mapHref(address, origin)} target="_blank" rel="noreferrer" className={action}>
          <Navigation aria-hidden="true" />
          {origin ? m.routeButton : m.mapButton}
        </a>
      )}
    </div>
  );
}
