import { LanguageToggle } from "@/components/language-toggle";
import { setStaffLanguage, useStaffLanguage } from "@/lib/useStaffLanguage";
import { accountMessages } from "./messages";

export function LanguageSwitch({ className }: { className?: string }) {
  const language = useStaffLanguage();
  return (
    <LanguageToggle
      label={accountMessages[language].language}
      language={language}
      select={setStaffLanguage}
      className={className}
    />
  );
}
