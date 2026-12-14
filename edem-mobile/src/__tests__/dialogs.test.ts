import { describe, expect, test } from "@jest/globals";

import type { DonorAction, DonorRequest } from "../api/donor";
import { confirmDialog } from "../requests/dialogs";

const request = {
  distance_km: 3.46,
  request: { blood_type: "O+" },
  hospital: { name: "Black Lion Hospital" },
} as unknown as DonorRequest;

describe("confirmDialog", () => {
  test("accepting names the hospital, the distance and the blood type, and says what the hospital sees", () => {
    expect(confirmDialog("accept", request)).toEqual({
      title: "Accept this request?",
      message:
        "You're agreeing to go to Black Lion Hospital (3.5 km away) to give O+ blood. " +
        "The hospital will see your name and phone number.",
      confirmLabel: "Yes, I'm coming",
      cancelLabel: "Go back",
      destructive: false,
    });
  });

  test("declining says the answer cannot be changed", () => {
    expect(confirmDialog("decline", request)).toEqual({
      title: "Decline this request?",
      message: "You won't be asked again for this request, and you can't change your answer later.",
      confirmLabel: "Yes, decline",
      cancelLabel: "Go back",
      destructive: true,
    });
  });

  test("withdrawing says the donor cannot accept again", () => {
    expect(confirmDialog("withdraw", request)).toEqual({
      title: "Withdraw your acceptance?",
      message:
        "The hospital is expecting you. Withdrawing frees your place for another donor, " +
        "and you can't accept this request again.",
      confirmLabel: "Yes, withdraw",
      cancelLabel: "Keep my acceptance",
      destructive: true,
    });
  });

  const actions: DonorAction[] = ["accept", "decline", "withdraw"];

  test.each(actions)("the confirm button for %s says what it does, not just OK", (action) => {
    const dialog = confirmDialog(action, request);
    expect(dialog.confirmLabel).toMatch(/^Yes, /);
    expect(dialog.confirmLabel).not.toBe("OK");
  });

  test.each(actions)("going back is always possible for %s and reads differently from confirming", (action) => {
    const dialog = confirmDialog(action, request);
    expect(dialog.cancelLabel.length).toBeGreaterThan(0);
    expect(dialog.cancelLabel).not.toBe(dialog.confirmLabel);
  });
});
