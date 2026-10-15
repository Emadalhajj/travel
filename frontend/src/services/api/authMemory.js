let accessToken = null;
let csrfToken = null;

export const getAccessToken = () => accessToken;
export const getCsrfToken = () => csrfToken;
export const setAuthMemory = ({ token = null, csrfToken: nextCsrf = null } = {}) => {
  accessToken = token || null;
  if (nextCsrf) csrfToken = nextCsrf;
};
export const setCsrfToken = (token) => { csrfToken = token || null; };
export const clearAuthMemory = () => { accessToken = null; csrfToken = null; };
