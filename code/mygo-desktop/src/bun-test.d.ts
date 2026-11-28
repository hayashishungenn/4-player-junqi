/** Minimal typings for the bun:test subset used by U03/U04; avoids adding a test dependency. */
declare module "bun:test" {
  interface Matchers {
    toBe(expected: unknown): void;
    toEqual(expected: unknown): void;
    toBeTruthy(): void;
    toBeFalsy(): void;
    toBeNull(): void;
    toBeUndefined(): void;
    toHaveLength(length: number): void;
    toContain(expected: unknown): void;
    toThrow(expected?: string | RegExp | unknown): void;
    not: Omit<Matchers, "not">;
    rejects: { toThrow(expected?: string | RegExp | unknown): Promise<void> };
  }
  export function expect(actual: unknown): Matchers;
  export function describe(name: string, fn: () => void): void;
  export function it(name: string, fn: () => void | Promise<void>): void;
  export const test: typeof it;
  export function beforeEach(fn: () => void | Promise<void>): void;
  export function afterEach(fn: () => void | Promise<void>): void;
}
