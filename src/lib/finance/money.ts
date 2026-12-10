/** Exact money helpers for the finance DAL.
 *
 * Values are signed 64-bit integer minor units internally. Persist and transport
 * them as canonical base-10 strings; JavaScript numbers are accepted only when
 * they are safe integers and are interpreted as minor units. Decimal major-unit
 * amounts must arrive as strings. No currency conversion is performed.
 */

export type CurrencyExponentConfig = Readonly<Record<string, number>>;

/** USD is the only assumed currency. Add other currencies only with an
 * explicitly approved exponent configuration. */
export const DEFAULT_CURRENCY_EXPONENTS: CurrencyExponentConfig = Object.freeze({
  USD: 2,
});

export interface Money {
  readonly currency: string;
  readonly minorUnits: bigint;
}

export interface SerializedMoney {
  readonly currency: string;
  readonly minorUnits: string;
}

export class MoneyError extends Error {
  readonly code: "invalid_amount" | "invalid_currency" | "currency_mismatch" | "invalid_allocation";

  constructor(
    code: MoneyError["code"],
    message: string,
  ) {
    super(message);
    this.name = "MoneyError";
    this.code = code;
  }
}

const SIGNED_64_MIN = BigInt("-9223372036854775808");
const SIGNED_64_MAX = BigInt("9223372036854775807");
const MAX_CURRENCY_EXPONENT = 18;

function failAmount(message: string): never {
  throw new MoneyError("invalid_amount", message);
}

function assertSigned64(value: bigint): bigint {
  if (value < SIGNED_64_MIN || value > SIGNED_64_MAX) {
    return failAmount("Money amount is outside the signed 64-bit minor-unit range.");
  }
  return value;
}

function currencyDefinition(
  input: string,
  config: CurrencyExponentConfig,
): { code: string; exponent: number } {
  if (typeof input !== "string") {
    throw new MoneyError("invalid_currency", "Currency must be a three-letter code.");
  }

  const code = input.toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) {
    throw new MoneyError("invalid_currency", "Currency must be a three-letter code.");
  }
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    throw new MoneyError("invalid_currency", "Currency exponent configuration is invalid.");
  }

  let configuredExponent: number | undefined;
  for (const [configuredCode, exponent] of Object.entries(config)) {
    if (configuredCode.toUpperCase() !== code) continue;
    if (configuredExponent !== undefined) {
      throw new MoneyError("invalid_currency", "Currency exponent configuration is ambiguous.");
    }
    configuredExponent = exponent;
  }

  if (configuredExponent === undefined) {
    throw new MoneyError("invalid_currency", `Currency ${code} has no approved minor-unit exponent.`);
  }
  if (
    !Number.isInteger(configuredExponent) ||
    configuredExponent < 0 ||
    configuredExponent > MAX_CURRENCY_EXPONENT
  ) {
    throw new MoneyError("invalid_currency", "Currency exponent configuration is invalid.");
  }

  return { code, exponent: configuredExponent };
}

function powerOfTen(exponent: number): bigint {
  return BigInt(10) ** BigInt(exponent);
}

/** Parse an integer minor-unit value without accepting rounded JS numbers. */
export function parseMinorUnits(value: string | number | bigint): bigint {
  let parsed: bigint;

  if (typeof value === "bigint") {
    parsed = value;
  } else if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) {
      return failAmount("Numeric minor units must be a safe integer.");
    }
    parsed = BigInt(value);
  } else if (typeof value === "string") {
    if (value.length > 20 || !/^(?:0|-?[1-9][0-9]*)(?![\s\S])/.test(value)) {
      return failAmount("Minor units must be a canonical base-10 integer string.");
    }
    try {
      parsed = BigInt(value);
    } catch {
      return failAmount("Minor units must be a canonical base-10 integer string.");
    }
  } else {
    return failAmount("Minor units must be a bigint, integer string, or safe integer number.");
  }

  return assertSigned64(parsed);
}

export function moneyFromMinorUnits(
  currency: string,
  value: string | number | bigint,
  config: CurrencyExponentConfig = DEFAULT_CURRENCY_EXPONENTS,
): Money {
  const { code } = currencyDefinition(currency, config);
  return Object.freeze({ currency: code, minorUnits: parseMinorUnits(value) });
}

/** Parse a decimal major-unit string exactly using the configured exponent. */
export function moneyFromDecimal(
  currency: string,
  amount: string,
  config: CurrencyExponentConfig = DEFAULT_CURRENCY_EXPONENTS,
): Money {
  const { code, exponent } = currencyDefinition(currency, config);
  if (typeof amount !== "string" || amount.length === 0 || amount.length > 80) {
    return failAmount("Major-unit money amounts must be bounded decimal strings.");
  }

  const match = /^(-?)(0|[1-9][0-9]*)(?:\.([0-9]+))?(?![\s\S])/.exec(amount);
  if (!match) return failAmount("Major-unit money amounts must use plain decimal notation.");

  const fraction = match[3] ?? "";
  if (fraction.length > exponent) {
    return failAmount("Amount has more fractional digits than the configured currency exponent.");
  }

  const scale = powerOfTen(exponent);
  const fractionMinor = fraction.length === 0
    ? BigInt(0)
    : BigInt(fraction.padEnd(exponent, "0"));
  let minorUnits = BigInt(match[2]) * scale + fractionMinor;
  if (match[1] === "-") {
    if (minorUnits === BigInt(0)) return failAmount("Negative zero is not a canonical money amount.");
    minorUnits = -minorUnits;
  }

  return Object.freeze({ currency: code, minorUnits: assertSigned64(minorUnits) });
}

function assertValidMoney(
  value: Money,
  config: CurrencyExponentConfig = DEFAULT_CURRENCY_EXPONENTS,
): { code: string; exponent: number } {
  if (!value || typeof value !== "object" || typeof value.currency !== "string") {
    return failAmount("Money value is malformed.");
  }
  if (typeof value.minorUnits !== "bigint") {
    return failAmount("Internal money values must use bigint minor units.");
  }
  assertSigned64(value.minorUnits);
  const definition = currencyDefinition(value.currency, config);
  if (definition.code !== value.currency) {
    throw new MoneyError("invalid_currency", "Internal money currency codes must be canonical uppercase.");
  }
  return definition;
}

export function moneyToDecimal(
  value: Money,
  config: CurrencyExponentConfig = DEFAULT_CURRENCY_EXPONENTS,
): string {
  if (!value || typeof value !== "object" || typeof value.currency !== "string") {
    return failAmount("Money value is malformed.");
  }
  if (typeof value.minorUnits !== "bigint") {
    return failAmount("Internal money values must use bigint minor units.");
  }
  const { exponent } = currencyDefinition(value.currency, config);
  const minorUnits = assertSigned64(value.minorUnits);
  const negative = minorUnits < BigInt(0);
  const absolute = negative ? -minorUnits : minorUnits;
  const scale = powerOfTen(exponent);
  const whole = absolute / scale;
  if (exponent === 0) return `${negative ? "-" : ""}${whole.toString()}`;
  const fraction = (absolute % scale).toString().padStart(exponent, "0");
  return `${negative ? "-" : ""}${whole.toString()}.${fraction}`;
}

export function serializeMoney(
  value: Money,
  config: CurrencyExponentConfig = DEFAULT_CURRENCY_EXPONENTS,
): SerializedMoney {
  const { code } = assertValidMoney(value, config);
  return Object.freeze({ currency: code, minorUnits: value.minorUnits.toString() });
}

/** Read JSON money only from decimal strings, never a JSON number. */
export function deserializeMoney(
  value: unknown,
  config: CurrencyExponentConfig = DEFAULT_CURRENCY_EXPONENTS,
): Money {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return failAmount("Serialized money must be an object.");
  }
  const candidate = value as { currency?: unknown; minorUnits?: unknown };
  if (typeof candidate.currency !== "string" || typeof candidate.minorUnits !== "string") {
    return failAmount("Serialized money requires currency and decimal-string minorUnits.");
  }
  const { code } = currencyDefinition(candidate.currency, config);
  return Object.freeze({ currency: code, minorUnits: parseMinorUnits(candidate.minorUnits) });
}

function assertSameCurrency(
  left: Money,
  right: Money,
  config: CurrencyExponentConfig,
): void {
  const leftCurrency = assertValidMoney(left, config).code;
  const rightCurrency = assertValidMoney(right, config).code;
  if (leftCurrency !== rightCurrency) {
    throw new MoneyError("currency_mismatch", "Money values with different currencies cannot be combined.");
  }
}

/** Sum exact minor units; an empty sum is rejected because it has no currency. */
export function sumMoney(
  values: readonly Money[],
  config: CurrencyExponentConfig = DEFAULT_CURRENCY_EXPONENTS,
): Money {
  if (values.length === 0) {
    return failAmount("Cannot sum an empty money list without an explicit currency.");
  }
  const first = values[0];
  const currency = assertValidMoney(first, config).code;
  let total = BigInt(0);
  for (const value of values) {
    assertSameCurrency(first, value, config);
    total += value.minorUnits;
  }
  return Object.freeze({ currency, minorUnits: assertSigned64(total) });
}

/** Exact rational rounding to the nearest integer, with ties away from zero. */
export function roundRatioHalfAwayFromZero(numerator: bigint, denominator: bigint): bigint {
  if (denominator === BigInt(0)) return failAmount("Rounding denominator must not be zero.");
  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  const absoluteRemainder = remainder < BigInt(0) ? -remainder : remainder;
  const absoluteDenominator = denominator < BigInt(0) ? -denominator : denominator;
  if (absoluteRemainder * BigInt(2) < absoluteDenominator) return assertSigned64(quotient);

  const sameSign = (numerator < BigInt(0)) === (denominator < BigInt(0));
  return assertSigned64(quotient + (sameSign ? BigInt(1) : BigInt(-1)));
}

export function multiplyMoneyByRatio(
  value: Money,
  numerator: bigint,
  denominator: bigint,
  config: CurrencyExponentConfig = DEFAULT_CURRENCY_EXPONENTS,
): Money {
  const { code } = assertValidMoney(value, config);
  return Object.freeze({
    currency: code,
    minorUnits: roundRatioHalfAwayFromZero(value.minorUnits * numerator, denominator),
  });
}

/** Validate that positive exclusive cash allocations partition gross.
 * Gross is the charged amount after discounts, including tax and shipping.
 * Zero-gross events have no allocations. Component metadata is not added here;
 * accounting treatment is policy-owned.
 */
export function assertAllocationsTotal(
  gross: Money,
  allocations: readonly Money[],
  config: CurrencyExponentConfig = DEFAULT_CURRENCY_EXPONENTS,
): void {
  assertValidMoney(gross, config);
  if (gross.minorUnits < BigInt(0)) {
    throw new MoneyError("invalid_allocation", "Gross charge cannot be negative.");
  }
  if (gross.minorUnits === BigInt(0) && allocations.length > 0) {
    throw new MoneyError("invalid_allocation", "Zero-gross events must not have allocations.");
  }
  let total = BigInt(0);
  for (const allocation of allocations) {
    assertSameCurrency(gross, allocation, config);
    if (allocation.minorUnits <= BigInt(0)) {
      throw new MoneyError("invalid_allocation", "Cash allocations must be positive.");
    }
    total += allocation.minorUnits;
  }
  assertSigned64(total);
  if (total !== gross.minorUnits) {
    throw new MoneyError("invalid_allocation", "Exclusive allocations must sum exactly to gross.");
  }
}
