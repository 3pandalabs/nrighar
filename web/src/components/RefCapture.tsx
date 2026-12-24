"use client";

import { useEffect } from "react";
import {
  cleanRefCode,
  pickRef,
  playLinkWithRef,
  REF_APP,
  REF_CLICK_URL,
  REF_PARENT_HOST,
  refCookieString,
  refFromCookieHeader,
} from "@/lib/referral";

// Ambassador referral links (?ref=CODE) on every page; rules in lib/referral.ts.
// Renders nothing and never breaks a page.
export function RefCapture() {
  useEffect(() => {
    try {
      const now = Date.now();
      const { hostname, protocol, search } = window.location;
      const fromUrl = new URLSearchParams(search).get("ref");
      const ref = pickRef(refFromCookieHeader(document.cookie, now), fromUrl, now);
      if (!ref) return;
      document.cookie = refCookieString(ref, now, hostname, protocol === "https:");
      document.querySelectorAll<HTMLAnchorElement>('a[href^="https://play.google.com/"]').forEach((a) => {
        a.href = playLinkWithRef(a.href, ref.code);
      });
      // One anonymous click per code per browser session, only when the link
      // itself carried the code, and only from the real site (the counter
      // takes the app from the Origin).
      const clicked = cleanRefCode(fromUrl);
      if (hostname !== REF_PARENT_HOST || !clicked) return;
      const key = `rv-ref-click-${clicked}`;
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, "1");
      const body = JSON.stringify({ app: REF_APP, code: clicked });
      if (!(navigator.sendBeacon && navigator.sendBeacon(REF_CLICK_URL, body))) {
        fetch(REF_CLICK_URL, { method: "POST", body, mode: "no-cors", keepalive: true }).catch(() => {});
      }
    } catch {
      // storage blocked or similar: referral tracking is best effort
    }
  }, []);
  return null;
}

/** A random id kept in localStorage, sent with sign-up for the same-device check (hashed by the API). */
export function getDeviceId(): string | undefined {
  try {
    let id = localStorage.getItem("rv-device");
    if (!id || !/^[A-Za-z0-9_-]{16,64}$/.test(id)) {
      id = crypto.randomUUID().replace(/-/g, "");
      localStorage.setItem("rv-device", id);
    }
    return id;
  } catch {
    return undefined;
  }
}
