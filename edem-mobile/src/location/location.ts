import type { LocationFailure } from "./messages";

export type LocationResult = { ok: true; latitude: number; longitude: number } | { ok: false; reason: LocationFailure };

const TIMEOUT_MS = 20_000;

function withTimeout<T>(promise: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), TIMEOUT_MS);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/**
 * The phone's approximate position (balanced accuracy: enough to rank hospitals, and kind to the battery).
 * The library is loaded here, not at the top of the file: on an app build that does not include it, only
 * this button fails, with a clear message, instead of the whole app failing to start.
 */
export async function getCurrentCoordinates(): Promise<LocationResult> {
  let Location: typeof import("expo-location");
  try {
    Location = await import("expo-location");
  } catch {
    return { ok: false, reason: "not_supported" };
  }

  try {
    if (!(await Location.hasServicesEnabledAsync())) return { ok: false, reason: "services_off" };
    const permission = await Location.requestForegroundPermissionsAsync();
    if (!permission.granted) return { ok: false, reason: permission.canAskAgain ? "denied" : "denied_permanently" };
    const position = await withTimeout(Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
    return { ok: true, latitude: position.coords.latitude, longitude: position.coords.longitude };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}
