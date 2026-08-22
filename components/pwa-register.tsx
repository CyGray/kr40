"use client";

import { useEffect } from "react";

export function PwaRegister() {
  useEffect(() => {
    if (
      process.env.NODE_ENV !== "production" ||
      typeof window === "undefined" ||
      !("serviceWorker" in navigator)
    ) return;

    const registration = navigator.serviceWorker.register("/sw.js", {
      scope: "/",
      updateViaCache: "none",
    });

    const refreshServiceWorker = () => {
      void registration.then((current) => current.update()).catch(() => {
        // Offline support is progressive enhancement; app remains usable without it.
      });
    };

    window.addEventListener("online", refreshServiceWorker);

    void registration.catch(() => {
      // Offline support is progressive enhancement; app remains usable without it.
    });

    return () => window.removeEventListener("online", refreshServiceWorker);
  }, []);

  return null;
}
