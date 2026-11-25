import api from "../api";

export const apiGetCustomerDashboard = async (filters = {}) => {
  const params = Object.fromEntries(
    Object.entries(filters).filter(
      ([, value]) => value !== "" && value != null,
    ),
  );
  const response = await api.get("/bookings/my-dashboard", { params });
  return response.data;
};
