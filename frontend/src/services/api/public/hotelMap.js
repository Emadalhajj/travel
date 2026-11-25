import api from "../api";

// This endpoint is deliberately public and returns only map-display fields.
export const apiGetPublicHotelMap = async () => {
  const response = await api.get("/hotels/public/map", { skipAuth: true });
  return response.data;
};
