import { secureStore } from "../auth/storage";
import { API_URL } from "../config";
import { ApiClient } from "./client";
import { createDonorApi } from "./donor";

export const api = new ApiClient(API_URL, secureStore);
export const donorApi = createDonorApi(api);
