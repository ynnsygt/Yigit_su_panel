export const getApiErrorMessage = (error, fallback = 'İşlem başarısız oldu') => (
  error?.response?.data?.error ||
  error?.response?.data?.message ||
  error?.message ||
  fallback
);

export const getApiErrorCode = (error) => error?.response?.data?.code || null;
