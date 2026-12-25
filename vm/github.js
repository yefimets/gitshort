// Asking GitShort's server, which asks GitHub (github.mjs).

/** An error said in the Person's words; `needs` is a GitHub permission that would let it through. */
export const plain = (message, needs) => Object.assign(new Error(message), { needs });

export async function call(path, init) {
  const res = await fetch(`/_/github/${path}`, init);
  if (res.ok) return res;
  const { error, needs } = await res.json().catch(() => ({}));
  throw Object.assign(new Error(error ?? "GitShort's server did not answer. Try again."), { status: res.status, needs });
}
export const get = (path) => call(path).then((r) => r.json());
export const post = (path, body) => call(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
