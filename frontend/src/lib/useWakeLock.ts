import { useEffect, useRef, useState } from "react";

// One choice for Online orders, Kitchen and Pass, across reloads and sign-ins on this device.
const preferenceKey = "tavoloflow:keep-screen-on";

function readPreference() {
  try {
    return localStorage.getItem(preferenceKey) !== "off";
  } catch {
    return true;
  }
}

function savePreference(on: boolean) {
  try {
    localStorage.setItem(preferenceKey, on ? "on" : "off");
  } catch {
    /* The switch still works for this page without storage. */
  }
}

type Status = "off" | "held" | "prompt" | "failed";

export function useWakeLock() {
  const supported = "wakeLock" in navigator;
  const [status, setStatus] = useState<Status>("off");
  const change = useRef<(on: boolean) => void>(null);

  useEffect(() => {
    if (!supported) return;
    let wanted = readPreference();
    let current: WakeLockSentinel | null = null;
    let pending: symbol | null = null;
    let canRecover = true;

    function release() {
      document.body.removeEventListener("click", retryOnTap);
      pending = null;
      const lock = current;
      current = null;
      void lock?.release();
    }

    // A freshly opened WebKit page can need user activation. Retry inside the first real
    // click, after the tapped control has received it, so clearing the hint cannot move it.
    function retryOnTap(event: MouseEvent) {
      if (event.isTrusted) void acquire(true);
    }

    function refused(interactive: boolean) {
      setStatus(interactive ? "failed" : "prompt");
      // WebKit can skip clicks on plain text if only window listens for them.
      if (!interactive) document.body.addEventListener("click", retryOnTap);
    }

    async function acquire(interactive = false) {
      if (!wanted || document.visibilityState !== "visible" || current || pending) return;
      document.body.removeEventListener("click", retryOnTap);
      const attempt = Symbol();
      pending = attempt;
      try {
        const lock = await navigator.wakeLock.request("screen");
        // A late grant may belong to a hidden page, a previous visit or a disabled switch.
        if (pending !== attempt || document.visibilityState !== "visible") {
          void lock.release();
          return;
        }
        if (lock.released) return refused(interactive);
        current = lock;
        setStatus("held");
        lock.addEventListener("release", () => {
          if (current !== lock) return;
          current = null;
          setStatus("off");
          if (document.visibilityState !== "visible") return;
          // Recover once per foreground visit, even if the system keeps dropping new locks.
          if (!canRecover) return refused(false);
          canRecover = false;
          void acquire();
        });
      } catch {
        if (pending === attempt && document.visibilityState === "visible") refused(interactive);
      } finally {
        if (pending === attempt) pending = null;
      }
    }

    function suspend() {
      release();
      setStatus("off");
      canRecover = true;
    }

    function visibilityChanged() {
      if (document.visibilityState === "visible") void acquire();
      else suspend();
    }

    function restore(event: PageTransitionEvent) {
      if (event.persisted) void acquire();
    }

    // Keep a manual retry in the button's activation, without waiting for a React effect.
    change.current = (on) => {
      wanted = on;
      savePreference(on);
      if (on) void acquire(true);
      else suspend();
    };
    void acquire();
    document.addEventListener("visibilitychange", visibilityChanged);
    window.addEventListener("pagehide", suspend);
    window.addEventListener("pageshow", restore);
    return () => {
      change.current = null;
      document.removeEventListener("visibilitychange", visibilityChanged);
      window.removeEventListener("pagehide", suspend);
      window.removeEventListener("pageshow", restore);
      release();
    };
  }, [supported]);

  return {
    supported,
    enabled: status === "held",
    needsTap: status === "prompt",
    failed: status === "failed",
    toggle: () => change.current?.(status !== "held"),
    disable: () => change.current?.(false),
  };
}
