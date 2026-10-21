import api from "../api";
const BASE = "/admin/legal-documents";
export const getLegalDocuments = async (params = {}) => (await api.get(BASE, { params })).data;
export const createLegalDocument = async (data) => (await api.post(BASE, data)).data;
export const updateLegalDocument = async (id, data) => (await api.patch(`${BASE}/${id}`, data)).data;
export const deleteLegalDocument = async (id) => api.delete(`${BASE}/${id}`);

