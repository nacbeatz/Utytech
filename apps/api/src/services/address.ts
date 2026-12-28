/** A database address as people paste it: with quotes, the name of the setting, or twice because a hidden field shows nothing. Null when it is not one complete address. */
export function databaseAddress(pasted: string) {
  const parts = pasted.trim().replace(/^(ONLINE_)?MONGODB_URI\s*=\s*/, "").replace(/["'\s]/g, "").split(/(?=mongodb(?:\+srv)?:\/\/)/), [uri] = parts;
  return uri && parts.every((p) => p === uri) && /^mongodb(\+srv)?:\/\/[^/]+\/[\w-]+(\?\S*)?$/.test(uri) ? uri : null;
}
