// SPDX-License-Identifier: FSL-1.1-MIT
// Browser push for this device (SPEC §6.4 "Push"; 1.25.2, temporary until the design, KB-141 item 1): what the browser
// supports, turning push on (the permission prompt only after the person's tap, the service worker's subscription with
// the server's public key, then saving it), this person's devices, Turn off and a test push.
import { del, get, post } from "./api.ts";
import { deviceLabel, iosNotInstalled, keyBytes } from "../../shared/push-device.ts";

export interface PushDevice { id: string; label: string; createdAt: string; lastUsedAt: string | null; disabled: boolean }
export type PushPermission = "default" | "granted" | "denied";

const nav = () => (typeof navigator === "undefined" ? null : navigator);
const isStandalone = () => typeof window !== "undefined" && (window.matchMedia?.("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);
export const isIosNotInstalled = () => { const n = nav(); return !!n && iosNotInstalled(n.userAgent, n.maxTouchPoints ?? 0, isStandalone()); };
export const isSupported = () => typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
export const permission = (): PushPermission => (isSupported() ? Notification.permission : "default");

// this browser's current subscription, if any
async function current(): Promise<PushSubscription | null> {
  if (!isSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}
export async function thisDeviceOn(): Promise<boolean> { return !!(await current()); }

export const listDevices = () => get<{ subscriptions: PushDevice[] }>("/me/push/subscriptions").then((r) => r.subscriptions);

// Call from the person's tap only: the browser asks for permission here. Returns the permission the browser ended with.
export async function turnOn(): Promise<PushPermission> {
  const p = await Notification.requestPermission();
  if (p !== "granted") return p;
  // the service worker is registered in production builds only (main.tsx); without it `ready` never settles
  if (!(await navigator.serviceWorker.getRegistration())) throw new Error("no service worker");
  const reg = await navigator.serviceWorker.ready;
  const { publicKey } = await get<{ publicKey: string }>("/push/key");
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }));
  const j = sub.toJSON();
  const n = nav();
  const r = await post<{ subscription: PushDevice }>("/me/push/subscriptions", { endpoint: j.endpoint, keys: { p256dh: j.keys?.p256dh, auth: j.keys?.auth }, label: deviceLabel(n?.userAgent ?? "", (n?.maxTouchPoints ?? 0) > 1) });
  rememberId(r.subscription.id);
  return p;
}

// which listed device is this browser: the server never returns endpoints, so the browser keeps the id it saved
const KEY = "kb-push-device";
export const thisDeviceId = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
const rememberId = (id: string | null) => { try { if (id) localStorage.setItem(KEY, id); else localStorage.removeItem(KEY); } catch { /* private mode */ } };

// Turn off one device; when it is this browser, also drop the browser's subscription
export async function turnOff(id: string): Promise<void> {
  await del(`/me/push/subscriptions/${id}`);
  if (id !== thisDeviceId()) return;
  rememberId(null);
  await (await current())?.unsubscribe();
}

export const sendTest = () => post<{ sent: number; failed: number }>("/me/push/test");
