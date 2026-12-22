import { useLayoutEffect, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { ImageOff, ImagePlus, Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { FieldDescription, FieldError } from "@/components/ui/field";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import { cn } from "@/lib/utils";
import { menuImageUrl, type MenuItem } from "./api";
import { usePhoto } from "./usePhoto";
import { menuMessages } from "./messages";

// Matches the API's upload limit, so an oversized photo is refused before it is sent.
const maxPhotoBytes = 15 * 1024 * 1024;

// The dish name sits next to every photo, so the image itself is decorative. className sizes the grey
// square the photo fades in over once it arrives, so a photo still loading (for example after a jump to
// a far category) never pops in; one the browser already has shows at once.
export function DishPhoto({
  imageId,
  onError,
  className,
}: {
  imageId: string;
  onError: () => void;
  className?: string;
}) {
  const image = useRef<HTMLImageElement>(null);
  // The photo shown and whether it fades in. Only a photo that arrives later fades, so the transition
  // is switched on together with it: a sheet measuring itself as it opens makes the browser style the
  // photo as waiting first, and a transition there from the start would fade in a photo it already had.
  const [loaded, setLoaded] = useState<{ id: string; fade: boolean } | null>(null);
  useLayoutEffect(() => {
    const element = image.current;
    if (element?.complete && element.naturalWidth > 0) setLoaded({ id: imageId, fade: false });
  }, [imageId]);
  const shown = loaded?.id === imageId ? loaded : null;
  return (
    <div
      className={cn(
        "relative aspect-square shrink-0 overflow-hidden rounded-xl bg-muted",
        className,
      )}
    >
      <img
        ref={image}
        src={menuImageUrl(imageId)}
        alt=""
        loading="lazy"
        decoding="async"
        width={640}
        height={640}
        onLoad={() =>
          setLoaded((current) => (current?.id === imageId ? current : { id: imageId, fade: true }))
        }
        onError={onError}
        className={cn(
          "absolute inset-0 size-full rounded-[inherit] object-cover",
          !shown ? "opacity-0" : shown.fade && "transition-opacity duration-200",
        )}
      />
    </div>
  );
}

export function ItemThumbnail({ imageId, className }: { imageId: string; className?: string }) {
  const photo = usePhoto(imageId);
  return photo.shown ? (
    <DishPhoto imageId={photo.shown} onError={photo.fail} className={className} />
  ) : null;
}

// Lives outside the content form: choosing or removing a photo saves at once and never submits the form.
export function ItemImageSection({
  item,
  busy,
  error,
  notice,
  upload,
  remove,
  clear,
}: {
  item: MenuItem;
  busy: boolean;
  error: ReactNode;
  notice: ReactNode;
  upload: (file: File) => void;
  remove: (done: () => void) => void;
  // Drops the result of an earlier photo write, so the confirmation only reports its own failure.
  clear: () => void;
}) {
  const m = menuMessages[useStaffLanguage()];
  const input = useRef<HTMLInputElement>(null);
  const photo = usePhoto(item.imageId);
  const [tooLarge, setTooLarge] = useState(false);
  const [confirming, setConfirming] = useState(false);
  function choose(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    // Clearing the value lets the same file be chosen again after a failed upload.
    event.currentTarget.value = "";
    if (!file || busy) return;
    setTooLarge(file.size > maxPhotoBytes);
    if (file.size <= maxPhotoBytes) upload(file);
  }
  return (
    <section aria-labelledby="item-photo" className="mb-6 space-y-3 rounded-xl border p-3">
      <h3 id="item-photo" className="font-medium">
        {m.photo}
      </h3>
      <div className="flex items-center gap-4">
        {photo.shown ? (
          <DishPhoto imageId={photo.shown} onError={photo.fail} className="size-24" />
        ) : (
          <div className="flex size-24 shrink-0 items-center justify-center rounded-xl border border-dashed text-muted-foreground">
            <ImageOff aria-hidden="true" />
          </div>
        )}
        <div className="flex min-w-0 flex-col gap-2">
          <Button variant="outline" disabled={busy} onClick={() => input.current?.click()}>
            <ImagePlus />
            {busy ? m.saving : item.imageId ? m.replacePhoto : m.choosePhoto}
          </Button>
          {item.imageId && (
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => {
                clear();
                setConfirming(true);
              }}
            >
              <Trash2 />
              {m.removePhoto}
            </Button>
          )}
        </div>
      </div>
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        hidden
        onChange={choose}
      />
      <FieldDescription>{m.photoHint}</FieldDescription>
      {tooLarge && <FieldError>{m.photoTooLarge}</FieldError>}
      {!confirming && (error ?? notice)}
      <ConfirmDialog
        open={confirming}
        tone="destructive"
        title={m.removePhotoTitle}
        description={m.removePhotoHint}
        confirmLabel={busy ? m.saving : m.confirmDelete}
        busy={busy}
        onConfirm={() => remove(() => setConfirming(false))}
        onCancel={() => setConfirming(false)}
      >
        {error}
      </ConfirmDialog>
    </section>
  );
}
