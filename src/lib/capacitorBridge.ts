import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';

type BackActionHandler = () => boolean;

const backActionStack: BackActionHandler[] = [];

export function isNativeCapacitor(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function isNativeAndroid(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

/**
 * Registers an active modal or overlay back-button handler in LIFO order.
 * Return `true` from the handler if the back press was consumed (e.g., modal closed).
 */
export function registerBackAction(handler: BackActionHandler): () => void {
  backActionStack.push(handler);
  return () => {
    const idx = backActionStack.lastIndexOf(handler);
    if (idx !== -1) {
      backActionStack.splice(idx, 1);
    }
  };
}

export function setupCapacitorAndroidBackHandler(
  onNavigateBack: (canGoBack: boolean) => void
): () => void {
  if (!isNativeCapacitor()) {
    return () => {};
  }

  const listenerPromise = CapApp.addListener('backButton', ({ canGoBack }) => {
    for (let i = backActionStack.length - 1; i >= 0; i -= 1) {
      const handler = backActionStack[i];
      if (handler()) {
        return;
      }
    }
    onNavigateBack(canGoBack);
  });

  return () => {
    void listenerPromise.then((handle) => handle.remove());
  };
}

export async function exitCapacitorApp(): Promise<void> {
  if (!isNativeCapacitor()) return;
  await CapApp.exitApp();
}
