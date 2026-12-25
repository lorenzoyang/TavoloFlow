import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { isLanguage, LANGUAGE_NAMES, LANGUAGES, type Language } from "@/lib/language";
import { cn } from "@/lib/utils";

// Guest headers have little room beside the restaurant's name.
const shortNames: Record<Language, string> = { zh: "中文", it: "IT", en: "EN" };

// The language switch of every page. On a restaurant's banner it takes the banner's colours.
export function LanguageToggle({
  label,
  language,
  select,
  short = false,
  className,
}: {
  label: string;
  language: Language;
  select: (value: Language) => void;
  short?: boolean;
  className?: string;
}) {
  return (
    <ToggleGroup
      aria-label={label}
      spacing={0.5}
      value={[language]}
      className={cn(
        "bg-foreground/6 p-[3px] text-muted-foreground in-[.restaurant-banner]:bg-banner-chip in-[.restaurant-banner]:text-banner-text",
        className,
      )}
      // Pressing the current language again would empty the group; keep the selection instead.
      onValueChange={(values) => {
        if (isLanguage(values[0])) select(values[0]);
      }}
    >
      {LANGUAGES.map((value) => (
        <ToggleGroupItem
          key={value}
          value={value}
          lang={value}
          aria-label={
            short && shortNames[value] !== LANGUAGE_NAMES[value]
              ? `${shortNames[value]} · ${LANGUAGE_NAMES[value]}`
              : undefined
          }
          // The tap area reaches the group's edge, so it is 44px high.
          className={cn(
            "relative h-9.5 min-w-10 rounded-md after:absolute after:inset-x-0 after:-inset-y-[3px] hover:bg-transparent hover:text-inherit aria-pressed:bg-card aria-pressed:font-semibold aria-pressed:text-foreground aria-pressed:shadow-xs",
            short && "px-2",
          )}
        >
          {short ? shortNames[value] : LANGUAGE_NAMES[value]}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
