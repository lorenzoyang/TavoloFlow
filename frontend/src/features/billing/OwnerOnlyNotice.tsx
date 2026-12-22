import { Link } from "@tanstack/react-router";
import { Notice } from "@/components/notice";
import { buttonVariants } from "@/components/ui/button-variants";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import { billingMessages } from "./messages";

// What STAFF see on the bills and history pages, which only the owner uses.
export function OwnerOnlyNotice() {
  const m = billingMessages[useStaffLanguage()];
  return (
    <Notice
      tone="warning"
      action={
        <Link to="/staff/floor" className={buttonVariants({ variant: "outline" })}>
          {m.toFloor}
        </Link>
      }
    >
      {m.ownerOnly}
    </Notice>
  );
}
