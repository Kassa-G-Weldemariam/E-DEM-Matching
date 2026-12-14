import { describe, expect, test } from "@jest/globals";

import { createDonorApi } from "../api/donor";

function fake() {
  const calls: { path: string; init?: RequestInit }[] = [];
  const client = {
    request: async <T>(path: string, init?: RequestInit): Promise<T> => {
      calls.push({ path, init });
      return null as T;
    },
  };
  return { calls, api: createDonorApi(client) };
}

const INPUT = {
  full_name: "Abebe Kebede",
  blood_type: "O+",
  gender: "male" as const,
  date_of_birth: "1995-04-12",
  weight_kg: 68.5,
  latitude: 9.03,
  longitude: 38.74,
  last_donation_date: null,
};

describe("donor api: profile and blood banks", () => {
  test("blood banks are listed without coordinates", async () => {
    const { calls, api } = fake();
    await api.listBloodBanks();
    expect(calls[0].path).toBe("/blood-banks?page_size=100");
  });

  test("blood banks come nearest first when the coordinates are sent", async () => {
    const { calls, api } = fake();
    await api.listBloodBanks(9.03, 38.74);
    expect(calls[0].path).toBe("/blood-banks?page_size=100&lat=9.03&lng=38.74");
  });

  test("creating a profile is a POST with the blood bank", async () => {
    const { calls, api } = fake();
    await api.createProfile({ ...INPUT, blood_bank_id: "bank-1" });
    expect(calls[0].path).toBe("/donors/profile");
    expect(calls[0].init?.method).toBe("POST");
    expect(JSON.parse(calls[0].init?.body as string)).toEqual({ ...INPUT, blood_bank_id: "bank-1" });
  });

  test("updating a profile is a PUT without the blood bank", async () => {
    const { calls, api } = fake();
    await api.updateProfile(INPUT);
    expect(calls[0].init?.method).toBe("PUT");
    expect(JSON.parse(calls[0].init?.body as string)).toEqual(INPUT);
  });
});
