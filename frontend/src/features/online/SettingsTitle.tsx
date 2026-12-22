import type { ReactNode, Ref } from "react";

// The title of an online settings card. A card that opens an editor passes a ref to bring the focus back
// to its title.
export function SettingsTitle({
  ref,
  children,
}: {
  ref?: Ref<HTMLHeadingElement>;
  children: ReactNode;
}) {
  return (
    <h2 ref={ref} tabIndex={ref ? -1 : undefined} className="text-lg font-semibold outline-none">
      {children}
    </h2>
  );
}
