export type LocationFailure = "denied" | "denied_permanently" | "services_off" | "unavailable" | "not_supported";

export function locationMessage(reason: LocationFailure): string {
  switch (reason) {
    case "denied":
      return "Location permission is needed to find hospitals near you. Please allow it and try again.";
    case "denied_permanently":
      return "Location permission is turned off for this app. Open the settings and allow location.";
    case "services_off":
      return "Location is switched off on your phone. Turn it on in the settings and try again.";
    case "unavailable":
      return "We could not get your location. Go near a window or outside, then try again.";
    case "not_supported":
      return "This version of the app cannot read your location. Please install the latest version of the app.";
  }
}

/** Whether the phone's settings are the way forward. */
export function needsSettings(reason: LocationFailure): boolean {
  return reason === "denied_permanently" || reason === "services_off";
}
