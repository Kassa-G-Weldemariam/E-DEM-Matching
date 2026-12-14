export function verificationLabel(status: string): string {
  switch (status) {
    case "verified":
      return "Verified donor";
    case "suspended":
      return "Suspended";
    default:
      return "Not verified yet";
  }
}
