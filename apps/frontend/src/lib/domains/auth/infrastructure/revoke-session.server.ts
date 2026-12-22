const REVOKE_TIMEOUT_MS = 2_000;

export const revokeSession = async (
  token: string,
  apiBaseUrl: string,
): Promise<boolean> => {
  try {
    const response = await fetch(`${apiBaseUrl}/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(REVOKE_TIMEOUT_MS),
    });

    return response.ok;
  } catch {
    return false;
  }
};
