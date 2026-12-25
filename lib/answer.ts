/** The JSON body of an API reply, or an error that a person can read. */
export async function answer<T>(response: Response): Promise<T> {
  const body = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!response.ok || !body) throw new Error(body?.error || `The dashboard server did not answer (${response.status}).`);
  return body;
}
