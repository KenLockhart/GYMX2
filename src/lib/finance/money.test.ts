import { describe, expect, it } from "vitest";
import {
  MoneyError,
  assertAllocationsTotal,
  deserializeMoney,
  moneyFromDecimal,
  moneyFromMinorUnits,
  moneyToDecimal,
  multiplyMoneyByRatio,
  parseMinorUnits,
  roundRatioHalfAwayFromZero,
  serializeMoney,
  sumMoney,
} from "./money";

describe("finance money helpers", () => {
  it("parses and serializes decimal money without floating-point arithmetic", () => {
    const money = moneyFromDecimal("usd", "1234.50");

    expect(money).toEqual({ currency: "USD", minorUnits: BigInt("123450") });
    expect(moneyToDecimal(money)).toBe("1234.50");
    expect(serializeMoney(money)).toEqual({ currency: "USD", minorUnits: "123450" });
    expect(deserializeMoney(JSON.parse('{"currency":"USD","minorUnits":"123450"}'))).toEqual(money);
  });

  it("round-trips signed 64-bit amounts larger than Number.MAX_SAFE_INTEGER", () => {
    const maximum = moneyFromMinorUnits("USD", "9223372036854775807");
    const minimum = moneyFromMinorUnits("USD", "-9223372036854775808");

    expect(serializeMoney(maximum).minorUnits).toBe("9223372036854775807");
    expect(serializeMoney(minimum).minorUnits).toBe("-9223372036854775808");
    expect(deserializeMoney(serializeMoney(maximum))).toEqual(maximum);
    expect(moneyToDecimal(maximum)).toBe("92233720368547758.07");
    expect(moneyToDecimal(minimum)).toBe("-92233720368547758.08");
    expect(moneyFromDecimal("USD", moneyToDecimal(minimum))).toEqual(minimum);
  });

  it("rejects fractional, unsafe, non-finite, and out-of-range minor units", () => {
    for (const invalid of [1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => parseMinorUnits(invalid)).toThrow(MoneyError);
    }
    expect(() => parseMinorUnits("01")).toThrow(MoneyError);
    expect(() => parseMinorUnits("9223372036854775808")).toThrow(MoneyError);
    expect(() => parseMinorUnits("-9223372036854775809")).toThrow(MoneyError);
  });

  it("rejects trailing LF, CR, and Unicode line separators in minor, decimal, and JSON inputs", () => {
    for (const separator of ["\n", "\r", "\u2028", "\u2029"]) {
      expect(() => parseMinorUnits(`123${separator}`)).toThrow(MoneyError);
      expect(() => moneyFromDecimal("USD", `1.23${separator}`)).toThrow(MoneyError);
      expect(() => deserializeMoney({ currency: "USD", minorUnits: `123${separator}` })).toThrow(MoneyError);
    }
  });

  it("rejects excess decimal precision and floating-point major-unit inputs", () => {
    expect(() => moneyFromDecimal("USD", "1.001")).toThrow(MoneyError);
    expect(() => moneyFromDecimal("USD", "1e2")).toThrow(MoneyError);
    expect(() => moneyFromDecimal("USD", 1.25 as unknown as string)).toThrow(MoneyError);
  });

  it("round-trips and operates on a configured currency without adding FX behavior", () => {
    const config = { usd: 2, JPY: 0, KWD: 3 } as const;
    const yen = moneyFromDecimal("jpy", "1200", config);

    expect(moneyToDecimal(yen, config)).toBe("1200");
    expect(serializeMoney(yen, config)).toEqual({ currency: "JPY", minorUnits: "1200" });
    expect(deserializeMoney(serializeMoney(yen, config), config)).toEqual(yen);
    expect(sumMoney([yen, moneyFromMinorUnits("JPY", "3", config)], config).minorUnits).toBe(BigInt("1203"));
    expect(multiplyMoneyByRatio(yen, BigInt("3"), BigInt("2"), config).minorUnits).toBe(BigInt("1800"));
    expect(() => assertAllocationsTotal(yen, [yen], config)).not.toThrow();
    expect(moneyToDecimal(moneyFromDecimal("kwd", "1.234", config), config)).toBe("1.234");
    expect(() => moneyFromDecimal("EUR", "1.00")).toThrow(/no approved minor-unit exponent/);
    expect(() => moneyFromDecimal("US", "1.00")).toThrow(MoneyError);
  });

  it("sums exact minor units and rejects mixed currencies or signed-64 overflow", () => {
    const total = sumMoney([
      moneyFromMinorUnits("USD", "9007199254740993"),
      moneyFromMinorUnits("USD", "7"),
      moneyFromMinorUnits("USD", "-2"),
    ]);

    expect(total.minorUnits).toBe(BigInt("9007199254740998"));
    const config = { USD: 2, CAD: 2 } as const;
    expect(() => sumMoney([
      moneyFromMinorUnits("USD", 100, config),
      moneyFromMinorUnits("CAD", 100, config),
    ], config)).toThrow(MoneyError);
    expect(() => sumMoney([
      moneyFromMinorUnits("USD", "9223372036854775807"),
      moneyFromMinorUnits("USD", "1"),
    ])).toThrow(/signed 64-bit/);
  });

  it("rounds exact ratios half away from zero and applies no binary float", () => {
    expect(roundRatioHalfAwayFromZero(BigInt("5"), BigInt("2"))).toBe(BigInt("3"));
    expect(roundRatioHalfAwayFromZero(BigInt("-5"), BigInt("2"))).toBe(BigInt("-3"));
    expect(roundRatioHalfAwayFromZero(BigInt("5"), BigInt("-2"))).toBe(BigInt("-3"));
    expect(roundRatioHalfAwayFromZero(BigInt("4"), BigInt("3"))).toBe(BigInt("1"));
    expect(multiplyMoneyByRatio(moneyFromMinorUnits("USD", "-105"), BigInt("1"), BigInt("10")).minorUnits).toBe(BigInt("-11"));
    expect(() => roundRatioHalfAwayFromZero(BigInt("1"), BigInt("0"))).toThrow(MoneyError);

    const maximum = moneyFromMinorUnits("USD", "9223372036854775807");
    const minimum = moneyFromMinorUnits("USD", "-9223372036854775808");
    expect(multiplyMoneyByRatio(maximum, BigInt("1"), BigInt("1"))).toEqual(maximum);
    expect(multiplyMoneyByRatio(minimum, BigInt("1"), BigInt("1"))).toEqual(minimum);
    expect(() => multiplyMoneyByRatio(maximum, BigInt("2"), BigInt("1"))).toThrow(/signed 64-bit/);
    expect(() => multiplyMoneyByRatio(minimum, BigInt("-1"), BigInt("1"))).toThrow(/signed 64-bit/);
  });

  it("requires non-negative exclusive allocations to reconcile exactly to charged gross", () => {
    const gross = moneyFromDecimal("USD", "10.05");

    expect(() => assertAllocationsTotal(gross, [
      moneyFromMinorUnits("USD", "1000"),
      moneyFromMinorUnits("USD", "5"),
    ])).not.toThrow();
    expect(() => assertAllocationsTotal(gross, [moneyFromMinorUnits("USD", "1004")])).toThrow(/sum exactly/);
    expect(() => assertAllocationsTotal(gross, [
      moneyFromMinorUnits("USD", "1006"),
      moneyFromMinorUnits("USD", "-1"),
    ])).toThrow(/must be positive/);
    expect(() => assertAllocationsTotal(gross, [
      moneyFromMinorUnits("USD", "0"),
      moneyFromMinorUnits("USD", "1005"),
    ])).toThrow(/must be positive/);
    expect(() => assertAllocationsTotal(moneyFromMinorUnits("USD", "0"), [])).not.toThrow();
    expect(() => assertAllocationsTotal(
      moneyFromMinorUnits("USD", "0"),
      [moneyFromMinorUnits("USD", "1")],
    )).toThrow(/Zero-gross/);
    const config = { USD: 2, CAD: 2 } as const;
    expect(() => assertAllocationsTotal(
      gross,
      [moneyFromMinorUnits("CAD", "1005", config)],
      config,
    )).toThrow(MoneyError);
  });

  it("rejects JSON numeric minor units to prevent precision loss", () => {
    expect(() => deserializeMoney({ currency: "USD", minorUnits: Number.MAX_SAFE_INTEGER + 1 })).toThrow(/decimal-string/);
  });
});
