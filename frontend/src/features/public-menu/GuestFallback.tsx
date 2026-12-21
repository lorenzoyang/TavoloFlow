import type { ReactNode } from "react";
import { BrandMark } from "@/components/brand";
import { LanguageToggle } from "@/components/language-toggle";
import { PRODUCT_NAME } from "@/lib/brand";
import type { Language } from "@/lib/language";
import { messages } from "./messages";
import { useFallbackLanguage } from "./useGuestLanguage";

// What a guest or customer page shows while it has no restaurant: an invalid link, an ended order or a
// first read that failed. It keeps the default palette, like MenuSkeleton.
export function GuestFallback({
  title,
  children,
}: {
  title: (language: Language) => string;
  children: (language: Language) => ReactNode;
}) {
  const [language, select] = useFallbackLanguage();
  return (
    <main
      lang={language}
      className="mx-auto flex min-h-dvh max-w-md flex-col gap-6 px-4 pt-[max(2.5rem,env(safe-area-inset-top))] pb-10"
    >
      <BrandMark />
      <h1 className="sr-only">
        {PRODUCT_NAME} · {title(language)}
      </h1>
      <LanguageToggle label={messages[language].languages} language={language} select={select} />
      {children(language)}
    </main>
  );
}
