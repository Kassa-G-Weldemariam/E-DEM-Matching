export type ConfirmDialogContent = {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
};

/** The confirmation shown before an action that cannot be undone. */
export function donorDialog(
  action: "confirm" | "defer",
  donorName: string | null,
  bloodType: string,
): ConfirmDialogContent {
  const name = donorName ?? "This donor";
  if (action === "confirm") {
    return {
      title: "Confirm this donation?",
      message: `${name} donated ${bloodType} blood. This counts one unit for the request and cannot be undone.`,
      confirmLabel: "Yes, confirm donation",
      cancelLabel: "Go back",
    };
  }
  return {
    title: "Defer this donor?",
    message: `${name} will not donate for this request. Use this when the donor could not donate, for example after screening.`,
    confirmLabel: "Yes, defer donor",
    cancelLabel: "Go back",
  };
}

export const cancelRequestDialog: ConfirmDialogContent = {
  title: "Cancel this request?",
  message:
    "Donors who agreed to come will be told they are no longer needed. Donations you already confirmed stay recorded.",
  confirmLabel: "Yes, cancel request",
  cancelLabel: "Keep request",
};
