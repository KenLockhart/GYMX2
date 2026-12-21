export function isMemberCheckoutSessionId(value: string | undefined) {
  return typeof value === "string" && value.length <= 255 && /^cs_[A-Za-z0-9_]{8,240}$/.test(value);
}
