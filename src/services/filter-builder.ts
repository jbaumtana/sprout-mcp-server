/**
 * Build a date range filter using Sprout's DSL.
 * endInclusive=false (default): uses "..." (end-exclusive) for created_time
 * endInclusive=true: uses ".." (end-inclusive) for reporting_period
 */
export function buildDateRangeFilter(
  field: string,
  start: string,
  end: string,
  endInclusive = false
): string {
  const separator = endInclusive ? ".." : "...";
  return `${field}.in(${start}${separator}${end})`;
}

/**
 * Build an equality filter: field.eq(val1, val2, ...)
 */
export function buildEqFilter(field: string, values: (string | number)[]): string {
  return `${field}.eq(${values.join(", ")})`;
}

/**
 * Build a comparison filter: field.op(value)
 */
export function buildComparisonFilter(
  field: string,
  op: "gt" | "gte" | "lt" | "lte",
  value: string
): string {
  return `${field}.${op}(${value})`;
}
