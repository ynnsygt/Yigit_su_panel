/**
 * API Configuration
 * Merkezi API URL tanımı ve yönetimi
 */

const configuredApiUrl = import.meta.env.VITE_API_URL;

export const API_URL = configuredApiUrl !== undefined
  ? configuredApiUrl
  : (import.meta.env.DEV ? 'http://localhost:5000' : '');

export default {
  API_URL
};
