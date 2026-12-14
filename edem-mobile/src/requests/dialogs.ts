import type { DonorAction, DonorRequest } from "../api/donor";
import { formatDistance } from "./status";

export type ConfirmDialog = {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  destructive: boolean;
};

/** The confirmation shown before every answer, so a wrong tap is caught before it is sent. */
export function confirmDialog(action: DonorAction, item: DonorRequest): ConfirmDialog {
  switch (action) {
    case "accept":
      return {
        title: "Accept this request?",
        message:
          `You're agreeing to go to ${item.hospital.name} (${formatDistance(item.distance_km)} away) ` +
          `to give ${item.request.blood_type} blood. The hospital will see your name and phone number.`,
        confirmLabel: "Yes, I'm coming",
        cancelLabel: "Go back",
        destructive: false,
      };
    case "decline":
      return {
        title: "Decline this request?",
        message: "You won't be asked again for this request, and you can't change your answer later.",
        confirmLabel: "Yes, decline",
        cancelLabel: "Go back",
        destructive: true,
      };
    case "withdraw":
      return {
        title: "Withdraw your acceptance?",
        message:
          "The hospital is expecting you. Withdrawing frees your place for another donor, " +
          "and you can't accept this request again.",
        confirmLabel: "Yes, withdraw",
        cancelLabel: "Keep my acceptance",
        destructive: true,
      };
  }
}
