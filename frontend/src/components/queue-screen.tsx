import type { ReactNode } from "react";
import { Sun, Volume2, VolumeX } from "lucide-react";
import { Notice } from "@/components/notice";
import { RefreshButton } from "@/components/refresh-button";
import { Button } from "@/components/ui/button";
import { formatDateMinute } from "@/lib/format";
import { staffMessages } from "@/lib/staff-messages";
import { cn } from "@/lib/utils";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import type { useWakeLock } from "@/lib/useWakeLock";
import type { useAlertSound } from "@/lib/useAlertSound";

type QueueSound = Pick<
  ReturnType<typeof useAlertSound>,
  "sound" | "toggleSound" | "soundBlocked" | "soundUnsupported" | "unlockSound"
>;
export type WakeLock = ReturnType<typeof useWakeLock>;

// A switch of this device in the header: an icon, with its name beside it where the row has room.
function DeviceToggle({
  label,
  icon,
  pressed,
  showLabel = false,
  onClick,
}: {
  label: string;
  icon: ReactNode;
  pressed: boolean;
  showLabel?: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      variant="ghost"
      className={cn(
        "min-w-11 px-3 text-muted-foreground aria-pressed:bg-accent aria-pressed:text-accent-foreground",
        showLabel && "max-sm:px-1 max-sm:text-xs",
      )}
      aria-pressed={pressed}
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      {icon}
      <span className={showLabel ? undefined : "hidden xl:inline"}>{label}</span>
    </Button>
  );
}

export function WakeLockButton({ wakeLock }: { wakeLock: WakeLock }) {
  const c = staffMessages[useStaffLanguage()];
  if (!wakeLock.supported) return null;
  return (
    <DeviceToggle
      label={c.wakeLock}
      icon={<Sun className="max-sm:hidden" />}
      showLabel
      pressed={wakeLock.enabled}
      onClick={wakeLock.toggle}
    />
  );
}

export function WakeLockNotice({
  wakeLock,
  className,
}: {
  wakeLock: WakeLock;
  className?: string;
}) {
  const c = staffMessages[useStaffLanguage()];
  if (wakeLock.needsTap) return <Notice className={className}>{c.wakeLockTap}</Notice>;
  return wakeLock.failed ? (
    <Notice
      tone="warning"
      className={className}
      action={
        <Button variant="outline" onClick={wakeLock.disable}>
          {c.wakeLockOff}
        </Button>
      }
    >
      {c.wakeLockFailed}
    </Notice>
  ) : null;
}

export function QueueScreenActions({
  audio,
  wakeLock,
  active,
  fetching,
  refresh,
  refreshLabel,
}: {
  audio: QueueSound;
  wakeLock: WakeLock;
  active: boolean;
  fetching: boolean;
  refresh: () => void;
  refreshLabel: string;
}) {
  const c = staffMessages[useStaffLanguage()];
  return (
    <>
      <DeviceToggle
        label={c.sound}
        icon={audio.sound ? <Volume2 /> : <VolumeX />}
        pressed={audio.sound}
        onClick={audio.toggleSound}
      />
      <WakeLockButton wakeLock={wakeLock} />
      <RefreshButton
        label={refreshLabel}
        fetching={fetching}
        disabled={!active}
        onClick={refresh}
      />
    </>
  );
}

// Why the screen does not accept changes, once updates have stopped.
export function QueueStaleNotice({
  receivedAt,
  active,
  pending,
  messages,
}: {
  receivedAt?: number;
  active: boolean;
  pending: boolean;
  messages: { syncing: string; maybeStale: string; writesPaused: string };
}) {
  const language = useStaffLanguage();
  const c = staffMessages[language];
  return (
    <Notice
      tone="error"
      className="sticky top-[var(--staff-banner-height,0px)] z-10 mb-4 shadow-xs short:static"
    >
      {!active ? c.disconnected : pending ? messages.syncing : messages.maybeStale}{" "}
      {messages.writesPaused}
      {receivedAt !== undefined && (
        <span className="block">{c.lastSync(formatDateMinute(receivedAt, language))}</span>
      )}
    </Notice>
  );
}

// data-sound-prompt marks the page's own sound notices: while one shows, the online order banner
// drops its line asking for the same tap.
export function QueueDeviceNotices({ audio, wakeLock }: { audio: QueueSound; wakeLock: WakeLock }) {
  const c = staffMessages[useStaffLanguage()];
  return (
    <>
      {audio.soundBlocked && (
        <div data-sound-prompt="">
          <Notice
            tone="warning"
            action={
              <Button variant="outline" onClick={audio.unlockSound}>
                <Volume2 />
                {c.soundOn}
              </Button>
            }
          >
            {c.soundBlocked}
          </Notice>
        </div>
      )}
      {audio.soundUnsupported && (
        <div data-sound-prompt="">
          <Notice tone="warning">{c.soundUnsupported}</Notice>
        </div>
      )}
      <WakeLockNotice wakeLock={wakeLock} />
    </>
  );
}
