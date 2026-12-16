/** What a failed attempt to find the position means, in words (the browser's error codes: 1, 2 and 3). */
export function geolocationMessage(code: number | "unsupported"): string {
  switch (code) {
    case 1:
      return "Location permission was denied. Allow it in the browser's address bar, or type the coordinates instead.";
    case 2:
      return "Your location could not be determined. Type the coordinates instead.";
    case 3:
      return "Finding your location took too long. Try again, or type the coordinates instead.";
    default:
      return "This browser cannot share its location here. Type the coordinates instead.";
  }
}

/** The browser's best guess of where this computer is. Desktop browsers can be off by kilometres. */
export function currentPosition(): Promise<{ latitude: number; longitude: number }> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      reject(new Error(geolocationMessage("unsupported")));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => resolve({ latitude: position.coords.latitude, longitude: position.coords.longitude }),
      (error) => reject(new Error(geolocationMessage(error.code))),
      { enableHighAccuracy: false, timeout: 15_000, maximumAge: 60_000 },
    );
  });
}
