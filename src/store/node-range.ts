type Version = readonly [number, number, number];

function parse(text: string): Version {
  const match = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(text);
  if (match === null) throw new Error(`Cannot read the version "${text}"`);
  return [Number(match[1]), Number(match[2] ?? 0), Number(match[3] ?? 0)];
}

function compare(a: Version, b: Version): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

/**
 * Whether a Node version is inside a range such as ">=24.22.3 <25.0.0 || >=26.13.1 <27.0.0".
 * Handles only the comparators Foundry uses, and throws on anything else.
 */
export function inNodeRange(range: string, version: string): boolean {
  const actual = parse(version);
  return range.split("||").some((alternative) =>
    alternative
      .trim()
      .split(/\s+/)
      .every((comparator) => {
        const [, operator, bound] = /^(>=|<=|>|<)(.+)$/.exec(comparator) ?? [];
        if (operator === undefined || bound === undefined) {
          throw new Error(`Cannot read the Node range "${range}"`);
        }
        const order = compare(actual, parse(bound));
        if (order === 0) return operator.endsWith("=");
        return operator.startsWith(">") ? order > 0 : order < 0;
      }),
  );
}
